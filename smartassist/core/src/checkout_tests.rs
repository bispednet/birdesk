//! No workstation, production archive or printer. sell_with injects the transport.
use super::*;
use crate::{private_router, LocalCheckout, Repair};
use axum::{body::Body, http::Request, Extension};
use std::sync::Arc;
use tower::ServiceExt;

fn actor(admin: bool) -> Principal {
    Principal {
        id: if admin { "admin" } else { "tech" }.into(),
        name: "Demo".into(),
        is_admin: admin,
    }
}
fn options(revision: i64) -> Value {
    json!({"revision":revision,"epson":{"host":"10.250.0.4","serial":"99IEB000000","enabled":true,
       "operator":2,"department":3,"parts_department":5,"cash_index":1,"card_index":2},"easyfatt_open":true,"private_document":"E","business_document":"I",
       "vat_percent":22.0,"vat_code":"DEMO"})
}
fn request(t: &Repair) -> HandoverInput {
    HandoverInput {
        updated_at: t.updated_at.clone(),
        document_type: "E".into(),
        revision: Some(2),
        total_cents: Some(10500),
        payment: "card".into(),
        line_kinds: Some(vec![WorkKind::Service, WorkKind::Part]),
        parts_cents: None,
    }
}
fn doc() -> Receipt {
    Receipt {
        number: "0017".into(),
        z_number: "0123".into(),
        date: local_now()[..10].to_owned(),
        time: "15:22".into(),
        total_cents: 10500,
        serial: "99IEB000000".into(),
    }
}
async fn fixture() -> (tempfile::TempDir, SmartAssist, Repair) {
    let dir = tempfile::tempdir().unwrap();
    let db = SmartAssist::open(dir.path().join("demo.db"), [7; 32])
        .await
        .unwrap();
    let t = db
        .create_repair(
            &actor(false),
            Repair {
                customer_name: "Demo".into(),
                mobile: "0000000000".into(),
                model: "PC".into(),
                state_id: 600,
                pin: "Never in receipt".into(),
                defect: "Private notes".into(),
                ..Repair::default()
            },
        )
        .await
        .unwrap();
    let ready=db.update_repair(&actor(false),&t.id,json!({"updated_at":t.updated_at,
      "work_items":[{"name":"Backup","amount_cents":3500},{"name":"Verifica","amount_cents":0},{"name":"Ripristino","amount_cents":7000}]
    })).await.unwrap();
    db.save_handover_settings(
        &actor(true),
        serde_json::from_value(options(1)).unwrap(),
        true,
    )
    .await
    .unwrap();
    (dir, db, ready)
}
async fn must_not_send(_: Order) -> std::result::Result<Receipt, Failure> {
    panic!("unexpected printer call")
}

#[tokio::test]
async fn upgrading_single_department_keeps_tickets_and_blocks_sales_until_configured() {
    let (dir, db, t) = fixture().await;
    for (table, col) in [
        ("checkout_settings", "parts_department"),
        ("checkout_settings", "cash_index"),
        ("checkout_settings", "card_index"),
        ("checkout_settings", "enforce_department_kind"),
        ("checkout_attempts", "allocation"),
    ] {
        sqlx::query(sqlx::AssertSqlSafe(format!(
            "ALTER TABLE {table} DROP COLUMN {col}"
        )))
        .execute(db.pool())
        .await
        .unwrap();
    }
    db.close().await;
    let db = SmartAssist::open(dir.path().join("demo.db"), [7; 32])
        .await
        .unwrap();
    let old = db.handover_settings(&actor(true), true).await.unwrap();
    assert_eq!(old["epson"]["department"], 3);
    assert_eq!(old["epson"]["parts_department"], 0);
    assert_eq!(old["epson"]["enforce_department_kind"], true);
    assert!(old["epson"]["cash_index"].is_null());
    assert!(db
        .sell_with(&actor(false), &t.id, request(&t), must_not_send)
        .await
        .is_err());
    assert_eq!(db.get_repair(&t.id).await.unwrap().state_id, 600);
    db.save_handover_settings(
        &actor(true),
        serde_json::from_value(options(2)).unwrap(),
        true,
    )
    .await
    .unwrap();
    let mut next = request(&t);
    next.revision = Some(3);
    db.sell_with(&actor(false), &t.id, next, |_| async { Ok(doc()) })
        .await
        .unwrap();
    assert_eq!(db.get_repair(&t.id).await.unwrap().state_id, 700);
}

