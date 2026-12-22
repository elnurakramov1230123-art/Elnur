-- Instagram autopublishing: queue of posts/Reels published through the Graph API
-- by the worker and by /api/cron/instagram (which also wakes the free Render server).
ALTER TABLE content_posts DROP CONSTRAINT IF EXISTS content_posts_status_check;
ALTER TABLE content_posts ADD CONSTRAINT content_posts_status_check
  CHECK (status IN ('draft','approved','publishing','published','failed','cancelled'));
ALTER TABLE content_posts
  ADD COLUMN slug          TEXT UNIQUE,
  ADD COLUMN title         TEXT,
  ADD COLUMN container_id  TEXT,
  ADD COLUMN attempts      INT NOT NULL DEFAULT 0,
  ADD COLUMN next_try_at   TIMESTAMPTZ,
  ADD COLUMN published_at  TIMESTAMPTZ,
  ADD COLUMN permalink     TEXT,
  ADD COLUMN updated_at    TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX content_posts_due ON content_posts (status, scheduled_for);

-- The owner gave a standing OK (2026-12-21) to publish NUR Beauty content on the
-- connected Instagram account without asking per post. The kill switch and the
-- admin toggle still stop it at any time.
UPDATE settings SET value='true', updated_by='migration:005', updated_at=now() WHERE key='autopublish_instagram';
