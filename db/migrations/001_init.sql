-- Background jobs. Times are UTC epoch milliseconds.
CREATE TABLE jobs (
  id              INTEGER PRIMARY KEY,
  type            TEXT    NOT NULL,
  payload         TEXT    NOT NULL,
  idempotency_key TEXT    NOT NULL UNIQUE,
  status          TEXT    NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  run_at          INTEGER NOT NULL,
  attempts        INTEGER NOT NULL DEFAULT 0,
  max_attempts    INTEGER NOT NULL CHECK (max_attempts >= 1),
  lease_until     INTEGER,
  last_error      TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX jobs_due ON jobs (status, run_at);
