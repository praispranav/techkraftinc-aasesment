/**
 * Order & booking orchestration. How double-booking is prevented:
 *
 *  1. Every ticket is one row. Claiming it is a conditional UPDATE. Postgres row-locks the row;
 *     a competing UPDATE waits, then re-checks the WHERE clause and matches nothing.
 *  2. While a tier has plenty left, nothing is reserved: seats are only proposed, then claimed and
 *     sold in one transaction when payment succeeds. If one is gone, the buyer is not charged and
 *     is shown new seats to confirm.
 *  3. Once a tier is running low, tickets are held for a few minutes first. Expiry is evaluated
 *     inside the same statements, so no background job has to free a lapsed seat.
 *  4. Payment happens with no transaction open.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from '../../config/env.js';
import { MAX_HOLDS_PER_SEAT, MAX_TOGETHER } from '../../config/rules.js';
import { pool, tx, type DbClient } from '../../db/pool.js';
import type { SaveReply } from '../../middleware/idempotency.js';
import { AppError } from '../../shared/errors.js';
import * as ticketsRepo from '../tickets/tickets.repo.js';
import * as ordersRepo from './orders.repo.js';
import { groups, pickSeats, proposeSeats, type FreeSeat } from './seat-allocator.js';
import type { Order, OrderRequest } from './orders.types.js';

const expiredError = () =>
  new AppError(
    410,
    'HOLD_EXPIRED',
    'Your hold expired, so you were not charged. Please choose your tickets again.',
  );

const closedError = () =>
  new AppError(410, 'CHECKOUT_CLOSED', 'Your checkout was open too long and closed. You were not charged.');

export async function getUserOrders(userId: string) {
  const [active, confirmed] = await Promise.all([
    ordersRepo.findActiveByUser(userId),
    ordersRepo.findConfirmedByUser(userId),
  ]);
  return { active, confirmed };
}

const notEnoughGa = (left: number) =>
  new AppError(
    409,
    'NOT_ENOUGH_GA',
    left === 0 ? 'General admission is sold out.' : `Only ${left} general admission tickets are left.`,
    { available: left },
  );

/** Opens a checkout. Tickets are reserved only if one of the tiers asked for is running low. */
export function holdTickets(userId: string, wanted: OrderRequest, save: SaveReply): Promise<Order> {
  return tx(async (client) => {
    await ordersRepo.expireStaleForUser(client, userId);
    const order = await openCheckout(client, userId, await seatLargeGroups(client, wanted));
    await save(client, { status: 201, body: order });
    return order;
  });
}

/**
 * After a checkout timed out: the same seats again if they are free and nobody else has them in an
 * open checkout, otherwise other seats in the same rows. The two-holds limit is waived for the
 * former, since the buyer is then not keeping anyone else out.
 */
export function retryOrder(userId: string, orderId: string, save: SaveReply): Promise<Order> {
  return tx(async (client) => {
    await ordersRepo.expireStaleForUser(client, userId);
    const old = await ordersRepo.findTimedOut(client, userId, orderId);
    if (!old) throw new AppError(409, 'NOT_EXPIRED', 'That checkout has not timed out. Choose your tickets again.');

    const ids = old.rows.flatMap((r) => r.seats ?? []);
    const sameSeats =
      (await ticketsRepo.countFreeAmong(client, ids)) === ids.length &&
      !(await ordersRepo.isProposedToOthers(client, userId, ids));
    const request = sameSeats
      ? old
      : (await moveFullRows(client, { ...old, rows: old.rows.map(({ row, quantity }) => ({ row, quantity })) })).request;

    const order = { ...(await openCheckout(client, userId, request, sameSeats)), sameSeats };
    await save(client, { status: 201, body: order });
    return order;
  });
}

