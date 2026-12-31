import { describe, expect, it } from 'vitest';
import { count, hold, pay, seatIds, user, useTestServer } from './helpers.js';

useTestServer();

describe('no double booking', () => {
  it('gives each of the 28 seats in row A to exactly one of 50 simultaneous buyers', async () => {
    const replies = await Promise.all(Array.from({ length: 50 }, (_, i) => hold(user(i), { A: 1 })));
    const won = replies.filter((r) => r.status === 201).flatMap(seatIds);
    expect(won).toHaveLength(28);
    expect(new Set(won).size).toBe(28);
    expect(replies.filter((r) => r.body.error?.code === 'ROW_FULL')).toHaveLength(22);
  });

  it('never hands out more GA tickets than exist', async () => {
    const replies = await Promise.all(Array.from({ length: 120 }, (_, i) => hold(user(i), {}, 10)));
    const held = replies.filter((r) => r.status === 201).flatMap(seatIds);
    expect(held.length).toBeLessThanOrEqual(1000);
    expect(new Set(held).size).toBe(held.length);
    expect(await count("status='HELD'")).toBe(held.length);
  });

  it('holds every row of an order or none of it', async () => {
    const replies = await Promise.all(Array.from({ length: 20 }, (_, i) => hold(user(i), { A: 5, B: 5 })));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(5);
    expect(replies.every((r) => r.status === 201 || r.status === 409)).toBe(true);
    expect(await count("status='HELD'")).toBe(50);
  });

  it('sells each ticket at most once when 400 users buy and pay at the same time', async () => {
    const replies = await Promise.all(
      Array.from({ length: 400 }, async (_, i) => {
        // 400 buyers for the 200 VIP seats in rows A to E, plus a standing ticket each.
        const held = await hold(user(i), { ['ABCDE'[i % 5]]: 1 }, 1);
        return held.status === 201 ? pay(user(i), held.body.id) : held;
      }),
    );
    expect(replies.every((r) => [200, 409].includes(r.status))).toBe(true);
    const bought = replies.filter((r) => r.status === 200).flatMap(seatIds);
    expect(new Set(bought).size).toBe(bought.length);
    expect(await count("status='SOLD'")).toBe(bought.length);
    expect(await count("status='SOLD' AND tier='VIP'")).toBeLessThanOrEqual(200);
  }, 30_000);

  it('allows only one active order per user', async () => {
    const replies = await Promise.all([hold(user(1), { A: 1 }), hold(user(1), { B: 1 }), hold(user(1), { C: 1 })]);
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await count("status='HELD'")).toBe(1);
  });
});
