CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT        NOT NULL,
  password_hash TEXT        NOT NULL,
  role          TEXT        NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Emails are unique regardless of upper/lower case.
CREATE UNIQUE INDEX idx_users_email_lower ON users (lower(email));

-- Refresh tokens are stored as hashes, never in plain text.
CREATE TABLE refresh_tokens (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT        NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_refresh_tokens_user ON refresh_tokens (user_id);

-- Every link now belongs to a user. Old links stay with user_id = NULL (only admins can manage them).
ALTER TABLE links ADD COLUMN user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;

-- "Show me my links, newest first" is the main list query.
CREATE INDEX idx_links_user_id ON links (user_id, id DESC);
