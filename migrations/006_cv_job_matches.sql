BEGIN;

-- How well a CV fits a job (#20, #21). The matching worker writes one row per
-- (CV, job) with matching.match.match_cv_to_job once the CV profile is done;
-- the API only reads them. Contract: docs/cv-processing.md, section "Matches".
CREATE TABLE IF NOT EXISTS cv_job_matches (
    cv_id BIGINT NOT NULL REFERENCES cvs (id) ON DELETE CASCADE,
    job_id BIGINT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,

    -- MatchResult.score: 0–100, NULL when the job has no must-have skills.
    score NUMERIC(5, 2),
    -- MatchResult.model_dump(mode="json"): must_have, nice_to_have, languages, note.
    result JSONB NOT NULL,
    -- Embedding model the result was computed with.
    model TEXT,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    PRIMARY KEY (cv_id, job_id),
    CONSTRAINT cv_job_matches_score_chk CHECK (score IS NULL OR score BETWEEN 0 AND 100)
);

-- Best matches of a CV first.
CREATE INDEX IF NOT EXISTS cv_job_matches_cv_score_idx
    ON cv_job_matches (cv_id, score DESC NULLS LAST);

-- Set by the worker when it has written all matches of a CV.
ALTER TABLE cvs ADD COLUMN IF NOT EXISTS matches_updated_at TIMESTAMPTZ;

COMMIT;
