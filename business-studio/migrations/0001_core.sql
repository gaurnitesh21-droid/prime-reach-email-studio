PRAGMA foreign_keys = ON;
CREATE TABLE users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL COLLATE NOCASE UNIQUE, google_sub TEXT UNIQUE,
 display_name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL CHECK(role IN ('admin','manager','sales','accounts')),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE oauth_flows (state_hash TEXT PRIMARY KEY, verifier TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL, country TEXT, website TEXT, industry TEXT, owner_id TEXT NOT NULL REFERENCES users(id), archived_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE contacts (id TEXT PRIMARY KEY, account_id TEXT REFERENCES accounts(id), name TEXT NOT NULL, email TEXT, phone TEXT, title TEXT, owner_id TEXT NOT NULL REFERENCES users(id), archived_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE leads (id TEXT PRIMARY KEY, name TEXT NOT NULL, company TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','contacted','qualified','unqualified','converted')), owner_id TEXT NOT NULL REFERENCES users(id), notes TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, archived_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX leads_owner_status ON leads(owner_id,status,archived_at);
CREATE TABLE pipelines (id TEXT PRIMARY KEY, name TEXT NOT NULL, archived_at TEXT);
CREATE TABLE stages (id TEXT PRIMARY KEY, pipeline_id TEXT NOT NULL REFERENCES pipelines(id), name TEXT NOT NULL, position INTEGER NOT NULL, probability INTEGER NOT NULL CHECK(probability BETWEEN 0 AND 100), UNIQUE(pipeline_id,position));
CREATE TABLE deals (id TEXT PRIMARY KEY, account_id TEXT REFERENCES accounts(id), contact_id TEXT REFERENCES contacts(id), lead_id TEXT REFERENCES leads(id), stage_id TEXT NOT NULL REFERENCES stages(id), title TEXT NOT NULL, currency TEXT NOT NULL CHECK(length(currency)=3), value_minor INTEGER NOT NULL DEFAULT 0 CHECK(value_minor>=0), owner_id TEXT NOT NULL REFERENCES users(id), expected_close TEXT, archived_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE activities (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), lead_id TEXT REFERENCES leads(id), deal_id TEXT REFERENCES deals(id), contact_id TEXT REFERENCES contacts(id), kind TEXT NOT NULL CHECK(kind IN ('call','meeting','task','email','note')), title TEXT NOT NULL, due_at TEXT, completed_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE audit_log (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX audit_entity ON audit_log(entity_type,entity_id,created_at);
CREATE TABLE templates (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('email','invoice')), name TEXT NOT NULL, archived_at TEXT);
CREATE TABLE template_versions (id TEXT PRIMARY KEY, template_id TEXT NOT NULL REFERENCES templates(id), version INTEGER NOT NULL, content TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','published','retired')), author_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(template_id,version));
CREATE UNIQUE INDEX one_published_template ON template_versions(template_id) WHERE status='published';
CREATE TABLE invoice_refs (id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, deal_id TEXT REFERENCES deals(id), template_version_id TEXT REFERENCES template_versions(id), drive_file_id TEXT, owner_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
INSERT INTO pipelines(id,name) VALUES ('default-b2b','B2B sales');
INSERT INTO stages(id,pipeline_id,name,position,probability) VALUES ('new','default-b2b','New enquiry',1,10),('qualified','default-b2b','Qualified',2,25),('offer','default-b2b','Quotation / PI',3,50),('negotiation','default-b2b','Negotiation',4,75),('won','default-b2b','Won',5,100),('lost','default-b2b','Lost',6,0);
