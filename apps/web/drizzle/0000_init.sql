-- Baseline pre-Phase-1 Schema Initialization (Idempotent)
-- Ensures a brand-new empty PostgreSQL database has all base tables before 0001+ migrations run.
-- Safe on existing databases via IF NOT EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS bazi_charts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_token_hash text NOT NULL,
  chart_fingerprint text NOT NULL,
  input_snapshot jsonb,
  basis_snapshot jsonb,
  chart_snapshot jsonb NOT NULL,
  evidence_snapshot jsonb NOT NULL,
  sellability text NOT NULL,
  ruleset_version text NOT NULL,
  lib_versions jsonb NOT NULL,
  deleted_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bazi_charts_fingerprint_idx ON bazi_charts (chart_fingerprint);
CREATE INDEX IF NOT EXISTS bazi_charts_visitor_idx ON bazi_charts (visitor_token_hash);

CREATE TABLE IF NOT EXISTS free_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chart_fingerprint text NOT NULL,
  prompt_version text NOT NULL,
  profile_content jsonb NOT NULL,
  sample_chapter jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS free_profiles_fp_ver_uq
  ON free_profiles (chart_fingerprint, prompt_version);

CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chart_id uuid NOT NULL REFERENCES bazi_charts(id),
  free_profile_id uuid NOT NULL REFERENCES free_profiles(id),
  email text NOT NULL,
  order_session_hash text NOT NULL,
  stripe_session_id text,
  stripe_payment_intent_id text,
  amount_cents integer NOT NULL,
  refunded_cents integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'usd',
  payment_status text NOT NULL DEFAULT 'unpaid',
  entitlement_status text NOT NULL DEFAULT 'inactive',
  deleted_at timestamptz,
  attribution jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS orders_stripe_session_uq ON orders (stripe_session_id);
CREATE UNIQUE INDEX IF NOT EXISTS orders_stripe_pi_uq ON orders (stripe_payment_intent_id);

CREATE TABLE IF NOT EXISTS report_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  status text NOT NULL DEFAULT 'pending',
  lease_owner text,
  lease_epoch bigint NOT NULL DEFAULT 0,
  lease_expires_at timestamptz,
  next_retry_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0,
  section_checkpoints jsonb NOT NULL DEFAULT '{}'::jsonb,
  report_content jsonb,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS report_jobs_order_uq ON report_jobs (order_id);

CREATE TABLE IF NOT EXISTS report_access_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  token_hash text NOT NULL,
  channel text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_accessed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS report_access_tokens_hash_uq ON report_access_tokens (token_hash);

CREATE TABLE IF NOT EXISTS email_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  kind text NOT NULL,
  to_email text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  claim_expires_at timestamptz,
  provider_message_id text,
  attempt_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS iching_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_token_hash text NOT NULL,
  idempotency_key text,
  question_text text,
  status text NOT NULL DEFAULT 'casting',
  revealed_count smallint NOT NULL DEFAULT 0,
  raw_lines jsonb NOT NULL,
  cast_snapshot jsonb,
  interpretation jsonb,
  ruleset_version text NOT NULL,
  deleted_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stripe_events (
  event_id text PRIMARY KEY,
  event_type text NOT NULL,
  status text NOT NULL DEFAULT 'processed',
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS llm_call_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_type text NOT NULL,
  ref_id text NOT NULL,
  section text NOT NULL,
  model text NOT NULL,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  cost_micros integer NOT NULL DEFAULT 0,
  status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS llm_call_logs_ref_created_idx ON llm_call_logs (ref_type, created_at);

CREATE TABLE IF NOT EXISTS analytics_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_name text NOT NULL,
  visitor_anon_id text NOT NULL,
  chart_id uuid,
  properties jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS analytics_events_name_created_idx ON analytics_events (event_name, created_at);

COMMIT;
