-- Phase 4: additive email integration. No credentials or messages seeded.
CREATE TABLE mail_oauth_flows(state_hash TEXT PRIMARY KEY,actor_id TEXT NOT NULL REFERENCES users(id),verifier TEXT NOT NULL,shared INTEGER NOT NULL CHECK(shared IN(0,1)),expires_at INTEGER NOT NULL);
CREATE TABLE mailboxes(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id),google_sub TEXT NOT NULL,email TEXT NOT NULL COLLATE NOCASE,shared INTEGER NOT NULL CHECK(shared IN(0,1)),refresh_cipher TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),version INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(owner_id,google_sub,shared));
CREATE TABLE mailbox_grants(mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),user_id TEXT NOT NULL REFERENCES users(id),PRIMARY KEY(mailbox_id,user_id));
CREATE TABLE mail_history(id TEXT PRIMARY KEY,actor_id TEXT NOT NULL REFERENCES users(id),request_id TEXT NOT NULL,mailbox_id TEXT NOT NULL REFERENCES mailboxes(id),sender TEXT NOT NULL,recipient TEXT NOT NULL,cc TEXT NOT NULL DEFAULT '',subject TEXT NOT NULL,html TEXT NOT NULL,plain TEXT NOT NULL,attachments TEXT NOT NULL,template_version_id TEXT REFERENCES template_versions(id),lead_id TEXT REFERENCES leads(id),contact_id TEXT REFERENCES contacts(id),deal_id TEXT REFERENCES deals(id),mode TEXT NOT NULL CHECK(mode IN('send','draft')),status TEXT NOT NULL CHECK(status IN('pending','sent','drafted','failed','uncertain')),google_id TEXT,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(actor_id,request_id));
CREATE INDEX mail_history_actor ON mail_history(actor_id,created_at);
CREATE INDEX mail_history_lead ON mail_history(lead_id,created_at);
CREATE INDEX mail_history_contact ON mail_history(contact_id,created_at);
CREATE INDEX mail_history_deal ON mail_history(deal_id,created_at);
CREATE TABLE mail_drafts(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,content TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
ALTER TABLE templates ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
-- Publication is atomic; prior content is immutable.
CREATE TRIGGER email_version_immutable BEFORE UPDATE OF content,author_id,version,template_id ON template_versions WHEN OLD.content IS NOT NEW.content OR OLD.author_id IS NOT NEW.author_id OR OLD.version IS NOT NEW.version OR OLD.template_id IS NOT NEW.template_id BEGIN SELECT RAISE(ABORT,'immutable_template'); END;
CREATE TRIGGER email_publish AFTER UPDATE OF status ON template_versions WHEN NEW.status='published' AND OLD.status='draft' BEGIN
 UPDATE templates SET version=version+1 WHERE id=NEW.template_id;
END;
