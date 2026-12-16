//! Application-level synthetic tests. Never call out to a printer.
use super::*;
use crate::{private_router, LocalCheckout};
use axum::{body::Body, http::Request, Extension};
use std::sync::Arc;
use tower::ServiceExt;
const SERIAL: &str = "99IEB000000";
fn admin() -> Principal {
    Principal {
        id: "admin".into(),
        name: "Esempio".into(),
        is_admin: true,
    }
}
fn request() -> Change {
    Change {
        revision: 2,
        department: 2,
        kind: WorkKind::Service,
        fingerprint: "a".repeat(64),
        confirmed: true,
    }
}
fn options() -> Value {
    json!({"revision":1,"private_document":"E","business_document":"I","vat_code":"TEST","vat_percent":22,
 "epson":{"enabled":true,"serial":SERIAL,"operator":1,"host":"10.250.0.4","parts_department":1,
 "department":6,"cash_index":1,"card_index":2,"enforce_department_kind":true}})
}
async fn fixture() -> (tempfile::TempDir, SmartAssist) {
    let dir = tempfile::tempdir().unwrap();
    let db = SmartAssist::open(dir.path().join("demo.db"), [7; 32])
        .await
        .unwrap();
    db.save_handover_settings(&admin(), serde_json::from_value(options()).unwrap(), true)
        .await
        .unwrap();
    (dir, db)
}
async fn intent(db: &SmartAssist) -> String {
    db.reserve_department(
        &admin(),
        &request(),
        SERIAL,
        "original",
        "proposed",
        Some(2200),
    )
    .await
    .unwrap()
}
async fn outstanding(db: &SmartAssist) -> Option<Pending> {
    pending(&mut *db.pool.acquire().await.unwrap())
        .await
        .unwrap()
}
#[tokio::test]
async fn role_and_request_checks_precede_any_network_call() {
    let (_dir, db) = fixture().await;
    let db = Arc::new(db);
    let read = json!({"revision":2,"department_start":1});
    let change = json!({"revision":2,"department":2,"confirmed":true,"kind":"service","fingerprint":"a".repeat(64)});
    let call = |admin_flag: bool, local: bool, write: bool, body: Value| {
        let mut app = private_router(db.clone()).layer(Extension(Principal {
            is_admin: admin_flag,
            ..admin()
        }));
        if local {
            app = app.layer(Extension(LocalCheckout));
        }
        let path = if write {
            "/epson/departments/change"
        } else {
            "/epson/departments"
        };
        let req = Request::post(path)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        async move { app.oneshot(req).await.unwrap().status() }
    };
    for (mut body, write) in [(read, false), (change.clone(), true)] {
        assert_eq!(call(true, false, write, body.clone()).await, 403);
        assert_eq!(call(false, true, write, body.clone()).await, 403);
        body["host"] = json!("10.10.10.10");
        assert_eq!(call(true, true, write, body).await, 422);
    }
    for (field, val, code) in [
        ("revision", json!(1), 409),
        ("confirmed", json!(false), 400),
        ("department", json!(0), 400),
        ("department", json!(100), 400),
        ("department", json!(1), 409),
        ("fingerprint", json!(""), 400),
        ("kind", json!("other"), 422),
    ] {
        let mut body = change.clone();
        body[field] = val;
        assert_eq!(call(true, true, true, body).await, code);
    }
    let lock = db.cashier.lock().await;
    assert_eq!(call(true, true, true, change.clone()).await, 409);
    drop(lock);
    sqlx::query("UPDATE checkout_settings SET serial=''")
        .execute(db.pool())
        .await
        .unwrap();
    assert_eq!(call(true, true, true, change).await, 400);
    assert!(outstanding(&db).await.is_none());
}

