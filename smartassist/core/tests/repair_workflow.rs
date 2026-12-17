//! All fixtures are local and synthetic. No external printer, mail or network.
use serde_json::{json, Value};
use smartassist_core::{Error, Principal, Repair, RepairFilter, SmartAssist};

const KEY: [u8; 32] = [43; 32];
fn actor() -> Principal {
    Principal {
        id: "actor-a".into(),
        name: "Operatore A".into(),
        is_admin: true,
    }
}
fn intake() -> Repair {
    Repair {
        customer_name: "Test laboratorio".into(),
        mobile: "0000000000".into(),
        ..Default::default()
    }
}
async fn shop() -> (tempfile::TempDir, SmartAssist, Repair) {
    let dir = tempfile::tempdir().unwrap();
    let db = SmartAssist::open(dir.path().join("lab.db"), KEY)
        .await
        .unwrap();
    let ticket = db.create_repair(&actor(), intake()).await.unwrap();
    (dir, db, ticket)
}
async fn update(db: &SmartAssist, r: &Repair, mut input: Value) -> Result<Repair, Error> {
    input["updated_at"] = json!(&r.updated_at);
    db.update_repair(&actor(), &r.id, input).await
}
async fn alerts(db: &SmartAssist, group: &str, count: i64) {
    let filter = RepairFilter {
        alert: group.into(),
        ..Default::default()
    };
    assert_eq!(db.stats().await.unwrap().alerts[group], count, "{group}");
    let (page, total) = db.list_repairs_page(&filter).await.unwrap();
    assert_eq!(total, count, "{group}");
    assert_eq!(page.len() as i64, count, "{group}");
}

#[tokio::test]
async fn technician_activity_reassignment_filter_and_revision() {
    let (_dir, db, r) = shop().await;
    db.set_repair_status(&actor(), &r.id, 300).await.unwrap();
    let work = db.get_repair(&r.id).await.unwrap();
    assert_eq!(work.workflow.assignee_id, actor().id);
    assert_eq!(work.workflow.last_activity_at, work.updated_at);
    let mine = RepairFilter {
        mine: true,
        operator_id: actor().id,
        ..Default::default()
    };
    assert_eq!(db.list_repairs_page(&mine).await.unwrap().1, 1);
    let spoof: RepairFilter =
        serde_json::from_value(json!({"mine":true,"operator_id":"actor-a"})).unwrap();
    assert!(matches!(
        db.list_repairs_page(&spoof).await,
        Err(Error::Forbidden)
    ));
    let invalid = update(&db, &work, json!({"workflow":{"assignee_id":"inactive"}})).await;
    assert!(matches!(invalid, Err(Error::Validation(_))));
    assert!(db
        .update_repair(&actor(), &r.id, json!({"workflow":{"activity":"Test"}}))
        .await
        .is_err());
    // Simulate inactivity without relying on the machine time zone.
    sqlx::query("UPDATE repair_state_clock SET entered_at='2001-01-01'")
        .execute(db.pool())
        .await
        .unwrap();
    sqlx::query("UPDATE repair_workflow SET data=json_set(data,'$.last_activity_at','2001-01-01')")
        .execute(db.pool())
        .await
        .unwrap();
    alerts(&db, "work", 1).await;
    let changed = update(
        &db,
        &work,
        json!({"email":"a@example.invalid","workflow":{"assignee_id":""}}),
    )
    .await
    .unwrap();
    assert_eq!(db.list_repairs_page(&mine).await.unwrap().1, 0);
    alerts(&db, "work", 1).await;
    let logged = update(
        &db,
        &changed,
        json!({"workflow":{"activity":"Test memoria completato"}}),
    )
    .await
    .unwrap();
    assert_eq!(logged.workflow.last_activity_at, logged.updated_at);
    assert_eq!(logged.workflow.events[0].actor_name, actor().name);
    assert_eq!(logged.workflow.events[0].detail, "Test memoria completato");
    assert!(matches!(
        update(&db, &changed, json!({"workflow":{"activity":"duplicato"}})).await,
        Err(Error::Conflict(_))
    ));
    alerts(&db, "work", 0).await;
    let list = db.list_repairs("", None, 25).await.unwrap();
    assert!(list[0].workflow.events.is_empty());
    assert!(!db
        .public_tracking(&logged.tracking_code, None)
        .await
        .unwrap()
        .to_string()
        .contains("memoria"));
}

