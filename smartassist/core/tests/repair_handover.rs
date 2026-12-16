//! Synthetic workshop data only. No printers, external programs or network.
use axum::{body::Body, http::Request, Extension};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use smartassist_core::{private_router, Principal, Repair, SmartAssist};
use std::{path::Path, sync::Arc};
use tower::ServiceExt;

const SETTINGS: &str = "/handover-settings";

fn principal(admin: bool) -> Principal {
    Principal {
        id: if admin { "manager" } else { "operator" }.into(),
        name: "Test".into(),
        is_admin: admin,
    }
}

async fn fixture() -> (tempfile::TempDir, Arc<SmartAssist>, Repair) {
    let dir = tempfile::tempdir().unwrap();
    let db = SmartAssist::open(dir.path().join("demo.db"), [12; 32])
        .await
        .unwrap();
    let ticket = db
        .create_repair(
            &principal(false),
            Repair {
                state_id: 600,
                customer_name: "Alfa & Beta <demo>".into(),
                mobile: "0000000000".into(),
                model: "Private model".into(),
                total_amount: 49.95,
                defect: "Private defect".into(),
                pin: "Private unlock".into(),
                return_notes: "Private notes".into(),
                ..Repair::default()
            },
        )
        .await
        .unwrap();
    (dir, Arc::new(db), ticket)
}

async fn request(db: &Arc<SmartAssist>, admin: bool, path: &str, body: Value) -> (u16, Value) {
    let mut req = Request::builder().uri(path);
    let payload = if body.is_null() {
        Body::empty()
    } else {
        req = req
            .method("POST")
            .header("Content-Type", "application/json");
        Body::from(body.to_string())
    };
    let response = private_router(db.clone())
        .layer(Extension(principal(admin)))
        .oneshot(req.body(payload).unwrap())
        .await
        .unwrap();
    let status = response.status().as_u16();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&bytes).unwrap())
}

