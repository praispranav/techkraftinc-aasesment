import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { config, count, hold, user, useTestServer } from './helpers.js';

useTestServer();

describe('waiting room', () => {
  it('switches on when buyers arrive too fast, then admits them in turn', async () => {
    config.waitingRoomPerSecond = 1; // two at once, then one a second
    expect((await hold(user(1), { A: 1 })).status).toBe(201);
    expect((await hold(user(2), { A: 1 })).status).toBe(201);

    const third = await hold(user(3), { A: 1 });
    expect(third.status).toBe(503);
    expect(third.body.error).toMatchObject({ code: 'WAITING_ROOM', position: 1 });
    expect((await hold(user(4), { A: 1 })).body.error.position).toBe(2);
    expect(await count("status='HELD'")).toBe(2);

    await sleep(1100);
    expect((await hold(user(4), { A: 1 })).status).toBe(503); // not before the third
    expect((await hold(user(3), { A: 1 })).status).toBe(201);
  });
});
