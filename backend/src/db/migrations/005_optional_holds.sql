-- An order only reserves tickets when a tier is running low. Otherwise it keeps what was asked
-- for, and seats are assigned when it is paid.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS held boolean NOT NULL DEFAULT true;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS request jsonb;