async fn configure(db: &Arc<SmartAssist>) -> Value {
    let settings = json!({
        "private_document":"B", "business_document":"I", "vat_code":"A&B", "vat_percent":22.0
    });
    let (status, saved) = request(db, true, SETTINGS, settings.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(saved, settings);
    settings
}

async fn finish(db: &Arc<SmartAssist>, ticket: &Repair, kind: &str) -> (u16, Value) {
    request(
        db,
        false,
        &format!("/repairs/{}/handover", ticket.id),
        json!({"document_type":kind, "updated_at":ticket.updated_at}),
    )
    .await
}

async fn recover(db: &Arc<SmartAssist>, ticket: &Repair) -> (u16, Value) {
    request(
        db,
        false,
        &format!("/repairs/{}/handover-document", ticket.id),
        Value::Null,
    )
    .await
}

fn check_xml(document: &Value, kind: &str) {
    assert_eq!(document["document_type"], kind);
    let xml = document["xml"].as_str().unwrap();
    assert!(xml.contains(&format!("<DocumentType>{kind}</DocumentType>")));
    assert!(xml.contains("<PricesIncludeVat>true</PricesIncludeVat>"));
    assert!(xml.contains("<Price>49.95</Price>"));
    assert!(xml.contains("<Total>49.95</Total>"));
    assert!(xml.contains("<VatCode Perc=\"22.00\">A&amp;B</VatCode>"));
    assert_eq!(xml.matches("<Row>").count(), 1);
    for private in ["Private", "CUST-", "<Number>", "<Payment", "0000000000"] {
        assert!(!xml.contains(private));
    }
    if let Some(dir) = std::env::var_os("BIRDESK_TEST_HANDOVER_DIR") {
        std::fs::write(Path::new(&dir).join(format!("{kind}.xml")), xml).unwrap();
    }
}

#[tokio::test]
async fn opt_in_requires_admin_and_upgrade_never_invents_a_sale() {
    let (tmp, db, ticket) = fixture().await;
    sqlx::raw_sql("DROP TABLE handover_settings; DROP TABLE repair_handover_documents;")
        .execute(db.pool())
        .await
        .unwrap();
    db.close().await;
    let db = Arc::new(
        SmartAssist::open(tmp.path().join("demo.db"), [12; 32])
            .await
            .unwrap(),
    );
    let (_, meta) = request(&db, false, "/meta", Value::Null).await;
    let mut settings = meta["handover"].clone();
    assert_eq!(
        settings,
        json!({
            "private_document":"none","business_document":"none","vat_code":"","vat_percent":22.0
        })
    );
    settings["business_document"] = json!("I");
    assert_eq!(request(&db, false, SETTINGS, settings.clone()).await.0, 403);
    assert_eq!(request(&db, true, SETTINGS, settings.clone()).await.0, 400);
    settings["vat_code"] = json!("22");
    settings["vat_percent"] = json!(100.01);
    assert_eq!(request(&db, true, SETTINGS, settings).await.0, 400);
    assert_eq!(finish(&db, &ticket, "B").await.0, 409);
    assert_eq!(finish(&db, &ticket, "wrong").await.0, 400);
    assert_eq!(
        finish(&db, &ticket, "none").await,
        (200, json!({"document_type":"none"}))
    );
    assert_eq!(recover(&db, &ticket).await.0, 404);
    assert_eq!(db.get_repair(&ticket.id).await.unwrap().state_id, 700);
}

#[tokio::test]
async fn sale_is_anonymous_atomic_and_recoverable_even_after_reopening() {
    let (tmp, db, ticket) = fixture().await;
    let settings = configure(&db).await;
    let (a, b) = tokio::join!(finish(&db, &ticket, "B"), finish(&db, &ticket, "B"));
    assert!(matches!((a.0, b.0), (200, 409) | (409, 200)));
    let document = if a.0 == 200 { a.1 } else { b.1 };
    check_xml(&document, "B");
    let xml = document["xml"].as_str().unwrap();
    assert!(!xml.contains("Alfa"));
    let closed = db.get_repair(&ticket.id).await.unwrap();
    assert_eq!(closed.state_id, 700);
    assert!(closed.pickup_token.is_empty());
    assert_eq!(closed.handover_document, "B");
    assert_eq!(
        db.list_repairs("", Some(700), 10).await.unwrap()[0].handover_document,
        "B"
    );
    assert!(xml.contains(&format!("<Date>{}</Date>", &closed.updated_at[..10])));
    let tracked = db
        .public_tracking(&ticket.tracking_code, None)
        .await
        .unwrap();
    assert!(tracked.get("handover_document").is_none());
    assert!(tracked.get("xml").is_none());
    let events:i64=sqlx::query_scalar("SELECT COUNT(*) FROM birdesk_audit WHERE action='prepare_easyfatt' AND actor_id='operator' AND details='{}'")
        .fetch_one(db.pool()).await.unwrap();
    assert_eq!(events, 1);
    let backup = db.export_snapshot(tmp.path()).await.unwrap();
    let copy = Arc::new(SmartAssist::open(&backup, [12; 32]).await.unwrap());
    assert_eq!(
        request(&copy, false, "/meta", Value::Null).await.1["handover"],
        settings
    );
    assert_eq!(recover(&copy, &ticket).await, (200, document.clone()));
    let ready = copy
        .update_repair(
            &principal(false),
            &ticket.id,
            json!({"state_id":600,"total_amount":50}),
        )
        .await
        .unwrap();
    assert_eq!(finish(&copy, &ready, "I").await.0, 409);
    assert_eq!(finish(&copy, &ready, "none").await.0, 200);
    assert_eq!(recover(&copy, &ready).await, (200, document));
}

#[tokio::test]
async fn invoice_uses_customer_identity_and_never_uses_an_internal_customer_key() {
    let (_tmp, db, ticket) = fixture().await;
    configure(&db).await;
    // Missing invoice details roll back state, revision and the pickup trigger.
    assert_eq!(finish(&db, &ticket, "I").await.0, 400);
    let ready = db.get_repair(&ticket.id).await.unwrap();
    assert_eq!(ready.state_id, 600);
    assert_eq!(ready.updated_at, ticket.updated_at);
    assert_eq!(ready.pickup_token, ticket.pickup_token);
    db.update_customer(
        &principal(false),
        &ticket.customer_id,
        json!({"vat_no":"00000000000","fiscal_code":"N/D"}),
    )
    .await
    .unwrap();
    assert_eq!(finish(&db, &ticket, "I").await.0, 400);
    db.update_customer(
        &principal(false),
        &ticket.customer_id,
        json!({"vat_no":"IT 12345678901"}),
    )
    .await
    .unwrap();
    let (status, document) = finish(&db, &ticket, "I").await;
    assert_eq!(status, 200);
    check_xml(&document, "I");
    let xml = document["xml"].as_str().unwrap();
    assert!(xml.contains("<CustomerName>Alfa &amp; Beta &lt;demo&gt;</CustomerName>"));
    assert!(xml.contains("<CustomerVatCode>12345678901</CustomerVatCode>"));
    assert!(!xml.contains("<CustomerCode>"));
    let another = db
        .create_repair(
            &principal(false),
            Repair {
                customer_id: ticket.customer_id.clone(),
                ..ticket.clone()
            },
        )
        .await
        .unwrap();
    db.set_danea_customer_code(&principal(true), &ticket.customer_id, "D-01")
        .await
        .unwrap();
    let (status, document) = finish(&db, &another, "I").await;
    assert_eq!(status, 200);
    assert!(document["xml"]
        .as_str()
        .unwrap()
        .contains("<CustomerCode>D-01</CustomerCode>"));
}

#[tokio::test]
async fn invoice_contains_the_confirmed_lines_without_technician_notes() {
    let (_tmp, db, ticket) = fixture().await;
    configure(&db).await;
    db.update_customer(
        &principal(false),
        &ticket.customer_id,
        json!({"vat_no":"IT 12345678901"}),
    )
    .await
    .unwrap();
    let ready = db
        .update_repair(
            &principal(false),
            &ticket.id,
            json!({
                "updated_at":ticket.updated_at,
                "customer_type":"Azienda",
                "work_items":[
                    {"name":"Backup & controllo","amount_cents":3500},
                    {"name":"Ripristino <OS>","amount_cents":7000},
                    {"name":"Controllo incluso","amount_cents":0}
                ]
            }),
        )
        .await
        .unwrap();
    let (status, result) = finish(&db, &ready, "I").await;
    assert_eq!(status, 200);
    let xml = result["xml"].as_str().unwrap();
    assert_eq!(xml.matches("<Row>").count(), 2);
    for wanted in [
        "Backup &amp; controllo",
        "Ripristino &lt;OS&gt;",
        "<Total>105.00</Total>",
        "<Price>35.00</Price>",
        "<Price>70.00</Price>",
    ] {
        assert!(xml.contains(wanted));
    }
    for private in ["Private", "Controllo incluso", "<Number>", "<Payment"] {
        assert!(!xml.contains(private));
    }
    if let Some(dir) = std::env::var_os("BIRDESK_TEST_HANDOVER_DIR") {
        std::fs::write(Path::new(&dir).join("I-lines.xml"), xml).unwrap();
    }
}

#[tokio::test]
async fn stale_revision_unready_ticket_and_manual_amounts_are_not_exported() {
    let (_tmp, db, ticket) = fixture().await;
    configure(&db).await;
    let p = principal(false);
    let open = db
        .update_repair(&p, &ticket.id, json!({"state_id":100}))
        .await
        .unwrap();
    assert_eq!(finish(&db, &open, "none").await.0, 409);
    let advance = db
        .update_repair(&p, &ticket.id, json!({"state_id":600,"advance_amount":10}))
        .await
        .unwrap();
    assert_eq!(finish(&db, &ticket, "B").await.0, 409);
    assert_eq!(finish(&db, &advance, "B").await.0, 400);
    let free = db
        .update_repair(&p, &ticket.id, json!({"advance_amount":0,"total_amount":0}))
        .await
        .unwrap();
    assert_eq!(finish(&db, &free, "I").await.0, 400);
    assert_eq!(finish(&db, &free, "none").await.0, 200);
    assert_eq!(recover(&db, &ticket).await.0, 404);
}
