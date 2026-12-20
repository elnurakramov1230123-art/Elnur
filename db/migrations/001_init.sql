-- NUR Beauty AI: initial schema.
-- Money: customer revenue in UZS tiyin (1 UZS = 100 tiyin) as BIGINT.
-- External costs (ads, image generation, LLM) in USD cents as BIGINT.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE customers (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT UNIQUE,
  password_hash TEXT,
  name          TEXT,
  telegram_chat_id BIGINT UNIQUE,
  instagram_user_id TEXT UNIQUE,
  lang          TEXT NOT NULL DEFAULT 'ru' CHECK (lang IN ('ru','uz','en')),
  marketing_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE customer_sessions (
  token_hash  TEXT PRIMARY KEY,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tariffs are data so the owner/director can tune prices inside min/max bounds.
CREATE TABLE tariffs (
  code          TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('photoshoot','tryon','style')),
  price_uzs     BIGINT NOT NULL,
  min_price_uzs BIGINT NOT NULL,
  max_price_uzs BIGINT NOT NULL,
  photos        INT NOT NULL,
  styles        INT NOT NULL DEFAULT 1,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  sort          INT NOT NULL DEFAULT 0,
  CHECK (price_uzs BETWEEN min_price_uzs AND max_price_uzs)
);

CREATE TABLE styles (
  code        TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  title_ru    TEXT NOT NULL,
  title_uz    TEXT NOT NULL,
  title_en    TEXT NOT NULL,
  prompt      TEXT NOT NULL,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  sort        INT NOT NULL DEFAULT 0
);

CREATE TYPE order_status AS ENUM (
  'draft',            -- created, waiting for photos/consent
  'awaiting_payment', -- invoice issued
  'paid',             -- payment confirmed by Payme server callback
  'generating',
  'qa_failed',        -- generation exhausted retries; needs support
  'delivered',
  'cancelled',
  'refunded'
);

CREATE TABLE orders (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number        BIGSERIAL UNIQUE,
  customer_id   UUID NOT NULL REFERENCES customers(id),
  tariff_code   TEXT NOT NULL REFERENCES tariffs(code),
  style_codes   TEXT[] NOT NULL DEFAULT '{}',
  amount_tiyin  BIGINT NOT NULL CHECK (amount_tiyin > 0),
  status        order_status NOT NULL DEFAULT 'draft',
  channel       TEXT NOT NULL DEFAULT 'web' CHECK (channel IN ('web','telegram','instagram')),
  consent_at    TIMESTAMPTZ,       -- consent to process the photos (required)
  consent_text  TEXT,
  marketing_consent BOOLEAN NOT NULL DEFAULT FALSE, -- separate opt-in to use results in ads
  utm           JSONB NOT NULL DEFAULT '{}',
  attempts      INT NOT NULL DEFAULT 0,
  error         TEXT,
  paid_at       TIMESTAMPTZ,
  delivered_at  TIMESTAMPTZ,
  sources_purged_at TIMESTAMPTZ,
  results_purge_after TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX orders_customer_idx ON orders(customer_id, created_at DESC);
CREATE INDEX orders_status_idx ON orders(status);

CREATE TABLE order_files (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('source','result')),
  storage_key TEXT NOT NULL,
  mime        TEXT NOT NULL,
  bytes       INT NOT NULL,
  sha256      TEXT NOT NULL,
  style_code  TEXT,
  qa          JSONB,
  deleted_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_files_order_idx ON order_files(order_id, role);

-- Payme Merchant API transactions (amounts in tiyin, times in ms as Payme expects).
CREATE TABLE payme_transactions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payme_id      TEXT UNIQUE NOT NULL,
  order_id      UUID NOT NULL REFERENCES orders(id),
  amount_tiyin  BIGINT NOT NULL,
  state         SMALLINT NOT NULL CHECK (state IN (1,2,-1,-2)),
  payme_time    BIGINT NOT NULL,
  create_time   BIGINT NOT NULL,
  perform_time  BIGINT NOT NULL DEFAULT 0,
  cancel_time   BIGINT NOT NULL DEFAULT 0,
  reason        SMALLINT,
  mode          TEXT NOT NULL CHECK (mode IN ('test','live')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- At most one active (created or performed) transaction per order.
CREATE UNIQUE INDEX payme_one_active_per_order ON payme_transactions(order_id) WHERE state IN (1,2);

CREATE TABLE refunds (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     UUID NOT NULL REFERENCES orders(id),
  amount_tiyin BIGINT NOT NULL,
  reason       TEXT NOT NULL,
  status       TEXT NOT NULL CHECK (status IN ('requested','approved','done','rejected')),
  decided_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== Spend control (enforced in server code, not by the LLM) =====
CREATE TABLE spend_limits (
  category        TEXT PRIMARY KEY CHECK (category IN ('ads','generation','llm')),
  daily_cents     BIGINT NOT NULL DEFAULT 0 CHECK (daily_cents >= 0),
  monthly_cents   BIGINT NOT NULL DEFAULT 0 CHECK (monthly_cents >= 0),
  total_cents     BIGINT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  approved_by     TEXT,
  approved_at     TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO spend_limits(category) VALUES ('ads'),('generation'),('llm');

CREATE TABLE spend_ledger (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category     TEXT NOT NULL REFERENCES spend_limits(category),
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
  status       TEXT NOT NULL CHECK (status IN ('reserved','committed','released')),
  ref          TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  meta         JSONB NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX spend_ledger_cat_time ON spend_ledger(category, created_at);

-- Global flags: kill switch, payme mode, etc.
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO settings(key, value) VALUES
  ('kill_switch', 'false'),
  ('payme_mode', '"test"'),
  ('commercial_mode', 'false'),
  ('autopublish_instagram', 'false');

-- Integration secrets, AES-256-GCM encrypted with MASTER_KEY from the server env.
CREATE TABLE integration_secrets (
  name        TEXT PRIMARY KEY,
  ciphertext  TEXT NOT NULL,
  last4       TEXT,
  verified_at TIMESTAMPTZ,
  verify_error TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===== Admin =====
CREATE TABLE admins (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  totp_secret_enc TEXT,
  totp_enabled  BOOLEAN NOT NULL DEFAULT FALSE,
  last_totp_step BIGINT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE admin_sessions (
  token_hash  TEXT PRIMARY KEY,
  admin_id    UUID NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  mfa_passed  BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only journal of every agent / system action.
CREATE TABLE audit_log (
  id         BIGSERIAL PRIMARY KEY,
  actor      TEXT NOT NULL,     -- 'admin:<email>', 'agent:sales', 'agent:director', 'system', 'payme'
  action     TEXT NOT NULL,
  target     TEXT,
  details    JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit_log is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

-- Funnel analytics.
CREATE TABLE funnel_events (
  id          BIGSERIAL PRIMARY KEY,
  session_id  TEXT,
  customer_id UUID,
  order_id    UUID,
  step        TEXT NOT NULL,
  channel     TEXT NOT NULL DEFAULT 'web',
  utm         JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX funnel_events_step_time ON funnel_events(step, created_at);

-- Conversations with the virtual consultant (web/telegram/instagram).
CREATE TABLE conversations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel     TEXT NOT NULL,
  external_id TEXT NOT NULL,
  customer_id UUID REFERENCES customers(id),
  messages    JSONB NOT NULL DEFAULT '[]',
  escalated   BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(channel, external_id)
);

-- Owner escalations (serious complaints, disputes, security).
CREATE TABLE escalations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        TEXT NOT NULL,
  order_id    UUID,
  summary     TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ads: our mirror of Meta objects + creatives + daily insights.
CREATE TABLE ad_campaigns (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hypothesis    TEXT NOT NULL,
  lang          TEXT NOT NULL CHECK (lang IN ('ru','uz')),
  meta_campaign_id TEXT UNIQUE,
  meta_adset_id TEXT,
  daily_budget_cents BIGINT NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'paused' CHECK (status IN ('draft','paused','active','stopped')),
  stop_reason   TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE ad_creatives (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id   UUID REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  format        TEXT NOT NULL CHECK (format IN ('image','carousel','video_9x16','story')),
  lang          TEXT NOT NULL,
  headline      TEXT NOT NULL,
  body          TEXT NOT NULL,
  asset_key     TEXT,
  meta_ad_id    TEXT,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
  review_notes  TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE ad_insights (
  campaign_id   UUID NOT NULL REFERENCES ad_campaigns(id) ON DELETE CASCADE,
  day           DATE NOT NULL,
  spend_cents   BIGINT NOT NULL DEFAULT 0,
  impressions   BIGINT NOT NULL DEFAULT 0,
  clicks        BIGINT NOT NULL DEFAULT 0,
  fetched_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, day)
);

-- Instagram content plan.
CREATE TABLE content_posts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        TEXT NOT NULL CHECK (kind IN ('post','reel','story','carousel')),
  lang        TEXT NOT NULL,
  caption     TEXT NOT NULL,
  asset_url   TEXT,
  scheduled_for TIMESTAMPTZ,
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','published','failed')),
  ig_media_id TEXT,
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Internal tasks created by the director agent.
CREATE TABLE director_tasks (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT NOT NULL,
  details     JSONB NOT NULL DEFAULT '{}',
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','failed')),
  dedupe_key  TEXT UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Variable cost of fulfilling one order, recorded by the pipeline.
CREATE TABLE order_costs (
  id          BIGSERIAL PRIMARY KEY,
  order_id    UUID NOT NULL REFERENCES orders(id),
  category    TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
