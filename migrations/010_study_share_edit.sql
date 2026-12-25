ALTER TABLE study_dentist_shares ADD COLUMN can_edit BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE study_annotations ADD COLUMN updated_by BIGINT REFERENCES xcore_users(id) ON DELETE SET NULL;
