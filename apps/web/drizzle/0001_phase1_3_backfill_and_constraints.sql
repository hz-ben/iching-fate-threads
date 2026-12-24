-- Phase 1-3 Idempotent Migration & Backfill (v2.1 Section 3.4)
-- Safe for databases with existing pre-Phase-1 rows (including stripe_session_id IS NULL).

BEGIN;

-- Step 1: Create new auth, profile, webhook, and refund tables + nullable columns on existing tables
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  display_name text,
  avatar_url text,
  role text NOT NULL DEFAULT 'user',
  locale text NOT NULL DEFAULT 'en',
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  provider text NOT NULL,
  provider_subject text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS auth_identities_provider_subject_uq
  ON auth_identities (provider, provider_subject);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS auth_sessions_token_hash_uq ON auth_sessions (token_hash);
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions (user_id);

CREATE TABLE IF NOT EXISTS email_otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  code_hash text NOT NULL,
  attempts smallint NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_otp_challenges_email_created_idx
  ON email_otp_challenges (email, created_at);

ALTER TABLE bazi_charts
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS profile_id uuid;
CREATE INDEX IF NOT EXISTS bazi_charts_user_idx ON bazi_charts (user_id);
CREATE INDEX IF NOT EXISTS bazi_charts_profile_idx ON bazi_charts (profile_id);

CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES users(id),
  label text NOT NULL,
  relation_type text NOT NULL DEFAULT 'self',
  gender text,
  is_primary boolean NOT NULL DEFAULT false,
  latest_chart_id uuid REFERENCES bazi_charts(id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS profiles_owner_idx ON profiles (owner_user_id);
CREATE UNIQUE INDEX IF NOT EXISTS profiles_owner_primary_uq
  ON profiles (owner_user_id)
  WHERE is_primary = true AND deleted_at IS NULL;

ALTER TABLE iching_readings
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id);
CREATE INDEX IF NOT EXISTS iching_readings_user_idx ON iching_readings (user_id);
CREATE INDEX IF NOT EXISTS iching_readings_visitor_idx ON iching_readings (visitor_token_hash);

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS order_source text NOT NULL DEFAULT 'purchase',
  ADD COLUMN IF NOT EXISTS payment_provider text,
  ADD COLUMN IF NOT EXISTS provider_checkout_id text,
  ADD COLUMN IF NOT EXISTS provider_payment_id text;
CREATE INDEX IF NOT EXISTS orders_user_idx ON orders (user_id);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL,
  provider_payment_id text,
  order_id_hint uuid,
  status text NOT NULL DEFAULT 'processed',
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);
CREATE INDEX IF NOT EXISTS payment_webhook_events_provider_status_idx
  ON payment_webhook_events (provider, status);
CREATE INDEX IF NOT EXISTS payment_webhook_events_provider_pid_idx
  ON payment_webhook_events (provider, provider_payment_id);

CREATE TABLE IF NOT EXISTS payment_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  provider text NOT NULL,
  provider_refund_id text NOT NULL,
  amount_cents integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_refunds_provider_refund_uq
  ON payment_refunds (provider, provider_refund_id);
CREATE INDEX IF NOT EXISTS payment_refunds_order_idx ON payment_refunds (order_id);

-- Step 2: Backfill existing legacy orders (including stripe_session_id IS NULL) & stripe_events
-- Guard against overwriting pure-credits orders if re-run after 0004_credits_system.sql adds settlement_mode.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema()
      AND table_name = 'orders'
      AND column_name = 'settlement_mode'
  ) THEN
    EXECUTE $q$
      UPDATE orders
      SET
        payment_provider = CASE
          WHEN stripe_session_id LIKE 'cs_demo_%' THEN 'demo'
          WHEN stripe_session_id IS NOT NULL THEN 'stripe'
          ELSE 'stripe'
        END,
        provider_checkout_id = COALESCE(provider_checkout_id, stripe_session_id),
        provider_payment_id = COALESCE(provider_payment_id, stripe_payment_intent_id)
      WHERE order_source = 'purchase'
        AND payment_provider IS NULL
        AND settlement_mode <> 'credits'
    $q$;
  ELSE
    UPDATE orders
    SET
      payment_provider = CASE
        WHEN stripe_session_id LIKE 'cs_demo_%' THEN 'demo'
        WHEN stripe_session_id IS NOT NULL THEN 'stripe'
        ELSE 'stripe'
      END,
      provider_checkout_id = COALESCE(provider_checkout_id, stripe_session_id),
      provider_payment_id = COALESCE(provider_payment_id, stripe_payment_intent_id)
    WHERE order_source = 'purchase' AND payment_provider IS NULL;
  END IF;
END $$;

INSERT INTO payment_webhook_events (provider, event_id, event_type, status, payload, received_at)
SELECT
  CASE
    WHEN (payload->>'stripeSessionId') LIKE 'cs_demo_%' THEN 'demo'
    ELSE 'stripe'
  END AS provider,
  event_id,
  event_type,
  status,
  payload,
  received_at
FROM stripe_events
ON CONFLICT (provider, event_id) DO NOTHING;

-- Step 3: Enforce CHECK constraint and partial unique indexes after backfill
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'orders_source_provider_chk'
  ) THEN
    ALTER TABLE orders
      ADD CONSTRAINT orders_source_provider_chk CHECK (
        (order_source = 'purchase' AND payment_provider IN ('creem', 'stripe', 'demo'))
        OR
        (order_source = 'redeem' AND payment_provider IS NULL)
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS orders_provider_checkout_uq
  ON orders (payment_provider, provider_checkout_id)
  WHERE provider_checkout_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS orders_provider_payment_uq
  ON orders (payment_provider, provider_payment_id)
  WHERE provider_payment_id IS NOT NULL;

COMMIT;
