-- Add 'paddle' to orders.payment_provider CHECK constraint (idempotent)
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_source_provider_chk'
      AND pg_get_constraintdef(oid) LIKE '%paddle%'
  ) THEN
    ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_source_provider_chk;
    ALTER TABLE orders
      ADD CONSTRAINT orders_source_provider_chk CHECK (
        (order_source = 'purchase' AND payment_provider IN ('paddle', 'creem', 'stripe', 'demo'))
        OR
        (order_source = 'redeem' AND payment_provider IS NULL)
      );
  END IF;
END $$;

COMMIT;
