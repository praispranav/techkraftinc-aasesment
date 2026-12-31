import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, config, count, hold, lapse, pay, pool, seatIds, user, useTestServer } from './helpers.js';

useTestServer();

describe('holds and payment', () => {
  it('keeps seats held after a failed payment and allows a retry', async () => {
    const { body: order } = await hold(user(1), { A: 1 });
    expect((await pay(user(1), order.id, 'fail')).status).toBe(402);
    const other = await hold(user(2), { A: 1 });
    expect(seatIds(other)).not.toEqual(order.items.map((i: any) => i.ticketId));
    expect((await pay(user(1), order.id)).body.status).toBe('CONFIRMED');
    expect(await count("status='SOLD'")).toBe(1);
  });

  it('frees an expired seat and refuses the late payment', async () => {
    const first = await hold(user(1), { A: 1 });
    await lapse();
    const second = await hold(user(2), { A: 1 });
    expect(seatIds(second)).toEqual(seatIds(first));
    expect((await pay(user(1), first.body.id)).status).toBe(410);
    expect((await pay(user(2), second.body.id)).status).toBe(200);
  });

  it('sells nothing if the hold lapses while payment is running', async () => {
    const { body: order } = await hold(user(1), { A: 2 });
    const paying = pay(user(1), order.id);
    await new Promise((r) => setTimeout(r, 40));
    await pool.query("UPDATE tickets SET hold_expires_at = now() - interval '1 second' WHERE id=$1", [order.items[1].ticketId]);
    expect((await paying).status).toBe(410);
    expect(await count("status='SOLD'")).toBe(0);
    expect(await count("status='AVAILABLE'")).toBe(1700);
  });

  const holdAndRelease = async (phone: string) => {
    const { status, body } = await hold(phone, { A: 1 });
    if (status === 201) await call('DELETE', `/orders/${body.id}`, phone);
    return status;
  };
  /** Marks VIP seats (ids 1-200) as sold from the top, leaving `free` of them. */
  const sellVipDownTo = async (free: number) => {
    const sold = randomUUID();
    await pool.query("INSERT INTO orders (id, user_id, status, total_cents, expires_at) VALUES ($1,'x','CONFIRMED',0,now())", [sold]);
    await pool.query("UPDATE tickets SET status='SOLD', order_id=$1 WHERE tier='VIP' AND id > $2", [sold, free]);
  };

  it('has no hold limit while 20% or more of the tier is free', async () => {
    config.scarceBelow = 0.2;
    await sellVipDownTo(40);
    for (let i = 0; i < 4; i++) expect(await holdAndRelease(user(1))).toBe(201);
  });

  it('lets a user hold a seat only twice once under 20% of its tier is free', async () => {
    config.scarceBelow = 0.2;
    await sellVipDownTo(1); // only the first seat of row A is left
    for (let i = 0; i < 2; i++) expect(await holdAndRelease(user(1))).toBe(201);
    expect((await hold(user(1), { A: 1 })).body.error.code).toBe('HOLD_LIMIT');
    expect((await hold(user(2), { A: 1 })).status).toBe(201);
  });

  it('does not let one user pay or release another user’s order', async () => {
    const { body: order } = await hold(user(1), { A: 1 });
    expect((await pay(user(2), order.id)).status).toBe(404);
    expect((await call('DELETE', `/orders/${order.id}`, user(2))).status).toBe(404);
  });

  it('does not call a released order expired', async () => {
    const held = await hold(user(1), { A: 1 });
    await call('DELETE', `/orders/${held.body.id}`, user(1));
    const late = await pay(user(1), held.body.id);
    expect(late.body.error.code).toBe('ORDER_RELEASED');
  });

  it('validates quantities', async () => {
    expect((await hold(user(1), { A: 11 })).status).toBe(400);
    expect((await hold(user(1), {}, 0)).status).toBe(400);
  });

  it('does not report a paid order as released', async () => {
    const { body: order } = await hold(user(1), { A: 1 });
    await pay(user(1), order.id);
    const late = await call('DELETE', `/orders/${order.id}`, user(1));
    expect(late.body.error.code).toBe('ALREADY_PAID');
    expect(await count("status='SOLD'")).toBe(1);
  });
});
