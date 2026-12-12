-- Consolidated X-Core imaging, patient assignments, sharing, annotations,
-- snapshots, and instance-level scope tables.
-- Decoupled from SereneApps: all FKs reference xcore_users, xcore_clinics,
-- and xcore_patients (with imaging_studies.patient_id nullable).

CREATE TABLE imaging_studies (
  id BIGSERIAL PRIMARY KEY,
  patient_id BIGINT,
  dentist_id BIGINT,
  clinic_id BIGINT,
  study_date DATE NOT NULL,
  description TEXT,
  modality VARCHAR(50) NOT NULL,
  folder_name TEXT NOT NULL,
  original_name TEXT,
  status TEXT NOT NULL DEFAULT 'uploading',
  metadata JSONB DEFAULT '{}'::jsonb,
  size_in_bytes BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT fk_imaging_studies_patient
    FOREIGN KEY (patient_id) REFERENCES xcore_patients(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT fk_imaging_studies_dentist
    FOREIGN KEY (dentist_id) REFERENCES xcore_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_imaging_studies_clinic
    FOREIGN KEY (clinic_id) REFERENCES xcore_clinics(id) ON DELETE SET NULL,
  CONSTRAINT chk_imaging_studies_size_non_negative
    CHECK (size_in_bytes >= 0)
);

CREATE INDEX idx_imaging_studies_patient ON imaging_studies (patient_id);
CREATE INDEX idx_imaging_studies_dentist ON imaging_studies (dentist_id);
CREATE INDEX idx_imaging_studies_clinic ON imaging_studies (clinic_id);
CREATE INDEX idx_imaging_studies_date ON imaging_studies (study_date);

CREATE TRIGGER trg_imaging_studies_updated_at
  BEFORE UPDATE ON imaging_studies
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

COMMENT ON TABLE imaging_studies IS 'X-Core medical imaging studies storage (patient_id optional until explicit assignment)';

CREATE TABLE imaging_series (
  id BIGSERIAL PRIMARY KEY,
  study_id BIGINT NOT NULL,
  series_number INT,
  modality VARCHAR(50) NOT NULL,
  description TEXT,
  body_part TEXT,
  slice_thickness DOUBLE PRECISION,
  pixel_spacing JSONB,
  kv DOUBLE PRECISION,
  ma DOUBLE PRECISION,
  exposure_time DOUBLE PRECISION,
  num_slices INT NOT NULL DEFAULT 0,
  folder_path TEXT NOT NULL,
  preview_image_url TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT fk_imaging_series_study
    FOREIGN KEY (study_id) REFERENCES imaging_studies(id) ON DELETE CASCADE
);

CREATE INDEX idx_imaging_series_study ON imaging_series (study_id);

COMMENT ON TABLE imaging_series IS 'DICOM and Morita series within imaging studies';

CREATE TABLE imaging_study_patient_assignments (
  id BIGSERIAL PRIMARY KEY,
  study_id BIGINT NOT NULL
    REFERENCES imaging_studies(id) ON DELETE CASCADE,
  previous_patient_id BIGINT
    REFERENCES xcore_patients(id) ON DELETE SET NULL,
  patient_id BIGINT NOT NULL
    REFERENCES xcore_patients(id) ON DELETE RESTRICT,
  assigned_by_dentist_id BIGINT NOT NULL
    REFERENCES xcore_users(id) ON DELETE RESTRICT,
  source VARCHAR(24) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT imaging_study_patient_assignments_source_check
    CHECK (source IN ('upload', 'manual'))
);

CREATE INDEX idx_imaging_study_patient_assignments_study
  ON imaging_study_patient_assignments (study_id, created_at DESC);
CREATE INDEX idx_imaging_study_patient_assignments_patient
  ON imaging_study_patient_assignments (patient_id);
CREATE INDEX idx_imaging_study_patient_assignments_dentist
  ON imaging_study_patient_assignments (assigned_by_dentist_id);

COMMENT ON TABLE imaging_study_patient_assignments IS
  'PHI audit history for assigning X-Core imaging studies to patients.';

CREATE TABLE study_shares (
  id BIGSERIAL PRIMARY KEY,
  study_id BIGINT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ(6) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT fk_study_shares_study
    FOREIGN KEY (study_id) REFERENCES imaging_studies(id) ON DELETE CASCADE
);

CREATE INDEX idx_study_shares_study ON study_shares (study_id);
CREATE INDEX idx_study_shares_expires_at ON study_shares (expires_at);

COMMENT ON TABLE study_shares IS 'Public share links for read-only X-Core studies';

CREATE TABLE study_dentist_shares (
  id BIGSERIAL PRIMARY KEY,
  study_id BIGINT NOT NULL,
  owner_dentist_id BIGINT NOT NULL,
  recipient_dentist_id BIGINT NOT NULL,
  created_by BIGINT NOT NULL,
  revoked_at TIMESTAMPTZ(6),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT fk_study_dentist_shares_study
    FOREIGN KEY (study_id) REFERENCES imaging_studies(id) ON DELETE CASCADE,
  CONSTRAINT fk_study_dentist_shares_owner
    FOREIGN KEY (owner_dentist_id) REFERENCES xcore_users(id) ON DELETE CASCADE,
  CONSTRAINT fk_study_dentist_shares_recipient
    FOREIGN KEY (recipient_dentist_id) REFERENCES xcore_users(id) ON DELETE CASCADE,
  CONSTRAINT fk_study_dentist_shares_created_by
    FOREIGN KEY (created_by) REFERENCES xcore_users(id) ON DELETE CASCADE,
  CONSTRAINT chk_study_dentist_shares_distinct_dentists
    CHECK (owner_dentist_id <> recipient_dentist_id)
);

CREATE UNIQUE INDEX unique_study_dentist_recipient
  ON study_dentist_shares (study_id, recipient_dentist_id);
CREATE INDEX idx_study_dentist_shares_study
  ON study_dentist_shares (study_id);
CREATE INDEX idx_study_dentist_shares_owner
  ON study_dentist_shares (owner_dentist_id);
CREATE INDEX idx_study_dentist_shares_recipient_active
  ON study_dentist_shares (recipient_dentist_id, revoked_at);

COMMENT ON TABLE study_dentist_shares IS
  'Authenticated X-Core study shares between active dentists in the same clinic';

CREATE TABLE study_annotations (
  id TEXT PRIMARY KEY,
  study_id BIGINT NOT NULL REFERENCES imaging_studies(id) ON DELETE CASCADE,
  series_uid TEXT NOT NULL,
  viewer_type TEXT NOT NULL,
  slice_axis TEXT,
  slice_index INTEGER,
  sop_instance_uid TEXT,
  instance_number INTEGER,
  frame_index INTEGER,
  image_index INTEGER,
  source_instance_key TEXT,
  type TEXT NOT NULL,
  coordinates JSONB NOT NULL,
  label TEXT,
  color TEXT,
  metadata JSONB DEFAULT '{}'::jsonb,
  review_status TEXT NOT NULL DEFAULT 'draft',
  reviewed_by BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ(6),
  reviewer_comment TEXT,
  confidence_score DOUBLE PRECISION NOT NULL DEFAULT 0.7,
  created_by BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT study_annotations_viewer_type_check
    CHECK (viewer_type IN ('2d', 'slice', '3d')),
  CONSTRAINT study_annotations_type_check
    CHECK (type IN ('arrow', 'circle', 'text', 'freehand', 'region', 'brush', 'measurement')),
  CONSTRAINT study_annotations_coordinates_object_check
    CHECK (jsonb_typeof(coordinates) = 'object'),
  CONSTRAINT study_annotations_metadata_object_check
    CHECK (metadata IS NULL OR jsonb_typeof(metadata) = 'object'),
  CONSTRAINT study_annotations_review_status_check
    CHECK (review_status IN ('draft', 'submitted', 'approved', 'rejected')),
  CONSTRAINT study_annotations_confidence_score_check
    CHECK (confidence_score >= 0 AND confidence_score <= 1)
);

CREATE INDEX idx_study_annotations_scope
  ON study_annotations (study_id, series_uid, viewer_type);
CREATE INDEX idx_study_annotations_instance_scope
  ON study_annotations (study_id, series_uid, viewer_type, source_instance_key);
CREATE INDEX idx_study_annotations_slice
  ON study_annotations (study_id, series_uid, viewer_type, slice_axis, slice_index);
CREATE INDEX idx_study_annotations_created_by
  ON study_annotations (created_by);
CREATE INDEX idx_study_annotations_review_status
  ON study_annotations (review_status);
CREATE INDEX idx_study_annotations_reviewed_by
  ON study_annotations (reviewed_by);

CREATE TRIGGER trg_study_annotations_updated_at
  BEFORE UPDATE ON study_annotations
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

COMMENT ON COLUMN study_annotations.source_instance_key IS
  'Canonical instance key to isolate annotations to specific 2D image instances.';

CREATE TABLE annotation_snapshots (
  id TEXT PRIMARY KEY,
  study_id BIGINT NOT NULL REFERENCES imaging_studies(id) ON DELETE CASCADE,
  series_uid TEXT NOT NULL,
  snapshot_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  created_by BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE CASCADE,
  note TEXT,
  annotations JSONB NOT NULL,
  feature_state JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX idx_annotation_snapshots_scope
  ON annotation_snapshots (study_id, series_uid, snapshot_at);
CREATE INDEX idx_annotation_snapshots_created_by
  ON annotation_snapshots (created_by);
