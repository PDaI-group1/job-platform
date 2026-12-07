BEGIN;

-- Jobs a user tracks (#24 Save jobs, #25 Track application status). Saving a
-- job creates a row with status 'saved'; the user moves it through the other
-- statuses and can keep a short note. One row per user and job.
CREATE TABLE IF NOT EXISTS applications (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    job_id BIGINT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'saved',
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT applications_user_job_uniq UNIQUE (user_id, job_id),
    CONSTRAINT applications_status_chk CHECK (
        status IN ('saved', 'applied', 'interview', 'offer', 'rejected', 'no_answer')
    ),
    CONSTRAINT applications_note_chk CHECK (note IS NULL OR char_length(note) <= 1000)
);

CREATE INDEX IF NOT EXISTS applications_user_idx ON applications (user_id, updated_at DESC);

DROP TRIGGER IF EXISTS applications_set_updated_at ON applications;
CREATE TRIGGER applications_set_updated_at
    BEFORE UPDATE ON applications
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMIT;
