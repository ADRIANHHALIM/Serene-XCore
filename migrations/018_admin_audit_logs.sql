-- STEP 07: Append-only administrative audit logs (zero patient/clinical content).

CREATE TABLE IF NOT EXISTS xcore_admin_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL,
  action VARCHAR(96) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id VARCHAR(128) NOT NULL,
  outcome VARCHAR(32) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_admin_audit_outcome CHECK (outcome IN ('success', 'failure', 'denied')),
  CONSTRAINT chk_admin_audit_metadata_object CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created
  ON xcore_admin_audit_logs (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_action
  ON xcore_admin_audit_logs (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_actor
  ON xcore_admin_audit_logs (actor_user_id, created_at DESC);
