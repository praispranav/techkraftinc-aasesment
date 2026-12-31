import type { Request, Response } from 'express';
import { requireUserId } from '../../middleware/auth.js';
import { idempotent } from '../../middleware/idempotency.js';
import { parse } from '../../middleware/validate.js';
import { holdOrderSchema, orderIdSchema, payOrderSchema } from './orders.schema.js';
import * as ordersService from './orders.service.js';

export async function listOrders(req: Request, res: Response) {
  const userId = requireUserId(req);
  res.json(await ordersService.getUserOrders(userId));
}

export async function createOrder(req: Request, res: Response) {
  const userId = requireUserId(req);
  const body = parse(holdOrderSchema, req.body ?? {});
  const request = {
    rows: [...body.rows].sort((a, b) => a.row.localeCompare(b.row)),
    together: body.together ?? true,
    gaQuantity: body.gaQuantity,
  };

  const reply = await idempotent(userId, req.get('Idempotency-Key'), { action: 'hold', ...request }, async (save) => ({
    status: 201,
    body: await ordersService.holdTickets(userId, request, save),
  }));
  res.status(reply.status).json(reply.body);
}

export async function retryTimedOutOrder(req: Request, res: Response) {
  const userId = requireUserId(req);
  const orderId = parse(orderIdSchema, req.params.id);

  const reply = await idempotent(userId, req.get('Idempotency-Key'), { action: 'retry', orderId }, async (save) => ({
    status: 201,
    body: await ordersService.retryOrder(userId, orderId, save),
  }));
  res.status(reply.status).json(reply.body);
}

export async function payForOrder(req: Request, res: Response) {
  const userId = requireUserId(req);
  const orderId = parse(orderIdSchema, req.params.id);
  const { outcome } = parse(payOrderSchema, req.body ?? {});

  const reply = await idempotent(
    userId,
    req.get('Idempotency-Key'),
    { action: 'pay', orderId, outcome },
    async (save) => ({
      status: 200,
      body: await ordersService.payOrder(userId, orderId, outcome, save),
    }),
  );
  res.status(reply.status).json(reply.body);
}

// Releasing is naturally idempotent, so it needs no key.
export async function deleteOrder(req: Request, res: Response) {
  const userId = requireUserId(req);
  const orderId = parse(orderIdSchema, req.params.id);
  res.json(await ordersService.releaseOrder(userId, orderId));
}
