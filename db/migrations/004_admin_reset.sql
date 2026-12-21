-- One-time admin password reset links, issued only to the owner's Telegram chat.
CREATE TABLE admin_reset_tokens (
  token_hash  TEXT PRIMARY KEY,
  admin_id    UUID NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
