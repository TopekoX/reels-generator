-- The publication calendar and collected analytics. Times are UTC milliseconds; the project timezone is only for display and input.
CREATE TABLE schedule_entries (
  id             INTEGER PRIMARY KEY,
  render_id      INTEGER NOT NULL REFERENCES renders(id),
  account_id     TEXT    NOT NULL,
  scheduled_for  INTEGER NOT NULL,
  run_at         INTEGER NOT NULL,
  timezone       TEXT    NOT NULL,
  choices        TEXT    NOT NULL,
  status         TEXT    NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','running','done','failed','missed','cancelled')),
  attempts       INTEGER NOT NULL DEFAULT 0,
  last_error     TEXT,
  publication_id INTEGER REFERENCES publications(id),
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL
);
-- One live entry per render and account; a cancelled one does not block a new one.
CREATE UNIQUE INDEX schedule_one_live ON schedule_entries (render_id, account_id) WHERE status <> 'cancelled';
CREATE INDEX schedule_due ON schedule_entries (status, run_at);

CREATE TABLE analytics_snapshots (
  id             INTEGER PRIMARY KEY,
  publication_id INTEGER NOT NULL REFERENCES publications(id),
  fetched_at     INTEGER NOT NULL,
  source         TEXT    NOT NULL,
  metrics        TEXT    NOT NULL
);
CREATE INDEX analytics_by_publication ON analytics_snapshots (publication_id, fetched_at);
