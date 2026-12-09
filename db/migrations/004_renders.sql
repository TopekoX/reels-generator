-- One row per distinct production input. Re-rendering the same input updates the row.
CREATE TABLE renders (
  id          INTEGER PRIMARY KEY,
  idea_id     INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  script_id   INTEGER NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
  input_hash  TEXT    NOT NULL UNIQUE,
  status      TEXT    NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  job_id      INTEGER,
  dir         TEXT,
  metadata    TEXT,
  error       TEXT,
  created_at  INTEGER NOT NULL,
  started_at  INTEGER,
  finished_at INTEGER
);
CREATE INDEX renders_idea ON renders (idea_id);
