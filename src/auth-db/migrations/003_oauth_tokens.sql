CREATE TABLE IF NOT EXISTS oauth_tokens (
  provider TEXT PRIMARY KEY,
  access_token TEXT NOT NULL DEFAULT '',
  refresh_token TEXT NOT NULL DEFAULT '',
  expires_at TEXT,
  connected_email TEXT NOT NULL DEFAULT '',
  connected_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
