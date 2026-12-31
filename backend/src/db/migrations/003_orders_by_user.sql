-- "My tickets" looks orders up by user; the partial unique index only covers active ones.
CREATE INDEX IF NOT EXISTS orders_user_confirmed ON orders (user_id, confirmed_at DESC) WHERE status = 'CONFIRMED';
