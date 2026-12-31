import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { call, count, hold, pool, user, useTestServer } from './helpers.js';

useTestServer();

/** Marks every other seat in row A as sold, so no two free seats are neighbours. */
const sellEveryOtherSeatInRowA = async () => {
  const sold = randomUUID();
  await pool.query("INSERT INTO orders (id, user_id, status, total_cents, expires_at) VALUES ($1,'x','CONFIRMED',0,now())", [sold]);
  await pool.query("UPDATE tickets SET status='SOLD', order_id=$1 WHERE row_label='A' AND seat_number % 2 = 0", [sold]);
};
const numbers = (reply: { body: any }) =>
  reply.body.items.map((i: any) => Number(i.label.split(' ').at(-1).slice(1))).sort((a: number, b: number) => a - b);

describe('seat assignment', () => {
  it('seats a group side by side', async () => {
    const [first, ...rest] = numbers(await hold(user(1), { A: 4 }));
    expect(rest).toEqual([first + 1, first + 2, first + 3]);
  });

  it('refuses a group that must sit together when no block is free', async () => {
    await sellEveryOtherSeatInRowA();
    const reply = await hold(user(1), { A: 3 });
    expect(reply.body.error).toMatchObject({ code: 'NOT_TOGETHER', largestGroup: 1 });
    expect(await count("status='HELD'")).toBe(0);
  });

  it('splits the group when the buyer allows it', async () => {
    await sellEveryOtherSeatInRowA();
    const reply = await hold(user(1), { A: 3 }, 0, undefined, false);
    expect(reply.status).toBe(201);
    expect(numbers(reply)).toHaveLength(3);
  });

  it('says how many are left when a row cannot fit the group at all', async () => {
    await sellEveryOtherSeatInRowA();
    await hold(user(1), { A: 10 }, 0, undefined, false);
    const reply = await hold(user(2), { A: 5 }, 0, undefined, false);
    expect(reply.body.error).toMatchObject({ code: 'ROW_FULL', available: 4 });
  });

  it('seats 5 side by side in the chosen row and the rest together in the nearest row', async () => {
    const reply = await hold(user(1), { B: 8 });
    expect(reply.status).toBe(201);
    const byRow: Record<string, number[]> = {};
    for (const { label } of reply.body.items) {
      const seat = label.split(' ').at(-1);
      (byRow[seat[0]] ??= []).push(Number(seat.slice(1)));
    }
    expect(Object.keys(byRow).sort()).toEqual(['A', 'B']);
    expect([byRow.B.length, byRow.A.length]).toEqual([5, 3]);
    for (const seats of Object.values(byRow)) expect(Math.max(...seats) - Math.min(...seats)).toBe(seats.length - 1);
  });

  it('does not accept seat numbers, unknown rows or an unanswered seating question', async () => {
    const post = (body: unknown) => call('POST', '/orders', user(1), body);
    expect((await post({ seatIds: [1] })).status).toBe(400);
    expect((await post({ rows: [{ row: 'Z', quantity: 1 }] })).body.error.code).toBe('UNKNOWN_ROW');
    expect((await post({ rows: [{ row: 'A', quantity: 2 }] })).status).toBe(400);
  });
});

describe('order limits', () => {
  it('limits seats to 10 and standing tickets to 20, separately', async () => {
    const big = await hold(user(1), { A: 10 }, 20);
    expect(big.status).toBe(201);
    expect(big.body.items).toHaveLength(30);
    expect((await hold(user(2), { A: 6, B: 5 })).status).toBe(400);
    expect((await hold(user(3), {}, 21)).status).toBe(400);
  });
});
