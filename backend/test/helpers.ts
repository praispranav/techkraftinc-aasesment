import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach } from 'vitest';

// Tests use their own database so they never touch the app's data.
const adminUrl = process.env.TEST_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:55432/postgres';
const testUrl = new URL(adminUrl);
testUrl.pathname = '/tickets_test';
process.env.DATABASE_URL = testUrl.toString();
process.env.PAYMENT_DELAY_MS = '100';
process.env.RATE_LIMIT_PER_MIN = '100000';

const { createApp } = await import('../src/app.js');
const { migrate } = await import('../src/db/migrate.js');
export const { pool } = await import('../src/db/pool.js');
export const { config } = await import('../src/config/env.js');

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

/** Starts the API on a clean test database for the calling test file. */
export function useTestServer(scarceBelow = 1.01) {
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    const found = await admin.query("SELECT 1 FROM pg_database WHERE datname='tickets_test'");
    if (!found.rowCount) await admin.query('CREATE DATABASE tickets_test');
    await admin.end();
    await migrate();
    server = createApp().listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });

  beforeEach(async () => {
    // Above 1 means every tier counts as running low, so orders hold their tickets.
    config.scarceBelow = scarceBelow;
    config.waitingRoomPerSecond = 100_000;
    await pool.query('TRUNCATE order_items, hold_attempts, idempotency_keys');
    await pool.query("UPDATE tickets SET status='AVAILABLE', order_id=NULL, hold_expires_at=NULL");
    await pool.query('DELETE FROM orders');
  });

  afterAll(async () => {
    server.close();
    await pool.end();
  });
}

export const user = (n: number) => `+1555000${String(n).padStart(4, '0')}`;

export async function call(method: string, path: string, phone: string, body?: unknown, key: string = randomUUID()) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-User-Phone': phone, 'Idempotency-Key': key },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: (await response.json()) as any };
}
/** `rows` maps a row letter to the number of seats wanted there, for example { A: 2 }. */
export const hold = (phone: string, rows: Record<string, number>, gaQuantity = 0, key?: string, together = true) =>
  call(
    'POST',
    '/orders',
    phone,
    { rows: Object.entries(rows).map(([row, quantity]) => ({ row, quantity })), together, gaQuantity },
    key,
  );
export const seatIds = (reply: { body: any }): number[] => reply.body.items.map((i: any) => i.ticketId);
export const pay = (phone: string, id: string, outcome: 'success' | 'fail' = 'success', key?: string) =>
  call('POST', `/orders/${id}/pay`, phone, { outcome }, key);
export const lapse = async () => {
  await pool.query("UPDATE orders SET expires_at = now() - interval '1 second'");
  await pool.query("UPDATE tickets SET hold_expires_at = now() - interval '1 second' WHERE status='HELD'");
};
export const count = async (where: string) => (await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE ${where}`)).rows[0].n;
