CREATE TABLE competitors (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL UNIQUE,
  niche      TEXT    NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE competitor_urls (
  competitor_id INTEGER NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  url           TEXT    NOT NULL,
  UNIQUE (competitor_id, url)
);
-- Reference videos. There are deliberately no view/like columns.
CREATE TABLE competitor_videos (
  id            INTEGER PRIMARY KEY,
  competitor_id INTEGER REFERENCES competitors(id) ON DELETE SET NULL,
  url           TEXT    NOT NULL UNIQUE,
  title         TEXT,
  transcript    TEXT,
  notes         TEXT,
  analysis      TEXT,
  analyzed_at   INTEGER,
  added_at      INTEGER NOT NULL
);
CREATE TABLE research_runs (
  id          INTEGER PRIMARY KEY,
  request     TEXT    NOT NULL,
  status      TEXT    NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  report      TEXT,
  error       TEXT,
  created_at  INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE TABLE sources (
  run_id       INTEGER NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  ref          TEXT    NOT NULL,
  kind         TEXT    NOT NULL CHECK (kind IN ('web','document','video','competitor')),
  url          TEXT,
  title        TEXT    NOT NULL,
  published_at TEXT,
  retrieved_at TEXT    NOT NULL,
  excerpts     TEXT    NOT NULL,
  content_hash TEXT    NOT NULL,
  PRIMARY KEY (run_id, ref)
);
CREATE TABLE findings (
  id         INTEGER PRIMARY KEY,
  run_id     INTEGER NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  text       TEXT    NOT NULL,
  confidence TEXT    NOT NULL
);
CREATE TABLE finding_sources (
  finding_id INTEGER NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
  run_id     INTEGER NOT NULL,
  ref        TEXT    NOT NULL,
  FOREIGN KEY (run_id, ref) REFERENCES sources(run_id, ref) ON DELETE CASCADE
);
-- One row per API call, so failed runs still count against the budget.
CREATE TABLE llm_usage (
  id       INTEGER PRIMARY KEY,
  run_id   INTEGER REFERENCES research_runs(id) ON DELETE SET NULL,
  at       INTEGER NOT NULL,
  model    TEXT    NOT NULL,
  usage    TEXT    NOT NULL,
  cost_usd REAL    NOT NULL
);
