-- Phase 8E: Distinguish independent direct study shares from case-bundled study shares
-- so revoking a case share never revokes a previously granted direct study share.

ALTER TABLE study_dentist_shares
  ADD COLUMN IF NOT EXISTS source VARCHAR(24) NOT NULL DEFAULT 'direct';

ALTER TABLE study_dentist_shares
  DROP CONSTRAINT IF EXISTS study_dentist_shares_source_check;

ALTER TABLE study_dentist_shares
  ADD CONSTRAINT study_dentist_shares_source_check CHECK (
    source IN ('direct', 'case_bundle')
  );
