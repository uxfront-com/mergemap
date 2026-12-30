-- What a retry needs to know about a booked run: how often its job failed, and who runs it.
ALTER TABLE booked_runs ADD COLUMN IF NOT EXISTS failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE booked_runs ADD COLUMN IF NOT EXISTS reserved_by TEXT;

CREATE INDEX IF NOT EXISTS booked_runs_free ON booked_runs (due_at) WHERE reserved_by IS NULL;
