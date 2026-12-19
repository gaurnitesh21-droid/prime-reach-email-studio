-- CRM phase 2: additive migration. Existing records remain intact.
ALTER TABLE audit_log ADD COLUMN detail TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE contacts ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE deals ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE deals ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE activities ADD COLUMN account_id TEXT REFERENCES accounts(id);
ALTER TABLE activities ADD COLUMN notes TEXT NOT NULL DEFAULT '';
ALTER TABLE activities ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE activities ADD COLUMN archived_at TEXT;
ALTER TABLE pipelines ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE pipelines ADD COLUMN mutation_token TEXT;
ALTER TABLE stages ADD COLUMN outcome TEXT NOT NULL DEFAULT 'open' CHECK(outcome IN ('open','won','lost'));
UPDATE stages SET outcome='won' WHERE id='won';
UPDATE stages SET outcome='lost' WHERE id='lost';
CREATE INDEX accounts_owner ON accounts(owner_id,archived_at);
CREATE INDEX contacts_account ON contacts(account_id,owner_id,archived_at);
CREATE INDEX deals_stage ON deals(stage_id,owner_id,archived_at);
CREATE INDEX deals_account ON deals(account_id);
CREATE INDEX deals_contact ON deals(contact_id);
CREATE INDEX activities_owner_due ON activities(owner_id,archived_at,completed_at,due_at);
CREATE INDEX activities_account ON activities(account_id);
CREATE INDEX activities_contact ON activities(contact_id);
CREATE INDEX activities_deal ON activities(deal_id);
CREATE INDEX activities_lead ON activities(lead_id);
CREATE TABLE lead_conversions (
 lead_id TEXT PRIMARY KEY REFERENCES leads(id), account_id TEXT NOT NULL REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED,
 contact_id TEXT NOT NULL REFERENCES contacts(id) DEFERRABLE INITIALLY DEFERRED,
 deal_id TEXT REFERENCES deals(id) DEFERRABLE INITIALLY DEFERRED,
 actor_id TEXT NOT NULL REFERENCES users(id), lead_version INTEGER NOT NULL,
 new_account INTEGER NOT NULL CHECK(new_account IN (0,1)),
 account_name TEXT NOT NULL, deal_title TEXT, stage_id TEXT REFERENCES stages(id),
 currency TEXT, value_minor INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
-- One statement, one atomic conversion. No partial account/contact/deal if any validation fails.
CREATE TRIGGER convert_lead AFTER INSERT ON lead_conversions BEGIN
 SELECT CASE WHEN NOT EXISTS (
  SELECT 1 FROM leads l JOIN users u ON u.id=NEW.actor_id
  WHERE l.id=NEW.lead_id AND l.version=NEW.lead_version AND l.status='qualified' AND l.archived_at IS NULL
  AND u.active=1 AND (u.role IN ('admin','manager') OR (u.role='sales' AND u.id=l.owner_id))
 ) THEN RAISE(ABORT,'conversion_conflict') END;
 INSERT INTO accounts(id,name,country,owner_id)
 SELECT NEW.account_id,NEW.account_name,l.country,l.owner_id FROM leads l WHERE l.id=NEW.lead_id AND NEW.new_account=1;
 SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM accounts a JOIN leads l ON l.id=NEW.lead_id WHERE a.id=NEW.account_id AND a.owner_id=l.owner_id AND a.archived_at IS NULL) THEN RAISE(ABORT,'invalid_account') END;
 INSERT INTO contacts(id,account_id,name,email,owner_id)
 SELECT NEW.contact_id,NEW.account_id,l.name,l.email,l.owner_id FROM leads l WHERE l.id=NEW.lead_id;
 INSERT INTO deals(id,account_id,contact_id,lead_id,stage_id,title,currency,value_minor,owner_id,notes)
 SELECT NEW.deal_id,NEW.account_id,NEW.contact_id,l.id,NEW.stage_id,NEW.deal_title,NEW.currency,NEW.value_minor,l.owner_id,l.notes
 FROM leads l WHERE l.id=NEW.lead_id AND NEW.deal_id IS NOT NULL;
 UPDATE leads SET status='converted',version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=NEW.lead_id;
 INSERT INTO audit_log(id,actor_id,action,entity_type,entity_id) VALUES (lower(hex(randomblob(16))),NEW.actor_id,'convert','lead',NEW.lead_id);
