-- Phase 6: URL-only derived clinical captures (0 image bytes stored in PostgreSQL).
-- Images are persisted as content-addressed lossless WebP (VP8L) blobs via CaptureBlobStore.

CREATE TABLE derived_captures (
  id UUID PRIMARY KEY,
  study_id BIGINT NOT NULL REFERENCES imaging_studies(id) ON DELETE CASCADE,
  dentist_id BIGINT NOT NULL REFERENCES xcore_users(id) ON DELETE RESTRICT,
  clinic_id BIGINT REFERENCES xcore_clinics(id) ON DELETE SET NULL,
  case_id UUID REFERENCES xcore_analysis_cases(id) ON DELETE SET NULL,
  series_uid TEXT NOT NULL,
  title VARCHAR(255) NOT NULL,
  capture_mode VARCHAR(24) NOT NULL,
  image_url TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  mime_type VARCHAR(32) NOT NULL DEFAULT 'image/webp',
  byte_size BIGINT NOT NULL,
  width_px INTEGER NOT NULL,
  height_px INTEGER NOT NULL,
  pixel_spacing_mm DOUBLE PRECISION NOT NULL,
  provenance_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

  CONSTRAINT derived_captures_mode_check
    CHECK (capture_mode IN ('ortho_3d', 'xray_slab', 'mpr_native')),
  CONSTRAINT derived_captures_dimensions_check
    CHECK (width_px >= 64 AND width_px <= 4096 AND height_px >= 64 AND height_px <= 4096),
  CONSTRAINT derived_captures_byte_size_check
    CHECK (byte_size > 0),
  CONSTRAINT derived_captures_spacing_check
    CHECK (pixel_spacing_mm >= 0.001 AND pixel_spacing_mm <= 5.0),
  CONSTRAINT derived_captures_provenance_check
    CHECK (jsonb_typeof(provenance_json) = 'object')
);

CREATE INDEX idx_derived_captures_study_created
  ON derived_captures (study_id, created_at DESC);
CREATE INDEX idx_derived_captures_case
  ON derived_captures (case_id);
CREATE INDEX idx_derived_captures_clinic_sha256
  ON derived_captures (COALESCE(clinic_id, 0), sha256);
CREATE INDEX idx_derived_captures_storage_key
  ON derived_captures (storage_key);
