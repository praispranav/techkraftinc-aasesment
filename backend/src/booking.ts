/**
 * Booking rules. How double-booking is prevented:
 *
 *  1. Every ticket is one row. Claiming it is a single conditional UPDATE. Postgres
 *     row-locks the row; a competing UPDATE waits, then re-checks the WHERE clause
 *     against the committed row and matches nothing. There is no read-then-write gap.
 *  2. A hold lasts a few minutes. Expiry is evaluated inside those same statements,
 *     so no background job has to run for a lapsed seat to become free.
 *  3. Payment happens with no transaction open. Confirming succeeds only if every
 *     ticket is still held by this order and unexpired; otherwise nothing is sold.
 */
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type pg from 'pg';
import { config, MAX_HOLDS_PER_SEAT } from './config.js';
import { pool, tx } from './db.js';
import { AppError } from './errors.js';
import type { SaveReply } from './idempotency.js';

export type Tier = 'VIP' | 'FRONT_ROW' | 'GA';

export interface Order {
  id: string;
  status: 'HOLDING' | 'PAYING' | 'CONFIRMED' | 'RELEASED' | 'EXPIRED';
  totalCents: number;
  /** Computed by the database so a wrong clock on the client cannot matter. */
  expiresInSeconds: number;
  confirmedAt: string | null;
  items: { ticketId: number; tier: Tier; label: string; priceCents: number }[];
}

const FREE = `(status='AVAILABLE' OR (status='HELD' AND hold_expires_at <= now()))`;

const ORDER_SELECT = `
  SELECT o.id, o.status, o.total_cents AS "totalCents", o.confirmed_at AS "confirmedAt",
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM o.expires_at - now())))::int AS "expiresInSeconds",
         json_agg(json_build_object('ticketId', t.id, 'tier', t.tier, 'label', t.label,
                                    'priceCents', t.price_cents) ORDER BY t.id) AS items
  FROM orders o
  JOIN order_items i ON i.order_id = o.id
  JOIN tickets t ON t.id = i.ticket_id`;

async function findOrder(db: pg.Pool | pg.PoolClient, userId: string, orderId: string): Promise<Order> {
  const { rows } = await db.query(`${ORDER_SELECT} WHERE o.id=$1 AND o.user_id=$2 GROUP BY o.id`, [orderId, userId]);
  if (!rows[0]) throw new AppError(404, 'ORDER_NOT_FOUND', 'We could not find that order.');
  return rows[0];
}

export async function activeOrder(userId: string): Promise<Order | null> {
  const { rows } = await pool.query(
    `${ORDER_SELECT} WHERE o.user_id=$1 AND o.status IN ('HOLDING','PAYING') AND o.expires_at > now() GROUP BY o.id`,
    [userId],
  );
  return rows[0] ?? null;
}

export async function confirmedOrders(userId: string): Promise<Order[]> {
  const { rows } = await pool.query(
    `${ORDER_SELECT} WHERE o.user_id=$1 AND o.status='CONFIRMED' GROUP BY o.id ORDER BY o.confirmed_at DESC`,
    [userId],
  );
  return rows;
}

export async function availability(userId: string | null) {
  const [tiers, seats] = await Promise.all([
    pool.query(
      `SELECT tier, price_cents AS "priceCents", count(*)::int AS total,
              count(*) FILTER (WHERE ${FREE})::int AS available
       FROM tickets GROUP BY tier, price_cents ORDER BY price_cents DESC`,
    ),
    pool.query(
      `SELECT t.id, t.tier, t.row_label AS row, t.seat_number AS number, t.label, t.price_cents AS "priceCents",
              CASE WHEN t.status='SOLD' THEN 'sold'
                   WHEN t.status='HELD' AND t.hold_expires_at > now()
                     THEN CASE WHEN o.user_id=$1 THEN 'yours' ELSE 'held' END
                   ELSE 'available' END AS status
       FROM tickets t LEFT JOIN orders o ON o.id=t.order_id
       WHERE t.tier <> 'GA' ORDER BY t.id`,
      [userId],
    ),
  ]);
  return { tiers: tiers.rows, seats: seats.rows };
}

