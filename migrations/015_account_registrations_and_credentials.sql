-- Account registration credentials (STR, NIDN, NIM), privacy disclosure timestamp,
-- and admin approval lifecycle for new dentist and student accounts.

ALTER TABLE xcore_users
  ADD COLUMN IF NOT EXISTS str_number VARCHAR(64),
  ADD COLUMN IF NOT EXISTS nidn VARCHAR(64),
  ADD COLUMN IF NOT EXISTS nim VARCHAR(64),
  ADD COLUMN IF NOT EXISTS registration_status VARCHAR(24) NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS registration_reviewed_at TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS registration_reviewed_by BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS registration_rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS privacy_acknowledged_at TIMESTAMPTZ(6);

ALTER TABLE xcore_users
  DROP CONSTRAINT IF EXISTS xcore_users_registration_status_check;

ALTER TABLE xcore_users
  ADD CONSTRAINT xcore_users_registration_status_check CHECK (
    registration_status IN ('pending', 'approved', 'rejected')
  );

CREATE INDEX IF NOT EXISTS idx_xcore_users_registration_status
  ON xcore_users (registration_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_xcore_users_str_number
  ON xcore_users (str_number)
  WHERE str_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_xcore_users_nim
  ON xcore_users (nim)
  WHERE nim IS NOT NULL;
