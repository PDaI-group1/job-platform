BEGIN;

-- User accounts (#23). Passwords are stored only as scrypt hashes.
CREATE TABLE IF NOT EXISTS users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nickname TEXT NOT NULL,
    email TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT users_nickname_chk CHECK (nickname ~ '^[A-Za-z0-9_.-]{3,30}$'),
    CONSTRAINT users_email_chk CHECK (
        char_length(email) BETWEEN 3 AND 254 AND email ~ '^[^@\s]+@[^@\s]+$'
    )
);

-- Nicknames and emails are unique ignoring case.
CREATE UNIQUE INDEX IF NOT EXISTS users_nickname_uniq ON users (lower(nickname));
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uniq ON users (lower(email));

DROP TRIGGER IF EXISTS users_set_updated_at ON users;
CREATE TRIGGER users_set_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Login sessions. The client keeps a random token; only its SHA-256 is stored.
CREATE TABLE IF NOT EXISTS sessions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,

    CONSTRAINT sessions_token_hash_uniq UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

-- CVs belong to an account now. They were read and deleted with a temporary
-- access token before (docs/decisions/cv-temporary-access-token.md, superseded).
-- CVs uploaded that way have no owner and are removed; upload was switched off
-- outside of development, so this only affects local test data.
ALTER TABLE cvs ADD COLUMN IF NOT EXISTS user_id BIGINT REFERENCES users (id) ON DELETE CASCADE;
DELETE FROM cvs WHERE user_id IS NULL;
ALTER TABLE cvs ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE cvs DROP COLUMN IF EXISTS access_token_hash;

CREATE INDEX IF NOT EXISTS cvs_user_idx ON cvs (user_id, created_at DESC);

COMMIT;
