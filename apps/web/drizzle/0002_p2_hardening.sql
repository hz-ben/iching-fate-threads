-- P2-8 & P2-9 Idempotent Schema Hardening Migration
-- 1. Dedicated orders.product_type column + backfill + composite index
-- 2. Partial unique indexes on iching_readings for concurrent idempotency safety

BEGIN;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS product_type text NOT NULL DEFAULT 'natal_blueprint';

UPDATE orders
SET product_type = 'timing_almanac'
WHERE attribution->>'productType' = 'timing_almanac'
  AND product_type <> 'timing_almanac';

CREATE INDEX IF NOT EXISTS orders_user_chart_product_idx
  ON orders (user_id, chart_id, product_type);

CREATE UNIQUE INDEX IF NOT EXISTS iching_readings_user_idemp_uq
  ON iching_readings (user_id, idempotency_key)
  WHERE user_id IS NOT NULL AND idempotency_key IS NOT NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS iching_readings_visitor_idemp_uq
  ON iching_readings (visitor_token_hash, idempotency_key)
  WHERE user_id IS NULL AND idempotency_key IS NOT NULL AND deleted_at IS NULL;

COMMIT;
