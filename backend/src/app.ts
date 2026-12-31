import express from 'express';
import { config } from './config/env.js';
import { errorHandler } from './middleware/error-handler.js';
import { rateLimit } from './middleware/rate-limit.js';
import { authRouter } from './modules/auth/auth.route.js';
import { healthRouter } from './modules/health/health.route.js';
import { ordersRouter } from './modules/orders/orders.route.js';
import { ticketsRouter } from './modules/tickets/tickets.route.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // one reverse proxy (nginx) in front of us
  app.use(express.json({ limit: '10kb' }));

  app.use('/api', healthRouter);
  app.use('/api', rateLimit(config.rateLimitPerMinute));

  app.use('/api', authRouter);
  app.use('/api', ticketsRouter);
  app.use('/api', ordersRouter);

  app.use(errorHandler);
  return app;
}
