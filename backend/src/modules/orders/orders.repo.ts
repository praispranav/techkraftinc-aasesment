import { pool, type DbClient } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import type { Order, OrderRequest } from './orders.types.js';

const ORDER_SELECT = `
  SELECT o.id, o.status, o.held, o.request, o.total_cents AS "totalCents", o.confirmed_at AS "confirmedAt",
         GREATEST(0, CEIL(EXTRACT(EPOCH FROM o.expires_at - now())))::int AS "expiresInSeconds",
         COALESCE(json_agg(json_build_object('ticketId', t.id, 'tier', t.tier, 'label', t.label,
                                    'priceCents', t.price_cents) ORDER BY t.id)
                  FILTER (WHERE t.id IS NOT NULL), '[]') AS items
  FROM orders o
  LEFT JOIN order_items i ON i.order_id = o.id
  LEFT JOIN tickets t ON t.id = i.ticket_id`;

/** An order with no seats yet shows the proposed ones. They are not reserved. */
async function describe(db: DbClient, { request, ...order }: Order & { request: OrderRequest | null }): Promise<Order> {
  if (order.items.length > 0 || !request) return order;
  const { rows: items } = await db.query(
    `SELECT id AS "ticketId", tier, label, price_cents AS "priceCents" FROM tickets WHERE id = ANY($1) ORDER BY id`,
    [request.rows.flatMap((r) => r.seats ?? [])],
  );
  if (request.gaQuantity) {
    const { rows } = await db.query(`SELECT price_cents FROM tickets WHERE tier='GA' LIMIT 1`);
    items.push({
      ticketId: -1,
      tier: 'GA',
      label: `General admission × ${request.gaQuantity}`,
      priceCents: request.gaQuantity * rows[0].price_cents,
    });
  }
  return { ...order, items };
}

export async function findByIdForUser(db: DbClient, userId: string, orderId: string): Promise<Order> {
  const { rows } = await db.query(
    `${ORDER_SELECT} WHERE o.id=$1 AND o.user_id=$2 GROUP BY o.id`,
    [orderId, userId],
  );
  if (!rows[0]) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'We could not find that order.');
  }
  return describe(db, rows[0]);
}

export async function findActiveByUser(userId: string): Promise<Order | null> {
  const { rows } = await pool.query(
    `${ORDER_SELECT} WHERE o.user_id=$1 AND o.status IN ('HOLDING','PAYING') AND o.expires_at > now() GROUP BY o.id`,
    [userId],
  );
  return rows[0] ? describe(pool, rows[0]) : null;
}

export async function findConfirmedByUser(userId: string): Promise<Order[]> {
  const { rows } = await pool.query(
    `${ORDER_SELECT} WHERE o.user_id=$1 AND o.status='CONFIRMED' GROUP BY o.id ORDER BY o.confirmed_at DESC`,
    [userId],
  );
  return Promise.all(rows.map((row) => describe(pool, row)));
}

/** Records that an order reserves nothing, keeping what was asked for until it is paid. */
export async function keepAsRequest(
  db: DbClient,
  orderId: string,
  request: OrderRequest,
  totalCents: number,
): Promise<void> {
  await db.query("UPDATE orders SET status='HOLDING', held=false, request=$2, total_cents=$3 WHERE id=$1", [
    orderId,
    JSON.stringify(request),
    totalCents,
  ]);
}

export async function expireStaleForUser(db: DbClient, userId: string): Promise<void> {
  await db.query(
    `UPDATE orders SET status='EXPIRED'
     WHERE user_id=$1 AND status IN ('HOLDING','PAYING') AND expires_at <= now()`,
    [userId],
  );
}

