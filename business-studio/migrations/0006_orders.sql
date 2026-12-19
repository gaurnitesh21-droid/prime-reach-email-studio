-- Sales orders retain the exact issued PI version. Payments and shipments are append-only ledgers.
CREATE TABLE sales_orders (
 id TEXT PRIMARY KEY, pi_id TEXT NOT NULL UNIQUE REFERENCES pi_documents(id),
 pi_root TEXT NOT NULL UNIQUE, number TEXT NOT NULL UNIQUE, owner_id TEXT NOT NULL REFERENCES users(id),
 currency TEXT NOT NULL, total_minor INTEGER NOT NULL CHECK(total_minor>=0),
 quantities TEXT NOT NULL CHECK(json_valid(quantities) AND json_type(quantities)='array'),
 buyer_name TEXT NOT NULL, customer_ref TEXT NOT NULL DEFAULT '', due_date TEXT NOT NULL DEFAULT '',
 notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN('confirmed','cancelled')),
 version INTEGER NOT NULL DEFAULT 1, cancel_reason TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX sales_orders_owner ON sales_orders(owner_id,created_at);
CREATE TABLE order_payments (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES sales_orders(id), request_id TEXT NOT NULL,
 amount_minor INTEGER NOT NULL CHECK(amount_minor>0), paid_date TEXT NOT NULL, method TEXT NOT NULL,
 reference TEXT NOT NULL, notes TEXT NOT NULL, actor_id TEXT NOT NULL REFERENCES users(id),
 voided_at TEXT, void_reason TEXT, void_actor_id TEXT REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(order_id,request_id)
);
CREATE INDEX order_payments_order ON order_payments(order_id,voided_at);
CREATE TABLE order_shipments (
 id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES sales_orders(id), request_id TEXT NOT NULL,
 quantities TEXT NOT NULL CHECK(json_valid(quantities) AND json_type(quantities)='array'),
 dispatch_date TEXT NOT NULL, carrier TEXT NOT NULL, tracking TEXT NOT NULL, transport TEXT NOT NULL,
 destination TEXT NOT NULL, eta TEXT NOT NULL, notes TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'dispatched' CHECK(status IN('dispatched','delivered','voided')),
 delivered_date TEXT, void_reason TEXT, actor_id TEXT NOT NULL REFERENCES users(id),
 updated_by TEXT REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(order_id,request_id)
);
CREATE INDEX order_shipments_order ON order_shipments(order_id,status);
CREATE TRIGGER sales_order_source BEFORE INSERT ON sales_orders BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM pi_documents p WHERE p.id=NEW.pi_id AND p.status='issued' AND p.root=NEW.pi_root AND p.owner_id=NEW.owner_id AND json_extract(p.snapshot,'$.currency')=NEW.currency AND json_extract(p.snapshot,'$.totals.total')=NEW.total_minor AND NOT EXISTS(SELECT 1 FROM pi_documents n WHERE n.root=p.root AND n.status='issued' AND n.revision>p.revision)) THEN RAISE(ABORT,'invalid_pi_source') END;
END;
CREATE TRIGGER sales_order_immutable BEFORE UPDATE OF pi_id,pi_root,number,owner_id,currency,total_minor,quantities,buyer_name ON sales_orders BEGIN SELECT RAISE(ABORT,'immutable_order'); END;
CREATE TRIGGER sales_order_cancel BEFORE UPDATE ON sales_orders BEGIN
 SELECT CASE WHEN OLD.status='cancelled' THEN RAISE(ABORT,'cancelled_order') END;
 SELECT CASE WHEN NEW.status='cancelled' AND (coalesce(length(trim(NEW.cancel_reason)),0)=0 OR EXISTS(SELECT 1 FROM order_payments WHERE order_id=OLD.id AND voided_at IS NULL) OR EXISTS(SELECT 1 FROM order_shipments WHERE order_id=OLD.id AND status<>'voided')) THEN RAISE(ABORT,'order_has_transactions') END;
END;
CREATE TRIGGER payment_guard BEFORE INSERT ON order_payments BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM sales_orders WHERE id=NEW.order_id AND status='confirmed') THEN RAISE(ABORT,'inactive_order') END;
 SELECT CASE WHEN NEW.amount_minor>(SELECT total_minor FROM sales_orders WHERE id=NEW.order_id)-coalesce((SELECT sum(amount_minor) FROM order_payments WHERE order_id=NEW.order_id AND voided_at IS NULL),0) THEN RAISE(ABORT,'overpayment') END;
END;
CREATE TRIGGER payment_immutable BEFORE UPDATE OF order_id,request_id,amount_minor,paid_date,method,reference,notes,actor_id ON order_payments BEGIN SELECT RAISE(ABORT,'immutable_payment'); END;
CREATE TRIGGER payment_void BEFORE UPDATE ON order_payments BEGIN
 SELECT CASE WHEN OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL OR coalesce(length(trim(NEW.void_reason)),0)=0 OR NEW.void_actor_id IS NULL THEN RAISE(ABORT,'invalid_payment_void') END;
END;
CREATE TRIGGER shipment_guard BEFORE INSERT ON order_shipments BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM sales_orders WHERE id=NEW.order_id AND status='confirmed') THEN RAISE(ABORT,'inactive_order') END;
 SELECT CASE WHEN json_array_length(NEW.quantities)<>(SELECT json_array_length(quantities) FROM sales_orders WHERE id=NEW.order_id) OR NOT EXISTS(SELECT 1 FROM json_each(NEW.quantities) WHERE value>0) OR EXISTS(SELECT 1 FROM json_each(NEW.quantities) q WHERE q.type<>'integer' OR q.value<0 OR q.value>json_extract((SELECT quantities FROM sales_orders WHERE id=NEW.order_id),'$['||q.key||']')-coalesce((SELECT sum(j.value) FROM order_shipments s,json_each(s.quantities) j WHERE s.order_id=NEW.order_id AND s.status<>'voided' AND j.key=q.key),0)) THEN RAISE(ABORT,'overdispatch') END;
END;
CREATE TRIGGER shipment_immutable BEFORE UPDATE OF order_id,request_id,quantities,dispatch_date,carrier,tracking,transport,destination,eta,notes,actor_id ON order_shipments BEGIN SELECT RAISE(ABORT,'immutable_shipment'); END;
CREATE TRIGGER shipment_transition BEFORE UPDATE ON order_shipments BEGIN
 SELECT CASE WHEN OLD.status<>'dispatched' OR NEW.status NOT IN('delivered','voided') OR NEW.updated_by IS NULL OR (NEW.status='delivered' AND (NEW.delivered_date IS NULL OR NEW.delivered_date<OLD.dispatch_date)) OR (NEW.status='voided' AND coalesce(length(trim(NEW.void_reason)),0)=0) THEN RAISE(ABORT,'invalid_shipment_transition') END;
END;
CREATE TRIGGER order_no_delete BEFORE DELETE ON sales_orders BEGIN SELECT RAISE(ABORT,'immutable_order'); END;
CREATE TRIGGER payment_no_delete BEFORE DELETE ON order_payments BEGIN SELECT RAISE(ABORT,'immutable_payment'); END;
CREATE TRIGGER shipment_no_delete BEFORE DELETE ON order_shipments BEGIN SELECT RAISE(ABORT,'immutable_shipment'); END;
CREATE VIEW order_balances AS SELECT o.*,coalesce((SELECT sum(p.amount_minor) FROM order_payments p WHERE p.order_id=o.id AND p.voided_at IS NULL),0) AS paid_minor FROM sales_orders o;
