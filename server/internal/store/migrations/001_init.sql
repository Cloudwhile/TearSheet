CREATE TABLE IF NOT EXISTS relay_sessions (
    short_id           TEXT PRIMARY KEY,
    upload_token_hash  BYTEA NOT NULL,
    owner_token_hash   BYTEA NOT NULL,
    password_hash      BYTEA,
    allow_guest_append BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at         TIMESTAMPTZ NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE relay_sessions ADD COLUMN IF NOT EXISTS password_hash BYTEA;

CREATE INDEX IF NOT EXISTS idx_relay_sessions_exp
    ON relay_sessions (expires_at);

CREATE TABLE IF NOT EXISTS shared_sheets (
    short_id           TEXT PRIMARY KEY,
    owner_token_hash   BYTEA NOT NULL,
    password_hash      BYTEA,
    sheet_json         JSONB NOT NULL,
    allow_guest_append BOOLEAN NOT NULL DEFAULT FALSE,
    rev                BIGINT NOT NULL DEFAULT 1,
    expires_at         TIMESTAMPTZ NOT NULL,
    revoked_at         TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE shared_sheets ADD COLUMN IF NOT EXISTS password_hash BYTEA;

CREATE TABLE IF NOT EXISTS share_applied_ops (
    short_id   TEXT NOT NULL REFERENCES shared_sheets(short_id) ON DELETE CASCADE,
    op_id      TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (short_id, op_id)
);

CREATE INDEX IF NOT EXISTS idx_shared_sheets_active_exp
    ON shared_sheets (expires_at)
    WHERE revoked_at IS NULL;
