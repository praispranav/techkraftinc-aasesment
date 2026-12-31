import type { RequestHandler } from 'express';
import { AppError } from '../shared/errors.js';

/** Fixed-window, per-process limiter. In production this belongs at the edge or in Redis. */
export function rateLimit(limit: number): RequestHandler {
  const hits = new Map<string, number>();
  setInterval(() => hits.clear(), 60_000).unref();

  return (req, _res, next) => {
    if (req.method === 'GET') return next();
    const count = (hits.get(req.ip!) ?? 0) + 1;
    hits.set(req.ip!, count);
    next(
      count > limit
        ? new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a minute.')
        : undefined,
    );
  };
}
