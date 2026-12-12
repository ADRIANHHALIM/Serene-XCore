-- X-Core standalone identity, clinic, patient, and storage quota tables.
-- Replaces the SereneApps `users`, `clinic_staff`, `dentist_profiles`
-- (storage_usage/storage_limit), and patient-as-user records that the legacy
-- X-Core module depended on. No reference to `appointments` exists here:
-- patient access is scoped by ownership and clinic membership instead.

CREATE OR REPLACE FUNCTION xcore_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE xcore_users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  full_name VARCHAR(255) NOT NULL,
  roles TEXT[] NOT NULL DEFAULT ARRAY['dentist']::TEXT[],
  title VARCHAR(64),
  specialization VARCHAR(128),
  avatar_url TEXT,
  phone VARCHAR(32),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  email_verified_at TIMESTAMPTZ(6),
  last_login_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT xcore_users_email_format_check CHECK (position('@' IN email) > 1),
  CONSTRAINT xcore_users_roles_check CHECK (
    cardinality(roles) > 0
    AND roles <@ ARRAY['dentist', 'clinic_staff', 'platform_admin']::TEXT[]
  )
);

CREATE UNIQUE INDEX uq_xcore_users_email_lower ON xcore_users (lower(email));
CREATE INDEX idx_xcore_users_roles ON xcore_users USING GIN (roles);

CREATE TRIGGER trg_xcore_users_updated_at
  BEFORE UPDATE ON xcore_users
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

CREATE TABLE xcore_clinics (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  address TEXT,
  phone VARCHAR(32),
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta',
  created_by BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT xcore_clinics_name_check CHECK (length(trim(name)) > 0)
);

CREATE INDEX idx_xcore_clinics_created_by ON xcore_clinics (created_by);

CREATE TRIGGER trg_xcore_clinics_updated_at
  BEFORE UPDATE ON xcore_clinics
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

-- Roles mirror the legacy CLINIC_XCORE_ALLOWED_ROLES set plus 'dentist', which
-- is the membership role the legacy policy required for same-clinic sharing.
-- A solo dentist is an xcore_users row with role 'dentist' and no membership.
CREATE TABLE xcore_clinic_members (
  id BIGSERIAL PRIMARY KEY,
  clinic_id BIGINT NOT NULL REFERENCES xcore_clinics(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  role VARCHAR(32) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT xcore_clinic_members_role_check CHECK (
    role IN (
      'clinic_owner',
      'clinical_director',
      'authorized_clinic_doctor',
      'clinic_admin_xcore',
      'dentist'
    )
  ),
  CONSTRAINT xcore_clinic_members_clinic_user_unique UNIQUE (clinic_id, user_id)
);

-- The legacy policy resolved exactly one clinic context per user
-- (clinic_staff.user_id was unique); keep that invariant for active rows.
CREATE UNIQUE INDEX uq_xcore_clinic_members_active_user
  ON xcore_clinic_members (user_id) WHERE is_active;
CREATE INDEX idx_xcore_clinic_members_clinic_role
  ON xcore_clinic_members (clinic_id, role) WHERE is_active;

CREATE TRIGGER trg_xcore_clinic_members_updated_at
  BEFORE UPDATE ON xcore_clinic_members
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

CREATE TABLE xcore_patients (
  id BIGSERIAL PRIMARY KEY,
  owner_user_id BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE RESTRICT,
  clinic_id BIGINT REFERENCES xcore_clinics(id) ON DELETE RESTRICT,
  full_name VARCHAR(255) NOT NULL,
  mrn VARCHAR(64),
  date_of_birth DATE,
  gender VARCHAR(16),
  phone VARCHAR(32),
  email TEXT,
  notes TEXT,
  external_patient_ref VARCHAR(255),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT xcore_patients_full_name_check CHECK (length(trim(full_name)) > 0),
  CONSTRAINT xcore_patients_gender_check CHECK (
    gender IS NULL OR gender IN ('male', 'female', 'other', 'unknown')
  ),
  CONSTRAINT xcore_patients_mrn_check CHECK (mrn IS NULL OR length(trim(mrn)) > 0),
  CONSTRAINT xcore_patients_dob_check CHECK (date_of_birth IS NULL OR date_of_birth <= CURRENT_DATE)
);

-- MRN uniqueness is scoped to the clinic, or to the owning dentist for solo practice.
CREATE UNIQUE INDEX uq_xcore_patients_clinic_mrn
  ON xcore_patients (clinic_id, mrn) WHERE clinic_id IS NOT NULL AND mrn IS NOT NULL;
CREATE UNIQUE INDEX uq_xcore_patients_owner_mrn
  ON xcore_patients (owner_user_id, mrn) WHERE clinic_id IS NULL AND mrn IS NOT NULL;
CREATE INDEX idx_xcore_patients_owner ON xcore_patients (owner_user_id);
CREATE INDEX idx_xcore_patients_clinic ON xcore_patients (clinic_id);
CREATE INDEX idx_xcore_patients_name_lower ON xcore_patients (lower(full_name));
CREATE INDEX idx_xcore_patients_external_ref
  ON xcore_patients (external_patient_ref) WHERE external_patient_ref IS NOT NULL;

CREATE TRIGGER trg_xcore_patients_updated_at
  BEFORE UPDATE ON xcore_patients
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

COMMENT ON COLUMN xcore_patients.external_patient_ref IS
  'Optional identifier of the patient in an embedding host system (iframe/webhook integration).';

CREATE TABLE xcore_storage_plans (
  code VARCHAR(32) PRIMARY KEY,
  name VARCHAR(64) NOT NULL,
  storage_limit_bytes BIGINT NOT NULL,
  monthly_price_idr BIGINT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT xcore_storage_plans_limit_check CHECK (storage_limit_bytes > 0),
  CONSTRAINT xcore_storage_plans_price_check CHECK (monthly_price_idr >= 0)
);

-- 'free' keeps the legacy dentist_profiles.storage_limit default of 10 GiB.
INSERT INTO xcore_storage_plans (code, name, storage_limit_bytes, monthly_price_idr) VALUES
  ('free', 'Free', 10737418240, 0),
  ('professional', 'Professional', 107374182400, 0),
  ('clinic', 'Clinic', 536870912000, 0);

-- Per-dentist quota, replacing dentist_profiles.storage_usage / storage_limit.
CREATE TABLE xcore_storage_quotas (
  user_id BIGINT PRIMARY KEY REFERENCES xcore_users(id) ON DELETE CASCADE,
  plan_code VARCHAR(32) NOT NULL DEFAULT 'free' REFERENCES xcore_storage_plans(code) ON DELETE RESTRICT,
  storage_usage BIGINT NOT NULL DEFAULT 0,
  storage_limit BIGINT NOT NULL DEFAULT 10737418240,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT xcore_storage_quotas_usage_check CHECK (storage_usage >= 0),
  CONSTRAINT xcore_storage_quotas_limit_check CHECK (storage_limit > 0)
);

CREATE INDEX idx_xcore_storage_quotas_plan ON xcore_storage_quotas (plan_code);

CREATE TRIGGER trg_xcore_storage_quotas_updated_at
  BEFORE UPDATE ON xcore_storage_quotas
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

COMMENT ON COLUMN xcore_storage_quotas.storage_usage IS 'Current storage usage in bytes';
COMMENT ON COLUMN xcore_storage_quotas.storage_limit IS 'Storage limit in bytes (default 10GB)';