export async function createHoldingOrder(
  db: DbClient,
  orderId: string,
  userId: string,
  holdSeconds: number,
): Promise<boolean> {
  const result = await db.query(
    `INSERT INTO orders (id, user_id, status, total_cents, expires_at)
     VALUES ($1,$2,'HOLDING',0, now() + make_interval(secs => $3))
     ON CONFLICT (user_id) WHERE status IN ('HOLDING','PAYING') DO NOTHING`,
    [orderId, userId, holdSeconds],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function populateOrderItemsAndTotal(db: DbClient, orderId: string): Promise<void> {
  await db.query(
    `INSERT INTO order_items (order_id, ticket_id) SELECT $1, id FROM tickets WHERE order_id=$1`,
    [orderId],
  );
  await db.query(
    `UPDATE orders SET total_cents=(SELECT sum(price_cents) FROM tickets WHERE order_id=$1) WHERE id=$1`,
    [orderId],
  );
}

export async function markReleased(db: DbClient, userId: string, orderId: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE orders SET status='RELEASED' WHERE id=$1 AND user_id=$2 AND status='HOLDING'`,
    [orderId, userId],
  );
  return (result.rowCount ?? 0) === 1;
}

export async function claimPaymentAttempt(
  orderId: string,
  userId: string,
  attemptId: string,
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE orders SET status='PAYING', payment_attempt=$3, paying_since=now()
     WHERE id=$1 AND user_id=$2 AND expires_at > now()
       AND (status='HOLDING' OR (status='PAYING' AND paying_since < now() - interval '30 seconds'))`,
    [orderId, userId, attemptId],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function revertPaymentToHolding(orderId: string, attemptId: string): Promise<void> {
  await pool.query(
    `UPDATE orders SET status='HOLDING' WHERE id=$1 AND status='PAYING' AND payment_attempt=$2`,
    [orderId, attemptId],
  );
}

export async function lockPayingOrder(
  db: DbClient,
  orderId: string,
  attemptId: string,
): Promise<{ held: boolean; request: OrderRequest | null } | null> {
  const { rows } = await db.query(
    `SELECT held, request FROM orders WHERE id=$1 AND status='PAYING' AND payment_attempt=$2 FOR UPDATE`,
    [orderId, attemptId],
  );
  return rows[0] ?? null;
}

export async function countOrderItems(db: DbClient, orderId: string): Promise<number> {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM order_items WHERE order_id=$1', [orderId]);
  return rows[0].n;
}

export async function markExpired(db: DbClient, orderId: string): Promise<void> {
  await db.query(`UPDATE orders SET status='EXPIRED' WHERE id=$1`, [orderId]);
}

export async function markConfirmed(db: DbClient, orderId: string): Promise<void> {
  await db.query(`UPDATE orders SET status='CONFIRMED', confirmed_at=now() WHERE id=$1`, [orderId]);
}

export async function saveRequest(db: DbClient, orderId: string, request: OrderRequest): Promise<void> {
  await db.query('UPDATE orders SET request=$2 WHERE id=$1', [orderId, JSON.stringify(request)]);
}

/** What a timed-out checkout had: its rows, the seats in each, and its standing tickets. */
export async function findTimedOut(db: DbClient, userId: string, orderId: string): Promise<OrderRequest | null> {
  const { rows } = await db.query(
    "SELECT held, request FROM orders WHERE id=$1 AND user_id=$2 AND status='EXPIRED'",
    [orderId, userId],
  );
  const order: { held: boolean; request: OrderRequest | null } | undefined = rows[0];
  if (!order?.request) return null;
  if (!order.held) return order.request;

  const { rows: items } = await db.query(
    `SELECT t.id, t.row_label AS row FROM order_items i JOIN tickets t ON t.id = i.ticket_id
     WHERE i.order_id=$1 ORDER BY t.id`,
    [orderId],
  );
  const seats = new Map<string, number[]>();
  for (const item of items) {
    if (item.row) seats.set(item.row, [...(seats.get(item.row) ?? []), item.id]);
  }
  return {
    together: order.request.together,
    gaQuantity: order.request.gaQuantity,
    rows: [...seats].map(([row, ids]) => ({ row, quantity: ids.length, seats: ids })),
  };
}

/** Is any of these seats shown to another buyer whose checkout is still open? */
export async function isProposedToOthers(db: DbClient, userId: string, ticketIds: number[]): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT 1 FROM orders o,
            jsonb_array_elements(o.request->'rows') r,
            jsonb_array_elements_text(r->'seats') s
     WHERE o.user_id <> $1 AND NOT o.held AND o.status IN ('HOLDING','PAYING') AND o.expires_at > now()
       AND s::int = ANY($2) LIMIT 1`,
    [userId, ticketIds],
  );
  return rows.length > 0;
}
