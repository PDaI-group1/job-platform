BEGIN;

-- pgvector is already enabled in 001_create_jobs.sql, but guard for fresh
-- databases that run migrations in isolation.
CREATE EXTENSION IF NOT EXISTS vector;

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

-- HNSW index for future similarity search (e.g. find skills similar to a query).
-- Current lookups use the primary key (model, skill) and do not need this index.
CREATE INDEX IF NOT EXISTS skill_embeddings_hnsw_idx
    ON skill_embeddings
    USING hnsw (embedding vector_cosine_ops);

COMMIT;