#[tokio::test]
async fn department_kind_policy_is_local_revisioned_and_strict_unless_explicitly_disabled() {
    let (dir, db, t) = fixture().await;
    let admin = actor(true);
    let tech = actor(false);
    let current = db.handover_settings(&admin, true).await.unwrap();
    assert_eq!(current["epson"]["enforce_department_kind"], true);
    // Simulate an existing RC25 database with a configured printer.
    sqlx::query("ALTER TABLE checkout_settings DROP COLUMN enforce_department_kind")
        .execute(db.pool())
        .await
        .unwrap();
    db.close().await;
    let open = || SmartAssist::open(dir.path().join("demo.db"), [7; 32]);
    let db = open().await.unwrap();
    assert_eq!(db.handover_settings(&admin, true).await.unwrap(), current);
    let mut body = options(2);
    body["epson"]["department"] = json!(2);
    body["epson"]["parts_department"] = json!(1);
    for bad in [json!("false"), json!(null), json!(0)] {
        body["epson"]["enforce_department_kind"] = bad;
        assert!(serde_json::from_value::<Settings>(body.clone()).is_err());
    }
    body["epson"]["enforce_department_kind"] = json!(false);
    let save = |who, local| {
        db.save_handover_settings(who, serde_json::from_value(body.clone()).unwrap(), local)
    };
    assert!(save(&tech, true).await.is_err());
    assert!(save(&admin, false).await.is_err());
    let mut duplicate = body.clone();
    duplicate["epson"]["parts_department"] = json!(2);
    assert!(db
        .save_handover_settings(&admin, serde_json::from_value(duplicate).unwrap(), true)
        .await
        .is_err());
    let saved = save(&admin, true).await.unwrap();
    assert_eq!(saved["revision"], 3);
    assert_eq!(saved["epson"], body["epson"]);
    assert!(save(&admin, true).await.is_err());
    db.close().await;
    let db = open().await.unwrap();
    let technician = db.handover_settings(&tech, true).await.unwrap();
    assert_eq!(technician["epson"]["enforce_department_kind"], false);
    assert_eq!(technician["epson"]["host"], "");
    assert_eq!(technician["epson"]["serial"], "");
    assert!(db
        .sell_with(&tech, &t.id, request(&t), must_not_send)
        .await
        .is_err());
    let mut fresh = request(&t);
    fresh.revision = Some(3);
    db.sell_with(&tech, &t.id, fresh, |order| async move {
        assert!(!order.printer.enforce_department_kind);
        assert_eq!(
            (order.printer.department, order.printer.parts_department),
            (2, 1)
        );
        Ok(doc())
    })
    .await
    .unwrap();
    // An older settings form has no opt-out control and restores strict checking.
    let reset = db
        .save_handover_settings(&admin, serde_json::from_value(options(3)).unwrap(), true)
        .await
        .unwrap();
    assert_eq!(reset["epson"]["enforce_department_kind"], true);
    let allocation: String = sqlx::query_scalar(
        "SELECT allocation FROM checkout_attempts WHERE repair_id=? AND status='issued'",
    )
    .bind(&t.id)
    .fetch_one(db.pool())
    .await
    .unwrap();
    let allocation: Value = serde_json::from_str(&allocation).unwrap();
    assert_eq!(allocation["enforce_department_kind"], false);
    assert_eq!(allocation["department"], 2);
    assert_eq!(allocation["parts_department"], 1);
}