#[tokio::test]
async fn assigned_departments_are_protected_and_unassigned_assistance_is_editable() {
    let (_dir, db) = fixture().await;
    let rt = register(&mut *db.pool.acquire().await.unwrap(), 2)
        .await
        .unwrap();
    let data = json!({"serial":SERIAL,"read_warning":"","departments":[
    {"id":1,"kind":"part","fingerprint":"a"},
    {"id":2,"kind":"part","name":"ASSISTENZA","fingerprint":"b"},
    {"id":6,"kind":"service","fingerprint":"c"}]});
    let page = describe_page(data, &rt, None).unwrap();
    let entries = &page["departments"];
    assert_eq!(entries[0]["fingerprint"], "");
    assert_eq!(entries[1]["fingerprint"], "b");
    assert_eq!(entries[2]["fingerprint"], "");
    assert!(request().check(&rt).is_ok());
    assert!(Change {
        department: 6,
        kind: WorkKind::Part,
        ..request()
    }
    .check(&rt)
    .is_err());
    assert!(db
        .reserve_department(&admin(), &request(), "99IEB111111", "a", "b", None)
        .await
        .is_err());
    sqlx::query("INSERT INTO checkout_attempts(attempt_id,repair_id,at,actor_id,payment,total_cents,serial,status)
             VALUES('1','2','now','admin','cash',100,'test','pending')").execute(db.pool()).await.unwrap();
    assert!(db
        .reserve_department(&admin(), &request(), SERIAL, "a", "b", None)
        .await
        .is_err());
    assert!(outstanding(&db).await.is_none());
}

#[tokio::test]
async fn lost_response_blocks_sales_and_changes_until_readback_after_restart() {
    let (dir, db) = fixture().await;
    let id = intent(&db).await;
    assert!(db
        .finish_department(
            &admin(),
            &id,
            2,
            Err(epson::Failure::Unknown("test".into()))
        )
        .await
        .is_err());
    db.close().await;
    let db = SmartAssist::open(dir.path().join("demo.db"), [7; 32])
        .await
        .unwrap();
    assert!(no_pending(&mut *db.pool.acquire().await.unwrap())
        .await
        .is_err());
    assert!(db
        .reserve_department(
            &admin(),
            &request(),
            SERIAL,
            "original",
            "proposed",
            Some(2200)
        )
        .await
        .is_err());
    let mut update = options();
    update["revision"] = json!(2);
    assert!(db
        .save_handover_settings(&admin(), serde_json::from_value(update).unwrap(), true)
        .await
        .is_err());
    let row = outstanding(&db).await.unwrap();
    assert_eq!(row.original, "original");
    assert_eq!(row.proposed, "proposed");
    assert!(db
        .reconcile_department(&admin(), &row, "different", Some(2200))
        .await
        .is_err());
    assert!(db
        .reconcile_department(&admin(), &row, "proposed", Some(1000))
        .await
        .is_err());
    assert!(db
        .reconcile_department(&admin(), &row, "original", Some(2200))
        .await
        .is_err());
    assert!(outstanding(&db).await.is_some());
    db.reconcile_department(&admin(), &row, "proposed", Some(2200))
        .await
        .unwrap();
    assert!(outstanding(&db).await.is_none());
    assert!(db
        .reconcile_department(&admin(), &row, "proposed", Some(2200))
        .await
        .is_err());
    let row = sqlx::query("SELECT outcome,original,proposed FROM checkout_department_log")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(row.get::<&str, _>("outcome"), "verified");
    assert_eq!(row.get::<&str, _>("original"), "original");
    assert_eq!(row.get::<&str, _>("proposed"), "proposed");
    let log: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM birdesk_audit WHERE entity_type='epson_department' AND entity_id='2'",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(log, 2);
}
#[tokio::test]
async fn failed_preflight_unchanged_and_verified_results_never_remap_the_store() {
    let (_dir, db) = fixture().await;
    let id = intent(&db).await;
    assert!(db
        .finish_department(
            &admin(),
            &id,
            2,
            Err(epson::Failure::BeforeSend("test".into()))
        )
        .await
        .is_err());
    assert!(outstanding(&db).await.is_none());
    intent(&db).await;
    sqlx::query("UPDATE checkout_department_log SET started=started-60 WHERE outcome='pending'")
        .execute(db.pool())
        .await
        .unwrap();
    let row = outstanding(&db).await.unwrap();
    db.reconcile_department(&admin(), &row, "original", Some(2200))
        .await
        .unwrap();
    let id = intent(&db).await;
    db.finish_department(&admin(), &id, 2, Ok(()))
        .await
        .unwrap();
    let conf = db.handover_settings(&admin(), true).await.unwrap();
    assert_eq!(conf["revision"], 2);
    assert_eq!(conf["epson"], options()["epson"]);
    let outcomes: Vec<String> =
        sqlx::query_scalar("SELECT outcome FROM checkout_department_log ORDER BY rowid")
            .fetch_all(db.pool())
            .await
            .unwrap();
    assert_eq!(outcomes, vec!["not_sent", "unchanged", "verified"]);
}
