BEGIN;

CREATE TABLE IF NOT EXISTS job_requirements (
    job_id BIGINT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,
    must_have_skills TEXT[] NOT NULL DEFAULT '{}',
    nice_to_have_skills TEXT[] NOT NULL DEFAULT '{}',
    seniority TEXT,
    required_languages TEXT[] NOT NULL DEFAULT '{}',
    model TEXT NOT NULL,
    source_hash TEXT,
    extracted_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT job_requirements_seniority_chk CHECK (
        seniority IS NULL OR seniority IN ('junior', 'mid', 'senior', 'lead')
    )
);

COMMIT;
