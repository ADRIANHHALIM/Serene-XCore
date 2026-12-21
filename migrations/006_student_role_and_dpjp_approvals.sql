-- Student role, DPJP supervisor assignment, and read-only student approval workflow.

ALTER TABLE xcore_users
  DROP CONSTRAINT IF EXISTS xcore_users_roles_check;

ALTER TABLE xcore_users
  ADD CONSTRAINT xcore_users_roles_check CHECK (
    cardinality(roles) > 0
    AND roles <@ ARRAY['dentist', 'clinic_staff', 'platform_admin', 'student']::TEXT[]
  );

ALTER TABLE xcore_clinic_members
  DROP CONSTRAINT IF EXISTS xcore_clinic_members_role_check;

ALTER TABLE xcore_clinic_members
  ADD CONSTRAINT xcore_clinic_members_role_check CHECK (
    role IN (
      'clinic_owner',
      'clinical_director',
      'authorized_clinic_doctor',
      'clinic_admin_xcore',
      'dentist',
      'student'
    )
  );

ALTER TABLE xcore_analysis_cases
  ADD COLUMN IF NOT EXISTS supervisor_dentist_id BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS student_supervisor_approvals (
  id BIGSERIAL PRIMARY KEY,
  student_user_id BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  supervisor_dentist_id BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  patient_id BIGINT REFERENCES xcore_patients(id) ON DELETE SET NULL,
  study_id BIGINT REFERENCES imaging_studies(id) ON DELETE CASCADE,
  analysis_case_id UUID REFERENCES xcore_analysis_cases(id) ON DELETE CASCADE,
  status VARCHAR(24) NOT NULL DEFAULT 'pending',
  note TEXT,
  reviewed_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT student_supervisor_approvals_status_check CHECK (
    status IN ('pending', 'approved', 'rejected')
  ),
  CONSTRAINT student_supervisor_approvals_distinct_users_check CHECK (
    student_user_id <> supervisor_dentist_id
  )
);

CREATE INDEX IF NOT EXISTS idx_student_approvals_supervisor_status
  ON student_supervisor_approvals (supervisor_dentist_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_student_approvals_student
  ON student_supervisor_approvals (student_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_student_approvals_study
  ON student_supervisor_approvals (study_id)
  WHERE study_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_student_supervisor_approvals_updated_at ON student_supervisor_approvals;
CREATE TRIGGER trg_student_supervisor_approvals_updated_at
  BEFORE UPDATE ON student_supervisor_approvals
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();
