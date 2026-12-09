-- Platform tokens (encrypted) and publications. One publication per (render, account), ever.
CREATE TABLE platform_tokens (
  account_id    TEXT PRIMARY KEY,
  platform      TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  scope         TEXT NOT NULL,
  obtained_at   INTEGER NOT NULL
);

CREATE TABLE publications (
  id                INTEGER PRIMARY KEY,
  render_id         INTEGER NOT NULL REFERENCES renders(id),
  account_id        TEXT    NOT NULL,
  platform          TEXT    NOT NULL,
  approval_id       INTEGER NOT NULL REFERENCES approvals(id),
  choices           TEXT    NOT NULL,
  status            TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','uploading','published','failed','unknown')),
  job_id            INTEGER,
  -- Saved as soon as the platform opens an upload session, before any bytes are sent.
  session_uri       TEXT,
  bytes_total       INTEGER,
  platform_video_id TEXT,
  platform_url      TEXT,
  privacy_actual    TEXT,
  notes             TEXT    NOT NULL DEFAULT '[]',
  error             TEXT,
  attempts          INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  published_at      INTEGER,
  UNIQUE (render_id, account_id)
);
CREATE UNIQUE INDEX publications_video ON publications (platform, platform_video_id) WHERE platform_video_id IS NOT NULL;
