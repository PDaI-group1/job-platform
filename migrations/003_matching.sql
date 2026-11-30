BEGIN;

-- pgvector is already enabled in 001_create_jobs.sql, but guard for fresh
-- databases that run migrations in isolation.
CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------------------
-- Requirements extraction columns on jobs
-- ---------------------------------------------------------------------------
-- requirements        JSONB snapshot of JobRequirements returned by the AI.
-- requirements_status tracks extraction state: NULL = not attempted,
--                     'done' = extracted successfully, 'error' = failed.
-- requirements_error  error message when status = 'error'.
-- requirements_updated_at when the last extraction attempt finished.
-- requirements_hash   content_hash of the job at extraction time; used to
--                     detect stale extractions when the ad text changes.
-- requirements_model  model identifier used for extraction (e.g. 'gemini-2.5-flash-lite').

ALTER TABLE jobs
    ADD COLUMN IF NOT EXISTS requirements            JSONB,
    ADD COLUMN IF NOT EXISTS requirements_status     TEXT,
    ADD COLUMN IF NOT EXISTS requirements_error      TEXT,
    ADD COLUMN IF NOT EXISTS requirements_updated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS requirements_hash       TEXT,
    ADD COLUMN IF NOT EXISTS requirements_model      TEXT;

ALTER TABLE jobs
    ADD CONSTRAINT jobs_requirements_status_chk
        CHECK (requirements_status IS NULL OR requirements_status IN ('done', 'error'));

CREATE INDEX IF NOT EXISTS jobs_requirements_status_idx
    ON jobs (requirements_status);

-- ---------------------------------------------------------------------------
-- Skill embedding cache
-- ---------------------------------------------------------------------------
-- Computed embeddings are stored here so each skill is encoded only once
-- per model.  The matching pipeline writes on cache miss and reads on hit.

CREATE TABLE IF NOT EXISTS skill_embeddings (
    model      TEXT                     NOT NULL,
    skill      TEXT                     NOT NULL,
    embedding  vector(384)              NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (model, skill)
);

-- HNSW index for fast approximate nearest-neighbour search (cosine distance).
CREATE INDEX IF NOT EXISTS skill_embeddings_hnsw_idx
    ON skill_embeddings
    USING hnsw (embedding vector_cosine_ops);

COMMIT;
