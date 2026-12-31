import { Router } from 'express';
import { waitingRoom } from '../../middleware/waiting-room.js';
import * as ordersController from './orders.controller.js';

export const ordersRouter = Router();

ordersRouter.get('/orders', ordersController.listOrders);
ordersRouter.post('/orders', waitingRoom(), ordersController.createOrder);
ordersRouter.post('/orders/:id/retry', waitingRoom(), ordersController.retryTimedOutOrder);
ordersRouter.post('/orders/:id/pay', ordersController.payForOrder);
ordersRouter.delete('/orders/:id', ordersController.deleteOrder);
