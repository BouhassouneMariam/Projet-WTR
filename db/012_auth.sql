BEGIN;

CREATE TABLE IF NOT EXISTS credentials (
    user_id text PRIMARY KEY REFERENCES users(business_id) ON DELETE CASCADE,
    password_hash text NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY,
    user_id text NOT NULL REFERENCES users(business_id) ON DELETE CASCADE,
    expires_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);

COMMIT;
