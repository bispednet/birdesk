//! All fixtures are synthetic. No production customer data or credentials in tests.
use axum::{
    body::Body,
    http::{Request, StatusCode},
    Extension,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use smartassist_core::*;
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    Row,
};
use std::sync::Arc;
use tower::ServiceExt;
fn admin() -> Principal {
    Principal {
        id: "admin-fixture".into(),
        name: "Admin di prova".into(),
        is_admin: true,
    }
}
fn tech(id: &str) -> Principal {
    Principal {
        id: id.into(),
        name: format!("Tecnico {id}"),
        is_admin: false,
    }
}
async fn app() -> (tempfile::TempDir, Arc<SmartAssist>) {
    let dir = tempfile::tempdir().unwrap();
    let app = SmartAssist::open(dir.path().join("test.db"), [19; 32])
        .await
        .unwrap();
    (dir, Arc::new(app))
}
fn repair() -> Repair {
    Repair {
        customer_name: "Cliente di prova".into(),
        mobile: "3331234567".into(),
        customer_type: "Privato".into(),
        model: "PC di prova".into(),
        device_category: "Computer".into(),
        brand: "Generico".into(),
        serial: "TEST-ONLY-001".into(),
        accessories: "Caricatore prova".into(),
        pin: "ANON-PIN-TEST".into(),
        defect: "Guasto di prova; PIN vecchio da non pubblicare".into(),
        backup_data: "Cartella di prova".into(),
        resolution: "Verifica di prova".into(),
        return_notes: "Note riservate di prova".into(),
        quote_amount: 90.0,
        advance_amount: 20.0,
        total_amount: 80.0,
        city: "Città di prova".into(),
        vat_no: "12345678901".into(),
        ..Default::default()
    }
}
async fn device(app: &SmartAssist, id: &str) {
    app.register_device(NativeDevice {
        id: id.into(),
        native_uuid: format!("uuid-{id}"),
        platform: "Windows".into(),
        hostname: "fixture-only".into(),
        public_key_fingerprint: format!("pk-{id}"),
    })
    .await
    .unwrap();
}
async fn observed(
    app: &SmartAssist,
    p: &Principal,
    device_id: &str,
    customer_id: Option<String>,
    offset: i64,
) -> RemoteSession {
    let intent = app
        .create_session(
            p,
            NewSession {
                device_id: device_id.into(),
                customer_id,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    let native_id = uuid::Uuid::new_v4().to_string();
    let t = chrono::Utc::now().timestamp() - 120 + offset;
    let mut last = intent;
    for (kind, delta) in [
        (NativeEventKind::Started, 0),
        (NativeEventKind::Heartbeat, 30),
        (NativeEventKind::Heartbeat, 60),
        (NativeEventKind::Ended, 90),
    ] {
        last = app
            .record_session_event(
                NativeSessionEvent {
                    event_id: uuid::Uuid::new_v4().to_string(),
                    device_id: device_id.into(),
                    session_id: native_id.clone(),
                    kind,
                    at_unix: t + delta,
                    technician_native_id: format!("native-{}", p.id),
                    connection_id: "conn-fixture".into(),
                },
                Some(&p.id),
            )
            .await
            .unwrap()
            .unwrap();
    }
    last
}

#[tokio::test]
async fn imported_schema_preserves_every_original_value_and_null() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("legacy.db");
    let dest = dir.path().join("migrated.db");
    let source_pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&source)
                .create_if_missing(true),
        )
        .await
        .unwrap();
    // Actual supplied SmartAssist table definitions, with a future unknown column as a losslessness check.
    let schema = include_str!("../schema/schema.sql")
        .split("CREATE TABLE IF NOT EXISTS birdesk_schema")
        .next()
        .unwrap();
    sqlx::raw_sql(sqlx::AssertSqlSafe(schema.to_owned()))
        .execute(&source_pool)
        .await
        .unwrap();
    sqlx::query("ALTER TABLE customers ADD COLUMN future_custom_column TEXT")
        .execute(&source_pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO customers(id,name,mobile,phone,email,notes,merged_ids,future_custom_column) VALUES('SA-000001','Cliente anonimo','3331234567',NULL,'','Nota anonima','SA-000001,DAN-0009','preservare futuro')").execute(&source_pool).await.unwrap();
    sqlx::query("INSERT INTO repairs(id,year,number,created_at,updated_at,state_id,customer_id,customer_name,mobile,model,pin,defect,quote_amount,advance_amount,total_amount,tracking_code,return_notes) VALUES('2020-00001',2020,1,'2020-01-03','2020-01-04',555,'SA-000001','Cliente anonimo','3331234567','Test','TEST-SECRET','Nessun dato reale',99.35,12.25,80.99,'TRK-2020-0001','Conservare nota')").execute(&source_pool).await.unwrap();
    source_pool.close().await;
    let before = Sha256::digest(std::fs::read(&source).unwrap());
    let read_only = SmartAssist::open_read_only(&source, [19; 32])
        .await
        .unwrap();
    let proof = read_only.data_proof().await.unwrap();
    assert_eq!(proof["repairs"].rows, 1);
    read_only.close().await;
    assert_eq!(before, Sha256::digest(std::fs::read(&source).unwrap()));
    let result = migration::import_legacy(&source, &dest, [19; 32])
        .await
        .unwrap();
    assert!(result.verified && result.original_unchanged);
    assert_eq!(result.tables["customers"].rows, 1);
    assert_eq!(result.tables["repairs"].rows, 1);
    assert_eq!(result.encrypted_pin_rows, 1);
    assert_eq!(before, Sha256::digest(std::fs::read(&source).unwrap()));
    let app = SmartAssist::open(&dest, [19; 32]).await.unwrap();
    let r = app.get_repair("2020-00001").await.unwrap();
    assert_eq!(r.pin, "TEST-SECRET");
    assert_eq!(r.state_name, "STATO 555");
    assert_eq!(r.return_notes, "Conservare nota");
    let row = sqlx::query("SELECT pin FROM repairs")
        .fetch_one(app.pool())
        .await
        .unwrap();
    let stored: String = row.get("pin");
    assert!(stored.starts_with("birdesk:aes256gcm:v1:"));
    let db_bytes = std::fs::read(&dest).unwrap();
    assert!(
        !db_bytes
            .windows(b"TEST-SECRET".len())
            .any(|w| w == b"TEST-SECRET"),
        "No plaintext PIN residue in migrated SQLite pages"
    );
    assert!(!stored.contains("TEST-SECRET"));
    let preserved = sqlx::query("SELECT phone,merged_ids,future_custom_column FROM customers")
        .fetch_one(app.pool())
        .await
        .unwrap();
    assert_eq!(preserved.get::<Option<String>, _>("phone"), None);
    assert_eq!(
        preserved.get::<String, _>("merged_ids"),
        "SA-000001,DAN-0009"
    );
    assert_eq!(
        preserved.get::<String, _>("future_custom_column"),
        "preservare futuro"
    );
    app.update_repair(
        &tech("one"),
        "2020-00001",
        json!({"resolution":"Aggiornamento senza perdere NULL"}),
    )
    .await
    .unwrap();
    let nullable: Option<String> =
        sqlx::query_scalar("SELECT phone FROM repairs WHERE id='2020-00001'")
            .fetch_one(app.pool())
            .await
            .unwrap();
    assert!(nullable.is_none());
    app.update_customer(
        &tech("one"),
        "SA-000001",
        json!({"notes":"Solo questa nota"}),
    )
    .await
    .unwrap();
    let nullable: Option<String> =
        sqlx::query_scalar("SELECT phone FROM customers WHERE id='SA-000001'")
            .fetch_one(app.pool())
            .await
            .unwrap();
    assert!(nullable.is_none());
    assert!(migration::import_legacy(&source, &dest, [19; 32])
        .await
        .is_err());
    app.close().await;
    assert!(SmartAssist::open(&dest, [20; 32]).await.is_err());
}

