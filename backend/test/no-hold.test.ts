import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, count, hold, pay, pool, seatIds, user, useTestServer } from './helpers.js';

useTestServer(0.2);

const sellRowAExcept = async (free: number) => {
  const sold = randomUUID();
  await pool.query("INSERT INTO orders (id, user_id, status, total_cents, expires_at) VALUES ($1,'x','CONFIRMED',0,now())", [sold]);
  await pool.query("UPDATE tickets SET status='SOLD', order_id=$1 WHERE row_label='A' AND seat_number > $2", [sold, free]);
};

describe('plenty of tickets left: nothing is held', () => {
  it('proposes seats without reserving them, then sells exactly those', async () => {
    const { body: order } = await hold(user(1), { A: 2 }, 1);
    expect(order).toMatchObject({ held: false, totalCents: 21000 });
    expect(order.items).toHaveLength(3);
    expect(await count("status <> 'AVAILABLE'")).toBe(0);
    const paid = await pay(user(1), order.id);
    expect(seatIds(paid).slice(0, 2)).toEqual(order.items.slice(0, 2).map((i: any) => i.ticketId));
    expect(await count("status='SOLD'")).toBe(3);
  });

  it('spreads proposals so buyers are not all offered the same seats', async () => {
    const orders = await Promise.all(Array.from({ length: 20 }, (_, i) => hold(user(i), { L: 2 })));
    expect(new Set(orders.map((r) => seatIds(r)[0])).size).toBeGreaterThan(5);
  });

  it('does not charge when a proposed seat has gone, and proposes others', async () => {
    const { body: order } = await hold(user(1), { A: 2 });
    const taken = order.items.map((i: any) => i.ticketId);
    const other = randomUUID();
    await pool.query("INSERT INTO orders (id, user_id, status, total_cents, expires_at) VALUES ($1,'x','CONFIRMED',0,now())", [other]);
    await pool.query("UPDATE tickets SET status='SOLD', order_id=$1 WHERE id = ANY($2)", [other, taken]);

    const first = await pay(user(1), order.id);
    expect(first.body.error.code).toBe('SEATS_CHANGED');
    const { active } = (await call('GET', '/orders', user(1))).body;
    expect(active.items.map((i: any) => i.ticketId).filter((id: number) => taken.includes(id))).toEqual([]);
    expect((await pay(user(1), order.id)).status).toBe(200);
  });

  it('never sells a seat twice when many pay for the same row', async () => {
    const orders = await Promise.all(Array.from({ length: 50 }, (_, i) => hold(user(i), { A: 1 })));
    expect(orders.every((r) => r.status === 201)).toBe(true);
    let waiting = orders.map((r, i) => ({ phone: user(i), id: r.body.id }));
    const settled: { status: number; body: any }[] = [];
    while (waiting.length) {
      const replies = await Promise.all(waiting.map((w) => pay(w.phone, w.id)));
      settled.push(...replies);
      // Only buyers still in row A try again; the rest have been offered another row to confirm.
      const stillInA = await Promise.all(
        waiting.map(async (w) => (await call('GET', '/orders', w.phone)).body.active?.items[0].label.startsWith('VIP A')),
      );
      waiting = waiting.filter((_, i) => replies[i].body.error?.code === 'SEATS_CHANGED' && stillInA[i]);
    }
    const sold = settled.filter((r) => r.status === 200).flatMap(seatIds);
    expect(sold).toHaveLength(28);
    expect(new Set(sold).size).toBe(28);
    expect(settled.every((r) => r.status === 200 || r.body.error.code === 'SEATS_CHANGED')).toBe(true);
    expect(await count("status='SOLD'")).toBe(28);
  }, 30_000);

  it('offers the nearest row when the chosen one fills up before payment', async () => {
    const { body: order } = await hold(user(1), { A: 2 });
    await sellRowAExcept(0);
    const first = await pay(user(1), order.id);
    expect(first.body.error.message).toContain('moved you to row B');
    const { active } = (await call('GET', '/orders', user(1))).body;
    expect(active.items.every((i: any) => i.label.startsWith('VIP B'))).toBe(true);
    expect((await pay(user(1), order.id)).status).toBe(200);
  });

  it('closes the checkout only when no row of the tier has room', async () => {
    const { body: order } = await hold(user(1), { A: 1 });
    await sellRowAExcept(0);
    await pool.query("UPDATE tickets SET status='SOLD', order_id=(SELECT id FROM orders WHERE user_id='x') WHERE tier='VIP'");
    expect((await pay(user(1), order.id)).body.error.code).toBe('SEATS_GONE');
  });

  it('says the checkout closed, not that a hold expired, when nothing was reserved', async () => {
    const { body: order } = await hold(user(1), { A: 1 });
    await pool.query("UPDATE orders SET expires_at = now() - interval '1 second' WHERE id=$1", [order.id]);
    const late = await pay(user(1), order.id);
    expect(late.body.error.code).toBe('CHECKOUT_CLOSED');
    expect(late.body.error.message).not.toContain('hold');
  });

  it('keeps the checkout open after a failed payment', async () => {
    const { body: order } = await hold(user(1), { A: 1 });
    expect((await pay(user(1), order.id, 'fail')).status).toBe(402);
    expect((await pay(user(1), order.id)).status).toBe(200);
  });

  it('holds the seats once under 20% of the tier is free', async () => {
    await sellRowAExcept(28); // all of row A free, so VIP is plentiful
    expect((await hold(user(1), { A: 1 })).body.held).toBe(false);
    await pool.query("UPDATE tickets SET status='SOLD', order_id=(SELECT id FROM orders WHERE user_id='x') WHERE tier='VIP' AND id > 39");
    const second = await hold(user(2), { A: 1 });
    expect(second.body.held).toBe(true);
    expect(await count("status='HELD'")).toBe(1);
  });
});
