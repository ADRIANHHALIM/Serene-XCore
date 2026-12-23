-- Pixel sizes remembered per X-ray machine, so a clinic calibrates once and every later
-- picture of the same machine and size opens with a scale. Applied on reading and never
-- copied into a study: correcting or removing an entry corrects every picture at once.

CREATE TABLE xcore_device_scales (
  id BIGSERIAL PRIMARY KEY,
  -- Belongs to the clinic of the study, or to its owner when the study has no clinic.
  clinic_id BIGINT REFERENCES xcore_clinics(id) ON DELETE CASCADE,
  owner_user_id BIGINT REFERENCES xcore_users(id) ON DELETE CASCADE,
  device_key TEXT NOT NULL,
  -- NULL when the file names no machine: then only the picture size matches, which is
  -- enough to offer the scale but not to apply it.
  device_label TEXT,
  mm_per_pixel DOUBLE PRECISION NOT NULL,
  reference_label TEXT,
  reference_length_mm DOUBLE PRECISION,
  set_by BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL,
  set_at TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT xcore_device_scales_one_owner_check CHECK (num_nonnulls(clinic_id, owner_user_id) = 1),
  CONSTRAINT xcore_device_scales_range_check CHECK (mm_per_pixel >= 0.005 AND mm_per_pixel <= 5)
);

CREATE UNIQUE INDEX uq_xcore_device_scales_clinic
  ON xcore_device_scales (clinic_id, device_key) WHERE clinic_id IS NOT NULL;
CREATE UNIQUE INDEX uq_xcore_device_scales_owner
  ON xcore_device_scales (owner_user_id, device_key) WHERE owner_user_id IS NOT NULL;
