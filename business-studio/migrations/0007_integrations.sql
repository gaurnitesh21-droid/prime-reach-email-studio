-- Independent least-privilege Google connections, replay-safe lead intake and PI archive receipts.
CREATE TABLE integration_oauth_flows (
 state_hash TEXT PRIMARY KEY, actor_id TEXT NOT NULL REFERENCES users(id),
 service TEXT NOT NULL CHECK(service IN('calendar','contacts')), verifier TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE google_connections (
 owner_id TEXT NOT NULL REFERENCES users(id), service TEXT NOT NULL CHECK(service IN('calendar','contacts')),
 google_sub TEXT NOT NULL, email TEXT NOT NULL, refresh_cipher TEXT NOT NULL,
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)), updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(owner_id,service)
);
CREATE TABLE calendar_exports (
 activity_id TEXT NOT NULL REFERENCES activities(id), owner_id TEXT NOT NULL REFERENCES users(id),
 event_id TEXT NOT NULL, exported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(activity_id,owner_id)
);
CREATE TABLE google_contact_imports (
 owner_id TEXT NOT NULL REFERENCES users(id), resource_name TEXT NOT NULL,
 contact_id TEXT NOT NULL REFERENCES contacts(id), imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(owner_id,resource_name)
);
CREATE TABLE inbound_lead_events (
 event_id TEXT PRIMARY KEY, body_hash TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN('website','whatsapp','partner')),
 lead_id TEXT NOT NULL UNIQUE REFERENCES leads(id) DEFERRABLE INITIALLY DEFERRED,
 received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE pi_drive_archives (
 pi_id TEXT PRIMARY KEY REFERENCES pi_documents(id), file_id TEXT NOT NULL UNIQUE,
 folder_id TEXT NOT NULL, sha256 TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('reserved','archived')),
 actor_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, archived_at TEXT
);
CREATE INDEX reminder_due ON activities(owner_id,due_at) WHERE archived_at IS NULL AND completed_at IS NULL;
