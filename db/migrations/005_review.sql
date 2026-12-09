-- Review of a finished render: automated checks, decisions, and approvals bound to hashes.
ALTER TABLE renders ADD COLUMN review_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (review_status IN ('pending','revision_required','approved','rejected'));

CREATE TABLE qc_reports (
  id           INTEGER PRIMARY KEY,
  render_id    INTEGER NOT NULL REFERENCES renders(id) ON DELETE CASCADE,
  video_hash   TEXT    NOT NULL,
  caption_hash TEXT    NOT NULL,
  report       TEXT    NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX qc_reports_render ON qc_reports (render_id);

-- One row per approval. "Active" means revoked_at IS NULL. Nothing is deleted.
CREATE TABLE approvals (
  id            INTEGER PRIMARY KEY,
  render_id     INTEGER NOT NULL REFERENCES renders(id) ON DELETE CASCADE,
  video_hash    TEXT    NOT NULL,
  caption_hash  TEXT    NOT NULL,
  script_hash   TEXT    NOT NULL,
  qc_report_id  INTEGER NOT NULL REFERENCES qc_reports(id),
  disclosures   TEXT    NOT NULL,
  warnings_ack  TEXT    NOT NULL,
  note          TEXT,
  created_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  revoked_note  TEXT
);
CREATE UNIQUE INDEX approvals_one_active ON approvals (render_id) WHERE revoked_at IS NULL;

CREATE TABLE review_events (
  id        INTEGER PRIMARY KEY,
  render_id INTEGER NOT NULL REFERENCES renders(id) ON DELETE CASCADE,
  kind      TEXT    NOT NULL CHECK (kind IN ('qc_run','approved','revision_requested','rejected','revoked','invalidated')),
  note      TEXT,
  at        INTEGER NOT NULL
);