#[test]
fn manual_totals_require_an_explicit_allocation_and_never_emit_a_zero_line() {
    let mut input = HandoverInput {
        updated_at: String::new(),
        document_type: "E".into(),
        payment: "cash".into(),
        revision: Some(1),
        total_cents: Some(10500),
        line_kinds: None,
        parts_cents: None,
    };
    for split in [None, Some(-1), Some(10501)] {
        input.parts_cents = split;
        assert!(fiscal_lines(vec![], 10500, "Scheda 1/2026", &input).is_err());
    }
    for (parts, kind) in [(0, WorkKind::Service), (10500, WorkKind::Part)] {
        input.parts_cents = Some(parts);
        let lines = fiscal_lines(vec![], 10500, "Scheda 1/2026", &input).unwrap();
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].kind, Some(kind));
        assert_eq!(lines[0].amount_cents, 10500);
    }
}
fn resolve(attempt: &str, issued: bool) -> Resolution {
    let v = doc();
    Resolution {
        attempt_id: attempt.to_owned(),
        issued,
        note: "Giornale verificato".into(),
        number: if issued { v.number } else { String::new() },
        z_number: if issued { v.z_number } else { String::new() },
        date: if issued { v.date } else { String::new() },
    }
}

#[tokio::test]
async fn one_receipt_closes_once_and_protects_the_confirmed_amount() {
    let (_dir, db, t) = fixture().await;
    let user = actor(false);
    let result = db
        .sell_with(&user, &t.id, request(&t), |order| {
            let (db, user, t) = (&db, &user, &t);
            async move {
                assert_eq!(order.payment, "card");
                assert_eq!(order.items.len(), 2);
                assert_eq!(order.items[0].name, "Backup");
                assert_eq!(order.total, 10500);
                assert_eq!(order.printer.department, 3);
                assert_eq!(order.printer.parts_department, 5);
                assert_eq!(order.items[1].kind, Some(WorkKind::Part));
                assert_eq!(order.printer.operator, 2);
                let current = db.get_repair(&t.id).await.unwrap();
                assert_eq!(current.state_id, 600);
                assert!(current.epson_pending);
                assert!(db
                    .sell_with(user, &t.id, request(t), must_not_send)
                    .await
                    .is_err());
                assert!(db
                    .resolve_epson(&actor(true), resolve(&order.attempt_id, false))
                    .await
                    .is_err());
                Ok(doc())
            }
        })
        .await
        .unwrap();
    assert_eq!(result["receipt"]["number"], "0017");
    let closed = db.get_repair(&t.id).await.unwrap();
    assert_eq!(closed.state_id, 700);
    assert!(!closed.epson_pending);
    assert!(closed.epson_receipt.contains("0123-0017"));
    let work = closed.work_items.as_ref().unwrap();
    assert_eq!(work.len(), 3);
    assert_eq!(work[1].name, "Verifica");
    assert_eq!(work[1].amount_cents, 0);
    assert_eq!(work[2].kind, Some(WorkKind::Part));
    assert_eq!(
        closed
            .history
            .unwrap()
            .iter()
            .filter(|e| e.state_id == 700)
            .count(),
        1
    );
    assert!(db
        .sell_with(&user, &t.id, request(&t), must_not_send)
        .await
        .is_err());
    assert!(db
        .update_repair(&user, &t.id, json!({"total_amount":1}))
        .await
        .is_err());
    assert!(db.set_repair_status(&user, &t.id, 600).await.is_err());
    assert!(db.delete_repair(&actor(true), &t.id).await.is_err());
    assert!(db.handover_settings(&user, true).await.unwrap()["pending"].is_null());
}

