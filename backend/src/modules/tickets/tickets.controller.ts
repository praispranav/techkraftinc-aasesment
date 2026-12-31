import type { Request, Response } from 'express';
import { getOptionalUserId } from '../../middleware/auth.js';
import * as ticketsService from './tickets.service.js';

export async function listTickets(req: Request, res: Response) {
  const userId = getOptionalUserId(req);
  res.set('Cache-Control', 'no-store');
  res.json(await ticketsService.getCatalogAvailability(userId));
}
