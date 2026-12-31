import { describe, expect, it } from 'vitest';
import { call, config, hold, lapse, pay, pool, seatIds, useTestServer, user } from './helpers.js';

useTestServer();

const retry = (phone: string, id: string) => call('POST', `/orders/${id}/retry`, phone, {});

describe('booking again after a timeout', () => {
  it('gives the same seats back while nobody else has them, even past the two-holds limit', async () => {
    let order = await hold(user(1), { A: 3 }, 2);
    const seats = seatIds(order).filter((id) => id <= 700);
    for (let i = 0; i < 3; i++) {
      await lapse();
      order = await retry(user(1), order.body.id);
      expect(order.status).toBe(201);
      expect(order.body.sameSeats).toBe(true);
      expect(seatIds(order).filter((id) => id <= 700)).toEqual(seats);
    }
    expect(seatIds(order)).toHaveLength(5);
    expect((await pay(user(1), order.body.id)).status).toBe(200);
  });

  it('gives other seats in the same row when someone else has taken them', async () => {
    const first = await hold(user(1), { A: 3 });
    await lapse();
    const other = await hold(user(2), { A: 3 });
    const again = await retry(user(1), first.body.id);
    expect(again.body.sameSeats).toBe(false);
    expect(again.body.items).toHaveLength(3);
    expect(seatIds(again).some((id) => seatIds(other).includes(id))).toBe(false);
  });

  it('does not offer seats that are in someone else\'s unpaid checkout', async () => {
    config.scarceBelow = 0;
    const first = await hold(user(1), { A: 3 });
    await lapse();
    const other = await hold(user(2), { A: 3 });
    await pool.query("UPDATE orders SET request = (SELECT request FROM orders WHERE id=$1) WHERE id=$2", [
      first.body.id,
      other.body.id,
    ]);
    expect((await retry(user(1), first.body.id)).body.sameSeats).toBe(false);
  });

  it('is refused while the checkout is still open', async () => {
    const order = await hold(user(1), { A: 1 });
    expect((await retry(user(1), order.body.id)).body.error.code).toBe('NOT_EXPIRED');
  });
});
