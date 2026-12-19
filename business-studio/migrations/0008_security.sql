-- Deliberate session reset at migration: old sessions lack idle timestamps.
DELETE FROM sessions;
ALTER TABLE sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0;
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_idle ON sessions(last_seen);
CREATE TABLE request_buckets (
 bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL CHECK(hits>0), expires_at INTEGER NOT NULL
);
CREATE INDEX request_buckets_expiry ON request_buckets(expires_at);
CREATE INDEX IF NOT EXISTS audit_created ON audit_log(created_at DESC,id DESC);
