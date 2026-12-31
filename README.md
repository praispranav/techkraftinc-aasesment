# RoundStage: Concert Ticket Booking System

End-to-end concert ticket booking application built with **React + TypeScript** (frontend), **Node.js + TypeScript** (backend), and **PostgreSQL**.

---

## Quick Start (Single Command)

Requires [Docker](https://docs.docker.com/get-docker/) and Docker Compose:

```bash
docker compose up --build
```

This starts PostgreSQL (with automatic schema migration and ticket seeding), the Node.js API, and the Nginx-served React frontend at **http://localhost:3000** (use `WEB_PORT=3100 docker compose up --build` if port `3000` is in use).

### Useful Docker Commands

| Action | Command |
|---|---|
| Run the full test suite (uses an isolated `tickets_test` DB) | `docker compose run --rm --build test` |
| Reset the database (all tickets back to available) | `docker compose down -v` |
| Test fast hold expiry (30-second holds) | `HOLD_SECONDS=30 docker compose up --build` |
| Test the waiting room queue under load | `WAITING_ROOM_PER_SECOND=0.05 docker compose up --build` |

### Local Development Commands (Without Docker)

```bash
# Backend (requires local PostgreSQL via DATABASE_URL)
cd backend && npm ci && npm run dev        # Start API in watch mode (:4000)
cd backend && npm run typecheck            # TypeScript check
cd backend && npm run build                # Build dist/ and copy SQL migrations
cd backend && npm test                     # Run Vitest integration suite

# Frontend
cd frontend && npm ci && npm run dev       # Start Vite dev server
cd frontend && npm run build               # Typecheck + production bundle
```

---

## Requirements Coverage

| Requirement | Implementation |
|---|---|
| **Ticket Catalog & Tiers** | VIP ($100, 200 seats in rows A–E), Front Row ($50, 500 seats in rows F–L), General Admission ($10, 1,000 standing tickets) |
| **Availability & Booking** | Live seat/row availability view + API (`GET /api/tickets`), multi-tier booking (`POST /api/orders`) |
| **No Double-Booking** | PostgreSQL row-level locks, conditional `UPDATE`s, `FOR UPDATE SKIP LOCKED` for GA, partial unique index for 1 active order/user, and `Idempotency-Key` protection |
| **Global Users** | Single currency (`USD`), timezone-aware event timestamps (`America/Chicago` + local formatting), server-computed `expiresInSeconds` to eliminate client clock skew |
| **Simulated Payments & Mock Auth** | Mock mobile-number login (`X-User-Phone`, no OTP/password) and simulated payment (`success` / `fail` toggle) |
| **Scale & HA Design** | Architecture for 99.99% availability, ~1M DAU, ~50,000 concurrent peak users, and p95 < 500ms documented below and in [docs/architecture.md](docs/architecture.md) |

## Using it

1. Pick one or more rows and how many seats in each, and/or add standing tickets. An order can have up to 10 seats and 20 standing tickets.
   With two or more in a row, say whether they must be side by side or may be split within the row.
   Side by side means at most 5 in a row; the rest of a larger group sit together in the nearest row of
   the same tier.
   The system assigns the seats; individual seats cannot be chosen.
2. Log in with a mobile number. There is no code or password.
3. Pay (simulated), or press the demo button to see a failure and retry.
   A paid booking shows a QR ticket, which can be downloaded as an image.
   While 20% or more of a tier is free nothing is reserved: seats are assigned when you pay, and if they
   are gone by then you are not charged. Under 20%, your tickets are held for 5 minutes first.
4. Find your bookings under **My tickets**.

Inventory: 200 VIP (rows A to E), 500 Front Row (rows F to L), 1000 general admission.
The data is seeded only into an empty database: run `docker compose down -v` after changing it.

## Project layout

```
backend/src/    config/  db/ (pool, migrations)  middleware/  modules/{auth,health,tickets,orders}/  shared/
backend/test/   double-booking, holds, no-hold, seating, retry, idempotency, waiting-room
frontend/src/   api/  lib/  components/  features/{auth,booking,checkout,tickets}/
docs/           architecture diagrams, review (PDF)
```

## Architecture

```mermaid
flowchart LR
  B["Browser<br/>React + TypeScript"]
  subgraph compose["docker compose"]
    W["web: nginx :3000<br/>static files, /api proxy"]
    subgraph api["api: Node.js + TypeScript"]
      M["middleware<br/>rate limit, login header,<br/>validation, idempotency,<br/>waiting room"]
      S["modules<br/>auth, tickets, orders, health"]
      M --> S
    end
    D[("db: PostgreSQL<br/>one row per ticket")]
  end
  B -->|"HTTP, seat map polled every 3 s"| W
  W --> M
  S -->|"SQL transactions"| D
```

Database and the scaled design: [docs/architecture.md](docs/architecture.md).

## API

The user is identified by `X-User-Phone` (for example `+9779800000001`).

| Method and path | Purpose |
|---|---|
| `POST /api/login` `{phone}` | Validate a mobile number |
| `GET /api/tickets` | Availability per tier and per seat |
| `GET /api/orders` | Your active hold and confirmed bookings |
| `POST /api/orders` `{rows: [{row, quantity}], together, gaQuantity}` | Hold tickets, all or nothing. Needs `Idempotency-Key` |
| `POST /api/orders/:id/pay` `{outcome}` | Pay: `success` or `fail`. Needs `Idempotency-Key` |
| `POST /api/orders/:id/retry` | After a timeout: the same seats again, or others in the same rows. Needs `Idempotency-Key` |
| `DELETE /api/orders/:id` | Release a hold |

## Cases and how they are handled

"Held" means under 20% of a tier was free when checkout opened. Otherwise seats are only proposed.

### Choosing

| Case | What happens |
|---|---|
| Buyer taps a row | 1 seat is added. Tap again or press ✕ to remove it. Several rows can be chosen |
| Row has no free seats | The row cannot be chosen |
| More than 10 seats | Refused, on screen and by the API |
| More than 20 standing tickets | Refused, on screen and by the API |
| Two or more seats in a row | The buyer must say: side by side, or split within the row |
| Side by side, but the row has no block that big | The nearest row of the same tier that has one is suggested, with a button to switch. If none has, the buyer is asked to split or choose fewer |
| Side by side, more than 5 | 5 in the chosen row, the rest together in the nearest row of the same tier |
| Seats sell while the buyer is choosing | The map refreshes every 3 seconds and lowers the selection, with a message |
| Not logged in | Mobile number is asked at **Continue to pay**, then checkout opens |

### Checkout

| Case | What happens |
|---|---|
| 20% or more free | Seats are proposed, not reserved. Checkout stays open 30 minutes |
| Under 20% free | Seats are held for 5 minutes, with a countdown |
| Two buyers want the same seat | A row lock and a conditional update give it to one of them only |
| Proposed seat is bought before payment | Not charged. New seats are shown for the buyer to confirm |
| Row can no longer supply the seats at payment | Not charged. The nearest row of the same tier with room is offered, for the buyer to confirm |
| ... and no row of that tier has room | Not charged. Checkout closes with the reason |
| Unreserved checkout is open longer than 30 minutes | Told the checkout closed (no hold is mentioned) and offered the same seats again |
| Held or proposed checkout times out | Not charged. **Get the same seats again** is offered |
| ... and nobody else has those seats | The same seats come back, even beyond the two-holds limit |
| ... and someone else has taken or been shown them | Other seats in the same rows, with a message saying so |
| ... and the rows are now full | The nearest row of the same tier with room. If none, refused with the reason |
| Same seat held twice without buying (under 20%) | Other seats are given, or another row is asked for. The exception is the retry above |
| Payment fails | Not charged. The buyer can pay again. A hold's timer keeps running |
| Double click, or retry after a lost connection | The same `Idempotency-Key` returns the same result, so one charge |
| Second payment while one is running | Refused |
| Hold runs out during payment | Nothing is sold |
| Buyer cancels or releases | Seats are free at once |
| Released in another tab, then pays | Told the tickets were released, not charged |
| Second checkout for the same number | Refused until the first is paid, cancelled or times out |
| Page reloaded during checkout | The open checkout comes back. After it has timed out it does not, and the buyer chooses again |

### Load and availability

| Case | What happens |
|---|---|
| New checkouts arrive too fast | Waiting room: the buyer sees their place and continues automatically |
| One address sends too many requests | Refused for a short while |
| Server unreachable | A message is shown; writes are safe to retry |

### Accepted limits

- A buyer can keep renewing a hold by retrying while nobody else takes the seats. Under 20% free,
  held seats look unavailable to others, so their interest is not visible. A cap on renewals would fix it.
- A checkout cannot be edited: cancel and choose again.
- No cancellation or refund after payment, no real login or payment, and the QR code is not scanned by anything.

## How double-booking is prevented

The code is in [`backend/src/modules/orders`](backend/src/modules/orders) and
[`tickets.repo.ts`](backend/src/modules/tickets/tickets.repo.ts).

- **One row per physical ticket**, so a ticket can point at only one order.
- **Claiming is one conditional `UPDATE`** (`... WHERE id = $2 AND (status = 'AVAILABLE' OR hold expired)`).
  Postgres locks the row. A competing update waits, re-checks the condition against the committed row
  and matches nothing. There is no gap between reading and writing.
- **Multi-ticket orders are one transaction.** If any row cannot supply its seats, nothing is held.
- **Seats are assigned under a row lock** (`SELECT ... FOR UPDATE` on the row's free seats, rows taken in
  alphabetical order), so two buyers cannot choose the same ones. A group takes the start of the smallest
  free block that fits, which keeps larger blocks for later groups.
- **General admission** uses `FOR UPDATE SKIP LOCKED`, so buyers take different rows without queueing.
- **Payment holds no lock.** The order moves to `PAYING` (only one payment at a time), the simulated
  payment runs, then one transaction assigns the seats (if nothing was held) and marks every ticket `SOLD`,
  or none of them.
- **Retries are safe.** The `Idempotency-Key` is inserted under a unique constraint before any work.
  A repeat gets the stored reply; a repeat while the first is running is told to wait.
- **One active order per user** is enforced by a partial unique index, not by application code.

The tests cover 50 buyers on one seat, 400 users buying at once, overlapping multi-row orders, seating together or split,
double-clicked payments, and a hold that expires during payment.

## Design discussions

How each booking rule was reached, including the ideas that were dropped.

| Topic | Options discussed | Outcome and reason |
|---|---|---|
| Seat map | The brief asks for none. A flat ticket list, or a fan of seats around a stage | Fan map, so buyers can see where they will be |
| What the buyer picks | Individual seats, or only a row | **Row only.** The system assigns seats, so buyers do not fight over single seats |
| Sitting together | Assume side by side, or ask | **Ask.** Side by side, or split within the row |
| Large groups | Refuse more than 5 together, or seat the rest elsewhere | 5 side by side, **the rest in the nearest row** |
| Row too broken up | Refuse, or suggest | **Suggest** the nearest row with a block big enough, before checkout |
| When to hold tickets | Always for 5 minutes; a shorter hold when stock is low; or only when stock is low | **Only under 20% left in a tier.** Seats are not blocked while there are plenty. The cost: a row can fill during payment |
| Showing seats without a hold | Show none until payment, or propose some | **Propose**, starting different buyers in different blocks. Never charge for seats that differ from those shown |
| Row fills before payment | Close the checkout, or offer another row | **Offer the nearest row**; the buyer confirms before being charged |
| Failed payment | Release the seats, or keep them | **Keep them** for a retry, without extending the timer |
| Re-holding the same seat | No limit; always limited; or limited when stock is low | Twice, **only when stock is low**. A 30-minute reset and a warning were discussed and not built |
| After a timeout | Start over, or offer the same seats | **Offer the same seats** if nobody else has them, waiving the two-holds limit |
| Editing a hold | Swap seats in one transaction, keeping the old ones if it fails | **Not built.** Cancel and choose again |
| Partly filled orders, shorter holds after a failed payment | Tried in an early draft | **Removed.** Orders are all or nothing and the timer is predictable |
| Ticket proof | One code per order, or per ticket | **One QR per ticket**, so a group can arrive separately |
| Traffic spikes | Waiting room, captcha, or neither | Small waiting room built, switching on by itself. Captcha described only |
| Availability updates | Poll, or push changes | **Poll every 3 seconds** for now. Push or caching is the scaling step |
| Login, payment, cancellation | Real or simulated | Mobile number only, simulated payment with a button to fail it, no cancellation: this is a demo |

Still open: a buyer can renew a hold repeatedly if quick each time, and groups tend to be placed at the
end of a row rather than in the middle.

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| Postgres row locks, no Redis lock | One source of truth, correct across API instances | All writes go to one primary |
| Above 20% free, seats are proposed, not held; if one goes before payment the buyer is not charged and confirms new ones | Seats stay free for others until paid | In a spike, some buyers confirm more than once |
| Hold only when a tier is under 20% free | Seats are not blocked while there are plenty | With no hold, a row can fill up during payment; the buyer is not charged |
| Expiry checked inside queries | No background job to fail or lag | Lapsed rows keep status `HELD` until reused |
| A failed payment keeps the hold | The buyer can retry without losing seats; the timer is not extended | Seats stay blocked a little longer |
| Once a tier is under 20% free, a user can hold one of its seats only twice without buying | Stops one user re-holding scarce seats forever | A legitimate third attempt is refused; no limit before that |
| 3 second polling | Simple and works with any number of instances | Up to 3 seconds stale; the server still rejects conflicts |
| Mobile number with no OTP | The brief needs no auth | Anyone can use any number, so per-user limits are easy to bypass |
| Rate limit in process memory (per IP) | No extra infrastructure | Per instance only, and shared networks share a limit |

Not built: real payments, OTP and sessions, a waiting room at the edge, a captcha, push updates, schema migration tooling,
and cleanup of old idempotency keys.

## Scale and availability (design only, not built)

Targets: about 1M daily users, 50,000 concurrent at peak, booking p95 under 500 ms, 99.99% availability
(about 52 minutes of downtime a year). None of these has been load tested.

```mermaid
flowchart TB
  U["Buyers worldwide"] --> E["CDN, firewall, waiting room"]
  E --> L["Load balancer<br/>(yellow box: primary region)"]
  subgraph r1[" "]
    L --> A1["API, zone A"]
    L --> A2["API, zone B"]
    L --> A3["API, zone C"]
    A1 & A2 & A3 --> C[("Redis<br/>availability cache only")]
    A1 & A2 & A3 --> P["PgBouncer"]
    P --> DB[("Postgres primary")]
    DB -->|"synchronous"| SB[("Standby, another zone")]
  end
  DB -->|"asynchronous"| RR[("Replica, second region<br/>disaster recovery")]
```

**Handling 50,000 concurrent users**
- Most traffic is reading availability: at a 3 second poll that is about 17,000 requests a second.
  Serve it from Redis or the CDN with a 1 second lifetime, or push changes over SSE, so it never
  reaches the primary.
- **Waiting room, switched on automatically.** Built here in a small form: up to
  `WAITING_ROOM_PER_SECOND` new checkouts a second (default 25) go straight through; beyond that, buyers
  are queued first come, first served, and it switches off when the queue empties. This queue is per API
  instance. In production it moves to the edge (a CDN waiting room) or Redis, triggered by request rate,
  p95 latency and database lock waits. Set `WAITING_ROOM_PER_SECOND=0.05` to see it.
- **Captcha (design only).** Shown when the waiting room is on, before a place in the queue is given, so
  bots cannot fill it. It limits bots, not traffic, and needs an outside service.
- There are only 1,700 tickets, so most of a rush should be told "sold out" from cache.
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

---

## Development Attribution

- **Manual (~50%):** System architecture, database design, concurrency modeling, and documentation.
- **Claude (~40%):** Implementation assistance and code review.
- **Gemini (~10%):** Implementation assistance and code review.
