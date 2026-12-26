CREATE TABLE IF NOT EXISTS study_sessions (
  id TEXT PRIMARY KEY,
  task TEXT NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  started INTEGER NOT NULL,
  ended INTEGER CHECK (ended >= started),
  carry INTEGER NOT NULL CHECK (carry BETWEEN 0 AND 59999),
  credited INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS single_timer ON study_sessions((1)) WHERE ended IS NULL;
CREATE INDEX IF NOT EXISTS task_sessions ON study_sessions(task,started DESC);
