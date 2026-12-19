-- Commercial master data and immutable PI snapshots. D1 is the transactional source.
CREATE TABLE pi_masters (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('customers','products','sellers','banks')),
 name TEXT NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), owner_id TEXT REFERENCES users(id),
 seller_id TEXT REFERENCES pi_masters(id), prefix TEXT, version INTEGER NOT NULL DEFAULT 1,
 archived_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX pi_seller_prefix ON pi_masters(prefix) WHERE kind='sellers';
CREATE INDEX pi_master_kind ON pi_masters(kind,archived_at,owner_id);
CREATE TABLE pi_documents (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), request_id TEXT NOT NULL,
 seller_id TEXT NOT NULL REFERENCES pi_masters(id), deal_id TEXT REFERENCES deals(id),
 root TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>=0), number TEXT NOT NULL UNIQUE,
 series TEXT NOT NULL, seq INTEGER NOT NULL CHECK(seq>0), snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 status TEXT NOT NULL CHECK(status IN('rendering','issued','failed')), pdf_base64 TEXT, drive_file_id TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, issued_at TEXT,
 UNIQUE(owner_id,request_id), UNIQUE(root,revision)
);
CREATE UNIQUE INDEX pi_series_seq ON pi_documents(series,seq) WHERE revision=0;
CREATE INDEX pi_owner_history ON pi_documents(owner_id,created_at);
CREATE TRIGGER pi_snapshot_immutable BEFORE UPDATE OF owner_id,request_id,seller_id,deal_id,root,revision,number,series,seq,snapshot ON pi_documents BEGIN SELECT RAISE(ABORT,'immutable_invoice'); END;
CREATE TRIGGER pi_issued_immutable BEFORE UPDATE ON pi_documents WHEN OLD.status='issued' BEGIN SELECT RAISE(ABORT,'immutable_invoice'); END;
CREATE TRIGGER pi_no_delete BEFORE DELETE ON pi_documents BEGIN SELECT RAISE(ABORT,'immutable_invoice'); END;
CREATE TRIGGER pi_master_bank_guard BEFORE INSERT ON pi_masters WHEN NEW.kind='banks' BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pi_masters WHERE id=NEW.seller_id AND kind='sellers' AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_seller') END;
END;
CREATE TRIGGER pi_master_bank_update BEFORE UPDATE OF seller_id ON pi_masters WHEN NEW.kind='banks' AND NEW.seller_id IS NOT OLD.seller_id BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pi_masters WHERE id=NEW.seller_id AND kind='sellers' AND archived_at IS NULL) THEN RAISE(ABORT,'invalid_seller') END;
END;
CREATE TRIGGER pi_master_seller_archive BEFORE UPDATE OF archived_at ON pi_masters WHEN NEW.kind='sellers' AND NEW.archived_at IS NOT NULL BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM pi_masters WHERE kind='banks' AND seller_id=NEW.id AND archived_at IS NULL) THEN RAISE(ABORT,'active_banks') END;
END;
CREATE TABLE pi_layout_versions (
 id TEXT PRIMARY KEY, layout TEXT NOT NULL CHECK(layout IN('domestic','compact','export')),
 version INTEGER NOT NULL, settings TEXT NOT NULL CHECK(json_valid(settings)), author_id TEXT NOT NULL REFERENCES users(id),
 status TEXT NOT NULL CHECK(status IN('draft','published','retired')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(layout,version)
);
CREATE UNIQUE INDEX pi_layout_published ON pi_layout_versions(layout) WHERE status='published';
CREATE TRIGGER pi_layout_immutable BEFORE UPDATE OF layout,version,settings,author_id ON pi_layout_versions BEGIN SELECT RAISE(ABORT,'immutable_layout'); END;

-- Reject a stale master snapshot at the exact point the invoice number is reserved.
CREATE TRIGGER pi_snapshot_active_guard BEFORE INSERT ON pi_documents BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pi_masters WHERE id=json_extract(NEW.snapshot,'$.customer.id') AND kind='customers' AND archived_at IS NULL AND version=json_extract(NEW.snapshot,'$.customer.version')) THEN RAISE(ABORT,'stale_master') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pi_masters WHERE id=NEW.seller_id AND kind='sellers' AND archived_at IS NULL AND version=json_extract(NEW.snapshot,'$.seller.version')) THEN RAISE(ABORT,'stale_master') END;
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pi_masters WHERE id=json_extract(NEW.snapshot,'$.bank.id') AND kind='banks' AND seller_id=NEW.seller_id AND archived_at IS NULL AND version=json_extract(NEW.snapshot,'$.bank.version')) THEN RAISE(ABORT,'stale_master') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM json_each(NEW.snapshot,'$.items') j WHERE NOT EXISTS(SELECT 1 FROM pi_masters m WHERE m.id=json_extract(j.value,'$.id') AND m.kind='products' AND m.archived_at IS NULL AND m.version=json_extract(j.value,'$.masterVersion'))) THEN RAISE(ABORT,'stale_master') END;
END;
