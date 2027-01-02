ALTER TABLE study_shares
  ADD COLUMN patient_pin_mac BYTEA,
  ADD COLUMN pin_failures INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN pin_locked_until TIMESTAMPTZ;

CREATE TABLE patient_share_sessions (
  digest BYTEA PRIMARY KEY,
  share_id BIGINT NOT NULL REFERENCES study_shares(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX patient_share_session_owner ON patient_share_sessions(share_id);
CREATE INDEX patient_share_session_expiry ON patient_share_sessions(expires_at);