async function openCheckout(
  client: DbClient,
  userId: string,
  request: OrderRequest,
  waiveHoldLimit = false,
): Promise<Order> {
  // Read before claiming, so this order does not count against itself. Buyers arriving together
  // may see the same figure; that only moves where holding starts, never who gets a seat.
  const scarce = await ticketsRepo.findScarceTiers(client, config.scarceBelow);
  const { totalCents, tiers } = await ticketsRepo.quote(client, request.rows, request.gaQuantity);
  const hold = tiers.some((tier) => scarce.has(tier));

  const orderId = randomUUID();
  const seconds = hold ? config.holdSeconds : config.openCheckoutSeconds;
  if (!(await ordersRepo.createHoldingOrder(client, orderId, userId, seconds))) {
    throw new AppError(409, 'ACTIVE_ORDER', 'You already have a checkout open. Pay for it or cancel it first.');
  }

  if (hold) {
    await claimTickets(client, orderId, userId, request, config.holdSeconds, scarce, waiveHoldLimit);
    await ordersRepo.populateOrderItemsAndTotal(client, orderId);
    await ordersRepo.saveRequest(client, orderId, request);
  } else {
    // Seats already named are kept as the proposal.
    const proposal = request.rows.every((r) => r.seats) ? request : await propose(client, request);
    await ordersRepo.keepAsRequest(client, orderId, proposal, totalCents);
  }
  return ordersRepo.findByIdForUser(client, userId, orderId);
}

/**
 * Side by side means at most MAX_TOGETHER in one row. The rest of a larger group goes to the
 * nearest row of the same tier that has a free block for them.
 */
async function seatLargeGroups(client: DbClient, request: OrderRequest): Promise<OrderRequest> {
  if (!request.together) return request;
  const used = new Set(request.rows.map((r) => r.row));
  const rows: OrderRequest['rows'] = [];
  for (const { row, quantity } of request.rows) {
    rows.push({ row, quantity: Math.min(quantity, MAX_TOGETHER) });
    let rest = quantity - MAX_TOGETHER;
    if (rest <= 0) continue;

    const tier = await ticketsRepo.findRowTier(client, row);
    if (!tier) throw new AppError(400, 'UNKNOWN_ROW', `There is no row ${row}.`);
    for (const other of await nearestRows(client, tier, row, used)) {
      if (rest <= 0) break;
      const take = Math.min(rest, MAX_TOGETHER);
      if (!pickSeats(await ticketsRepo.findFreeSeats(client, other), take, true)) continue;
      rows.push({ row: other, quantity: take });
      used.add(other);
      rest -= take;
    }
    if (rest > 0) {
      throw new AppError(409, 'NOT_TOGETHER', `No other row has ${rest} seats together. Allow split seats or choose fewer.`);
    }
  }
  return { ...request, rows: rows.sort((a, b) => a.row.localeCompare(b.row)) };
}

/** Other rows of a tier, closest first. */
async function nearestRows(client: DbClient, tier: string, row: string, exclude: Set<string>): Promise<string[]> {
  const away = (other: string) => Math.abs(other.charCodeAt(0) - row.charCodeAt(0));
  return (await ticketsRepo.findRowsOfTier(client, tier))
    .filter((other) => !exclude.has(other))
    .sort((a, b) => away(a) - away(b) || a.localeCompare(b));
}

/**
 * Swaps each row that can no longer supply its seats for the nearest row of the same tier that
 * can. A row with no alternative is left as it is, so that the usual refusal explains why.
 */
async function moveFullRows(client: DbClient, request: OrderRequest) {
  const used = new Set(request.rows.map((r) => r.row));
  const moves: string[] = [];
  const rows: OrderRequest['rows'] = [];
  for (const { row, quantity } of request.rows) {
    const fits = async (name: string) =>
      pickSeats(await ticketsRepo.findFreeSeats(client, name), quantity, request.together) !== null;
    let target = row;
    if (!(await fits(row))) {
      const tier = await ticketsRepo.findRowTier(client, row);
      for (const other of tier ? await nearestRows(client, tier, row, used) : []) {
        if (!(await fits(other))) continue;
        target = other;
        used.add(other);
        moves.push(`Row ${row} has filled up, so we moved you to row ${other}.`);
        break;
      }
    }
    rows.push({ row: target, quantity });
  }
  return { request: { ...request, rows }, moves };
}

