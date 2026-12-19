-- Phase 3: additive, no existing business records removed.
ALTER TABLE leads ADD COLUMN mutation_token TEXT;
ALTER TABLE users ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
CREATE TABLE role_permissions(role TEXT NOT NULL CHECK(role IN ('manager','sales')),permission TEXT NOT NULL,allowed INTEGER NOT NULL CHECK(allowed IN(0,1)),PRIMARY KEY(role,permission));
CREATE TRIGGER protect_last_admin BEFORE UPDATE OF role,active ON users WHEN OLD.role='admin' AND OLD.active=1 AND (NEW.role<>'admin' OR NEW.active=0) BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id<>OLD.id AND role='admin' AND active=1) THEN RAISE(ABORT,'last_admin') END;
END;
CREATE TABLE lead_fields(id TEXT PRIMARY KEY,label TEXT NOT NULL COLLATE NOCASE UNIQUE,kind TEXT NOT NULL CHECK(kind IN('text','number','date','checkbox')),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)));
CREATE TABLE lead_field_values(lead_id TEXT NOT NULL REFERENCES leads(id),field_id TEXT NOT NULL REFERENCES lead_fields(id),value TEXT NOT NULL,PRIMARY KEY(lead_id,field_id));
CREATE INDEX lead_field_search ON lead_field_values(field_id,value);
CREATE INDEX lead_email_owner ON leads(owner_id,lower(trim(email)));
-- Existing duplicates remain visible; new active duplicates are rejected within the same owner.
CREATE TRIGGER lead_duplicate_insert BEFORE INSERT ON leads WHEN NEW.archived_at IS NULL BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM leads l WHERE l.owner_id=NEW.owner_id AND l.archived_at IS NULL AND ((trim(NEW.email)<>'' AND lower(trim(l.email))=lower(trim(NEW.email))) OR (trim(NEW.email)='' AND trim(l.email)='' AND lower(trim(l.name))=lower(trim(NEW.name)) AND lower(trim(l.company))=lower(trim(NEW.company))))) THEN RAISE(ABORT,'duplicate_lead') END;
END;
CREATE TRIGGER lead_duplicate_update BEFORE UPDATE OF email,name,company,owner_id,archived_at ON leads WHEN NEW.archived_at IS NULL AND (NEW.email IS NOT OLD.email OR NEW.name IS NOT OLD.name OR NEW.company IS NOT OLD.company OR NEW.owner_id IS NOT OLD.owner_id OR OLD.archived_at IS NOT NULL) BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM leads l WHERE l.id<>NEW.id AND l.owner_id=NEW.owner_id AND l.archived_at IS NULL AND ((trim(NEW.email)<>'' AND lower(trim(l.email))=lower(trim(NEW.email))) OR (trim(NEW.email)='' AND trim(l.email)='' AND lower(trim(l.name))=lower(trim(NEW.name)) AND lower(trim(l.company))=lower(trim(NEW.company))))) THEN RAISE(ABORT,'duplicate_lead') END;
END;
CREATE TRIGGER lead_owner_guard BEFORE UPDATE OF owner_id ON leads WHEN NEW.owner_id<>OLD.owner_id BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.owner_id AND active=1 AND role IN('admin','manager','sales')) THEN RAISE(ABORT,'invalid_owner') END;
END;
CREATE TRIGGER lead_owner_activities AFTER UPDATE OF owner_id ON leads WHEN NEW.owner_id<>OLD.owner_id BEGIN
 UPDATE activities SET owner_id=NEW.owner_id,version=version+1 WHERE lead_id=NEW.id;
END;
-- Preserve a measured closing timestamp for new transitions; do not fabricate old closing dates.
ALTER TABLE deals ADD COLUMN closed_at TEXT;
CREATE TRIGGER deal_closed_insert AFTER INSERT ON deals WHEN (SELECT outcome FROM stages WHERE id=NEW.stage_id)<>'open' BEGIN
 UPDATE deals SET closed_at=CURRENT_TIMESTAMP WHERE id=NEW.id;
