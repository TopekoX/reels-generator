-- Ideas, briefs and scripts. Approval is a status plus the hash of what was approved.
CREATE TABLE ideas (
  id              INTEGER PRIMARY KEY,
  research_run_id INTEGER REFERENCES research_runs(id) ON DELETE SET NULL,
  origin          TEXT    NOT NULL CHECK (origin IN ('generated','manual')),
  title           TEXT    NOT NULL,
  angle           TEXT    NOT NULL,
  pillar          TEXT    NOT NULL,
  hook            TEXT    NOT NULL,
  rationale       TEXT    NOT NULL,
  source_refs     TEXT    NOT NULL,
  status          TEXT    NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected','queued')),
  decision_note   TEXT,
  decided_at      INTEGER,
  queued_at       INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE TABLE briefs (
  idea_id    INTEGER PRIMARY KEY REFERENCES ideas(id) ON DELETE CASCADE,
  brief      TEXT    NOT NULL,
  idea_hash  TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE scripts (
  id            INTEGER PRIMARY KEY,
  idea_id       INTEGER NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
  version       INTEGER NOT NULL,
  content       TEXT    NOT NULL,
  content_hash  TEXT    NOT NULL,
  idea_hash     TEXT    NOT NULL,
  origin        TEXT    NOT NULL CHECK (origin IN ('generated','edited')),
  status        TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','rejected','superseded')),
  approved_hash TEXT,
  approved_at   INTEGER,
  decision_note TEXT,
  created_at    INTEGER NOT NULL,
  UNIQUE (idea_id, version)
);