/** Suggests seats for each row, or says now why the request cannot be met. Reserves nothing. */
async function propose(client: DbClient, request: OrderRequest): Promise<OrderRequest> {
  const rows = [];
  for (const { row, quantity } of request.rows) {
    if (!(await ticketsRepo.findRowTier(client, row))) throw new AppError(400, 'UNKNOWN_ROW', `There is no row ${row}.`);
    const free = await ticketsRepo.findFreeSeats(client, row);
    const picked = proposeSeats(free, quantity, request.together);
    if (!picked) throw rowRefusal(row, quantity, free, false);
    rows.push({ row, quantity, seats: picked.map((seat) => seat.id) });
  }
  const gaLeft = request.gaQuantity ? await ticketsRepo.countFreeGa(client) : 0;
  if (gaLeft < request.gaQuantity) throw notEnoughGa(gaLeft);
  return { ...request, rows };
}

const seatsChanged = (moves: string[] = []) =>
  new AppError(
    409,
    'SEATS_CHANGED',
    [
      'Someone else just took a proposed seat.',
      ...moves,
      'You were not charged. Check your new seats and pay again.',
    ].join(' '),
  );

/** Claims every requested ticket for the order, or throws so that none are kept. */
async function claimTickets(
  client: DbClient,
  orderId: string,
  userId: string,
  { rows, together, gaQuantity }: OrderRequest,
  holdSeconds: number,
  scarce: Set<string>,
  waiveHoldLimit = false,
) {
  const maxed = scarce.size && !waiveHoldLimit
    ? await ticketsRepo.findMaxedSeats(client, userId, MAX_HOLDS_PER_SEAT)
    : new Set<number>();

  // Always lock rows in the same order so two overlapping orders cannot deadlock.
  for (const { row, quantity, seats } of [...rows].sort((a, b) => a.row.localeCompare(b.row))) {
    const tier = await ticketsRepo.findRowTier(client, row);
    if (!tier) throw new AppError(400, 'UNKNOWN_ROW', `There is no row ${row}.`);

    const free = await ticketsRepo.lockFreeSeats(client, row);
    const limited = scarce.has(tier);
    const usable = limited ? free.filter((seat) => !maxed.has(seat.id)) : free;
    // A buyer who was shown seats gets exactly those, or none.
    const picked = seats ? usable.filter((seat) => seats.includes(seat.id)) : pickSeats(usable, quantity, together);
    if (seats && picked!.length !== quantity) throw seatsChanged();
    if (!picked) throw rowRefusal(row, quantity, free, pickSeats(free, quantity, together) !== null);

    const ids = picked.map((seat) => seat.id);
    if ((await ticketsRepo.claimSeats(client, orderId, ids, holdSeconds)) !== ids.length) {
      throw new AppError(409, 'SEAT_TAKEN', `Row ${row} just changed. Please try again.`);
    }
    // The hold limit applies, and attempts are counted, only while the tier is scarce.
    if (limited) await ticketsRepo.recordHoldAttempts(client, userId, ids);
  }

  if (gaQuantity > 0) {
    const claimed = await ticketsRepo.claimGaTickets(client, orderId, gaQuantity, holdSeconds);
    if (claimed !== gaQuantity) throw notEnoughGa(claimed);
  }
}

/** Explains why a row could not supply the seats. */
function rowRefusal(row: string, quantity: number, free: FreeSeat[], blockedByLimit: boolean) {
  if (blockedByLimit) {
    return new AppError(
      409,
      'HOLD_LIMIT',
      `You have held seats in row ${row} twice without buying them. Please choose another row.`,
    );
  }
  if (free.length < quantity) {
    return new AppError(
      409,
      'ROW_FULL',
      free.length ? `Only ${free.length} seats are left in row ${row}.` : `Row ${row} is full.`,
      { available: free.length },
    );
  }
  const largest = Math.max(...groups(free).map((run) => run.length));
  return new AppError(
    409,
    'NOT_TOGETHER',
    `Row ${row} has no ${quantity} seats together (largest group: ${largest}). Allow split seats or try another row.`,
    { largestGroup: largest },
  );
}

