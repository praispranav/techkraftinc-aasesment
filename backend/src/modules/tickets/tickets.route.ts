import { Router } from 'express';
import * as ticketsController from './tickets.controller.js';

export const ticketsRouter = Router();

ticketsRouter.get('/tickets', ticketsController.listTickets);
