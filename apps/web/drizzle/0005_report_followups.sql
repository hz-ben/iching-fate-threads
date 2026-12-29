-- P1-3: Controlled Ask-Your-Dossier follow-up Q&A anchored to delivered paid reports
CREATE TABLE IF NOT EXISTS report_followups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id),
  user_id UUID REFERENCES users(id),
  question_text TEXT NOT NULL,
  answer_json JSONB,
  locale TEXT NOT NULL DEFAULT 'en',
  credits_charged INTEGER NOT NULL DEFAULT 0,
  billing_mode TEXT NOT NULL DEFAULT 'free_included',
  status TEXT NOT NULL DEFAULT 'ready',
  model TEXT NOT NULL DEFAULT 'deterministic-template',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT report_followups_billing_mode_chk CHECK (billing_mode IN ('free_included', 'credits')),
  CONSTRAINT report_followups_status_chk CHECK (status IN ('pending', 'ready', 'failed')),
  CONSTRAINT report_followups_credits_nonneg_chk CHECK (credits_charged >= 0)
);

CREATE INDEX IF NOT EXISTS report_followups_order_idx ON report_followups (order_id, created_at);
CREATE INDEX IF NOT EXISTS report_followups_user_idx ON report_followups (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS report_followups_free_order_uq
  ON report_followups (order_id)
  WHERE billing_mode = 'free_included' AND status IN ('pending', 'ready');
