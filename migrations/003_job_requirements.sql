BEGIN;

-- AI-extracted requirements for a job posting (#17). The enrich_jobs script writes
-- one row per job; the worker reads them when matching CVs.
-- Contract: docs/cv-processing.md, section "Matches".
CREATE TABLE IF NOT EXISTS job_requirements (
    job_id BIGINT PRIMARY KEY REFERENCES jobs (id) ON DELETE CASCADE,

    -- ExtractResult.requirements.model_dump(mode="json") when done; NULL otherwise.
    requirements JSONB,
    -- Extraction lifecycle: pending → processing → done or failed.
    status TEXT NOT NULL,
    -- Short technical reason when failed. Never job text. Not shown to users.
    error TEXT,
    -- Model used for extraction, e.g. matching.llm.MODEL.
    model TEXT,
    -- jobs.content_hash at extraction time; used to detect stale requirements.
    source_hash TEXT,
    -- Incremented on every attempt; also guards against stale writes.
    attempts INTEGER NOT NULL DEFAULT 0,
    -- When the last successful extraction was written.
    extracted_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT job_requirements_status_chk CHECK (status IN ('pending', 'processing', 'done', 'failed')),
    -- requirements must be present when done.
    CONSTRAINT job_requirements_done_chk CHECK (status <> 'done' OR requirements IS NOT NULL)
);

DROP TRIGGER IF EXISTS job_requirements_set_updated_at ON job_requirements;
CREATE TRIGGER job_requirements_set_updated_at
    BEFORE UPDATE ON job_requirements
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
