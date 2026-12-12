-- X-Core multi-image analysis cases, canonical report renders (v2),
-- structured findings, instance-level identity, and immutable report versions.

CREATE TABLE xcore_analysis_cases (
  id UUID PRIMARY KEY,
  patient_id BIGINT NOT NULL REFERENCES xcore_patients(id) ON DELETE RESTRICT,
  created_by BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE RESTRICT,
  title VARCHAR(255) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'DRAFT',
  clinical_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  conclusion TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT xcore_analysis_cases_status_check
    CHECK (status IN ('DRAFT', 'FINALIZED')),
  CONSTRAINT xcore_analysis_cases_clinical_data_check
    CHECK (jsonb_typeof(clinical_data) = 'object')
);

CREATE INDEX idx_xcore_analysis_cases_owner
  ON xcore_analysis_cases (created_by, updated_at DESC);
CREATE INDEX idx_xcore_analysis_cases_patient
  ON xcore_analysis_cases (patient_id);

CREATE TRIGGER trg_xcore_analysis_cases_updated_at
  BEFORE UPDATE ON xcore_analysis_cases
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

CREATE TABLE xcore_analysis_case_items (
  id UUID PRIMARY KEY,
  case_id UUID NOT NULL REFERENCES xcore_analysis_cases(id) ON DELETE CASCADE,
  study_id BIGINT NOT NULL REFERENCES imaging_studies(id) ON DELETE RESTRICT,
  series_id BIGINT REFERENCES imaging_series(id) ON DELETE RESTRICT,
  series_uid TEXT NOT NULL,
  sop_instance_uid TEXT,
  instance_number INTEGER,
  frame_index INTEGER,
  image_index INTEGER,
  source_instance_key TEXT NOT NULL DEFAULT 'series:legacy',
  source_kind VARCHAR(16),
  viewer_type VARCHAR(16) NOT NULL DEFAULT '2d',
  radiograph_type VARCHAR(24) NOT NULL,
  tooth_numbers VARCHAR(3)[] NOT NULL DEFAULT ARRAY[]::VARCHAR(3)[],
  display_order INTEGER NOT NULL,
  title VARCHAR(255),
  findings TEXT,
  structured_findings JSONB NOT NULL DEFAULT '[]'::jsonb,
  render_storage_path TEXT,
  render_checksum VARCHAR(64),
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT xcore_case_items_radiograph_type_check
    CHECK (radiograph_type IN ('PERIAPICAL', 'PANORAMIC', 'BITEWING', 'OCCLUSAL', 'CEPHALOMETRIC', 'OTHER')),
  CONSTRAINT xcore_case_items_viewer_type_check
    CHECK (viewer_type IN ('2d', 'slice', '3d')),
  CONSTRAINT xcore_case_items_source_kind_check
    CHECK (source_kind IS NULL OR source_kind IN ('DICOM', 'STATIC_JPG', 'STATIC_PNG', 'MORITA')),
  CONSTRAINT xcore_case_items_order_check
    CHECK (display_order >= 0),
  CONSTRAINT xcore_case_items_frame_index_check
    CHECK (frame_index IS NULL OR frame_index >= 0),
  CONSTRAINT xcore_case_items_image_index_check
    CHECK (image_index IS NULL OR image_index >= 0),
  CONSTRAINT xcore_case_items_instance_number_check
    CHECK (instance_number IS NULL OR instance_number > 0),
  CONSTRAINT xcore_case_items_source_key_check
    CHECK (length(trim(source_instance_key)) > 0),
  CONSTRAINT xcore_case_items_periapical_teeth_check
    CHECK (radiograph_type <> 'PERIAPICAL' OR cardinality(tooth_numbers) > 0),
  CONSTRAINT xcore_case_items_tooth_numbers_check
    CHECK (tooth_numbers <@ ARRAY[
      '11','12','13','14','15','16','17','18',
      '21','22','23','24','25','26','27','28',
      '31','32','33','34','35','36','37','38',
      '41','42','43','44','45','46','47','48'
    ]::VARCHAR(3)[]),
  CONSTRAINT xcore_case_items_structured_findings_check
    CHECK (jsonb_typeof(structured_findings) = 'array'),
  CONSTRAINT xcore_analysis_case_items_order_unique
    UNIQUE (case_id, display_order),
  CONSTRAINT xcore_analysis_case_items_instance_unique
    UNIQUE (case_id, study_id, series_uid, source_instance_key)
);

CREATE INDEX idx_xcore_analysis_case_items_case
  ON xcore_analysis_case_items (case_id, display_order);
CREATE INDEX idx_xcore_analysis_case_items_study_scope
  ON xcore_analysis_case_items (study_id, series_uid, viewer_type);
CREATE INDEX idx_xcore_analysis_case_items_instance_scope
  ON xcore_analysis_case_items (study_id, series_uid, source_instance_key);

