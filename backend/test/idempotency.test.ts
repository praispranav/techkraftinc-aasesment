import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { count, hold, pay, user, useTestServer } from './helpers.js';

useTestServer();

describe('idempotency', () => {
  it('replays the first reply instead of booking twice', async () => {
    const key = randomUUID();
    const first = await hold(user(1), {}, 2, key);
    const second = await hold(user(1), {}, 2, key);
    expect(second).toEqual(first);
    expect(await count("status='HELD'")).toBe(2);
  });

  it('charges once for a double-clicked payment', async () => {
    const { body: order } = await hold(user(1), { A: 1 });
    const key = randomUUID();
    const replies = await Promise.all([pay(user(1), order.id, 'success', key), pay(user(1), order.id, 'success', key)]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await pay(user(1), order.id, 'success', key)).body.status).toBe('CONFIRMED');
  });

  it('rejects a key reused for a different request', async () => {
    const key = randomUUID();
    await hold(user(1), { A: 1 }, 0, key);
    expect((await hold(user(1), { B: 1 }, 0, key)).status).toBe(422);
  });
});
