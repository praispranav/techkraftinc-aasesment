export const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
  id              uuid PRIMARY KEY,
  user_id         text NOT NULL,
  status          text NOT NULL CHECK (status IN ('HOLDING','PAYING','CONFIRMED','RELEASED','EXPIRED')),
  total_cents     integer NOT NULL,
  expires_at      timestamptz NOT NULL,
  payment_attempt uuid,
  paying_since    timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  confirmed_at    timestamptz
);
-- The database itself guarantees one active order per user, even across API instances.
CREATE UNIQUE INDEX IF NOT EXISTS one_active_order_per_user
  ON orders (user_id) WHERE status IN ('HOLDING','PAYING');

-- One row per physical ticket. A ticket can only ever point at one order, which is
-- the core reason it cannot be sold twice.
CREATE TABLE IF NOT EXISTS tickets (
  id              integer PRIMARY KEY,
  tier            text NOT NULL CHECK (tier IN ('VIP','FRONT_ROW','GA')),
  row_label       text,
  seat_number     integer NOT NULL,
  label           text NOT NULL UNIQUE,
  price_cents     integer NOT NULL,
  status          text NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','HELD','SOLD')),
  order_id        uuid REFERENCES orders(id),
  hold_expires_at timestamptz,
  CHECK (status = 'AVAILABLE' OR order_id IS NOT NULL),
  CHECK (status <> 'HELD' OR hold_expires_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS tickets_order ON tickets (order_id);
CREATE INDEX IF NOT EXISTS tickets_tier_status ON tickets (tier, status);

-- What an order contained, kept after a hold lapses and the seat moves on.
CREATE TABLE IF NOT EXISTS order_items (
  order_id  uuid NOT NULL REFERENCES orders(id),
  ticket_id integer NOT NULL REFERENCES tickets(id),
  PRIMARY KEY (order_id, ticket_id)
);

CREATE TABLE IF NOT EXISTS hold_attempts (
  user_id   text NOT NULL,
  ticket_id integer NOT NULL REFERENCES tickets(id),
  attempts  integer NOT NULL,
  PRIMARY KEY (user_id, ticket_id)
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id         text NOT NULL,
  key             text NOT NULL,
  request_hash    text NOT NULL,
  response_status integer,
  response_body   jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
`;

// VIP rows A (12) and B (18), Front Row rows C (30) and D (40), then 200 GA tickets.
export const SEED = `
INSERT INTO tickets (id, tier, row_label, seat_number, label, price_cents)
SELECT row_number() OVER (ORDER BY r.ord, n), r.tier, r.row_label, n,
       r.prefix || ' ' || r.row_label || n, r.price
FROM (VALUES (1,'VIP','VIP','A',12,10000), (2,'VIP','VIP','B',18,10000),
             (3,'FRONT_ROW','Front Row','C',30,5000), (4,'FRONT_ROW','Front Row','D',40,5000))
     AS r(ord, tier, prefix, row_label, seats, price),
     generate_series(1, r.seats) AS n;

INSERT INTO tickets (id, tier, row_label, seat_number, label, price_cents)
SELECT 100 + n, 'GA', NULL, n, 'GA ' || n, 1000 FROM generate_series(1, 200) AS n;
`;