#[tokio::test]
async fn parts_have_independent_deadlines_and_atomic_resume() {
    let (_dir, db, r) = shop().await;
    let add = update(&db, &r, json!({"state_id":400,"part_name":"RAM"}))
        .await
        .unwrap();
    alerts(&db, "order", 1).await;
    let order = json!({"workflow":{"part":{
        "name":"Disco", "supplier":"Fornitore demo", "status":"ordered","expected_on":"2002-03-19"
    }}});
    let second = update(&db, &add, order).await.unwrap();
    alerts(&db, "order", 1).await;
    alerts(&db, "parts", 1).await;
    let ram = &second.workflow.parts[0].id;
    let disk = &second.workflow.parts[1].id;
    assert_ne!(ram, disk);
    let ordered = update(
        &db,
        &second,
        json!({"workflow":{"part":{"id":ram,"status":"ordered"}}}),
    )
    .await
    .unwrap();
    alerts(&db, "order", 0).await;
    assert_eq!(ordered.workflow.parts[0].ordered_at, ordered.updated_at);
    let too_soon = update(
        &db,
        &ordered,
        json!({"state_id":300,"workflow":{"part":{"id":disk,"status":"received"}}}),
    )
    .await;
    assert!(matches!(too_soon, Err(Error::Validation(_))));
    assert_eq!(
        db.get_repair(&r.id).await.unwrap().updated_at,
        ordered.updated_at
    );
    let received = update(
        &db,
        &ordered,
        json!({"workflow":{"part":{"id":disk,"status":"received"}}}),
    )
    .await
    .unwrap();
    alerts(&db, "parts", 0).await;
    sqlx::query(
        "UPDATE repair_workflow SET data=json_set(data,'$.parts[0].ordered_at','2001-01-01')",
    )
    .execute(db.pool())
    .await
    .unwrap();
    alerts(&db, "parts", 1).await;
    let done = update(
        &db,
        &received,
        json!({"state_id":300,"workflow":{"part":{"id":ram,"status":"received"}}}),
    )
    .await
    .unwrap();
    assert!(done
        .workflow
        .parts
        .iter()
        .all(|p| p.status == "received" && !p.received_at.is_empty()));
    assert_eq!(done.state_id, 300);
    assert_eq!(done.total_amount, 0.0);
    alerts(&db, "parts", 0).await;
    alerts(&db, "work", 0).await;
}

#[tokio::test]
async fn external_workshop_round_trip_uses_server_clock_and_keeps_cost_private() {
    let (_dir, db, r) = shop().await;
    assert!(db.set_repair_status(&actor(), &r.id, 450).await.is_err());
    assert!(update(
        &db,
        &r,
        json!({"state_id":450,"workflow":{"external":{"name":"A","due_on":"2025-02-29"}}})
    )
    .await
    .is_err());
    let dispatch = json!({"state_id":450,"workflow":{"external":{
        "name":"Laboratorio B","reference":"ext-demo","due_on":"2002-03-17",
        "cost_cents":7317,"sent_at":"client"
    }}});
    let sent = update(&db, &r, dispatch).await.unwrap();
    let lab = sent.workflow.external.as_ref().unwrap();
    assert_eq!(lab.sent_at, sent.updated_at);
    assert_eq!(lab.reference, "ext-demo");
    assert_eq!(lab.cost_cents, Some(7317));
    assert_eq!(sent.total_amount, 0.);
    assert_eq!(db.stats().await.unwrap().open_repairs, 1);
    alerts(&db, "external", 1).await;
    let track = db.public_tracking(&r.tracking_code, None).await.unwrap();
    assert_eq!(track["state_id"], 450);
    assert!(!track.to_string().contains("ext-demo"));
    assert!(!track.to_string().contains("cost_cents"));
    assert!(db.set_repair_status(&actor(), &r.id, 700).await.is_err());
    let back = update(&db, &sent, json!({"state_id":300})).await.unwrap();
    assert_eq!(
        back.workflow.external.as_ref().unwrap().returned_at,
        back.updated_at
    );
    assert_eq!(back.workflow.assignee_id, actor().id);
    assert!(back
        .workflow
        .events
        .iter()
        .any(|e| e.action == "external_returned"));
    alerts(&db, "external", 0).await;
}