/** Holds all requested tickets or none of them. */
export function holdTickets(userId: string, seatIds: number[], gaQuantity: number, save: SaveReply): Promise<Order> {
  return tx(async (client) => {
    await client.query(
      `UPDATE orders SET status='EXPIRED'
       WHERE user_id=$1 AND status IN ('HOLDING','PAYING') AND expires_at <= now()`,
      [userId],
    );

    const orderId = randomUUID();
    const created = await client.query(
      `INSERT INTO orders (id, user_id, status, total_cents, expires_at)
       VALUES ($1,$2,'HOLDING',0, now() + make_interval(secs => $3))
       ON CONFLICT (user_id) WHERE status IN ('HOLDING','PAYING') DO NOTHING`,
      [orderId, userId, config.holdSeconds],
    );
    if (created.rowCount === 0) {
      throw new AppError(409, 'ACTIVE_ORDER', 'You already have tickets on hold. Pay for them or release them first.');
    }

    // Always lock in ascending id order so two overlapping orders cannot deadlock.
    for (const ticketId of [...seatIds].sort((a, b) => a - b)) {
      const claimed = await client.query(
        `UPDATE tickets SET status='HELD', order_id=$1, hold_expires_at=now() + make_interval(secs => $3)
         WHERE id=$2 AND tier <> 'GA' AND ${FREE}`,
        [orderId, ticketId, config.holdSeconds],
      );
      if (claimed.rowCount === 0) {
        const { rows } = await client.query('SELECT label FROM tickets WHERE id=$1', [ticketId]);
        throw new AppError(409, 'SEAT_TAKEN', `${rows[0]?.label ?? 'That seat'} was just taken. Please pick another.`, { ticketId });
      }
      const attempt = await client.query(
        `INSERT INTO hold_attempts (user_id, ticket_id, attempts) VALUES ($1,$2,1)
         ON CONFLICT (user_id, ticket_id) DO UPDATE SET attempts = hold_attempts.attempts + 1
         WHERE hold_attempts.attempts < $3`,
        [userId, ticketId, MAX_HOLDS_PER_SEAT],
      );
      if (attempt.rowCount === 0) {
        const { rows } = await client.query('SELECT label FROM tickets WHERE id=$1', [ticketId]);
        throw new AppError(409, 'HOLD_LIMIT', `You have held ${rows[0].label} twice without buying it. Please choose another seat.`, { ticketId });
      }
    }

    if (gaQuantity > 0) {
      // SKIP LOCKED: GA tickets are interchangeable, so buyers take different rows
      // instead of queueing behind each other.
      const claimed = await client.query(
        `UPDATE tickets SET status='HELD', order_id=$1, hold_expires_at=now() + make_interval(secs => $3)
         WHERE id IN (SELECT id FROM tickets WHERE tier='GA' AND ${FREE}
                      ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED)`,
        [orderId, gaQuantity, config.holdSeconds],
      );
      if (claimed.rowCount !== gaQuantity) {
        const left = claimed.rowCount ?? 0;
        throw new AppError(409, 'NOT_ENOUGH_GA', left === 0 ? 'General admission is sold out.' : `Only ${left} general admission tickets are left.`, { available: left });
      }
    }

    await client.query(`INSERT INTO order_items (order_id, ticket_id) SELECT $1, id FROM tickets WHERE order_id=$1`, [orderId]);
    await client.query(`UPDATE orders SET total_cents=(SELECT sum(price_cents) FROM tickets WHERE order_id=$1) WHERE id=$1`, [orderId]);

    const order = await findOrder(client, userId, orderId);
    await save(client, { status: 201, body: order });
    return order;
  });
}

async function freeTickets(client: pg.PoolClient, orderId: string) {
  await client.query(
    `UPDATE tickets SET status='AVAILABLE', order_id=NULL, hold_expires_at=NULL WHERE order_id=$1 AND status='HELD'`,
    [orderId],
  );
}

export function releaseOrder(userId: string, orderId: string): Promise<Order> {
  return tx(async (client) => {
    const released = await client.query(
      `UPDATE orders SET status='RELEASED' WHERE id=$1 AND user_id=$2 AND status='HOLDING'`,
      [orderId, userId],
    );
    if (released.rowCount === 1) await freeTickets(client, orderId);
    const order = await findOrder(client, userId, orderId);
    if (order.status === 'PAYING') throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'A payment is being processed.');
    return order;
  });
}

const expired = () => new AppError(410, 'HOLD_EXPIRED', 'Your hold expired, so you were not charged. Please choose your tickets again.');

/** Simulated payment. A failure keeps the seats held so the user can retry until the timer ends. */
export async function payOrder(userId: string, orderId: string, outcome: 'success' | 'fail', save: SaveReply): Promise<Order> {
  // Step 1: claim the right to pay. Only one payment per order can be in flight.
  const attempt = randomUUID();
  const claimed = await pool.query(
    `UPDATE orders SET status='PAYING', payment_attempt=$3, paying_since=now()
     WHERE id=$1 AND user_id=$2 AND expires_at > now()
       AND (status='HOLDING' OR (status='PAYING' AND paying_since < now() - interval '30 seconds'))`,
    [orderId, userId, attempt],
  );
  if (claimed.rowCount === 0) {
    const order = await findOrder(pool, userId, orderId);
    if (order.status === 'CONFIRMED') return order;
    if (order.status === 'PAYING' && order.expiresInSeconds > 0) {
      throw new AppError(409, 'PAYMENT_IN_PROGRESS', 'A payment is already being processed.');
    }
    throw expired();
  }

  // Step 2: talk to the "payment provider". No transaction or lock is held here.
  await sleep(config.paymentDelayMs);

  if (outcome === 'fail') {
    await pool.query(`UPDATE orders SET status='HOLDING' WHERE id=$1 AND status='PAYING' AND payment_attempt=$2`, [orderId, attempt]);
    throw new AppError(402, 'PAYMENT_FAILED', 'Payment failed. Your tickets are still held, so you can try again.');
  }

  // Step 3: sell every ticket, or none.
  const order = await tx(async (client) => {
    const locked = await client.query(
      `SELECT 1 FROM orders WHERE id=$1 AND status='PAYING' AND payment_attempt=$2 FOR UPDATE`,
      [orderId, attempt],
    );
    if (locked.rowCount === 0) return null;

    await client.query('SAVEPOINT sell');
    const sold = await client.query(
      `UPDATE tickets SET status='SOLD', hold_expires_at=NULL
       WHERE order_id=$1 AND status='HELD' AND hold_expires_at > now()`,
      [orderId],
    );
    const { rows } = await client.query('SELECT count(*)::int AS n FROM order_items WHERE order_id=$1', [orderId]);
    if (sold.rowCount !== rows[0].n) {
      // A real provider would be told to void or refund the charge here.
      await client.query('ROLLBACK TO SAVEPOINT sell');
      await freeTickets(client, orderId);
      await client.query(`UPDATE orders SET status='EXPIRED' WHERE id=$1`, [orderId]);
      return null;
    }
    await client.query(`UPDATE orders SET status='CONFIRMED', confirmed_at=now() WHERE id=$1`, [orderId]);
    const confirmed = await findOrder(client, userId, orderId);
    await save(client, { status: 200, body: confirmed });
    return confirmed;
  });
  if (!order) throw expired();
  return order;
}