#[tokio::test]
async fn reconciliation_cannot_reuse_a_receipt_with_different_padding() {
    let (_dir, db, t) = fixture().await;
    let user = actor(false);
    db.sell_with(&user, &t.id, request(&t), |_| async { Ok(doc()) })
        .await
        .unwrap();
    let second = db
        .create_repair(
            &user,
            Repair {
                customer_name: "Second demo".into(),
                mobile: "0000000001".into(),
                model: "Computer".into(),
                state_id: 600,
                total_amount: 105.00,
                ..Repair::default()
            },
        )
        .await
        .unwrap();
    let pending = db
        .reserve(
            &user,
            &second.id,
            HandoverInput {
                line_kinds: None,
                parts_cents: Some(3500),
                ..request(&second)
            },
        )
        .await
        .unwrap();
    assert_eq!(pending.items.len(), 2);
    assert_eq!(pending.items[0].amount_cents, 7000);
    assert_eq!(pending.items[0].kind, Some(WorkKind::Service));
    assert_eq!(pending.items[1].amount_cents, 3500);
    assert_eq!(pending.items[1].kind, Some(WorkKind::Part));
    let mut verified = resolve(&pending.attempt_id, true);
    verified.number = "17".into();
    verified.z_number = "123".into();
    assert!(matches!(
        db.resolve_epson(&actor(true), verified).await,
        Err(Error::Conflict(_))
    ));
    assert!(db.get_repair(&second.id).await.unwrap().epson_pending);
    let mut corrected = resolve(&pending.attempt_id, true);
    corrected.number = "18".into();
    db.resolve_epson(&actor(true), corrected).await.unwrap();
    assert_eq!(db.get_repair(&second.id).await.unwrap().state_id, 700);
}

#[tokio::test]
async fn lost_reply_survives_restart_blocks_all_retries_and_can_be_reconciled() {
    let (dir, db, t) = fixture().await;
    let user = actor(false);
    let res = db
        .sell_with(&user, &t.id, request(&t), |_| async {
            Err(Failure::Unknown("Timeout.".into()))
        })
        .await;
    assert!(matches!(res, Err(Error::Conflict(_))));
    db.close().await;
    let db = SmartAssist::open(dir.path().join("demo.db"), [7; 32])
        .await
        .unwrap();
    let meta = db.handover_settings(&user, true).await.unwrap();
    assert_eq!(meta["epson"]["host"], "");
    assert_eq!(meta["epson"]["serial"], "");
    assert_eq!(meta["pending"]["total_cents"], 10500);
    assert!(db.get_repair(&t.id).await.unwrap().epson_pending);
    let id = meta["pending"]["attempt_id"].as_str().unwrap();
    assert!(db
        .sell_with(&user, &t.id, request(&t), must_not_send)
        .await
        .is_err());
    assert!(db
        .sell_with(&user, "different-ticket", request(&t), must_not_send)
        .await
        .is_err());
    assert!(db.set_repair_status(&user, &t.id, 700).await.is_err());
    assert!(db.delete_repair(&actor(true), &t.id).await.is_err());
    for kind in ["none", "I", "B"] {
        let mut r = request(&t);
        r.document_type = kind.to_owned();
        r.payment.clear();
        assert!(db.handover(&user, &t.id, r).await.is_err());
    }
    assert!(db.resolve_epson(&user, resolve(id, true)).await.is_err());
    let mut invalid = resolve(id, true);
    invalid.date = "2026-02-30".into();
    assert!(db.resolve_epson(&actor(true), invalid).await.is_err());
    db.resolve_epson(&actor(true), resolve(id, true))
        .await
        .unwrap();
    assert!(db
        .resolve_epson(&actor(true), resolve(id, false))
        .await
        .is_err());
    assert_eq!(db.get_repair(&t.id).await.unwrap().state_id, 700);
}

#[tokio::test]
async fn refused_before_send_is_retryable_but_amount_mismatch_needs_manual_review() {
    let (_dir, db, t) = fixture().await;
    let user = actor(false);
    let mut cash = request(&t);
    cash.payment = "cash".into();
    let res = db
        .sell_with(&user, &t.id, cash, |job| async move {
            assert_eq!(job.payment, "cash");
            Err(Failure::BeforeSend("Carta esaurita".into()))
        })
        .await;
    assert!(matches!(res, Err(Error::Validation(_))));
    assert!(!db.get_repair(&t.id).await.unwrap().epson_pending);
    let res = db
        .sell_with(&user, &t.id, request(&t), |_| async {
            Ok(Receipt {
                total_cents: 1,
                ..doc()
            })
        })
        .await;
    assert!(matches!(res, Err(Error::Conflict(_))));
    let meta = db.handover_settings(&actor(true), true).await.unwrap();
    db.resolve_epson(
        &actor(true),
        resolve(meta["pending"]["attempt_id"].as_str().unwrap(), false),
    )
    .await
    .unwrap();
    let fresh = db.get_repair(&t.id).await.unwrap();
    assert_eq!(fresh.state_id, 600);
    assert_ne!(fresh.updated_at, t.updated_at);
    assert!(db
        .sell_with(&user, &t.id, request(&t), must_not_send)
        .await
        .is_err());
    db.sell_with(&user, &t.id, request(&fresh), |_| async { Ok(doc()) })
        .await
        .unwrap();
}

