ALTER TABLE xcore_experiences
    ALTER COLUMN published_at SET DEFAULT now();

UPDATE xcore_experiences
SET published_at = COALESCE(published_at, created_at, now())
WHERE published_at IS NULL
  AND email IS NOT NULL
  AND btrim(email) <> '';
