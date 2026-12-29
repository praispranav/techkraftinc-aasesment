import express, { type ErrorRequestHandler, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import * as booking from './booking.js';
import { config, EVENT, MAX_TICKETS_PER_ORDER } from './config.js';
import { pool } from './db.js';
import { AppError } from './errors.js';
import { idempotent } from './idempotency.js';

// Mock login: the mobile number is the user id. There is deliberately no OTP or session.
const phoneSchema = z.string().regex(/^\+[1-9]\d{7,14}$/);

const userId = (req: Request): string => {
  const phone = phoneSchema.safeParse(req.get('X-User-Phone'));
  if (!phone.success) throw new AppError(401, 'LOGIN_REQUIRED', 'Please log in with your mobile number.');
  return phone.data;
};

const holdSchema = z
  .object({
    seatIds: z.array(z.number().int().positive()).max(MAX_TICKETS_PER_ORDER).default([]),
    gaQuantity: z.number().int().min(0).max(MAX_TICKETS_PER_ORDER).default(0),
  })
  .refine((b) => new Set(b.seatIds).size === b.seatIds.length, 'Each seat can only be listed once.')
  .refine((b) => b.seatIds.length + b.gaQuantity >= 1, 'Choose at least one ticket.')
  .refine((b) => b.seatIds.length + b.gaQuantity <= MAX_TICKETS_PER_ORDER, `You can buy up to ${MAX_TICKETS_PER_ORDER} tickets per order.`);

const paySchema = z.object({ outcome: z.enum(['success', 'fail']).default('success') });
const orderIdSchema = z.uuid();

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AppError(400, 'INVALID_REQUEST', result.error.issues[0].message);
  return result.data;
}

/** Fixed-window, per-process limiter. In production this belongs at the edge or in Redis. */
function rateLimit(limit: number): RequestHandler {
  const hits = new Map<string, number>();
  setInterval(() => hits.clear(), 60_000).unref();
  return (req, _res, next) => {
    if (req.method === 'GET') return next();
    const count = (hits.get(req.ip!) ?? 0) + 1;
    hits.set(req.ip!, count);
    next(count > limit ? new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a minute.') : undefined);
  };
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // one reverse proxy (nginx) in front of us
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  });

  app.use('/api', rateLimit(config.rateLimitPerMinute));

  app.post('/api/login', (req, res) => {
    const { phone } = parse(z.object({ phone: phoneSchema }), req.body);
    res.json({ phone });
  });

  app.get('/api/tickets', async (req, res) => {
    const phone = phoneSchema.safeParse(req.get('X-User-Phone'));
    res.set('Cache-Control', 'no-store');
    res.json({ event: EVENT, maxPerOrder: MAX_TICKETS_PER_ORDER, ...(await booking.availability(phone.data ?? null)) });
  });

  app.get('/api/orders', async (req, res) => {
    const user = userId(req);
    res.json({ active: await booking.activeOrder(user), confirmed: await booking.confirmedOrders(user) });
  });

  app.post('/api/orders', async (req, res) => {
    const user = userId(req);
    const body = parse(holdSchema, req.body ?? {});
    const request = { action: 'hold', seatIds: [...body.seatIds].sort((a, b) => a - b), gaQuantity: body.gaQuantity };
    const reply = await idempotent(user, req.get('Idempotency-Key'), request, async (save) => ({
      status: 201,
      body: await booking.holdTickets(user, body.seatIds, body.gaQuantity, save),
    }));
    res.status(reply.status).json(reply.body);
  });

  app.post('/api/orders/:id/pay', async (req, res) => {
    const user = userId(req);
    const orderId = parse(orderIdSchema, req.params.id);
    const { outcome } = parse(paySchema, req.body ?? {});
    const reply = await idempotent(user, req.get('Idempotency-Key'), { action: 'pay', orderId, outcome }, async (save) => ({
      status: 200,
      body: await booking.payOrder(user, orderId, outcome, save),
    }));
    res.status(reply.status).json(reply.body);
  });

  // Releasing is naturally idempotent, so it needs no key.
  app.delete('/api/orders/:id', async (req, res) => {
    res.json(await booking.releaseOrder(userId(req), parse(orderIdSchema, req.params.id)));
  });

  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof AppError) return void res.status(error.status).json(error.toBody());
    if (error?.type === 'entity.parse.failed') {
      return void res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'The request body is not valid JSON.' } });
    }
    console.error(error);
    res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong on our side. Please try again.' } });
  };
  app.use(onError);
  return app;
}
