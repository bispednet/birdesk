CREATE TABLE IF NOT EXISTS shop_config (
 id INTEGER PRIMARY KEY CHECK(id=1), name TEXT, tagline TEXT, address TEXT,
 vat TEXT, phone TEXT, email TEXT, sms_text TEXT
);
INSERT OR IGNORE INTO shop_config(id,name,tagline,address,vat,phone,email,sms_text)
 VALUES(1,'Laboratorio','','','','','','La riparazione è pronta per il ritiro.');
-- NULL means never set. An empty string explicitly removes a previous value.
CREATE TABLE IF NOT EXISTS shop_branding (
 id INTEGER PRIMARY KEY CHECK(id=1), logo_data_url TEXT, website_url TEXT,
 support_url TEXT, terms_url TEXT, pickup_notice TEXT
);
-- Only overrides are stored. The original sms_text remains independent.
CREATE TABLE IF NOT EXISTS shop_whatsapp_templates (
 event TEXT PRIMARY KEY NOT NULL,
 body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 480)
);
-- The absence of a row means automatic mode. A manual choice follows the
-- workshop archive even when the receiving Store keeps its own users.
CREATE TABLE IF NOT EXISTS workshop_options (
 id INTEGER PRIMARY KEY CHECK(id=1),
 multi_technician INTEGER NOT NULL CHECK(multi_technician IN (0,1))
);
CREATE TABLE IF NOT EXISTS customers (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, customer_type TEXT DEFAULT 'Privato',
 mobile TEXT NOT NULL, phone TEXT, email TEXT, city TEXT, address TEXT,
 fiscal_code TEXT, vat_no TEXT, notes TEXT, merged_ids TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS repairs (
 id TEXT PRIMARY KEY, year INTEGER NOT NULL, number INTEGER NOT NULL,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, state_id INTEGER NOT NULL DEFAULT 100,
 customer_id TEXT NOT NULL REFERENCES customers(id), customer_name TEXT NOT NULL,
 customer_type TEXT DEFAULT 'Privato', mobile TEXT NOT NULL, phone TEXT, email TEXT,
 device_category TEXT DEFAULT 'Computer', brand TEXT, model TEXT NOT NULL,
 serial TEXT, accessories TEXT, pin TEXT, defect TEXT NOT NULL,
 backup_data TEXT, resolution TEXT, return_notes TEXT,
 quote_amount REAL DEFAULT 0, advance_amount REAL DEFAULT 0, total_amount REAL DEFAULT 0,
 tracking_code TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile);
CREATE INDEX IF NOT EXISTS idx_customers_email ON customers(email);
CREATE INDEX IF NOT EXISTS idx_customers_cf ON customers(fiscal_code);
CREATE TABLE IF NOT EXISTS customer_duplicate_review (
 customer_id TEXT PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
 group_code TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customer_duplicate_group ON customer_duplicate_review(group_code);
CREATE INDEX IF NOT EXISTS idx_repairs_customer ON repairs(customer_id);
CREATE INDEX IF NOT EXISTS idx_repairs_year_number ON repairs(year,number);
CREATE INDEX IF NOT EXISTS idx_repairs_recent ON repairs(created_at DESC,year DESC,number DESC);
CREATE INDEX IF NOT EXISTS idx_repairs_state ON repairs(state_id);
CREATE TABLE IF NOT EXISTS birdesk_schema(version INTEGER PRIMARY KEY, migrated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS birdesk_audit (
 id TEXT PRIMARY KEY, at TEXT NOT NULL, actor_id TEXT NOT NULL,
 action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
 details TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS remote_devices (
 id TEXT PRIMARY KEY, alias TEXT NOT NULL DEFAULT '', platform TEXT NOT NULL DEFAULT '',
 hostname TEXT NOT NULL DEFAULT '', customer_id TEXT REFERENCES customers(id),
 created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
 native_uuid TEXT UNIQUE, public_key_fingerprint TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_devices_customer ON remote_devices(customer_id);
CREATE TABLE IF NOT EXISTS remote_sessions (
 id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES remote_devices(id),
 technician_id TEXT NOT NULL, technician_name TEXT NOT NULL,
 customer_id TEXT REFERENCES customers(id), repair_id TEXT REFERENCES repairs(id) ON DELETE SET NULL,
 state TEXT NOT NULL CHECK(state IN ('requested','active','closed')),
 verification TEXT NOT NULL DEFAULT 'pending' CHECK(verification IN ('pending','native','manual')),
 requested_at TEXT NOT NULL, started_at TEXT, ended_at TEXT, last_heartbeat_at TEXT,
 actual_seconds INTEGER NOT NULL DEFAULT 0 CHECK(actual_seconds>=0),
 billable_minutes INTEGER NOT NULL DEFAULT 0 CHECK(billable_minutes>=0),
 hourly_rate_cents INTEGER NOT NULL DEFAULT 0 CHECK(hourly_rate_cents>=0),
 billing_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK(billing_status IN ('unreviewed','draft','confirmed')),
 billing_note TEXT NOT NULL DEFAULT '', billing_confirmed_by TEXT, billing_confirmed_at TEXT,
 note TEXT NOT NULL DEFAULT '', close_reason TEXT NOT NULL DEFAULT '',
 native_connection_id TEXT UNIQUE, revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_tech ON remote_sessions(technician_id,requested_at);
CREATE INDEX IF NOT EXISTS idx_sessions_customer ON remote_sessions(customer_id,requested_at);
CREATE INDEX IF NOT EXISTS idx_sessions_state ON remote_sessions(state);
CREATE TABLE IF NOT EXISTS remote_session_intervals (
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES remote_sessions(id),
 started_at TEXT NOT NULL, observed_until TEXT NOT NULL, closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_interval_session ON remote_session_intervals(session_id);
CREATE TABLE IF NOT EXISTS remote_session_events (
 event_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES remote_sessions(id),
 kind TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS customer_external_ids (
 customer_id TEXT NOT NULL REFERENCES customers(id), system TEXT NOT NULL,
 external_id TEXT NOT NULL, PRIMARY KEY(customer_id,system), UNIQUE(system,external_id)
);
CREATE TABLE IF NOT EXISTS billing_exports (
 id TEXT PRIMARY KEY, created_at TEXT NOT NULL, actor_id TEXT NOT NULL, format TEXT NOT NULL,
 document_date TEXT NOT NULL, request_hash TEXT UNIQUE NOT NULL, content TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS billing_export_sessions (
 session_id TEXT PRIMARY KEY REFERENCES remote_sessions(id), export_id TEXT NOT NULL REFERENCES billing_exports(id)
);
CREATE TABLE IF NOT EXISTS repair_counters(year INTEGER PRIMARY KEY,last_number INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS native_session_links (
 session_id TEXT PRIMARY KEY REFERENCES remote_sessions(id), native_session_id TEXT UNIQUE NOT NULL,
 connection_id TEXT NOT NULL, technician_native_id TEXT NOT NULL
);

-- Closure timestamps live in a companion table so legacy rows/columns remain unchanged.
CREATE TABLE IF NOT EXISTS repair_lifecycle (
 repair_id TEXT PRIMARY KEY REFERENCES repairs(id) ON DELETE CASCADE,
 closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_repair_lifecycle_closed ON repair_lifecycle(closed_at);
-- Keep administrative closures out of operational reports. A later real
-- reopening starts a measured lab stay without changing the original intake.
CREATE TABLE IF NOT EXISTS repair_history_baseline (
 repair_id TEXT PRIMARY KEY REFERENCES repairs(id) ON DELETE CASCADE,
 marked_at TEXT NOT NULL, previous_state_id INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS repair_history_reopens (
 repair_id TEXT PRIMARY KEY REFERENCES repair_history_baseline(repair_id) ON DELETE CASCADE,
 reopened_at TEXT NOT NULL
);
INSERT OR IGNORE INTO repair_lifecycle(repair_id,closed_at)
 SELECT id,COALESCE(updated_at,created_at) FROM repairs WHERE state_id=700
 AND NOT EXISTS (SELECT 1 FROM repair_history_baseline b WHERE b.repair_id=repairs.id);

-- A note, a revised quote or saving the current state again must not restart
-- workshop reminders. The app supplies local Europe/Rome times on writes.
CREATE TABLE IF NOT EXISTS repair_state_clock (
 repair_id TEXT PRIMARY KEY REFERENCES repairs(id) ON DELETE CASCADE,
 entered_at TEXT NOT NULL, estimated INTEGER NOT NULL DEFAULT 0 CHECK(estimated IN (0,1))
);
CREATE TRIGGER IF NOT EXISTS repair_state_insert AFTER INSERT ON repairs BEGIN
 INSERT INTO repair_state_clock(repair_id,entered_at) VALUES(NEW.id,NEW.updated_at);
END;
CREATE TRIGGER IF NOT EXISTS repair_state_change AFTER UPDATE OF state_id ON repairs
 WHEN OLD.state_id IS NOT NEW.state_id BEGIN
 INSERT INTO repair_state_clock(repair_id,entered_at) VALUES(NEW.id,NEW.updated_at)
 ON CONFLICT(repair_id) DO UPDATE SET entered_at=excluded.entered_at,estimated=0;
END;

-- A price change never rewrites jobs already performed. Prices and line
-- amounts use integer cents, including free services.
CREATE TABLE IF NOT EXISTS repair_prices (
 id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, items TEXT NOT NULL
);
INSERT OR IGNORE INTO repair_prices(id,revision,items) VALUES(1,1,'[
 {"name":"Ripristino sistema operativo","amount_cents":7000},
 {"name":"Rimozione virus","amount_cents":6500},
 {"name":"Backup dati","amount_cents":3500},
 {"name":"Installazione software","amount_cents":2500},
 {"name":"Pulizia interna","amount_cents":4000},
 {"name":"Montaggio ricambio","amount_cents":3000},
 {"name":"Diagnosi","amount_cents":1200}
]');
-- Append only for the life of a ticket. Never infer events for imported rows.
-- NULL keeps the previous itemization, [] supersedes it with a manual amount.
CREATE TABLE IF NOT EXISTS repair_work_events (
 seq INTEGER PRIMARY KEY, repair_id TEXT NOT NULL REFERENCES repairs(id) ON DELETE CASCADE,
 at TEXT NOT NULL, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL,
 from_state_id INTEGER, state_id INTEGER NOT NULL, part_name TEXT NOT NULL,
 work_items TEXT, total_cents INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_work_events ON repair_work_events(repair_id,seq);

-- One current ticket projection. Activity, supplier changes and external
-- hand-offs retain their own append-only timeline across reassignments.
CREATE TABLE IF NOT EXISTS repair_workflow (
 repair_id TEXT PRIMARY KEY REFERENCES repairs(id) ON DELETE CASCADE,
 data TEXT NOT NULL CHECK(json_valid(data)),
 parent_id TEXT REFERENCES repairs(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_repair_workflow_parent ON repair_workflow(parent_id);
CREATE TABLE IF NOT EXISTS repair_workflow_events (
 seq INTEGER PRIMARY KEY, repair_id TEXT NOT NULL REFERENCES repairs(id) ON DELETE CASCADE,
 at TEXT NOT NULL, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL,
 action TEXT NOT NULL, detail TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_repair_workflow_events ON repair_workflow_events(repair_id,seq);

-- Only the current ready-for-collection cycle lives here. Confirmations remain
-- in birdesk_audit after delivery. Never infer a notice from a legacy status.
CREATE TABLE IF NOT EXISTS repair_pickup (
 repair_id TEXT PRIMARY KEY REFERENCES repairs(id) ON DELETE CASCADE,
 pickup_token TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
 pickup_notified_at TEXT, pickup_last_notified_at TEXT
);
INSERT OR IGNORE INTO repair_pickup(repair_id) SELECT id FROM repairs WHERE state_id=600;
-- Appointments expire with the current ready cycle. The operator's contact
-- history survives collection, without message text, addresses or numbers.
CREATE TABLE IF NOT EXISTS repair_pickup_plan (
 repair_id TEXT PRIMARY KEY REFERENCES repair_pickup(repair_id) ON DELETE CASCADE,
 agreed_on TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS repair_contacts (
 seq INTEGER PRIMARY KEY,
 repair_id TEXT NOT NULL REFERENCES repairs(id) ON DELETE CASCADE,
 at TEXT NOT NULL, actor TEXT NOT NULL, channel TEXT NOT NULL, step TEXT NOT NULL,
 agreed_on TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_contact_repair ON repair_contacts(repair_id,seq);
CREATE TABLE IF NOT EXISTS repair_collection_time (
 repair_id TEXT PRIMARY KEY REFERENCES repairs(id) ON DELETE CASCADE,
 notified_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS collection_capture BEFORE UPDATE OF state_id ON repairs
 WHEN NEW.state_id<>OLD.state_id AND (NEW.state_id=700 OR OLD.state_id=700) BEGIN
 DELETE FROM repair_collection_time WHERE repair_id=NEW.id;
 INSERT INTO repair_collection_time
  SELECT repair_id,pickup_notified_at FROM repair_pickup
  WHERE repair_id=NEW.id AND NEW.state_id=700 AND OLD.state_id=600 AND pickup_notified_at IS NOT NULL;
END;
-- Cover status changes from the editor, quick actions and older Store versions.
CREATE TRIGGER IF NOT EXISTS pickup_ready_insert AFTER INSERT ON repairs
 WHEN NEW.state_id=600 BEGIN
 INSERT INTO repair_pickup(repair_id) VALUES(NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS pickup_ready_enter AFTER UPDATE OF state_id ON repairs
 WHEN OLD.state_id<>600 AND NEW.state_id=600 BEGIN
 INSERT INTO repair_pickup(repair_id) VALUES(NEW.id);
END;
CREATE TRIGGER IF NOT EXISTS pickup_ready_leave AFTER UPDATE OF state_id ON repairs
 WHEN OLD.state_id=600 AND NEW.state_id<>600 BEGIN
 DELETE FROM repair_pickup WHERE repair_id=OLD.id;
END;

-- A handover prepares an Easyfatt import, never evidence of payment or issue.
CREATE TABLE IF NOT EXISTS handover_settings (
 id INTEGER PRIMARY KEY CHECK(id=1),
 private_document TEXT NOT NULL DEFAULT 'none' CHECK(private_document IN ('none','B','I')),
 business_document TEXT NOT NULL DEFAULT 'none' CHECK(business_document IN ('none','B','I')),
 vat_code TEXT NOT NULL DEFAULT '',
 vat_percent REAL NOT NULL DEFAULT 22 CHECK(vat_percent BETWEEN 0 AND 100)
);
INSERT OR IGNORE INTO handover_settings(id) VALUES(1);

-- Keep the old CHECK constraints intact. Older clients must never interpret
-- an Epson configuration as an Easyfatt counter sale.
CREATE TABLE IF NOT EXISTS checkout_settings (
    id INTEGER PRIMARY KEY CHECK(id=1),
    revision INTEGER NOT NULL DEFAULT 1,
    enabled INTEGER NOT NULL DEFAULT 0,
    host TEXT NOT NULL DEFAULT '',
    operator INTEGER NOT NULL DEFAULT 1,
    department INTEGER NOT NULL DEFAULT 1,
    parts_department INTEGER NOT NULL DEFAULT 0,
    enforce_department_kind INTEGER NOT NULL DEFAULT 1 CHECK(enforce_department_kind IN (0,1)),
    cash_index INTEGER,
    card_index INTEGER NOT NULL DEFAULT 0,
    serial TEXT NOT NULL DEFAULT '',
    easyfatt_open INTEGER NOT NULL DEFAULT 1,
    restore_review INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO checkout_settings(id) VALUES(1);

-- A committed intent precedes all printer I/O. Only a verified response
-- or explicit journal reconciliation can clear an ambiguous result.
CREATE TABLE IF NOT EXISTS checkout_attempts (
    attempt_id TEXT PRIMARY KEY NOT NULL,
    repair_id TEXT NOT NULL,
    at TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    payment TEXT NOT NULL CHECK(payment IN ('cash','card')),
    allocation TEXT,
    total_cents INTEGER NOT NULL CHECK(total_cents>0),
    serial TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('pending','issued','void')),
    receipt TEXT,
    label TEXT,
    resolved_by TEXT,
    resolved_at TEXT,
    note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS checkout_one_pending ON checkout_attempts(status)
    WHERE status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS checkout_one_issued ON checkout_attempts(repair_id)
    WHERE status='issued';
CREATE INDEX IF NOT EXISTS checkout_repair ON checkout_attempts(repair_id,status);
-- The original department record stays in the private Store, never in the
-- browser or logs. Reconciliation is read-only, including after a restart.
CREATE TABLE IF NOT EXISTS checkout_department_log (
    id TEXT PRIMARY KEY NOT NULL,
    started INTEGER NOT NULL,
    actor_id TEXT NOT NULL,
    serial TEXT NOT NULL,
    department INTEGER NOT NULL CHECK(department BETWEEN 1 AND 99),
    revision INTEGER NOT NULL,
    original TEXT NOT NULL,
    proposed TEXT NOT NULL,
    vat_basis_points INTEGER,
    outcome TEXT NOT NULL CHECK(outcome IN ('pending','verified','not_sent','unchanged','archived')),
    resolved_by TEXT,
    resolved_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS checkout_one_department_change
    ON checkout_department_log(outcome) WHERE outcome='pending';
-- The original XML stays attached even if the ticket is edited or reopened.
CREATE TABLE IF NOT EXISTS repair_handover_documents (
 repair_id TEXT PRIMARY KEY REFERENCES repairs(id) ON DELETE CASCADE,
 document_type TEXT NOT NULL CHECK(document_type IN ('B','I')),
 content TEXT NOT NULL
);

-- Keep the original tracking token intact for older receipts and rollbacks.
CREATE TABLE IF NOT EXISTS repair_tracking_aliases (
 repair_id TEXT PRIMARY KEY REFERENCES repairs(id) ON DELETE CASCADE,
 short_code TEXT COLLATE NOCASE NOT NULL UNIQUE
   CHECK(length(short_code)=15 AND short_code NOT GLOB '*[^A-HJ-NP-Z2-9]*')
);
CREATE INDEX IF NOT EXISTS idx_repairs_tracking_nocase ON repairs(tracking_code COLLATE NOCASE);
-- An incremental import must never claim a code already printed for another ticket.
CREATE TRIGGER IF NOT EXISTS tracking_alias_guard_insert BEFORE INSERT ON repairs
 WHEN EXISTS(SELECT 1 FROM repair_tracking_aliases WHERE short_code=NEW.tracking_code) BEGIN
 SELECT RAISE(ABORT,'Tracking code already assigned');
END;
CREATE TRIGGER IF NOT EXISTS tracking_alias_guard_update BEFORE UPDATE OF tracking_code ON repairs
 WHEN EXISTS(SELECT 1 FROM repair_tracking_aliases WHERE short_code=NEW.tracking_code) BEGIN
 SELECT RAISE(ABORT,'Tracking code already assigned');
END;
CREATE TRIGGER IF NOT EXISTS tracking_alias_revoke AFTER UPDATE OF tracking_code ON repairs
 WHEN OLD.tracking_code IS NOT NEW.tracking_code BEGIN
 DELETE FROM repair_tracking_aliases WHERE repair_id=OLD.id;
END;