#[tokio::test]
async fn repair_fields_partial_edits_duplicates_and_public_privacy() {
    let (_dir, a) = app().await;
    let p = tech("one");
    let r = a.create_repair(&p, repair()).await.unwrap();
    assert_eq!(r.due_amount, 60.0);
    assert_eq!(r.tracking_code.len(), 15);
    assert!(r
        .tracking_code
        .bytes()
        .all(|c| b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789".contains(&c)));
    let customer = a.get_customer(&r.customer_id).await.unwrap();
    assert_eq!(customer.city, "Città di prova");
    assert_eq!(customer.vat_no, "12345678901");
    let duplicate = a.find_duplicate("3331234567", "").await.unwrap().unwrap();
    assert_eq!(duplicate.id, r.customer_id);
    let mut second = repair();
    second.email = "future-contact@invalid.test".into();
    let r2 = a.create_repair(&p, second).await.unwrap();
    assert_eq!(r2.customer_id, r.customer_id);
    assert_eq!(
        a.get_customer(&r.customer_id).await.unwrap().email,
        "future-contact@invalid.test"
    );
    let edited = a
        .update_repair(
            &p,
            &r.id,
            json!({"resolution":"Nuova nota","customer_id":"forged","number":999}),
        )
        .await
        .unwrap();
    assert_eq!(edited.pin, r.pin);
    assert_eq!(edited.accessories, r.accessories);
    assert_eq!(edited.serial, r.serial);
    assert_eq!(edited.return_notes, r.return_notes);
    assert_eq!(edited.customer_id, r.customer_id);
    assert_eq!(edited.number, r.number);
    assert_eq!(edited.tracking_code, r.tracking_code);
    sqlx::query("UPDATE repairs SET mobile='' WHERE id=?")
        .bind(&r2.id)
        .execute(a.pool())
        .await
        .unwrap();
    assert!(a
        .update_repair(
            &p,
            &r2.id,
            json!({"resolution":"Scheda storica senza telefono"})
        )
        .await
        .is_ok());
    let listed = a.list_repairs("", None, 150).await.unwrap();
    assert!(listed.iter().all(|r| r.pin.is_empty()));
    let public = a.public_tracking(&r.tracking_code, None).await.unwrap();
    let public_str = public.to_string();
    for value in [
        &r.pin,
        &r.mobile,
        &r.customer_name,
        &r.defect,
        &r.return_notes,
        &r.serial,
    ] {
        assert!(!public_str.contains(value))
    }
    assert!(a
        .public_tracking(&r.number.to_string(), None)
        .await
        .is_err());
    sqlx::query("UPDATE repairs SET tracking_code='TRK-LEGACY-0001' WHERE id=?")
        .bind(&r.id)
        .execute(a.pool())
        .await
        .unwrap();
    assert!(a.public_tracking("TRK-LEGACY-0001", None).await.is_err());
    assert!(a
        .public_tracking("TRK-LEGACY-0001", Some("3330000000"))
        .await
        .is_err());
    assert!(a
        .public_tracking("TRK-LEGACY-0001", Some("+39 3331234567"))
        .await
        .is_ok());
    assert!(a.delete_repair(&p, &r.id).await.is_err());
    a.delete_repair(&admin(), &r.id).await.unwrap();
    assert!(a.get_repair(&r.id).await.is_err());
}

#[tokio::test]
async fn compact_receipts_survive_upgrade_and_keep_legacy_phone_checks() {
    let (dir, a) = app().await;
    let p = tech("one");
    let native = a.create_repair(&p, repair()).await.unwrap();
    let imported = a.create_repair(&p, repair()).await.unwrap();
    let legacy = "TESTABCDEFG2345";
    sqlx::query("UPDATE repairs SET tracking_code=? WHERE id=?")
        .bind(legacy)
        .bind(&imported.id)
        .execute(a.pool())
        .await
        .unwrap();
    assert!(a
        .public_tracking(&imported.tracking_code, None)
        .await
        .is_err());
    // Reproduce an archive from before the compact codes existed.
    let full: String = sqlx::query_scalar("SELECT tracking_code FROM repairs WHERE id=?")
        .bind(&native.id)
        .fetch_one(a.pool())
        .await
        .unwrap();
    assert!(full.starts_with("BTR-") && full.len() == 47);
    sqlx::query("DELETE FROM repair_tracking_aliases")
        .execute(a.pool())
        .await
        .unwrap();
    let before = a.data_proof().await.unwrap();
    a.close().await;
    let path = dir.path().join("test.db");
    let a = SmartAssist::open(&path, [19; 32]).await.unwrap();
    let after = a.data_proof().await.unwrap();
    assert_eq!(before["repairs"].sha256, after["repairs"].sha256);
    let short = a.get_repair(&native.id).await.unwrap().tracking_code;
    assert_eq!(short.len(), 15);
    assert_ne!(short, legacy);
    assert_eq!(
        a.get_repair(&imported.id).await.unwrap().tracking_code,
        legacy
    );
    assert!(a.public_tracking(legacy, None).await.is_err());
    assert!(a.public_tracking(legacy, Some("3330000000")).await.is_err());
    assert!(a
        .public_tracking(legacy, Some(&imported.mobile))
        .await
        .is_ok());
    for code in [&full, &short] {
        let rows = a.list_repairs(code, None, 25).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, native.id);
        assert_eq!(rows[0].tracking_code, short);
        let public = a.public_tracking(code, None).await.unwrap();
        assert_eq!(public["number"], native.number);
        assert_eq!(public["tracking_code"], code.as_str());
    }
    let lower = short.to_ascii_lowercase();
    assert_eq!(
        a.public_tracking(&lower, None).await.unwrap()["tracking_code"],
        short
    );
    assert!(sqlx::query("UPDATE repairs SET tracking_code=? WHERE id=?")
        .bind(&lower)
        .bind(&imported.id)
        .execute(a.pool())
        .await
        .is_err());
    a.close().await;
    let a = SmartAssist::open(&path, [19; 32]).await.unwrap();
    assert_eq!(a.get_repair(&native.id).await.unwrap().tracking_code, short);
    a.delete_repair(&admin(), &native.id).await.unwrap();
    assert!(a.public_tracking(&short, None).await.is_err());
    assert!(a.public_tracking(&full, None).await.is_err());
}

#[tokio::test]
async fn concurrent_new_repairs_have_unique_monotonic_sequences() {
    let (_dir, a) = app().await;
    let mut jobs = Vec::new();
    for i in 0..12 {
        let a = a.clone();
        jobs.push(tokio::spawn(async move {
            let mut r = repair();
            r.model = format!("Modello {i}");
            a.create_repair(&tech("one"), r).await.unwrap()
        }));
    }
    let mut numbers = std::collections::BTreeSet::new();
    let mut codes = std::collections::BTreeSet::new();
    for job in jobs {
        let created = job.await.unwrap();
        numbers.insert(created.number);
        assert!(codes.insert(created.tracking_code));
    }
    assert_eq!(numbers.len(), 12);
    assert_eq!(a.stats().await.unwrap().total_custs, 1);
}

#[tokio::test]
async fn native_events_scope_replay_and_accounting_do_not_trust_browser() {
    let (_dir, a) = app().await;
    let one = tech("one");
    let two = tech("two");
    device(&a, "device-one").await;
    assert!(!a.get_device("device-one").await.unwrap().online);
    device(&a, "device-one").await;
    assert!(!a.get_device("device-one").await.unwrap().online);
    let pending = a
        .create_session(
            &one,
            NewSession {
                device_id: "device-one".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(pending.state, "requested");
    assert_eq!(pending.actual_seconds, 0);
    assert!(a.get_session(&two, &pending.id).await.is_err());
    assert!(a.associate_session(&two, &pending.id, None).await.is_err());
    let mut event = NativeSessionEvent {
        event_id: uuid::Uuid::new_v4().to_string(),
        device_id: "device-one".into(),
        session_id: uuid::Uuid::new_v4().to_string(),
        kind: NativeEventKind::Started,
        at_unix: chrono::Utc::now().timestamp() - 60,
        technician_native_id: "native-one".into(),
        connection_id: "conn-1".into(),
    };
    assert!(a
        .record_session_event(event.clone(), None)
        .await
        .unwrap()
        .is_none());
    let started = a
        .record_session_event(event.clone(), Some(&one.id))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(started.id, pending.id);
    assert_eq!(started.state, "active");
    assert_eq!(started.actual_seconds, 0);
    let replay = a
        .record_session_event(event.clone(), Some(&one.id))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(replay.id, started.id);
    event.kind = NativeEventKind::Heartbeat;
    event.event_id = uuid::Uuid::new_v4().to_string();
    event.at_unix += 30;
    let beat = a
        .record_session_event(event.clone(), None)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(beat.actual_seconds, 30);
    event.kind = NativeEventKind::Ended;
    event.event_id = uuid::Uuid::new_v4().to_string();
    event.at_unix += 30;
    let ended = a.record_session_event(event, None).await.unwrap().unwrap();
    assert_eq!(ended.actual_seconds, 60);
    assert_eq!(ended.state, "closed");
    assert_eq!(ended.billable_minutes, 0);
    assert_eq!(ended.billing_status, "unreviewed");
    let own = a.report(&one, SessionFilter::default()).await.unwrap();
    let other = a.report(&two, SessionFilter::default()).await.unwrap();
    assert_eq!(own.summary.actual_seconds, 60);
    assert_eq!(own.summary.unassociated_seconds, 60);
    assert_eq!(other.summary.sessions, 0);
    assert!(a
        .report(
            &two,
            SessionFilter {
                technician_id: Some(one.id.clone()),
                ..Default::default()
            }
        )
        .await
        .is_err());
}

#[tokio::test]
async fn ambiguous_intents_and_key_changes_fail_closed() {
    let (_dir, a) = app().await;
    device(&a, "d").await;
    let p = tech("a");
    for _ in 0..2 {
        a.create_session(
            &p,
            NewSession {
                device_id: "d".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    }
    assert!(a.pending_session_for(&p.id, "d").await.unwrap().is_none());
    let event = NativeSessionEvent {
        event_id: uuid::Uuid::new_v4().to_string(),
        device_id: "d".into(),
        session_id: uuid::Uuid::new_v4().to_string(),
        kind: NativeEventKind::Started,
        at_unix: chrono::Utc::now().timestamp(),
        technician_native_id: "n".into(),
        connection_id: "c".into(),
    };
    assert!(a
        .record_session_event(event, Some(&p.id))
        .await
        .unwrap()
        .is_none());
    assert!(a
        .register_device(NativeDevice {
            id: "d".into(),
            native_uuid: "uuid-d".into(),
            platform: "".into(),
            hostname: "".into(),
            public_key_fingerprint: "changed".into()
        })
        .await
        .is_err());
}

#[tokio::test]
async fn billing_is_explicit_scoped_immutable_and_idempotent() {
    let (_dir, a) = app().await;
    let p = tech("one");
    let c = a
        .create_customer(
            &p,
            Customer {
                name: "Cliente sintetico & Co".into(),
                mobile: "3337654321".into(),
                customer_type: "Azienda".into(),
                email: "fixture@invalid.test".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    device(&a, "d-one").await;
    device(&a, "d-two").await;
    let s1 = observed(&a, &p, "d-one", Some(c.id.clone()), 0).await;
    let s2 = observed(&a, &p, "d-two", Some(c.id.clone()), 0).await;
    assert_eq!(s1.actual_seconds, 90);
    let report = a.report(&admin(), SessionFilter::default()).await.unwrap();
    assert_eq!(report.summary.actual_seconds, 180);
    let start1 = chrono::DateTime::parse_from_rfc3339(s1.started_at.as_ref().unwrap()).unwrap();
    let start2 = chrono::DateTime::parse_from_rfc3339(s2.started_at.as_ref().unwrap()).unwrap();
    assert_eq!(
        report.summary.technician_clock_seconds,
        90 + (start2 - start1).num_seconds().min(90)
    );
    assert_eq!(report.summary.billable_minutes, 0);
    assert!(a.update_billing(&p, &s1.id, 5, 6000, "").await.is_err());
    a.update_billing(&p, &s1.id, 2, 6000, "Arrotondamento concordato")
        .await
        .unwrap();
    assert!(a.confirm_billing(&p, &s1.id).await.is_err());
    a.confirm_billing(&admin(), &s1.id).await.unwrap();
    a.confirm_billing(&admin(), &s1.id).await.unwrap();
    assert!(a
        .update_billing(&admin(), &s1.id, 9, 6000, "")
        .await
        .is_err());
    assert!(a.associate_session(&admin(), &s1.id, None).await.is_err());
    let request = DaneaExportRequest {
        session_ids: vec![s1.id.clone()],
        document_date: "2026-12-03".into(),
        vat_code: "22".into(),
        vat_percent: 22.0,
        prices_include_vat: false,
        include_billing_notes: false,
        document_type: "G".into(),
    };
    let export = a.export_danea(&admin(), request.clone()).await.unwrap();
    let repeat = a.export_danea(&admin(), request).await.unwrap();
    assert_eq!(export.id, repeat.id);
    assert_eq!(export.xml, repeat.xml);
    assert_eq!(export.document_count, 1);
    assert!(export.xml.contains("<DocumentType>G</DocumentType>"));
    assert!(export.xml.contains("Cliente sintetico &amp; Co"));
    assert!(export.xml.contains("<Price>2.00</Price>"));
    assert!(!export.xml.contains("<CustomerCode>"));
    assert!(a.get_danea_export(&p, &export.id).await.is_err());
    let report = a.report(&admin(), SessionFilter::default()).await.unwrap();
    assert_eq!(report.summary.billable_minutes, 2);
    assert_eq!(report.summary.billable_amount_cents, 200);
    let csv = String::from_utf8(
        a.report_csv(&admin(), SessionFilter::default())
            .await
            .unwrap(),
    )
    .unwrap();
    assert!(csv.contains(&s1.id));
    assert!(!csv.contains(&s2.id));
    // Test artifact is synthetic; optional env path enables the official XSD validation step.
    if let Ok(path) = std::env::var("BIRDESK_TEST_XML_OUT") {
        std::fs::write(path, export.xml).unwrap();
    }
}

#[tokio::test]
async fn routers_require_principals_and_public_surface_does_not_expose_secrets() {
    let (_dir, a) = app().await;
    let router = private_router(a.clone());
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/stats")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert!(!response.status().is_success());
    let router = router.layer(Extension(tech("one")));
    let response = router
        .oneshot(Request::builder().uri("/meta").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let public = public_router(a);
    let response = public
        .oneshot(
            Request::builder()
                .uri("/track/1")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn semantic_sync_is_additive_deterministic_and_atomic() {
    use smartassist_core::legacy::*;
    assert_eq!(
        clean_phone("+39 333 1234567"),
        ("3331234567".into(), "".into())
    );
    assert_eq!(clean_phone("0000000000"), ("".into(), "".into()));
    assert_eq!(clean_city("Ventutrina"), "Venturina Terme");
    assert!(names_share_word("Anna Esempio", "Esempio Anna"));
    assert!(!names_share_word("Cliente Anonimo", "Cliente Anonimo"));
    let (category, brand, model) = infer_device("COM", "SON", "VAR", "PS5 non accende", "");
    assert_eq!(category, "Console");
    assert_eq!(brand, "Sony");
    assert_eq!(model, "PlayStation 5");
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("raw");
    std::fs::create_dir(&source).unwrap();
    let sa = json!({"id":"SA001","name1":"Cliente Prova","mobile1":"+39 3331234567","city":"Piombno","fiscal_code":"ABCDEA80A01H501X"});
    let dan = json!({"id":"DAN001","name":"Cliente Prova Azienda","cell":"3331234567","city":"Piombino","vat_no":"12345678901","email":"fixture@invalid.test"});
    let raw = json!({"id_rpr":"2020-00001","year":2020,"number":1,"id_cust":"SA001","customer_name1":"Cliente Prova","mobile":"3331234567","category_id":"CEL","brand_id":"APL","model":"iPhone 12","defect":"PIN: XX-TEST, salva foto","tracking_code":"legacy-code","serial2":"retained-only-raw","is_warranty":true});
    for (name, value) in [
        ("raw_customers.jsonl", sa),
        ("danea_customers.jsonl", dan),
        ("raw_repairs.jsonl", raw),
    ] {
        std::fs::write(source.join(name), format!("{}\n", value)).unwrap();
    }
    let dest = dir.path().join("synced.db");
    let result = sync_jsonl(&source, &dest, [19; 32]).await.unwrap();
    assert!(result.verified);
    assert_eq!(result.canonical_customers, 1);
    assert_eq!(result.repairs, 1);
    assert_eq!(result.duplicates_merged, 1);
    assert_eq!(result.extracted_pins, 1);
    let app = SmartAssist::open(&dest, [19; 32]).await.unwrap();
    let repair = app.get_repair("2020-00001").await.unwrap();
    assert_eq!(repair.customer_id, "SA001");
    assert!(repair.state_since_approximate);
    assert!(repair.alert.is_empty());
    assert_eq!(repair.pin, "XX-TEST");
    assert_eq!(repair.backup_data, "salva foto");
    assert_eq!(repair.tracking_code, "legacy-code");
    assert!(app
        .get_customer("SA001")
        .await
        .unwrap()
        .merged_ids
        .contains("DAN-DAN001"));
    let raw_records: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM legacy_raw_records")
        .fetch_one(app.pool())
        .await
        .unwrap();
    assert_eq!(raw_records, 3);
    // Older importers duplicated the historical creation date as updated_at.
    // The upgrade must not infer years in this state from that placeholder.
    sqlx::query("DELETE FROM repair_state_clock")
        .execute(app.pool())
        .await
        .unwrap();
    app.close().await;
    let upgraded = SmartAssist::open(&dest, [19; 32]).await.unwrap();
    let restored = upgraded.get_repair("2020-00001").await.unwrap();
    assert_eq!(restored.updated_at, repair.updated_at);
    assert!(restored.state_since_approximate && restored.alert.is_empty());
    assert!(sync_jsonl(&source, &dest, [19; 32]).await.is_err());
    std::fs::write(source.join("raw_repairs.jsonl"), "{invalid").unwrap();
    let rejected = dir.path().join("rejected.db");
    assert!(sync_jsonl(&source, &rejected, [19; 32]).await.is_err());
    assert!(!rejected.exists());
}

#[tokio::test]
async fn intake_accepts_an_unknown_model_without_losing_device_identity_or_contacts() {
    let (_dir, a) = app().await;
    let p = tech("intake");
    let input = json!({
        "customer_name":"Cliente di prova", "mobile":"3331234567", "device_category":"Notebook",
        "brand":"Marca libera", "defect":"Non si avvia"
    });
    for field in ["customer_name", "mobile"] {
        let mut bad = input.clone();
        bad[field] = json!(" ");
        assert!(matches!(
            a.create_repair(&p, serde_json::from_value(bad).unwrap())
                .await,
            Err(Error::Validation(_))
        ));
    }
    let response = private_router(a.clone())
        .layer(Extension(p.clone()))
        .oneshot(
            Request::post("/repairs")
                .header("content-type", "application/json")
                .body(Body::from(input.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    let bytes = axum::body::to_bytes(response.into_body(), 65536)
        .await
        .unwrap();
    let ticket: Repair = serde_json::from_slice(&bytes).unwrap();
    assert!(ticket.model.is_empty());
    assert_eq!(ticket.brand, "Marca libera");
    assert_eq!(ticket.device_category, "Notebook");
    assert_eq!(
        a.list_repairs("marca libera", None, 25)
            .await
            .unwrap()
            .len(),
        1
    );
    assert_eq!(a.list_repairs("notebook", None, 25).await.unwrap().len(), 1);
    let edited = a
        .update_repair(&p, &ticket.id, json!({"model":"Serie T"}))
        .await
        .unwrap();
    let cleared = a
        .update_repair(
            &p,
            &ticket.id,
            json!({"updated_at":edited.updated_at, "model":"  "}),
        )
        .await
        .unwrap();
    assert!(cleared.model.is_empty());
    assert_eq!(cleared.tracking_code, ticket.tracking_code);
    assert_eq!(cleared.customer_id, ticket.customer_id);
    assert_eq!(cleared.mobile, ticket.mobile);
    let tracked = a
        .public_tracking(&ticket.tracking_code, None)
        .await
        .unwrap();
    assert_eq!(tracked["device_category"], "Notebook");
    assert_eq!(tracked["model"], "");
    let history = a.customer_history(&ticket.customer_id).await.unwrap();
    assert_eq!(history.len(), 1);
    assert_eq!(history[0]["brand"], "Marca libera");
    assert_eq!(history[0]["model"], "");
}

#[tokio::test]
async fn computer_filter_groups_only_the_new_pc_types_and_legacy_computers() {
    let (_dir, a) = app().await;
    let p = tech("intake");
    let categories = [
        "Computer",
        "PC fisso",
        "Notebook",
        "Smartphone",
        "Tablet",
        "Console",
        "Altro",
    ];
    for category in categories {
        let r = Repair {
            device_category: category.into(),
            model: String::new(),
            brand: String::new(),
            ..repair()
        };
        let ticket = a.create_repair(&p, r).await.unwrap();
        assert_eq!(ticket.device_category, category);
        assert!(ticket.model.is_empty());
    }
    for category in categories {
        let (rows, total) = a
            .list_repairs_page(&RepairFilter {
                category: category.to_lowercase(),
                ..Default::default()
            })
            .await
            .unwrap();
        let expected = if category == "Computer" {
            &categories[..3]
        } else {
            std::slice::from_ref(&category)
        };
        assert_eq!(total as usize, expected.len());
        assert_eq!(rows.len(), expected.len());
        assert!(expected
            .iter()
            .all(|c| rows.iter().any(|r| r.device_category == *c)));
    }
}

#[tokio::test]
async fn intake_suggestions_cover_new_categories_and_legacy_edits() {
    let (_dir, a) = app().await;
    let response = private_router(a)
        .layer(Extension(tech("intake")))
        .oneshot(Request::get("/meta").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let bytes = axum::body::to_bytes(response.into_body(), 65536)
        .await
        .unwrap();
    let meta: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let suggestions = &meta["suggestions"];
    let types = [
        "PC fisso",
        "Notebook",
        "Smartphone",
        "Tablet",
        "Console",
        "Altro",
    ];
    assert_eq!(suggestions["device_types"], json!(types));
    for category in types.into_iter().chain(["Computer"]) {
        let brands = suggestions["brands"][category].as_array().unwrap();
        let names = brands
            .iter()
            .map(|b| b.as_str().unwrap().trim().to_lowercase())
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(brands.len(), names.len());
        assert!(!names.contains(""));
        assert!((8..=12).contains(&names.len()));
        for key in ["defects", "accessories"] {
            assert!(!suggestions[key][category].as_array().unwrap().is_empty());
        }
    }
    assert_ne!(
        suggestions["brands"]["Notebook"],
        suggestions["brands"]["PC fisso"]
    );
    assert_ne!(
        suggestions["brands"]["Tablet"],
        suggestions["brands"]["Smartphone"]
    );
}

#[tokio::test]
async fn repairs_order_recent_first_paginate_and_filter_by_name_and_phone() {
    let (_dir, a) = app().await;
    let p = tech("one");
    for i in 1..=30 {
        let mut r = repair();
        r.customer_name = if i == 2 {
            "Mario Rossi".into()
        } else {
            format!("Cliente Test {i:02}")
        };
        r.mobile = if i == 2 {
            "333 112 2334".into()
        } else {
            format!("333000{i:04}")
        };
        r.phone = if i == 5 {
            "0565 123456".into()
        } else {
            String::new()
        };
        r.device_category = if i % 2 == 0 { "Smartphone" } else { "Computer" }.into();
        r.state_id = if i == 30 { 700 } else { 100 };
        let created = a.create_repair(&p, r).await.unwrap();
        let day = format!("2026-11-{i:02}");
        sqlx::query("UPDATE repairs SET created_at=? WHERE id=?")
            .bind(day)
            .bind(&created.id)
            .execute(a.pool())
            .await
            .unwrap();
    }

    let (page1, total) = a.list_repairs_page(&RepairFilter::default()).await.unwrap();
    assert_eq!(total, 30);
    assert_eq!(page1.len(), 25);
    assert_eq!(page1[0].created_at, "2026-11-30");
    assert_eq!(page1[24].created_at, "2026-11-06");

    let (page2, total2) = a
        .list_repairs_page(&RepairFilter {
            limit: Some(25),
            offset: 25,
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(total2, 30);
    assert_eq!(page2.len(), 5);
    assert_eq!(page2[0].created_at, "2026-11-05");
    assert_eq!(page2[4].created_at, "2026-11-01");

    let (by_name, name_total) = a
        .list_repairs_page(&RepairFilter {
            name: "rossi".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(name_total, 1);
    assert_eq!(by_name[0].customer_name, "Mario Rossi");

    let (by_mobile, mob_total) = a
        .list_repairs_page(&RepairFilter {
            phone: "+39 3331122334".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(mob_total, 1);
    assert_eq!(by_mobile[0].customer_name, "Mario Rossi");

    let (by_landline, land_total) = a
        .list_repairs_page(&RepairFilter {
            phone: "0565123456".into(),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(land_total, 1);
    assert_eq!(by_landline[0].customer_name, "Cliente Test 05");

    let (active_only, active_total) = a
        .list_repairs_page(&RepairFilter {
            state: Some("active".into()),
            limit: Some(50),
            ..Default::default()
        })
        .await
        .unwrap();
    assert_eq!(active_total, 29);
    assert_eq!(active_only.len(), 29);
    assert!(!active_only.iter().any(|r| r.state_id == 700));

    let router = private_router(a).layer(Extension(p));
    let response = router
        .oneshot(
            Request::builder()
                .uri("/repairs?name=Rossi&limit=25&offset=0")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers().get("x-total-count").unwrap(), "1");
}

#[tokio::test]
async fn stale_repair_edits_cannot_overwrite_another_technicians_changes() {
    let (_dir, a) = app().await;
    let initial = a.create_repair(&tech("first"), repair()).await.unwrap();
    let updated = a
        .update_repair(
            &tech("first"),
            &initial.id,
            json!({"updated_at":initial.updated_at,"resolution":"New technician result"}),
        )
        .await
        .unwrap();
    assert_ne!(updated.updated_at, initial.updated_at);
    let conflict = a
        .update_repair(
            &tech("second"),
            &initial.id,
            json!({"updated_at":initial.updated_at,"resolution":"Stale result"}),
        )
        .await
        .unwrap_err();
    assert!(matches!(conflict, Error::Conflict(_)));
    assert_eq!(
        a.get_repair(&initial.id).await.unwrap().resolution,
        "New technician result"
    );
}

#[tokio::test]
async fn monthly_revenue_uses_closure_date_and_does_not_move_on_unrelated_edits() {
    let (_dir, a) = app().await;
    let r = a.create_repair(&admin(), repair()).await.unwrap();
    sqlx::query("UPDATE repairs SET created_at='2020-01-01 09:00:00',updated_at='2020-01-01 09:00:00' WHERE id=?").bind(&r.id).execute(a.pool()).await.unwrap();
    a.set_repair_status(&admin(), &r.id, 700).await.unwrap();
    let stats = a.stats().await.unwrap();
    assert_eq!(stats.closed_month, 1);
    assert_eq!(stats.month_revenue, 80.0);
    sqlx::query("UPDATE repair_lifecycle SET closed_at='2020-02-01 09:00:00' WHERE repair_id=?")
        .bind(&r.id)
        .execute(a.pool())
        .await
        .unwrap();
    a.update_repair(
        &admin(),
        &r.id,
        json!({"return_notes":"Synthetic revised note"}),
    )
    .await
    .unwrap();
    a.set_repair_status(&admin(), &r.id, 700).await.unwrap();
    assert_eq!(a.stats().await.unwrap().closed_month, 0);
    a.set_repair_status(&admin(), &r.id, 600).await.unwrap();
    a.set_repair_status(&admin(), &r.id, 700).await.unwrap();
    assert_eq!(a.stats().await.unwrap().closed_month, 1);
}

#[tokio::test]
async fn legacy_missing_email_columns_are_added_before_indexes_and_proof_covers_original_columns() {
    let dir = tempfile::tempdir().unwrap();
    let source = dir.path().join("legacy.db");
    let pool = SqlitePoolOptions::new()
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&source)
                .create_if_missing(true),
        )
        .await
        .unwrap();
    sqlx::raw_sql(include_str!("../schema/schema.sql"))
        .execute(&pool)
        .await
        .unwrap();
    sqlx::raw_sql("DROP INDEX idx_customers_email; ALTER TABLE customers DROP COLUMN email; ALTER TABLE repairs DROP COLUMN email;")
        .execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO customers(id,name,mobile) VALUES('fixture-customer','Synthetic old customer','3330000000')").execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO repairs(id,year,number,created_at,updated_at,customer_id,customer_name,mobile,model,defect,pin) VALUES('fixture-repair',2020,1,'2020-01-01','2020-01-01','fixture-customer','Synthetic old customer','3330000000','Synthetic PC','Fixture','TEST-OLD-PIN')").execute(&pool).await.unwrap();
    pool.close().await;
    let report = migration::import_legacy(&source, dir.path().join("migrated.db"), [19; 32])
        .await
        .unwrap();
    assert!(report.verified);
    assert!(report.original_unchanged);
    assert_eq!(report.encrypted_pin_rows, 1);
    assert!(!report.tables["customers"]
        .columns
        .contains(&"email".to_owned()));
    let migrated = SmartAssist::open(dir.path().join("migrated.db"), [19; 32])
        .await
        .unwrap();
    assert_eq!(
        migrated.get_repair("fixture-repair").await.unwrap().pin,
        "TEST-OLD-PIN"
    );
    assert_eq!(
        migrated
            .get_customer("fixture-customer")
            .await
            .unwrap()
            .email,
        ""
    );
}

#[tokio::test]
async fn replayed_event_id_does_not_disclose_a_different_devices_session() {
    let (_dir, a) = app().await;
    let operator = tech("scope-fixture");
    device(&a, "device-scope").await;
    a.create_session(
        &operator,
        NewSession {
            device_id: "device-scope".into(),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let event = NativeSessionEvent {
        event_id: uuid::Uuid::new_v4().to_string(),
        device_id: "device-scope".into(),
        session_id: uuid::Uuid::new_v4().to_string(),
        kind: NativeEventKind::Started,
        at_unix: chrono::Utc::now().timestamp(),
        technician_native_id: "native-fixture".into(),
        connection_id: "connection-fixture".into(),
    };
    let original = a
        .record_session_event(event.clone(), Some(&operator.id))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        a.record_session_event(event.clone(), Some(&operator.id))
            .await
            .unwrap()
            .unwrap()
            .id,
        original.id
    );
    let mut forged = event.clone();
    forged.device_id = "different-device".into();
    assert!(matches!(
        a.record_session_event(forged, Some(&operator.id))
            .await
            .unwrap_err(),
        Error::Forbidden
    ));
    assert!(matches!(
        a.record_session_event(event, Some("different-actor"))
            .await
            .unwrap_err(),
        Error::Forbidden
    ));
}

#[tokio::test]
async fn workshop_alerts_survive_upgrades_and_edits_until_an_actual_state_change() {
    let (dir, a) = app().await;
    let op = tech("lab");
    let id = a.create_repair(&op, repair()).await.unwrap().id;
    let invalid = a.create_repair(&op, repair()).await.unwrap().id;
    sqlx::raw_sql(
        "DROP TRIGGER repair_state_insert; DROP TRIGGER repair_state_change;
         DROP TABLE repair_state_clock;
         UPDATE repairs SET created_at='2018-01-01', updated_at='2023-02-02 12:00:00';",
    )
    .execute(a.pool())
    .await
    .unwrap();
    sqlx::query("UPDATE repairs SET updated_at='unknown' WHERE id=?")
        .bind(&invalid)
        .execute(a.pool())
        .await
        .unwrap();
    a.close().await;
    let path = dir.path().join("test.db");
    let migrated = SmartAssist::open(&path, [19; 32]).await.unwrap();
    let r = migrated.get_repair(&id).await.unwrap();
    assert_eq!(r.updated_at, "2023-02-02 12:00:00");
    assert!(r.state_since_approximate);
    assert_eq!(r.state_since, "2023-02-02");
    assert!(r.state_days >= 3);
    assert_eq!(r.alert, "start");
    let unknown = migrated.get_repair(&invalid).await.unwrap();
    assert_eq!(unknown.updated_at, "unknown");
    assert!(unknown.state_since_approximate);
    assert!(!unknown.state_since.is_empty() && unknown.alert.is_empty());
    migrated
        .update_repair(
            &op,
            &id,
            json!({
                "state_id":100, "resolution":"notes", "quote_amount":150,
                "state_since":"2050-01-01", "state_since_approximate":false, "alert":"review"
            }),
        )
        .await
        .unwrap();
    migrated.set_repair_status(&op, &id, 100).await.unwrap();
    migrated.close().await;
    let a = SmartAssist::open(&path, [19; 32]).await.unwrap();
    let edited = a.get_repair(&id).await.unwrap();
    assert_ne!(edited.updated_at, r.updated_at);
    assert!(edited.state_since_approximate);
    assert_eq!(edited.state_since, r.state_since);
    assert_eq!(edited.alert, "start");
    a.set_repair_status(&op, &id, 300).await.unwrap();
    let changed = a.get_repair(&id).await.unwrap();
    assert!(!changed.state_since_approximate);
    assert_eq!(changed.state_since, &changed.updated_at[..10]);
    assert!(changed.alert.is_empty());
    sqlx::query("UPDATE repair_state_clock SET entered_at='2020-01-01' WHERE repair_id=?")
        .bind(&id)
        .execute(a.pool())
        .await
        .unwrap();
    let parts = a
        .update_repair(&op, &id, json!({"state_id":400}))
        .await
        .unwrap();
    assert_eq!(parts.state_since, &parts.updated_at[..10]);
    assert!(parts.alert.is_empty());
}

#[tokio::test]
async fn only_state_changes_move_the_clock_even_within_one_second() {
    let (dir, a) = app().await;
    let id = a.create_repair(&tech("lab"), repair()).await.unwrap().id;
    let first = "2026-03-29 01:59:59.000000100";
    let next = "2026-03-29 01:59:59.000000200";
    let later = "2026-03-29 01:59:59.000000300";
    // Simulate two saves in one tick, then a state change at the very
    // same timestamp. Only the state comparison can distinguish these.
    for (state, updated, expected) in [
        (200, first, first),
        (200, next, first),
        (300, next, next),
        (300, later, next),
    ] {
        sqlx::query(
            "UPDATE repairs SET state_id=?,quote_amount=quote_amount+1,updated_at=? WHERE id=?",
        )
        .bind(state)
        .bind(updated)
        .bind(&id)
        .execute(a.pool())
        .await
        .unwrap();
        let value: String =
            sqlx::query_scalar("SELECT entered_at FROM repair_state_clock WHERE repair_id=?")
                .bind(&id)
                .fetch_one(a.pool())
                .await
                .unwrap();
        assert_eq!(value, expected);
    }
    a.close().await;
    for _ in 0..2 {
        let reopened = SmartAssist::open(dir.path().join("test.db"), [19; 32])
            .await
            .unwrap();
        let clocks: Vec<(String, i64)> =
            sqlx::query_as("SELECT entered_at,estimated FROM repair_state_clock WHERE repair_id=?")
                .bind(&id)
                .fetch_all(reopened.pool())
                .await
                .unwrap();
        assert_eq!(clocks, [(next.to_owned(), 0)]);
        reopened.close().await;
    }
}

#[tokio::test]
async fn workshop_alerts_api_returns_global_counts_and_filtered_pages() {
    let (_dir, a) = app().await;
    let op = tech("lab");
    for state_id in [600, 700, 600, 900] {
        a.create_repair(
            &op,
            Repair {
                state_id,
                ..repair()
            },
        )
        .await
        .unwrap();
    }
    let router = private_router(a).layer(Extension(op));
    for url in ["/stats", "/repairs?alert=pending&limit=1&offset=1"] {
        let response = router
            .clone()
            .oneshot(Request::builder().uri(url).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        if url != "/stats" {
            assert_eq!(response.headers().get("x-total-count").unwrap(), "2");
        }
        let body = axum::body::to_bytes(response.into_body(), 65536)
            .await
            .unwrap();
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        if url == "/stats" {
            assert_eq!(body["alerts"]["pending"], 2);
            assert_eq!(body["alerts"].as_object().unwrap().len(), 12);
        } else {
            assert_eq!(body.as_array().unwrap().len(), 1);
            assert_eq!(body[0]["alert"], "pending");
            assert_eq!(body[0]["state_since_approximate"], false);
            assert_eq!(body[0]["pickup_days"], 0);
            assert_eq!(body[0]["pin"], "");
        }
    }
}

#[tokio::test]
async fn pickup_confirmation_is_single_use_and_specific_to_one_ready_cycle() {
    let (_dir, a) = app().await;
    let op = tech("lab");
    let id = a.create_repair(&op, repair()).await.unwrap().id;
    let pending = RepairFilter {
        pickup: "pending".into(),
        ..Default::default()
    };
    assert_eq!(a.list_repairs_page(&pending).await.unwrap().1, 0);
    let ready = a
        .update_repair(
            &op,
            &id,
            json!({
                "state_id":600, "pickup_notified_at":"2015-01-01T00:00:00.000Z",
                "pickup_token":"forged"
            }),
        )
        .await
        .unwrap();
    assert!(ready.pickup_notified_at.is_empty());
    assert_eq!(ready.alert, "pending");
    assert_eq!(ready.pickup_token.len(), 32);
    let (page, count) = a.list_repairs_page(&pending).await.unwrap();
    assert_eq!(count, 1);
    assert_eq!(page[0].pickup_token, ready.pickup_token);
    let (first, duplicate) = tokio::join!(
        a.confirm_pickup_notice(&op, &id, &ready.pickup_token),
        a.confirm_pickup_notice(&op, &id, &ready.pickup_token),
    );
    assert!(matches!(
        (first, duplicate),
        (Ok(_), Err(Error::Conflict(_))) | (Err(Error::Conflict(_)), Ok(_))
    ));
    assert_eq!(a.list_repairs_page(&pending).await.unwrap().1, 0);
    let recorded = a.get_repair(&id).await.unwrap();
    assert_eq!(
        recorded.pickup_notified_at,
        recorded.pickup_last_notified_at
    );
    assert!(recorded.pickup_notified_at.ends_with('Z'));
    assert!(!recorded.pickup_overdue);
    assert!(recorded.alert.is_empty());
    assert_ne!(recorded.pickup_token, ready.pickup_token);
    let public = a
        .public_tracking(&recorded.tracking_code, None)
        .await
        .unwrap();
    assert!(!public
        .as_object()
        .unwrap()
        .keys()
        .any(|key| key.starts_with("pickup_")
            || matches!(
                key.as_str(),
                "alert" | "state_since" | "state_days" | "state_since_approximate"
            )));

    // A normal edit or repeated status save must not restart the clock.
    let past = "2018-11-01T00:00:00.000Z";
    sqlx::query("UPDATE repair_pickup SET pickup_notified_at=?, pickup_last_notified_at=? WHERE repair_id=?")
        .bind(past).bind(past).bind(&id).execute(a.pool()).await.unwrap();
    a.set_repair_status(&op, &id, 600).await.unwrap();
    let edited = a
        .update_repair(&op, &id, json!({"resolution":"done","state_id":600}))
        .await
        .unwrap();
    assert!(edited.pickup_overdue);
    assert_eq!(edited.alert, "reminder");
    let reminder = a
        .confirm_pickup_notice(&op, &id, &edited.pickup_token)
        .await
        .unwrap();
    assert_eq!(reminder["pickup_notified_at"], past);
    assert_ne!(reminder["pickup_last_notified_at"], past);
    assert_eq!(reminder["pickup_overdue"], true);
    assert_eq!(reminder["alert"], "review");
    assert!(reminder["pickup_days"].as_i64().unwrap() >= 120);
    let stale = reminder["pickup_token"].as_str().unwrap();
    let delivered = a
        .update_repair(&op, &id, json!({"state_id":700}))
        .await
        .unwrap();
    assert!(!delivered.pickup_overdue);
    assert!(delivered.alert.is_empty());
    assert!(delivered.pickup_token.is_empty());
    assert!(matches!(
        a.confirm_pickup_notice(&op, &id, stale).await,
        Err(Error::Conflict(_))
    ));
    a.set_repair_status(&op, &id, 600).await.unwrap();
    assert!(matches!(
        a.confirm_pickup_notice(&op, &id, stale).await,
        Err(Error::Conflict(_))
    ));
    assert_eq!(a.list_repairs_page(&pending).await.unwrap().1, 1);
    let reopened = a.get_repair(&id).await.unwrap();
    assert_eq!(reopened.alert, "pending");
    assert!(reopened.pickup_notified_at.is_empty() && reopened.pickup_last_notified_at.is_empty());
    let history: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM birdesk_audit WHERE action='pickup_whatsapp' AND actor_id=? AND entity_id=? AND details='{}'",
    ).bind(&op.id).bind(&id).fetch_one(a.pool()).await.unwrap();
    assert_eq!(history, 2);
}

#[tokio::test]
async fn upgrade_preserves_ready_tickets_without_inventing_notices() {
    let (dir, a) = app().await;
    let id = a
        .create_repair(
            &admin(),
            Repair {
                state_id: 600,
                ..repair()
            },
        )
        .await
        .unwrap()
        .id;
    sqlx::raw_sql(
        "DROP TRIGGER pickup_ready_insert; DROP TRIGGER pickup_ready_enter;
         DROP TRIGGER pickup_ready_leave; DROP TABLE repair_pickup;
         UPDATE repairs SET updated_at='2017-01-02 00:00:00';",
    )
    .execute(a.pool())
    .await
    .unwrap();
    a.close().await;
    let migrated = SmartAssist::open(dir.path().join("test.db"), [19; 32])
        .await
        .unwrap();
    let r = migrated.get_repair(&id).await.unwrap();
    assert_eq!(r.updated_at, "2017-01-02 00:00:00");
    assert!(r.pickup_notified_at.is_empty() && !r.pickup_overdue);
    assert_eq!(r.pickup_token.len(), 32);
}
