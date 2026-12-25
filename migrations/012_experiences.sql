CREATE TABLE xcore_experiences (
    id BIGSERIAL PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('dentist', 'student')),
    name VARCHAR(80) NOT NULL,
    story VARCHAR(500) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ,
    UNIQUE (role, name, story)
);
