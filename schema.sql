CREATE TABLE IF NOT EXISTS events (
  sync_hash TEXT NOT NULL,
  event_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (sync_hash, event_id)
);

CREATE INDEX IF NOT EXISTS idx_events_sync_received
  ON events(sync_hash, received_at, event_id);
