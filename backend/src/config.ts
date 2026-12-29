export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/tickets',
  holdSeconds: Number(process.env.HOLD_SECONDS ?? 300),
  paymentDelayMs: Number(process.env.PAYMENT_DELAY_MS ?? 600),
  rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MIN ?? 120),
};

/** How many times one user may hold the same seat without buying it. */
export const MAX_HOLDS_PER_SEAT = 2;
export const MAX_TICKETS_PER_ORDER = 10;

export const EVENT = {
  name: 'SOLARIS: Live in the Round',
  startsAt: '2027-10-16T20:00:00-05:00',
  venue: 'The Sphere Rotunda, Chicago',
  currency: 'USD',
};