export function releaseOrder(userId: string, orderId: string): Promise<Order> {
  return tx(async (client) => {
    const released = await ordersRepo.markReleased(client, userId, orderId);
    if (released) {
      await ticketsRepo.releaseHeldByOrder(client, orderId);
    }
    const order = await ordersRepo.findByIdForUser(client, userId, orderId);
    if (order.status === 'PAYING') {
      throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'A payment is being processed.');
    }
    if (order.status === 'CONFIRMED') {
      throw new AppError(409, 'ALREADY_PAID', 'These tickets are already paid for. See My tickets.');
    }
    return order;
  });
}

/** Simulated payment. A failure keeps the seats held so the user can retry until the timer ends. */
export async function payOrder(
  userId: string,
  orderId: string,
  outcome: 'success' | 'fail',
  save: SaveReply,
): Promise<Order> {
  // Step 1: claim the right to pay. Only one payment per order can be in flight.
  const attemptId = randomUUID();
  const claimed = await ordersRepo.claimPaymentAttempt(orderId, userId, attemptId);
  if (!claimed) {
    const order = await ordersRepo.findByIdForUser(pool, userId, orderId);
    if (order.status === 'CONFIRMED') return order;
    if (order.status === 'PAYING' && order.expiresInSeconds > 0) {
      throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'A payment is already being processed.');
    }
    if (order.status === 'RELEASED') {
      throw new AppError(409, 'ORDER_RELEASED', 'You released these tickets, so you were not charged.');
    }
    // Another attempt failed a moment ago and put the order back: the hold is still good.
    if (order.status === 'HOLDING' && order.expiresInSeconds > 0) {
      throw new AppError(409, 'PAYMENT_RETRY', 'Please try paying again.');
    }
    throw order.held ? expiredError() : closedError();
  }

  // Step 2: talk to the "payment provider". No transaction or lock is held here.
  await sleep(config.paymentDelayMs);

  if (outcome === 'fail') {
    await ordersRepo.revertPaymentToHolding(orderId, attemptId);
    throw new AppError(
      402,
      'PAYMENT_FAILED',
      'Payment failed and you were not charged. You can try again.',
    );
  }

  // Step 3: sell every ticket, or none.
  const result = await tx(async (client) => {
    const locked = await ordersRepo.lockPayingOrder(client, orderId, attemptId);
    if (!locked) return expiredError();

    await client.query('SAVEPOINT sell');
    try {
      // Nothing was reserved: assign the seats now. No hold limit, as nothing is being blocked.
      if (!locked.held) {
        await claimTickets(client, orderId, userId, locked.request!, config.holdSeconds, new Set());
        await ordersRepo.populateOrderItemsAndTotal(client, orderId);
      }
      const sold = await ticketsRepo.sellHeldByOrder(client, orderId);
      if (sold !== (await ordersRepo.countOrderItems(client, orderId))) throw expiredError();
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      // A real provider would be told to void the charge here.
      await client.query('ROLLBACK TO SAVEPOINT sell');
      let failure = error;
      if (error.code === 'SEATS_CHANGED') {
        try {
          const { request, moves } = await moveFullRows(client, locked.request!);
          const next = await propose(client, request);
          const { totalCents } = await ticketsRepo.quote(client, next.rows, next.gaQuantity);
          await ordersRepo.keepAsRequest(client, orderId, next, totalCents);
          return seatsChanged(moves);
        } catch (refusal) {
          if (!(refusal instanceof AppError)) throw refusal;
          failure = refusal;
        }
      }
      await ticketsRepo.releaseHeldByOrder(client, orderId);
      await ordersRepo.markExpired(client, orderId);
      return locked.held
        ? expiredError()
        : new AppError(409, 'SEATS_GONE', `${failure.message} You were not charged.`);
    }

    await ordersRepo.markConfirmed(client, orderId);
    const confirmed = await ordersRepo.findByIdForUser(client, userId, orderId);
    await save(client, { status: 200, body: confirmed });
    return confirmed;
  });

  if (result instanceof AppError) throw result;
  return result;
}
