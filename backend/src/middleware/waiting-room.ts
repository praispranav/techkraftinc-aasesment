import type { RequestHandler } from 'express';
import { config } from '../config/env.js';
import { AppError } from '../shared/errors.js';

const ABANDONED_AFTER_MS = 10_000;

/**
 * Lets new checkouts in at a steady rate. It does nothing until they arrive faster than that,
 * then queues the rest first come, first served, and switches off again once the queue is empty.
 *
 * The queue lives in this process, which is right for one instance. With several, it belongs at
 * the edge (CDN waiting room) or in Redis.
 */
export function waitingRoom(): RequestHandler {
  const queue = new Map<string, number>(); // user -> last time they asked, in arrival order
  let tokens = Infinity;
  let last = Date.now();
  let active = false;

  return (req, _res, next) => {
    const rate = config.waitingRoomPerSecond;
    const now = Date.now();
    tokens = Math.min(Math.max(1, Math.ceil(rate * 2)), tokens + ((now - last) / 1000) * rate);
    last = now;
    for (const [user, seen] of queue) if (now - seen > ABANDONED_AFTER_MS) queue.delete(user);

    const user = req.get('X-User-Phone') ?? req.ip!;
    const waiting = queue.has(user);
    const position = waiting ? [...queue.keys()].indexOf(user) : queue.size;

    if (position < Math.floor(tokens)) {
      queue.delete(user);
      tokens -= 1;
      if (active && queue.size === 0) console.log('Waiting room off');
      active = queue.size > 0;
      return next();
    }
    queue.set(user, now);
    if (!active) console.log('Waiting room on');
    active = true;
    next(
      new AppError(503, 'WAITING_ROOM', 'Many people are booking right now. You are in the queue.', {
        position: position + 1,
      }),
    );
  };
}
