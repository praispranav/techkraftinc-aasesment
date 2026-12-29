# RoundStage: concert ticket booking

Book VIP ($100), Front Row ($50) and general admission ($10) tickets for one concert.
React + TypeScript frontend, Node.js + TypeScript API, PostgreSQL.

## Run it

You need Docker.

```bash
docker compose up --build
```

Open http://localhost:3000 (use `WEB_PORT=3100 docker compose up` if the port is taken).

Run the tests, which use a separate `tickets_test` database:

```bash
docker compose run --rm --build test
```

Start again with every ticket unsold:

```bash
docker compose down -v
```

`HOLD_SECONDS=30 docker compose up` makes holds expire quickly, to try that path.

## Using it

1. Pick seats on the map and/or add standing tickets (up to 10 per order).
2. Log in with a mobile number. There is no code or password.
3. Your tickets are held for 5 minutes. Pay (simulated), or tick the demo box to see a failure and retry.
4. Find your bookings under **My tickets**.

Inventory: 30 VIP (rows A, B), 70 Front Row (rows C, D), 200 general admission.

## API

The user is identified by `X-User-Phone` (for example `+9779800000001`).

| Method and path | Purpose |
|---|---|
| `POST /api/login` `{phone}` | Validate a mobile number |
| `GET /api/tickets` | Availability per tier and per seat |
| `GET /api/orders` | Your active hold and confirmed bookings |
| `POST /api/orders` `{seatIds, gaQuantity}` | Hold tickets, all or nothing. Needs `Idempotency-Key` |
| `POST /api/orders/:id/pay` `{outcome}` | Pay: `success` or `fail`. Needs `Idempotency-Key` |
| `DELETE /api/orders/:id` | Release a hold |

## How double-booking is prevented

The code is in [`backend/src/booking.ts`](backend/src/booking.ts).

- **One row per physical ticket**, so a ticket can point at only one order.
- **Claiming is one conditional `UPDATE`** (`... WHERE id = $2 AND (status = 'AVAILABLE' OR hold expired)`).
  Postgres locks the row. A competing update waits, re-checks the condition against the committed row
  and matches nothing. There is no gap between reading and writing.
- **Multi-ticket orders are one transaction.** If any ticket is gone, none are held. Seats are locked
  in ascending id order to avoid deadlocks, and a deadlock is retried.
- **General admission** uses `FOR UPDATE SKIP LOCKED`, so buyers take different rows without queueing.
- **Payment holds no lock.** The order moves `HOLDING → PAYING` (only one payment at a time), the
  simulated payment runs, then one transaction marks tickets `SOLD` only if *every* one is still held
  by this order and unexpired. Otherwise nothing is sold.
- **Retries are safe.** The `Idempotency-Key` is inserted under a unique constraint before any work.
  A repeat gets the stored reply; a repeat while the first is running is told to wait.
- **One active order per user** is enforced by a partial unique index, not by application code.

The tests cover 50 buyers on one seat, 400 users buying at once, overlapping multi-seat orders,
double-clicked payments, and a hold that expires during payment.

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| Postgres row locks, no Redis lock | One source of truth, correct across API instances | All writes go to one primary |
| Hold, then pay, then confirm | No transaction stays open during payment | Held seats look unavailable for up to 5 minutes |
| Expiry checked inside queries | No background job to fail or lag | Lapsed rows keep status `HELD` until reused |
| A failed payment keeps the hold | The buyer can retry without losing seats; the timer is not extended | Seats stay blocked a little longer |
| One seat can be held twice per user without buying | Stops one user re-holding a seat forever | A legitimate third attempt is refused |
| 3 second polling | Simple and works with any number of instances | Up to 3 seconds stale; the server still rejects conflicts |
| Mobile number with no OTP | The brief needs no auth | Anyone can use any number, so per-user limits are easy to bypass |
| Rate limit in process memory (per IP) | No extra infrastructure | Per instance only, and shared networks share a limit |

Not built: real payments, OTP and sessions, a waiting room, push updates, schema migration tooling,
and cleanup of old idempotency keys.

## Scale and availability (design only, not built)

Targets: about 1M daily users, 50,000 concurrent at peak, booking p95 under 500 ms, 99.99% availability
(about 52 minutes of downtime a year). None of these has been load tested.

```
CDN + firewall + waiting room → load balancer → stateless API in 3 zones ─┬→ Redis (availability cache)
                                                                          └→ PgBouncer → Postgres primary
                                                        synchronous standby ┘   └ async replica, second region
```

**Handling 50,000 concurrent users**
- Most traffic is reading availability: at a 3 second poll that is about 17,000 requests a second.
  Serve it from Redis or the CDN with a 1 second lifetime, or push changes over SSE, so it never
  reaches the primary.
- A waiting room admits buyers at a rate the database can absorb. There are only 300 tickets, so
  most of a rush should be told "sold out" from cache.
- The API keeps no state, so add instances. PgBouncer keeps database connections bounded.
  Move the rate limiter to the edge or Redis.

**Booking p95 under 500 ms**
- A hold is a short transaction of indexed single-row updates with no external calls.
- Losers of a race fail quickly, and `SKIP LOCKED` keeps standing buyers from queueing on each other.
- Statement and connection timeouts fail fast. Keep users near the API, and static files on the CDN.
- Measure it: load test the hold endpoint and alert on p95 and lock wait time.

**99.99% availability**
- At least two API instances in each of 3 zones, with health checks and rolling deploys.
- A synchronous standby with automatic failover; during failover, refuse bookings rather than risk
  selling a seat twice. Redis is only a cache and never decides who owns a ticket.
- The second region has an async replica for disaster recovery. Writes stay in one region, so distant
  users pay some latency in exchange for one authority on each ticket.
- Idempotency keys let clients retry safely through a failover.
