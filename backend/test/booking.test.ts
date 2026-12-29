import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// Tests use their own database so they never touch the app's data.
const adminUrl = process.env.TEST_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:55432/postgres';
const testUrl = new URL(adminUrl);
testUrl.pathname = '/tickets_test';
process.env.DATABASE_URL = testUrl.toString();
process.env.PAYMENT_DELAY_MS = '100';
process.env.RATE_LIMIT_PER_MIN = '100000';

const { createApp } = await import('../src/app.js');
const { migrate, pool } = await import('../src/db.js');

let base = '';
let server: ReturnType<ReturnType<typeof createApp>['listen']>;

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
  await pool.query('TRUNCATE order_items, hold_attempts, idempotency_keys');
  await pool.query("UPDATE tickets SET status='AVAILABLE', order_id=NULL, hold_expires_at=NULL");
  await pool.query('DELETE FROM orders');
});

afterAll(async () => {
  server.close();
  await pool.end();
});

const user = (n: number) => `+1555000${String(n).padStart(4, '0')}`;

async function call(method: string, path: string, phone: string, body?: unknown, key: string = randomUUID()) {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-User-Phone': phone, 'Idempotency-Key': key },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: (await response.json()) as any };
}
const hold = (phone: string, seatIds: number[], gaQuantity = 0, key?: string) =>
  call('POST', '/orders', phone, { seatIds, gaQuantity }, key);
const pay = (phone: string, id: string, outcome: 'success' | 'fail' = 'success', key?: string) =>
  call('POST', `/orders/${id}/pay`, phone, { outcome }, key);
const lapse = async () => {
  await pool.query("UPDATE orders SET expires_at = now() - interval '1 second'");
  await pool.query("UPDATE tickets SET hold_expires_at = now() - interval '1 second' WHERE status='HELD'");
};
const count = async (where: string) => (await pool.query(`SELECT count(*)::int AS n FROM tickets WHERE ${where}`)).rows[0].n;

describe('no double booking', () => {
  it('gives one seat to exactly one of 50 simultaneous buyers', async () => {
    const replies = await Promise.all(Array.from({ length: 50 }, (_, i) => hold(user(i), [1])));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(replies.filter((r) => r.body.error?.code === 'SEAT_TAKEN')).toHaveLength(49);
  });

  it('never hands out more GA tickets than exist', async () => {
    const replies = await Promise.all(Array.from({ length: 30 }, (_, i) => hold(user(i), [], 10)));
    const held = replies.filter((r) => r.status === 201).flatMap((r) => r.body.items.map((x: any) => x.ticketId));
    expect(held.length).toBeLessThanOrEqual(200);
    expect(new Set(held).size).toBe(held.length);
    expect(await count("status='HELD'")).toBe(held.length);
  });

  it('holds all seats or none, even when orders overlap', async () => {
    const replies = await Promise.all(Array.from({ length: 20 }, (_, i) => hold(user(i), i % 2 ? [1, 2, 3] : [3, 2, 1])));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(replies.every((r) => r.status === 201 || r.status === 409)).toBe(true);
    expect(await count("status='HELD'")).toBe(3);
  });

  it('sells each ticket at most once when 400 users buy and pay at the same time', async () => {
    const replies = await Promise.all(
      Array.from({ length: 400 }, async (_, i) => {
        // Everyone goes for one of the 100 seats plus a standing ticket, so demand far exceeds supply.
        const held = await hold(user(i), [(i % 100) + 1], 1);
        return held.status === 201 ? pay(user(i), held.body.id) : held;
      }),
    );
    expect(replies.every((r) => [200, 409].includes(r.status))).toBe(true);
    const bought = replies.filter((r) => r.status === 200).flatMap((r) => r.body.items.map((x: any) => x.ticketId));
    expect(new Set(bought).size).toBe(bought.length);
    expect(await count("status='SOLD'")).toBe(bought.length);
    expect(await count("status='SOLD' AND tier <> 'GA'")).toBe(100);
  }, 30_000);

  it('allows only one active order per user', async () => {
    const replies = await Promise.all([hold(user(1), [1]), hold(user(1), [2]), hold(user(1), [3])]);
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await count("status='HELD'")).toBe(1);
  });
});

describe('idempotency', () => {
  it('replays the first reply instead of booking twice', async () => {
    const key = randomUUID();
    const first = await hold(user(1), [], 2, key);
    const second = await hold(user(1), [], 2, key);
    expect(second).toEqual(first);
    expect(await count("status='HELD'")).toBe(2);
  });

  it('charges once for a double-clicked payment', async () => {
    const { body: order } = await hold(user(1), [1]);
    const key = randomUUID();
    const replies = await Promise.all([pay(user(1), order.id, 'success', key), pay(user(1), order.id, 'success', key)]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await pay(user(1), order.id, 'success', key)).body.status).toBe('CONFIRMED');
  });

  it('rejects a key reused for a different request', async () => {
    const key = randomUUID();
    await hold(user(1), [1], 0, key);
    expect((await hold(user(1), [2], 0, key)).status).toBe(422);
  });
});

describe('holds and payment', () => {
  it('keeps seats held after a failed payment and allows a retry', async () => {
    const { body: order } = await hold(user(1), [1]);
    expect((await pay(user(1), order.id, 'fail')).status).toBe(402);
    expect((await hold(user(2), [1])).body.error.code).toBe('SEAT_TAKEN');
    expect((await pay(user(1), order.id)).body.status).toBe('CONFIRMED');
    expect(await count("status='SOLD'")).toBe(1);
  });

  it('frees an expired seat and refuses the late payment', async () => {
    const { body: first } = await hold(user(1), [1]);
    await lapse();
    const second = await hold(user(2), [1]);
    expect(second.status).toBe(201);
    expect((await pay(user(1), first.id)).status).toBe(410);
    expect((await pay(user(2), second.body.id)).status).toBe(200);
  });

  it('sells nothing if the hold lapses while payment is running', async () => {
    const { body: order } = await hold(user(1), [1, 2]);
    const paying = pay(user(1), order.id);
    await new Promise((r) => setTimeout(r, 40));
    await pool.query("UPDATE tickets SET hold_expires_at = now() - interval '1 second' WHERE id=2");
    expect((await paying).status).toBe(410);
    expect(await count("status='SOLD'")).toBe(0);
    expect(await count("status='AVAILABLE'")).toBe(300);
  });

  it('lets a user hold the same seat only twice without buying it', async () => {
    for (let i = 0; i < 2; i++) {
      const { body } = await hold(user(1), [1]);
      await call('DELETE', `/orders/${body.id}`, user(1));
    }
    expect((await hold(user(1), [1])).body.error.code).toBe('HOLD_LIMIT');
    expect((await hold(user(2), [1])).status).toBe(201);
  });

  it('does not let one user pay or release another user’s order', async () => {
    const { body: order } = await hold(user(1), [1]);
    expect((await pay(user(2), order.id)).status).toBe(404);
    expect((await call('DELETE', `/orders/${order.id}`, user(2))).status).toBe(404);
  });

  it('validates quantities', async () => {
    expect((await hold(user(1), [], 11)).status).toBe(400);
    expect((await hold(user(1), [1, 1])).status).toBe(400);
    expect((await hold(user(1), [], 0)).status).toBe(400);
  });
});