CREATE TRIGGER trg_xcore_analysis_case_items_updated_at
  BEFORE UPDATE ON xcore_analysis_case_items
  FOR EACH ROW EXECUTE FUNCTION xcore_set_updated_at();

COMMENT ON COLUMN xcore_analysis_case_items.render_storage_path IS
  'Backward-compatible pointer to the latest ANNOTATED render. Canonical render history is stored in xcore_analysis_case_item_renders.';
COMMENT ON COLUMN xcore_analysis_case_items.source_instance_key IS
  'Canonical identity for single 2D image/instance (sop:<uid>, sop:<uid>:frame:<idx>, series:<uid>:image:<idx>, or series:<uid>:legacy).';

CREATE TABLE xcore_analysis_case_item_renders (
  id UUID PRIMARY KEY,
  case_item_id UUID NOT NULL REFERENCES xcore_analysis_case_items(id) ON DELETE CASCADE,
  render_type VARCHAR(16) NOT NULL,
  storage_path TEXT NOT NULL,
  checksum VARCHAR(64) NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  mime_type VARCHAR(32) NOT NULL,
  render_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  analysis_fingerprint VARCHAR(64) NOT NULL,
  validation_result JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT xcore_case_item_renders_type_check
    CHECK (render_type IN ('CLEAN', 'ANNOTATED')),
  CONSTRAINT xcore_case_item_renders_dimensions_check
    CHECK (width >= 256 AND height >= 256),
  CONSTRAINT xcore_case_item_renders_metadata_check
    CHECK (jsonb_typeof(render_metadata) = 'object'),
  CONSTRAINT xcore_case_item_renders_validation_check
    CHECK (jsonb_typeof(validation_result) = 'object'),
  UNIQUE (case_item_id, render_type, checksum, analysis_fingerprint)
);

CREATE INDEX idx_xcore_case_item_renders_latest
  ON xcore_analysis_case_item_renders (case_item_id, render_type, created_at DESC);
CREATE INDEX idx_xcore_case_item_renders_fingerprint
  ON xcore_analysis_case_item_renders (case_item_id, analysis_fingerprint);

COMMENT ON TABLE xcore_analysis_case_item_renders IS
  'Immutable CLEAN and ANNOTATED report render revisions for one analysis-case item.';

CREATE TABLE xcore_analysis_reports (
  id UUID PRIMARY KEY,
  case_id UUID NOT NULL REFERENCES xcore_analysis_cases(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
  created_by BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE RESTRICT,
  storage_path TEXT NOT NULL,
  checksum VARCHAR(64) NOT NULL,
  case_snapshot JSONB NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT xcore_analysis_reports_version_check
    CHECK (version >= 1),
  CONSTRAINT xcore_analysis_reports_status_check
    CHECK (status IN ('DRAFT', 'FINAL')),
  CONSTRAINT xcore_analysis_reports_snapshot_check
    CHECK (jsonb_typeof(case_snapshot) = 'object'),
  UNIQUE (case_id, version)
);

CREATE INDEX idx_xcore_analysis_reports_case
  ON xcore_analysis_reports (case_id, version DESC);

CREATE TABLE xcore_analysis_report_items (
  id UUID PRIMARY KEY,
  report_id UUID NOT NULL REFERENCES xcore_analysis_reports(id) ON DELETE CASCADE,
  source_case_item_id UUID NOT NULL,
  display_order INTEGER NOT NULL,
  radiograph_type VARCHAR(24) NOT NULL,
  tooth_numbers VARCHAR(3)[] NOT NULL DEFAULT ARRAY[]::VARCHAR(3)[],
  title VARCHAR(255),
  findings TEXT,
  structured_findings JSONB NOT NULL DEFAULT '[]'::jsonb,
  study_id BIGINT NOT NULL,
  series_uid TEXT NOT NULL,
  sop_instance_uid TEXT,
  instance_number INTEGER,
  frame_index INTEGER,
  image_index INTEGER,
  source_instance_key TEXT,
  viewer_type VARCHAR(16) NOT NULL,
  annotation_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  measurement_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  render_storage_path TEXT NOT NULL,
  render_checksum VARCHAR(64) NOT NULL,
  render_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  clean_render_storage_path TEXT,
  clean_render_checksum VARCHAR(64),

  CONSTRAINT xcore_report_items_structured_findings_check
    CHECK (jsonb_typeof(structured_findings) = 'array'),
  CONSTRAINT xcore_analysis_report_items_annotations_check
    CHECK (jsonb_typeof(annotation_snapshot) = 'array'),
  CONSTRAINT xcore_analysis_report_items_measurements_check
    CHECK (jsonb_typeof(measurement_snapshot) = 'array'),
  CONSTRAINT xcore_report_items_render_metadata_check
    CHECK (jsonb_typeof(render_metadata) = 'object'),
  UNIQUE (report_id, display_order)
);