END;
-- Preserve the source lead and prevent status rollback after conversion.
CREATE TRIGGER converted_lead_immutable BEFORE UPDATE ON leads WHEN OLD.status='converted' BEGIN SELECT RAISE(ABORT,'converted_lead_immutable'); END;
-- Prevent archiving a company/contact while active dependent commercial records exist.
CREATE TRIGGER account_archive_guard BEFORE UPDATE OF archived_at ON accounts WHEN NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM contacts WHERE account_id=OLD.id AND archived_at IS NULL) OR EXISTS(SELECT 1 FROM deals WHERE account_id=OLD.id AND archived_at IS NULL) THEN RAISE(ABORT,'active_dependents') END;
END;
CREATE TRIGGER contact_archive_guard BEFORE UPDATE OF archived_at ON contacts WHEN NEW.archived_at IS NOT NULL AND OLD.archived_at IS NULL BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM deals WHERE contact_id=OLD.id AND archived_at IS NULL) THEN RAISE(ABORT,'active_dependents') END;
END;
CREATE TRIGGER contact_link_insert BEFORE INSERT ON contacts WHEN NEW.account_id IS NOT NULL BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_account') END;
END;
CREATE TRIGGER contact_link_update BEFORE UPDATE OF account_id ON contacts WHEN NEW.account_id IS NOT OLD.account_id BEGIN
 SELECT CASE WHEN NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_account') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM deals WHERE contact_id=OLD.id AND account_id IS NOT NEW.account_id) THEN RAISE(ABORT,'linked_deals') END;
END;
CREATE TRIGGER deal_link_insert BEFORE INSERT ON deals BEGIN
 SELECT CASE WHEN NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_account') END;
 SELECT CASE WHEN NEW.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contacts WHERE id=NEW.contact_id AND owner_id=NEW.owner_id AND account_id IS NEW.account_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_contact') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE s.id=NEW.stage_id AND p.archived_at IS NULL) THEN RAISE(ABORT,'invalid_stage') END;
END;
CREATE TRIGGER deal_link_update BEFORE UPDATE OF account_id,contact_id,stage_id ON deals BEGIN
 SELECT CASE WHEN NEW.account_id IS NOT OLD.account_id AND NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_account') END;
 SELECT CASE WHEN (NEW.contact_id IS NOT OLD.contact_id OR NEW.account_id IS NOT OLD.account_id) AND NEW.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contacts WHERE id=NEW.contact_id AND owner_id=NEW.owner_id AND account_id IS NEW.account_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_contact') END;
 SELECT CASE WHEN NEW.stage_id IS NOT OLD.stage_id AND NOT EXISTS(SELECT 1 FROM stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE s.id=NEW.stage_id AND p.archived_at IS NULL) THEN RAISE(ABORT,'invalid_stage') END;
END;

CREATE TRIGGER activity_link_insert BEFORE INSERT ON activities BEGIN
 SELECT CASE WHEN (NEW.account_id IS NOT NULL)+(NEW.contact_id IS NOT NULL)+(NEW.deal_id IS NOT NULL)+(NEW.lead_id IS NOT NULL)>1 THEN RAISE(ABORT,'invalid_activity_link') END;
 SELECT CASE WHEN NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_activity_link') END;
 SELECT CASE WHEN NEW.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contacts WHERE id=NEW.contact_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_activity_link') END;
 SELECT CASE WHEN NEW.deal_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM deals WHERE id=NEW.deal_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_activity_link') END;
 SELECT CASE WHEN NEW.lead_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM leads WHERE id=NEW.lead_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_activity_link') END;
END;
CREATE TRIGGER activity_link_update BEFORE UPDATE OF account_id,contact_id,deal_id,lead_id ON activities WHEN NEW.account_id IS NOT OLD.account_id OR NEW.contact_id IS NOT OLD.contact_id OR NEW.deal_id IS NOT OLD.deal_id OR NEW.lead_id IS NOT OLD.lead_id BEGIN
 SELECT CASE WHEN (NEW.account_id IS NOT NULL)+(NEW.contact_id IS NOT NULL)+(NEW.deal_id IS NOT NULL)+(NEW.lead_id IS NOT NULL)>1 THEN RAISE(ABORT,'invalid_activity_link') END;
 SELECT CASE WHEN NEW.account_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM accounts WHERE id=NEW.account_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_activity_link') END;
 SELECT CASE WHEN NEW.contact_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM contacts WHERE id=NEW.contact_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_activity_link') END;
 SELECT CASE WHEN NEW.deal_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM deals WHERE id=NEW.deal_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_activity_link') END;
 SELECT CASE WHEN NEW.lead_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM leads WHERE id=NEW.lead_id AND owner_id=NEW.owner_id AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_activity_link') END;
END;
