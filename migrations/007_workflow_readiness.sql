-- Phase 1-6 workflow readiness:
-- 1. Student approval revision workflow, submission versioning, and decision audit history.
-- 2. Centralized server-side storage for 3D/2D implant planning and nerve canal tracing.
-- 3. Complete clinical analysis case sharing with revocation.

ALTER TABLE student_supervisor_approvals
  DROP CONSTRAINT IF EXISTS student_supervisor_approvals_status_check;

ALTER TABLE student_supervisor_approvals
  ADD CONSTRAINT student_supervisor_approvals_status_check CHECK (
    status IN ('pending', 'approved', 'rejected', 'revision_requested')
  );

ALTER TABLE student_supervisor_approvals
  ADD COLUMN IF NOT EXISTS submission_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE student_supervisor_approvals
  ADD COLUMN IF NOT EXISTS decision_history JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS study_implant_plans (
  id BIGSERIAL PRIMARY KEY,
  study_id BIGINT NOT NULL REFERENCES imaging_studies(id) ON DELETE CASCADE,
  series_uid TEXT NOT NULL DEFAULT 'default',
  implants JSONB NOT NULL DEFAULT '[]'::jsonb,
  nerve_canals JSONB NOT NULL DEFAULT '[]'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT study_implant_plans_implants_check
    CHECK (jsonb_typeof(implants) = 'array'),
  CONSTRAINT study_implant_plans_nerve_canals_check
    CHECK (jsonb_typeof(nerve_canals) = 'array'),
  CONSTRAINT study_implant_plans_version_check
    CHECK (version >= 1),
  UNIQUE (study_id, series_uid)
);

CREATE INDEX IF NOT EXISTS idx_study_implant_plans_study
  ON study_implant_plans (study_id);

DROP TRIGGER IF EXISTS trg_study_implant_plans_updated_at ON study_implant_plans;
CREATE TRIGGER trg_study_implant_plans_updated_at
  BEFORE UPDATE ON study_implant_plans
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

CREATE TABLE IF NOT EXISTS analysis_case_shares (
  id BIGSERIAL PRIMARY KEY,
  case_id UUID NOT NULL REFERENCES xcore_analysis_cases(id) ON DELETE CASCADE,
  owner_dentist_id BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  recipient_dentist_id BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  created_by BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  include_implant_plan BOOLEAN NOT NULL DEFAULT TRUE,
  include_reports BOOLEAN NOT NULL DEFAULT TRUE,
  note TEXT,
  revoked_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_analysis_case_shares_distinct_users
    CHECK (owner_dentist_id <> recipient_dentist_id),
  UNIQUE (case_id, recipient_dentist_id)
);

CREATE INDEX IF NOT EXISTS idx_analysis_case_shares_recipient_active
  ON analysis_case_shares (recipient_dentist_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_analysis_case_shares_case
  ON analysis_case_shares (case_id);

DROP TRIGGER IF EXISTS trg_analysis_case_shares_updated_at ON analysis_case_shares;
CREATE TRIGGER trg_analysis_case_shares_updated_at
  BEFORE UPDATE ON analysis_case_shares
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();
