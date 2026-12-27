-- Privacy, Data Governance & Reliable Deletion Hardening
-- 1. Observable & idempotent deletion job tracking (zero patient PII)
-- 2. Registration disclosure version tracking & separated optional marketing consent
-- 3. Public testimonial explicit publication consent, moderation queue & withdrawal token

CREATE TABLE IF NOT EXISTS xcore_deletion_jobs (
  id UUID PRIMARY KEY,
  resource_type VARCHAR(32) NOT NULL
    CHECK (resource_type IN ('study', 'analysis_case', 'derived_capture')),
  resource_id VARCHAR(64) NOT NULL,
  requested_by BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'partial_cleanup_failed', 'completed')),
  storage_targets JSONB NOT NULL DEFAULT '[]'::jsonb,
  remaining_targets JSONB NOT NULL DEFAULT '[]'::jsonb,
  quota_releases JSONB NOT NULL DEFAULT '[]'::jsonb,
  quota_released BOOLEAN NOT NULL DEFAULT FALSE,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ(6)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_xcore_deletion_jobs_resource
  ON xcore_deletion_jobs (resource_type, resource_id);

CREATE INDEX IF NOT EXISTS idx_xcore_deletion_jobs_status
  ON xcore_deletion_jobs (status, updated_at DESC);

DROP TRIGGER IF EXISTS trg_xcore_deletion_jobs_updated_at ON xcore_deletion_jobs;
CREATE TRIGGER trg_xcore_deletion_jobs_updated_at
  BEFORE UPDATE ON xcore_deletion_jobs
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

ALTER TABLE xcore_users
  ADD COLUMN IF NOT EXISTS privacy_policy_version VARCHAR(32),
  ADD COLUMN IF NOT EXISTS terms_version VARCHAR(32),
  ADD COLUMN IF NOT EXISTS marketing_consent BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS marketing_consent_at TIMESTAMPTZ(6);

ALTER TABLE xcore_experiences
  ALTER COLUMN published_at DROP DEFAULT;

ALTER TABLE xcore_experiences
  ADD COLUMN IF NOT EXISTS moderation_status VARCHAR(24) NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS publication_consent BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS publication_consent_at TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS publication_consent_version VARCHAR(32),
  ADD COLUMN IF NOT EXISTS reviewed_by BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS moderation_note TEXT,
  ADD COLUMN IF NOT EXISTS withdrawal_token_hash VARCHAR(64);

UPDATE xcore_experiences
SET moderation_status = 'approved'
WHERE published_at IS NOT NULL
  AND moderation_status = 'pending';

ALTER TABLE xcore_experiences
  DROP CONSTRAINT IF EXISTS xcore_experiences_moderation_status_check;

ALTER TABLE xcore_experiences
  ADD CONSTRAINT xcore_experiences_moderation_status_check CHECK (
    moderation_status IN ('pending', 'approved', 'rejected', 'withdrawn')
  );

CREATE INDEX IF NOT EXISTS idx_xcore_experiences_moderation
  ON xcore_experiences (moderation_status, created_at DESC);
