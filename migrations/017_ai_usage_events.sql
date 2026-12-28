-- STEP 05: Authenticated server-side AI Copilot usage accounting.
-- Stores operational token/cost/status telemetry ONLY (zero prompts, responses,
-- clinical images, tool results, or provider credentials).

CREATE TABLE IF NOT EXISTS xcore_ai_usage_events (
  id BIGSERIAL PRIMARY KEY,
  idempotency_key VARCHAR(128) NOT NULL,
  user_id BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL,
  request_id VARCHAR(128) NOT NULL,
  conversation_id VARCHAR(128) NOT NULL,
  provider VARCHAR(64) NOT NULL DEFAULT 'anthropic',
  model VARCHAR(128),
  input_tokens BIGINT,
  output_tokens BIGINT,
  cache_creation_tokens BIGINT,
  cache_read_tokens BIGINT,
  total_tokens BIGINT,
  reported_cost_usd DOUBLE PRECISION,
  estimated_cost_usd DOUBLE PRECISION,
  pricing_version VARCHAR(64),
  cost_currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  duration_ms BIGINT,
  status VARCHAR(32) NOT NULL,
  accounting_source VARCHAR(64) NOT NULL,
  auth_mode VARCHAR(32) NOT NULL DEFAULT 'unknown',
  usage_complete BOOLEAN NOT NULL DEFAULT FALSE,
  tool_call_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_xcore_ai_usage_events_idempotency UNIQUE (idempotency_key),
  CONSTRAINT chk_ai_usage_input_nonneg CHECK (input_tokens IS NULL OR input_tokens >= 0),
  CONSTRAINT chk_ai_usage_output_nonneg CHECK (output_tokens IS NULL OR output_tokens >= 0),
  CONSTRAINT chk_ai_usage_cache_create_nonneg CHECK (cache_creation_tokens IS NULL OR cache_creation_tokens >= 0),
  CONSTRAINT chk_ai_usage_cache_read_nonneg CHECK (cache_read_tokens IS NULL OR cache_read_tokens >= 0),
  CONSTRAINT chk_ai_usage_total_nonneg CHECK (total_tokens IS NULL OR total_tokens >= 0),
  CONSTRAINT chk_ai_usage_reported_cost_nonneg CHECK (reported_cost_usd IS NULL OR reported_cost_usd >= 0),
  CONSTRAINT chk_ai_usage_estimated_cost_nonneg CHECK (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0),
  CONSTRAINT chk_ai_usage_duration_nonneg CHECK (duration_ms IS NULL OR duration_ms >= 0),
  CONSTRAINT chk_ai_usage_tool_calls_nonneg CHECK (tool_call_count >= 0),
  CONSTRAINT chk_ai_usage_status CHECK (
    status IN ('success', 'error', 'aborted', 'refused', 'budget_exceeded')
  )
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_user_created
  ON xcore_ai_usage_events (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_model_created
  ON xcore_ai_usage_events (model, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_created
  ON xcore_ai_usage_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_request_id
  ON xcore_ai_usage_events (request_id);

CREATE INDEX IF NOT EXISTS idx_ai_usage_conversation_id
  ON xcore_ai_usage_events (conversation_id);