#[tokio::test]
async fn followup_survives_delivery_even_with_issued_document_and_cannot_edit_the_receipt() {
    let (_dir, db, r) = shop().await;
    let ready = update(
        &db,
        &r,
        json!({"state_id":600,"total_amount":12,"workflow":{
            "opportunity":"open","outcome":"uneconomical"
        }}),
    )
    .await
    .unwrap();
    alerts(&db, "opportunity", 1).await;
    alerts(&db, "pending", 1).await;
    let tracking = db.public_tracking(&r.tracking_code, None).await.unwrap();
    assert_eq!(tracking["outcome"], "uneconomical");
    assert!(tracking.get("workflow").is_none());
    assert!(tracking.get("opportunity").is_none());
    assert!(tracking.get("assignee_name").is_none());
    db.set_repair_status(&actor(), &ready.id, 700)
        .await
        .unwrap();
    alerts(&db, "opportunity", 1).await;
    let delivered = db.get_repair(&r.id).await.unwrap();
    sqlx::query("INSERT INTO checkout_attempts(attempt_id,repair_id,at,actor_id,payment,total_cents,serial,status,label)
        VALUES('fake',?,?,'actor-a','cash',1200,'fake','issued','fake')")
        .bind(&r.id).bind(&delivered.updated_at).execute(db.pool()).await.unwrap();
    let modified = update(
        &db,
        &delivered,
        json!({"workflow":{"opportunity":"done"},"total_amount":100}),
    )
    .await;
    assert!(matches!(modified, Err(Error::Conflict(_))));
    let completed = update(&db, &delivered, json!({"workflow":{"opportunity":"done"}}))
        .await
        .unwrap();
    assert_eq!(completed.state_id, 700);
    assert_eq!(completed.total_amount, 12.);
    assert_eq!(completed.workflow.opportunity, "done");
    assert_eq!(completed.workflow.outcome, "uneconomical");
    let stamp: String =
        sqlx::query_scalar("SELECT closed_at FROM repair_lifecycle WHERE repair_id=?")
            .bind(&r.id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(stamp, delivered.updated_at);
    alerts(&db, "opportunity", 0).await;
}

#[tokio::test]
async fn warranty_parent_is_validated_and_original_delivery_unchanged() {
    let (dir, db, r) = shop().await;
    let mut child = intake();
    child.workflow.warranty = "shop".into();
    child.workflow.parent_id = r.id.clone();
    child.workflow.parent_year = 1900;
    child.workflow.assignee_name = "forged".into();
    assert!(db.create_repair(&actor(), child.clone()).await.is_err());
    db.set_repair_status(&actor(), &r.id, 700).await.unwrap();
    let before = db.get_repair(&r.id).await.unwrap();
    let mut other = child.clone();
    other.customer_name = "Altro cliente demo".into();
    other.mobile = "0000000001".into();
    assert!(db.create_repair(&actor(), other).await.is_err());
    let new = db.create_repair(&actor(), child).await.unwrap();
    assert_ne!(new.id, before.id);
    assert_eq!(new.workflow.parent_number, before.number);
    assert_eq!(new.workflow.parent_year, before.year);
    assert_eq!(new.workflow.assignee_name, "");
    assert_eq!(
        db.get_repair(&r.id).await.unwrap().updated_at,
        before.updated_at
    );
    assert!(matches!(
        db.delete_repair(&actor(), &r.id).await,
        Err(Error::Conflict(_))
    ));
    let backup = db.export_snapshot(dir.path().join("copy")).await.unwrap();
    let restored = SmartAssist::open(backup, KEY).await.unwrap();
    assert_eq!(
        restored.get_repair(&new.id).await.unwrap().workflow,
        new.workflow
    );
}

#[tokio::test]
async fn quote_decisions_are_explicit_and_can_be_reconsidered() {
    let (_dir, db, r) = shop().await;
    let quote = update(&db, &r, json!({"state_id":200,"quote_amount":120}))
        .await
        .unwrap();
    let work = update(&db, &quote, json!({"state_id":300})).await.unwrap();
    assert_eq!(work.workflow.quote_decision, "");
    let quote = update(&db, &work, json!({"state_id":200})).await.unwrap();
    let accepted = update(
        &db,
        &quote,
        json!({"state_id":300,"workflow":{"quote_decision":"accepted"}}),
    )
    .await
    .unwrap();
    assert_eq!(accepted.workflow.quote_decision, "accepted");
    let declined = update(
        &db,
        &accepted,
        json!({"state_id":600,"workflow":{"outcome":"declined"}}),
    )
    .await
    .unwrap();
    assert_eq!(declined.workflow.quote_decision, "declined");
    let next = update(&db, &declined, json!({"state_id":200}))
        .await
        .unwrap();
    assert_eq!(next.workflow.quote_decision, "");
    let retry = update(
        &db,
        &next,
        json!({"state_id":300,"workflow":{"quote_decision":"accepted"}}),
    )
    .await
    .unwrap();
    assert_eq!(retry.workflow.quote_decision, "accepted");
    assert_eq!(
        retry
            .workflow
            .events
            .iter()
            .filter(|e| e.action == "quote_decision")
            .count(),
        4
    );
    let invalid = update(
        &db,
        &retry,
        json!({"state_id":600,"workflow":{"quote_decision":"accepted","outcome":"declined"}}),
    )
    .await;
    assert!(matches!(invalid, Err(Error::Validation(_))));
}

#[tokio::test]
async fn migration_preserves_only_names_in_current_waiting_cycle_and_is_repeatable() {
    let (dir, db, r) = shop().await;
    let previous = update(&db, &r, json!({"state_id":400,"part_name":"Storico"}))
        .await
        .unwrap();
    let active = update(&db, &previous, json!({"state_id":300}))
        .await
        .unwrap();
    update(&db, &active, json!({"state_id":400,"part_name":"Corrente"}))
        .await
        .unwrap();
    // Reproduce RC27's pair of work events with no workflow tables.
    sqlx::raw_sql("DROP TABLE repair_workflow_events; DROP TABLE repair_workflow;")
        .execute(db.pool())
        .await
        .unwrap();
    db.close().await;
    for _ in 0..2 {
        let db = SmartAssist::open(dir.path().join("lab.db"), KEY)
            .await
            .unwrap();
        let migrated = db.get_repair(&r.id).await.unwrap();
        assert_eq!(migrated.workflow.parts.len(), 1);
        let part = &migrated.workflow.parts[0];
        assert_eq!(part.name, "Corrente");
        assert!(part.legacy && part.ordered_at.is_empty());
        assert_eq!(
            migrated
                .history
                .unwrap()
                .iter()
                .filter(|e| !e.part_name.is_empty())
                .count(),
            2
        );
        db.close().await;
    }
}
