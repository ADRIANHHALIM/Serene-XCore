-- Transactional webhook subscriptions and delivery outbox for external integrations.

CREATE TABLE xcore_webhook_subscriptions (
  id UUID PRIMARY KEY,
  owner_user_id BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  clinic_id BIGINT REFERENCES xcore_clinics(id) ON DELETE CASCADE,
  target_url TEXT NOT NULL,
  secret_key TEXT NOT NULL,
  events TEXT[] NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT xcore_webhook_subscriptions_url_check
    CHECK (target_url ~ '^https?://'),
  CONSTRAINT xcore_webhook_subscriptions_secret_check
    CHECK (length(trim(secret_key)) >= 16),
  CONSTRAINT xcore_webhook_subscriptions_events_nonempty
    CHECK (cardinality(events) > 0),
  CONSTRAINT xcore_webhook_subscriptions_events_valid
    CHECK (events <@ ARRAY['study.ready', 'case.updated', 'report.generated']::TEXT[])
);

CREATE INDEX idx_xcore_webhook_subscriptions_owner
  ON xcore_webhook_subscriptions (owner_user_id) WHERE is_active = TRUE;
CREATE INDEX idx_xcore_webhook_subscriptions_clinic
  ON xcore_webhook_subscriptions (clinic_id) WHERE is_active = TRUE AND clinic_id IS NOT NULL;

CREATE TRIGGER trg_xcore_webhook_subscriptions_updated_at
  BEFORE UPDATE ON xcore_webhook_subscriptions
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

CREATE TABLE xcore_webhook_outbox (
  id UUID PRIMARY KEY,
  subscription_id UUID NOT NULL REFERENCES xcore_webhook_subscriptions(id) ON DELETE CASCADE,
  event_type VARCHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  last_http_status INTEGER,
  last_error TEXT,
  delivered_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT xcore_webhook_outbox_status_check
    CHECK (status IN ('pending', 'delivered', 'failed', 'dead_letter')),
  CONSTRAINT xcore_webhook_outbox_attempts_check
    CHECK (attempts >= 0 AND max_attempts >= 1)
);

CREATE INDEX idx_xcore_webhook_outbox_due
  ON xcore_webhook_outbox (next_retry_at ASC)
  WHERE status IN ('pending', 'failed');
CREATE INDEX idx_xcore_webhook_outbox_subscription
  ON xcore_webhook_outbox (subscription_id, created_at DESC);

CREATE TRIGGER trg_xcore_webhook_outbox_updated_at
  BEFORE UPDATE ON xcore_webhook_outbox
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();
