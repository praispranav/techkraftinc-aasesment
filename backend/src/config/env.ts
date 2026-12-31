import { z } from 'zod';

const number = (fallback: number) => z.coerce.number().int().nonnegative().default(fallback);

// Fail at start-up on a bad value, rather than running with NaN.
const env = z
  .object({
    PORT: number(4000),
    DATABASE_URL: z.string().default('postgres://postgres:postgres@localhost:5432/tickets'),
    HOLD_SECONDS: number(300),
    PAYMENT_DELAY_MS: number(600),
    RATE_LIMIT_PER_MIN: number(120),
    WAITING_ROOM_PER_SECOND: z.coerce.number().positive().default(25),
  })
  .parse(process.env);

export const config = {
  port: env.PORT,
  databaseUrl: env.DATABASE_URL,
  holdSeconds: env.HOLD_SECONDS,
  paymentDelayMs: env.PAYMENT_DELAY_MS,
  rateLimitPerMinute: env.RATE_LIMIT_PER_MIN,
  /** New checkouts admitted per second before buyers are queued. Tests change it. */
  waitingRoomPerSecond: env.WAITING_ROOM_PER_SECOND,
  /** Tickets are only held once less than this share of a tier is free. Tests change it. */
  scarceBelow: 0.2,
  /** How long an unpaid checkout that reserves nothing stays open. */
  openCheckoutSeconds: 1800,
};
