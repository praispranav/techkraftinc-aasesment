import { pool, type DbClient } from '../../db/pool.js';
import type { Availability } from './tickets.types.js';

/** A ticket is free if it is AVAILABLE or its previous hold has already expired. */
export const FREE_TICKET_PREDICATE = `(status='AVAILABLE' OR (status='HELD' AND hold_expires_at <= now()))`;

export async function getAvailability(userId: string | null): Promise<Availability> {
  const [tiers, seats] = await Promise.all([
    pool.query(
      `SELECT tier, price_cents AS "priceCents", count(*)::int AS total,
              count(*) FILTER (WHERE ${FREE_TICKET_PREDICATE})::int AS available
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

/** Tiers with less than `share` of their tickets free. */
export async function findScarceTiers(db: DbClient, share: number): Promise<Set<string>> {
  const { rows } = await db.query(
    `SELECT tier FROM tickets GROUP BY tier
     HAVING count(*) FILTER (WHERE ${FREE_TICKET_PREDICATE}) < count(*) * $1::numeric`,
    [share],
  );
  return new Set(rows.map((r) => r.tier));
}

export async function findRowTier(db: DbClient, row: string): Promise<string | null> {
  const { rows } = await db.query('SELECT tier FROM tickets WHERE row_label=$1 LIMIT 1', [row]);
  return rows[0]?.tier ?? null;
}

/**
 * Locks the free seats of a row until the transaction ends, so two buyers cannot pick the
 * same ones. A buyer who has to wait sees only what is still free afterwards.
 */
export async function lockFreeSeats(db: DbClient, row: string): Promise<{ id: number; number: number }[]> {
  const { rows } = await db.query(
    `SELECT id, seat_number AS number FROM tickets
     WHERE row_label=$1 AND ${FREE_TICKET_PREDICATE}
     ORDER BY seat_number FOR UPDATE`,
    [row],
  );
  return rows;
}

/** Conditional UPDATE: a seat that is no longer free is never taken, whatever was read earlier. */
export async function claimSeats(
  db: DbClient,
  orderId: string,
  ticketIds: number[],
  holdSeconds: number,
): Promise<number> {
  const result = await db.query(
    `UPDATE tickets SET status='HELD', order_id=$1, hold_expires_at=now() + make_interval(secs => $3)
     WHERE id = ANY($2) AND ${FREE_TICKET_PREDICATE}`,
    [orderId, ticketIds, holdSeconds],
  );
  return result.rowCount ?? 0;
}

/** What a request would cost, and which tiers it touches. */
export async function quote(
  db: DbClient,
  rows: { row: string; quantity: number }[],
  gaQuantity: number,
): Promise<{ totalCents: number; tiers: string[] }> {
  const { rows: found } = await db.query(
    `SELECT w.quantity, t.tier, t.price_cents
     FROM jsonb_to_recordset($1::jsonb) AS w(row text, quantity int)
     JOIN LATERAL (SELECT tier, price_cents FROM tickets WHERE row_label = w.row LIMIT 1) t ON true
     UNION ALL
     SELECT $2::int, tier, price_cents FROM (SELECT tier, price_cents FROM tickets WHERE tier='GA' LIMIT 1) g
     WHERE $2::int > 0`,
    [JSON.stringify(rows), gaQuantity],
  );
  return {
    totalCents: found.reduce((sum, r) => sum + r.quantity * r.price_cents, 0),
    tiers: found.map((r) => r.tier),
  };
}

export async function findRowsOfTier(db: DbClient, tier: string): Promise<string[]> {
  const { rows } = await db.query('SELECT DISTINCT row_label AS row FROM tickets WHERE tier=$1', [tier]);
  return rows.map((r) => r.row);
}

/** Free seats of a row, without locking them. */
export async function findFreeSeats(db: DbClient, row: string): Promise<{ id: number; number: number }[]> {
  const { rows } = await db.query(
    `SELECT id, seat_number AS number FROM tickets WHERE row_label=$1 AND ${FREE_TICKET_PREDICATE} ORDER BY seat_number`,
    [row],
  );
  return rows;
}

export async function countFreeGa(db: DbClient): Promise<number> {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM tickets WHERE tier='GA' AND ${FREE_TICKET_PREDICATE}`,
  );
  return rows[0].n;
}

/** Seats this user has already held as often as allowed. */
export async function findMaxedSeats(db: DbClient, userId: string, maxHolds: number): Promise<Set<number>> {
  const { rows } = await db.query('SELECT ticket_id FROM hold_attempts WHERE user_id=$1 AND attempts >= $2', [
    userId,
    maxHolds,
  ]);
  return new Set(rows.map((r) => r.ticket_id));
}

export async function recordHoldAttempts(db: DbClient, userId: string, ticketIds: number[]): Promise<void> {
  await db.query(
    `INSERT INTO hold_attempts (user_id, ticket_id, attempts) SELECT $1, unnest($2::int[]), 1
     ON CONFLICT (user_id, ticket_id) DO UPDATE SET attempts = hold_attempts.attempts + 1`,
    [userId, ticketIds],
  );
}

/**
 * SKIP LOCKED: GA tickets are interchangeable, so concurrent buyers claim different
 * rows instead of queueing behind each other.
 */
export async function claimGaTickets(
  db: DbClient,
  orderId: string,
  quantity: number,
  holdSeconds: number,
): Promise<number> {
  const result = await db.query(
    `UPDATE tickets SET status='HELD', order_id=$1, hold_expires_at=now() + make_interval(secs => $3)
     WHERE id IN (SELECT id FROM tickets WHERE tier='GA' AND ${FREE_TICKET_PREDICATE}
                  ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED)`,
    [orderId, quantity, holdSeconds],
  );
  return result.rowCount ?? 0;
}

export async function releaseHeldByOrder(db: DbClient, orderId: string): Promise<void> {
  await db.query(
    `UPDATE tickets SET status='AVAILABLE', order_id=NULL, hold_expires_at=NULL WHERE order_id=$1 AND status='HELD'`,
    [orderId],
  );
}

export async function sellHeldByOrder(db: DbClient, orderId: string): Promise<number> {
  const result = await db.query(
    `UPDATE tickets SET status='SOLD', hold_expires_at=NULL
     WHERE order_id=$1 AND status='HELD' AND hold_expires_at > now()`,
    [orderId],
  );
  return result.rowCount ?? 0;
}

export async function countFreeAmong(db: DbClient, ticketIds: number[]): Promise<number> {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM tickets WHERE id = ANY($1) AND ${FREE_TICKET_PREDICATE}`,
    [ticketIds],
  );
  return rows[0].n;
}
