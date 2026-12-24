-- 0004_credits_system.sql
-- Idempotent migration introducing Credits billing ledger, top-up orders, redemption codes, and signup bonus anti-abuse.
BEGIN;

-- 1. Credits Accounts (1:1 per user summary & row-level lock anchor)
CREATE TABLE IF NOT EXISTS credit_accounts (
  user_id UUID PRIMARY KEY REFERENCES users(id),
  paid_balance INTEGER NOT NULL DEFAULT 0,
  bonus_balance INTEGER NOT NULL DEFAULT 0,
  lifetime_purchased INTEGER NOT NULL DEFAULT 0,
  lifetime_bonus INTEGER NOT NULL DEFAULT 0,
  lifetime_spent INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Credits Lots (per-grant buckets for FEFO expiration & refund/chargeback clawback)
CREATE TABLE IF NOT EXISTS credit_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  bucket TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  initial_credits INTEGER NOT NULL,
  remaining_credits INTEGER NOT NULL,
  expires_at TIMESTAMPTZ,
  expired_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT credit_lots_bucket_chk CHECK (bucket IN ('paid', 'bonus')),
  CONSTRAINT credit_lots_initial_pos_chk CHECK (initial_credits > 0),
  CONSTRAINT credit_lots_remaining_nonneg_chk CHECK (remaining_credits >= 0)
);
CREATE INDEX IF NOT EXISTS credit_lots_user_rem_exp_idx
  ON credit_lots (user_id, remaining_credits, expires_at);
CREATE INDEX IF NOT EXISTS credit_lots_source_idx
  ON credit_lots (source_type, source_id);
CREATE INDEX IF NOT EXISTS credit_lots_due_expiry_idx
  ON credit_lots (expires_at)
  WHERE remaining_credits > 0 AND expires_at IS NOT NULL;

-- 3. Immutable Append-Only Credits Ledger Entries
CREATE TABLE IF NOT EXISTS credit_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL,
  entry_type TEXT NOT NULL,
  delta_paid INTEGER NOT NULL DEFAULT 0,
  delta_bonus INTEGER NOT NULL DEFAULT 0,
  paid_balance_after INTEGER NOT NULL,
  bonus_balance_after INTEGER NOT NULL,
  ref_type TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  lot_allocations JSONB,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_idempotency_uq
  ON credit_ledger_entries (idempotency_key);
CREATE INDEX IF NOT EXISTS credit_ledger_user_created_idx
  ON credit_ledger_entries (user_id, created_at);

-- 4. Fiat Top-up Orders (fixed packs & direct_shortfall auto-purchase top-ups)
CREATE TABLE IF NOT EXISTS topup_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id),
  email TEXT NOT NULL,
  kind TEXT NOT NULL,
  pack_code TEXT,
  payment_provider TEXT NOT NULL,
  provider_checkout_id TEXT,
  provider_payment_id TEXT,
  amount_cents INTEGER NOT NULL,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'usd',
  base_credits INTEGER NOT NULL,
  bonus_credits INTEGER NOT NULL DEFAULT 0,
  bonus_expires_in_days INTEGER,
  payment_status TEXT NOT NULL DEFAULT 'unpaid',
  credit_status TEXT NOT NULL DEFAULT 'pending',
  target_order_id UUID,
  fulfilled_order_id UUID,
  allow_existing_balance BOOLEAN NOT NULL DEFAULT false,
  auto_purchase_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT topup_orders_kind_chk CHECK (kind IN ('pack', 'direct_shortfall')),
  CONSTRAINT topup_orders_provider_chk CHECK (payment_provider IN ('paddle', 'creem', 'stripe', 'demo'))
);
CREATE UNIQUE INDEX IF NOT EXISTS topup_orders_provider_checkout_uq
  ON topup_orders (payment_provider, provider_checkout_id)
  WHERE provider_checkout_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS topup_orders_provider_payment_uq
  ON topup_orders (payment_provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS topup_orders_user_created_idx
  ON topup_orders (user_id, created_at);
CREATE INDEX IF NOT EXISTS topup_orders_target_order_idx
  ON topup_orders (target_order_id);

-- 5. Redemption Batches, Codes & Claims
CREATE TABLE IF NOT EXISTS redemption_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  code_mode TEXT NOT NULL,
  credits_amount INTEGER NOT NULL,
  expires_in_days INTEGER,
  max_claims_per_user INTEGER NOT NULL DEFAULT 1,
  valid_from TIMESTAMPTZ,
  valid_until TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS redemption_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES redemption_batches(id),
  code_normalized TEXT NOT NULL,
  max_redemptions INTEGER NOT NULL DEFAULT 1,
  redeemed_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS redemption_codes_code_norm_uq
  ON redemption_codes (code_normalized);
CREATE INDEX IF NOT EXISTS redemption_codes_batch_idx
  ON redemption_codes (batch_id);

CREATE TABLE IF NOT EXISTS redemption_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code_id UUID NOT NULL REFERENCES redemption_codes(id),
  batch_id UUID NOT NULL REFERENCES redemption_batches(id),
  user_id UUID NOT NULL REFERENCES users(id),
  credits_granted INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS redemption_claims_code_user_uq
  ON redemption_claims (code_id, user_id);
CREATE INDEX IF NOT EXISTS redemption_claims_batch_user_idx
  ON redemption_claims (batch_id, user_id);

-- 6. Signup Bonus Claims (retained across account deletions)
CREATE TABLE IF NOT EXISTS signup_bonus_claims (
  email_hash TEXT PRIMARY KEY,
  user_id UUID,
  credits_granted INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Extend existing tables cleanly
ALTER TABLE orders ADD COLUMN IF NOT EXISTS settlement_mode TEXT NOT NULL DEFAULT 'legacy_fiat';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS price_credits INTEGER;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_credits_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS bonus_credits_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS topup_order_id UUID;
CREATE INDEX IF NOT EXISTS orders_topup_order_idx ON orders (topup_order_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_source_provider_chk'
      AND conrelid = 'orders'::regclass
      AND pg_get_constraintdef(oid) LIKE '%settlement_mode%'
  ) THEN
    ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_source_provider_chk;
    ALTER TABLE orders
      ADD CONSTRAINT orders_source_provider_chk CHECK (
        (settlement_mode = 'credits' AND payment_provider IS NULL)
        OR (order_source = 'purchase' AND payment_provider IN ('paddle', 'creem', 'stripe', 'demo'))
        OR (order_source = 'redeem' AND payment_provider IS NULL)
      );
  END IF;
END $$;

ALTER TABLE payment_webhook_events ADD COLUMN IF NOT EXISTS topup_order_id_hint UUID;

ALTER TABLE payment_refunds ALTER COLUMN order_id DROP NOT NULL;
ALTER TABLE payment_refunds ADD COLUMN IF NOT EXISTS topup_order_id UUID REFERENCES topup_orders(id);
CREATE INDEX IF NOT EXISTS payment_refunds_topup_order_idx ON payment_refunds (topup_order_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'payment_refunds_ref_chk'
      AND conrelid = 'payment_refunds'::regclass
  ) THEN
    ALTER TABLE payment_refunds
      ADD CONSTRAINT payment_refunds_ref_chk
      CHECK (order_id IS NOT NULL OR topup_order_id IS NOT NULL);
  END IF;
END $$;

COMMIT;