END;
CREATE TRIGGER deal_closed_update AFTER UPDATE OF stage_id ON deals WHEN NEW.stage_id<>OLD.stage_id BEGIN
 UPDATE deals SET closed_at=CASE WHEN (SELECT outcome FROM stages WHERE id=NEW.stage_id)='open' THEN NULL WHEN (SELECT outcome FROM stages WHERE id=NEW.stage_id)=(SELECT outcome FROM stages WHERE id=OLD.stage_id) THEN OLD.closed_at ELSE CURRENT_TIMESTAMP END WHERE id=NEW.id;
END;
CREATE TRIGGER stage_outcome_guard BEFORE UPDATE OF outcome ON stages WHEN NEW.outcome<>OLD.outcome AND EXISTS(SELECT 1 FROM deals WHERE stage_id=OLD.id) BEGIN SELECT RAISE(ABORT,'stage_outcome_in_use'); END;
CREATE TABLE sales_targets(owner_id TEXT NOT NULL REFERENCES users(id),month TEXT NOT NULL,currency TEXT NOT NULL,amount_minor INTEGER NOT NULL CHECK(amount_minor>=0),version INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(owner_id,month,currency));
CREATE TABLE workflow_rules(id TEXT PRIMARY KEY,name TEXT NOT NULL,event TEXT NOT NULL CHECK(event IN('lead_created','lead_qualified')),task_title TEXT NOT NULL,delay_days INTEGER NOT NULL CHECK(delay_days BETWEEN 0 AND 90),active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE workflow_runs(rule_id TEXT NOT NULL REFERENCES workflow_rules(id),lead_id TEXT NOT NULL REFERENCES leads(id),activity_id TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(rule_id,lead_id));
CREATE TRIGGER workflow_task AFTER INSERT ON workflow_runs BEGIN
 INSERT INTO activities(id,owner_id,lead_id,kind,title,due_at,notes) SELECT NEW.activity_id,l.owner_id,l.id,'task',w.task_title,strftime('%Y-%m-%dT%H:%M:%fZ','now','+'||w.delay_days||' days'),'Created by workflow: '||w.name FROM leads l JOIN workflow_rules w ON w.id=NEW.rule_id WHERE l.id=NEW.lead_id;
END;
CREATE TRIGGER workflow_new_lead AFTER INSERT ON leads WHEN NEW.archived_at IS NULL BEGIN
 INSERT OR IGNORE INTO workflow_runs(rule_id,lead_id,activity_id) SELECT id,NEW.id,lower(hex(randomblob(16))) FROM workflow_rules WHERE active=1 AND (event='lead_created' OR (event='lead_qualified' AND NEW.status='qualified'));
END;
CREATE TRIGGER workflow_qualified_lead AFTER UPDATE OF status ON leads WHEN NEW.status='qualified' AND OLD.status<>'qualified' AND NEW.archived_at IS NULL BEGIN
 INSERT OR IGNORE INTO workflow_runs(rule_id,lead_id,activity_id) SELECT id,NEW.id,lower(hex(randomblob(16))) FROM workflow_rules WHERE active=1 AND event='lead_qualified';
END;

CREATE TRIGGER contacts_restore_guard BEFORE UPDATE OF archived_at ON contacts WHEN OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL BEGIN
 SELECT CASE WHEN NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'restore_parent') END;
END;

CREATE TRIGGER deals_restore_guard BEFORE UPDATE OF archived_at ON deals WHEN OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL BEGIN
 SELECT CASE WHEN NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'restore_parent') END;
 SELECT CASE WHEN NEW.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contacts WHERE id=NEW.contact_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'restore_parent') END;
 SELECT CASE WHEN NEW.lead_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM leads WHERE id=NEW.lead_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'restore_parent') END;
END;

CREATE TRIGGER activities_restore_guard BEFORE UPDATE OF archived_at ON activities WHEN OLD.archived_at IS NOT NULL AND NEW.archived_at IS NULL BEGIN
 SELECT CASE WHEN NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'restore_parent') END;
 SELECT CASE WHEN NEW.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contacts WHERE id=NEW.contact_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'restore_parent') END;
 SELECT CASE WHEN NEW.deal_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM deals WHERE id=NEW.deal_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'restore_parent') END;
 SELECT CASE WHEN NEW.lead_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM leads WHERE id=NEW.lead_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'restore_parent') END;
END;