#[tokio::test]
async fn invalid_settings_revisions_business_and_advance_never_reach_the_printer() {
    let (_dir, db, t) = fixture().await;
    let user = actor(false);
    for (field, val) in [
        ("department", json!(0)),
        ("parts_department", json!(0)),
        ("parts_department", json!(3)),
        ("parts_department", json!(100)),
        ("card_index", json!(0)),
        ("card_index", json!(11)),
        ("cash_index", json!(6)),
        ("cash_index", json!(null)),
        ("operator", json!(13)),
        ("host", json!("localhost")),
        ("serial", json!("??")),
    ] {
        let mut body = options(2);
        body["epson"][field] = val;
        assert!(db
            .save_handover_settings(&actor(true), serde_json::from_value(body).unwrap(), true)
            .await
            .is_err());
    }
    for (who, local, revision) in [(false, true, 2), (true, false, 2), (true, true, 1)] {
        assert!(db
            .save_handover_settings(
                &actor(who),
                serde_json::from_value(options(revision)).unwrap(),
                local
            )
            .await
            .is_err());
    }
    for invalid in [
        HandoverInput {
            line_kinds: None,
            ..request(&t)
        },
        HandoverInput {
            line_kinds: Some(vec![WorkKind::Service]),
            ..request(&t)
        },
        HandoverInput {
            parts_cents: Some(10500),
            ..request(&t)
        },
        HandoverInput {
            payment: String::new(),
            ..request(&t)
        },
        HandoverInput {
            revision: None,
            ..request(&t)
        },
        HandoverInput {
            total_cents: Some(500),
            ..request(&t)
        },
        HandoverInput {
            payment: "cheque".into(),
            ..request(&t)
        },
        HandoverInput {
            updated_at: String::new(),
            ..request(&t)
        },
    ] {
        assert!(db
            .sell_with(&user, &t.id, invalid, must_not_send)
            .await
            .is_err());
    }
    for patch in [
        json!({"advance_amount":10}),
        json!({"customer_type":"Azienda","advance_amount":0}),
    ] {
        let changed = db.update_repair(&user, &t.id, patch).await.unwrap();
        assert!(db
            .sell_with(&user, &t.id, request(&changed), must_not_send)
            .await
            .is_err());
    }
    let attempts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM checkout_attempts")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(attempts, 0);
}

#[tokio::test]
async fn hosted_router_never_contacts_lan_and_only_local_admin_can_check_or_resolve() {
    let (_dir, db, t) = fixture().await;
    let db = Arc::new(db);
    for (local, admin, path, body) in [
        (
            false,
            true,
            "/epson/check".into(),
            json!({"host":"invalid"}),
        ),
        (
            true,
            false,
            "/epson/check".into(),
            json!({"host":"invalid"}),
        ),
        (
            true,
            false,
            "/epson/resolve".into(),
            json!({"attempt_id":"test","note":"check","issued":false,"number":"","z_number":"","date":""}),
        ),
        (
            false,
            true,
            format!("/repairs/{}/handover", t.id),
            json!({"document_type":"E","updated_at":t.updated_at,"payment":"card"}),
        ),
    ] {
        let mut app = private_router(db.clone()).layer(Extension(actor(admin)));
        if local {
            app = app.layer(Extension(LocalCheckout));
        }
        let req = Request::post(path)
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        assert_eq!(app.oneshot(req).await.unwrap().status(), 403);
    }
}
