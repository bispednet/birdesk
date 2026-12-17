//! All data and operators in these tests are synthetic.
use axum::{body::Body, http::Request, Extension};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use smartassist_core::{private_router, Principal, Repair, SmartAssist};
use std::sync::Arc;
use tower::ServiceExt;

fn actor(admin: bool) -> Principal {
    Principal {
        id: if admin { "manager" } else { "operator" }.into(),
        name: if admin { "Manager" } else { "Tecnico demo" }.into(),
        is_admin: admin,
    }
}

async fn fixture() -> (tempfile::TempDir, Arc<SmartAssist>, String, Repair) {
    let dir = tempfile::tempdir().unwrap();
    let db = SmartAssist::open(dir.path().join("demo.db"), [17; 32])
        .await
        .unwrap();
    let ticket = db
        .create_repair(
            &actor(false),
            Repair {
                customer_name: "Test workshop".into(),
                mobile: "0000000000".into(),
                model: "Notebook demo".into(),
                pin: "Synthetic only".into(),
                resolution: "First note".into(),
                quote_amount: 80.0,
                advance_amount: 10.0,
                ..Repair::default()
            },
        )
        .await
        .unwrap();
    let path = format!("/repairs/{}", ticket.id);
    (dir, Arc::new(db), path, ticket)
}

async fn request(
    db: &Arc<SmartAssist>,
    admin: bool,
    method: &str,
    path: &str,
    body: Value,
    expected: u16,
) -> Value {
    let req = Request::builder()
        .uri(path)
        .method(method)
        .header("Content-Type", "application/json")
        .body(if body.is_null() {
            Body::empty()
        } else {
            Body::from(body.to_string())
        })
        .unwrap();
    let res = private_router(db.clone())
        .layer(Extension(actor(admin)))
        .oneshot(req)
        .await
        .unwrap();
    assert_eq!(res.status().as_u16(), expected);
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

async fn get(db: &Arc<SmartAssist>, path: &str) -> Value {
    request(db, false, "GET", path, Value::Null, 200).await
}

fn logo_png(width: u32, height: u32, noise: bool) -> Vec<u8> {
    let mut pixels = vec![0; (width * height * 4) as usize];
    if noise {
        use rand::{RngCore, SeedableRng};
        rand::rngs::StdRng::seed_from_u64(100).fill_bytes(&mut pixels);
    }
    let mut bytes = vec![];
    let mut encoder = png::Encoder::new(&mut bytes, width, height);
    encoder.set_color(png::ColorType::Rgba);
    let mut writer = encoder.write_header().unwrap();
    writer.write_image_data(&pixels).unwrap();
    writer.finish().unwrap();
    bytes
}

fn logo_url(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine};
    format!("data:image/png;base64,{}", STANDARD.encode(bytes))
}

#[tokio::test]
async fn branding_meta_legacy_clients_preserve_values_and_explicit_empty_clears() {
    let (dir, db, _, _) = fixture().await;
    let header = get(&db, "/meta").await["shop"].clone();
    assert_eq!(header["name"], "Laboratorio");
    assert_eq!(header["tagline"], "");
    let mut edited = header.clone();
    let fields = json!({
        "logo_data_url":logo_url(&logo_png(128, 128, true)),
        "terms_url":"https://demo.example/termini",
        "support_url":"https://demo.example/help?a=1&b=2#download",
        "website_url":"https://demo.example",
        "pickup_notice":"é".repeat(500),
    });
    assert!(fields["logo_data_url"].as_str().unwrap().len() > 16384);
    for (name, value) in fields.as_object().unwrap() {
        assert!(header.get(name).is_none());
        edited[name] = value.clone();
    }
    edited["whatsapp_templates"] =
        json!({"parts":"[SHOP] [PHONE] [EMAIL] [WEBSITE] [SUPPORT] [TERMS]"});
    request(&db, false, "POST", "/meta", edited.clone(), 403).await;
    assert_eq!(get(&db, "/meta").await["shop"], header);
    request(&db, true, "POST", "/meta", edited.clone(), 200).await;
    assert_eq!(get(&db, "/meta").await["shop"], edited);
    // Both an older application and an explicitly null field leave branding intact.
    let mut old = header.clone();
    old["name"] = json!("Demo");
    old.as_object_mut().unwrap().remove("whatsapp_templates");
    old["logo_data_url"] = Value::Null;
    request(&db, true, "POST", "/meta", old.clone(), 200).await;
    edited["name"] = json!("Demo");
    assert_eq!(get(&db, "/meta").await["shop"], edited);
    old["logo_data_url"] = json!("");
    old["terms_url"] = json!("");
    request(&db, true, "POST", "/meta", old.clone(), 200).await;
    edited["logo_data_url"] = json!("");
    edited["terms_url"] = json!("");
    db.close().await;
    let db = Arc::new(
        SmartAssist::open(dir.path().join("demo.db"), [17; 32])
            .await
            .unwrap(),
    );
    assert_eq!(get(&db, "/meta").await["shop"], edited);
    for name in fields.as_object().unwrap().keys() {
        old[name] = json!("");
        edited[name] = json!("");
    }
    request(&db, true, "POST", "/meta", old, 200).await;
    assert_eq!(get(&db, "/meta").await["shop"], edited);
}

#[tokio::test]
async fn branding_validates_actual_png_size_and_contents_and_rolls_back_invalid_changes() {
    let (_dir, db, _, _) = fixture().await;
    let good = logo_png(640, 320, false);
    let mut current = get(&db, "/meta").await["shop"].clone();
    current["logo_data_url"] = json!(logo_url(&good));
    current["website_url"] = json!(format!("https://demo.example/{}", "a".repeat(2048 - 21)));
    request(&db, true, "POST", "/meta", current.clone(), 200).await;
    let mut corrupt = good.clone();
    corrupt[29] ^= 0x80;
    let mut extra = good.clone();
    extra.extend_from_slice(b"trailing");
    for invalid in [
        json!({"logo_data_url":"data:image/svg+xml;base64,PHN2Zy8+"}),
        json!({"logo_data_url":logo_url(b"<svg/>")}),
        json!({"logo_data_url":"data:image/png;base64,notvalid!"}),
        json!({"logo_data_url":logo_url(&good[..good.len()-12])}),
        json!({"logo_data_url":logo_url(&corrupt)}),
        json!({"logo_data_url":logo_url(&extra)}),
        json!({"logo_data_url":logo_url(&logo_png(641,1,false))}),
        json!({"logo_data_url":logo_url(&logo_png(1,321,false))}),
        json!({"logo_data_url":logo_url(&logo_png(200,200,true))}),
        json!({"website_url":"http://demo.example"}),
        json!({"website_url":"https:///demo.example"}),
        json!({"support_url":"https://@demo.example"}),
        json!({"website_url":"https://demo.example@other.example"}),
        json!({"support_url":"https://demo.example\\path"}),
        json!({"terms_url":"https://demo.example /test"}),
        json!({"terms_url":"https://demo.example/\r\nnext"}),
        json!({"terms_url":"javascript:void(0)"}),
        json!({"terms_url":format!("https://demo.example/{}", "a".repeat(2049-21))}),
        json!({"pickup_notice":"x".repeat(501)}),
        json!({"pickup_notice":"NUL\u{0}"}),
        json!({"address":"x".repeat(16384)}),
    ] {
        let mut bad = json!({"name":"Rollback", "whatsapp_templates":{"parts":"Changed"}});
        bad.as_object_mut()
            .unwrap()
            .extend(invalid.as_object().unwrap().clone());
        request(&db, true, "POST", "/meta", bad, 400).await;
        assert_eq!(get(&db, "/meta").await["shop"], current);
    }
}

#[tokio::test]
async fn workshop_options_are_independent_admin_only_and_audited_once_per_change() {
    let (dir, db, _, _) = fixture().await;
    let path = "/workshop-options";
    let on = json!({"multi_technician":true});
    let off = json!({"multi_technician":false});
    let original = get(&db, "/meta").await;
    assert_eq!(original["multi_technician"], true);
    request(&db, false, "PUT", path, off.clone(), 403).await;
    for bad in [
        json!({}),
        json!({"multi_technician":1}),
        json!({"multi_technician":"false"}),
        json!({"multi_technician":false,"shop":{}}),
    ] {
        let response = private_router(db.clone())
            .layer(Extension(actor(true)))
            .oneshot(
                Request::builder()
                    .method("PUT")
                    .uri(path)
                    .header("Content-Type", "application/json")
                    .body(Body::from(bad.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status().as_u16(), 422);
    }
    assert_eq!(get(&db, "/meta").await, original);
    for body in [&on, &off, &off] {
        assert_eq!(
            request(&db, true, "PUT", path, body.clone(), 200).await,
            *body
        );
    }
    let after = get(&db, "/meta").await;
    assert_eq!(after["multi_technician"], false);
    assert_eq!(after["operators"], json!([]));
    assert_eq!(after["shop"], original["shop"]);
    assert_eq!(after["handover"], original["handover"]);
    let mut legacy = original["shop"].clone();
    legacy.as_object_mut().unwrap().remove("whatsapp_templates");
    legacy["name"] = json!("Banco demo");
    request(&db, true, "POST", "/meta", legacy, 200).await;
    db.close().await;
    let db = Arc::new(
        SmartAssist::open(dir.path().join("demo.db"), [17; 32])
            .await
            .unwrap(),
    );
    assert_eq!(get(&db, "/stats").await["multi_technician"], false);
    assert_eq!(get(&db, "/meta").await["shop"]["name"], "Banco demo");
    request(&db, true, "PUT", path, on, 200).await;
    let actions: Vec<(String,String)> = sqlx::query_as(
        "SELECT action,actor_id FROM birdesk_audit WHERE entity_type='workshop_options' ORDER BY rowid"
    ).fetch_all(db.pool()).await.unwrap();
    assert_eq!(
        actions,
        vec![
            ("disable".into(), "manager".into()),
            ("enable".into(), "manager".into())
        ]
    );
}

#[tokio::test]
async fn workshop_options_do_not_change_pre_upgrade_read_only_archives() {
    let (dir, db, _, _) = fixture().await;
    sqlx::query("DROP TABLE workshop_options")
        .execute(db.pool())
        .await
        .unwrap();
    db.close().await;
    let file = dir.path().join("demo.db");
    let archive = Arc::new(SmartAssist::open_read_only(&file, [17; 32]).await.unwrap());
    assert_eq!(get(&archive, "/stats").await["multi_technician"], true);
    assert_eq!(get(&archive, "/meta").await["multi_technician"], true);
    archive.close().await;
    let db = Arc::new(SmartAssist::open(&file, [17; 32]).await.unwrap());
    request(
        &db,
        true,
        "PUT",
        "/workshop-options",
        json!({"multi_technician":false}),
        200,
    )
    .await;
    assert_eq!(get(&db, "/stats").await["multi_technician"], false);
}

#[tokio::test]
async fn single_technician_preserves_history_and_never_assigns_or_filters_by_owner() {
    let (_dir, db, path, r) = fixture().await;
    db.set_repair_status(&actor(true), &r.id, 300)
        .await
        .unwrap();
    let work = get(&db, &path).await;
    assert_eq!(work["workflow"]["assignee_id"], "manager");
    assert_eq!(get(&db, "/repairs?mine=true").await, json!([]));
    request(
        &db,
        true,
        "PUT",
        "/workshop-options",
        json!({"multi_technician":false}),
        200,
    )
    .await;
    for id in ["", "operator"] {
        request(
            &db,
            false,
            "PUT",
            &path,
            json!({"updated_at":work["updated_at"],"workflow":{"assignee_id":id}}),
            409,
        )
        .await;
    }
    let detail = request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":work["updated_at"],"workflow":{"activity":"Test completato"}}),
        200,
    )
    .await;
    assert_eq!(detail["workflow"]["assignee_id"], "manager");
    let events = &detail["workflow"]["events"];
    assert_eq!(events[0]["action"], "activity");
    assert_eq!(events[0]["actor_name"], actor(false).name);
    assert_eq!(events[1], work["workflow"]["events"][0]);
    let intake = json!({"customer_name":"Test workshop","mobile":"0000000000","state_id":300});
    let mut assigned = intake.clone();
    assigned["workflow"] = json!({"assignee_id":"operator"});
    request(&db, false, "POST", "/repairs", assigned, 409).await;
    let new = request(&db, false, "POST", "/repairs", intake, 201).await;
    assert_eq!(new["workflow"]["assignee_id"], "");
    let id = new["id"].as_str().unwrap();
    let url = format!("/repairs/{id}");
    let status = format!("{url}/status");
    for state in [200, 300, 200] {
        request(&db, false, "POST", &status, json!({"state_id":state}), 200).await;
        assert_eq!(get(&db, &url).await["workflow"]["assignee_id"], "");
    }
    let resumed = request(&db, false, "PUT", &url, json!({"state_id":300}), 200).await;
    assert_eq!(resumed["workflow"]["assignee_id"], "");
    assert_eq!(
        resumed["workflow"]["last_activity_at"],
        resumed["updated_at"]
    );
    assert_eq!(
        get(&db, "/repairs?mine=true")
            .await
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(get(&db, "/repairs?mine=true&state=200").await, json!([]));
    request(
        &db,
        true,
        "PUT",
        "/workshop-options",
        json!({"multi_technician":true}),
        200,
    )
    .await;
    assert_eq!(get(&db, "/repairs?mine=true").await, json!([]));
    let owner = request(&db, true, "GET", "/repairs?mine=true", Value::Null, 200).await;
    assert_eq!(owner[0]["id"], r.id);
    assert_eq!(owner.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn parts_append_under_revision_control_without_resetting_wait_or_leaking_details() {
    let (_dir, db, path, r) = fixture().await;
    let first = json!({"updated_at":r.updated_at, "state_id":400, "part_name":"  GPU  ",
        "actor_name":"spoof", "history":[{"state_id":700}]});
    let waiting = request(&db, false, "PUT", &path, first.clone(), 200).await;
    request(&db, false, "PUT", &path, first, 409).await;
    assert_eq!(waiting["pin"], "");
    assert_eq!(waiting["pin_present"], true);
    assert_eq!(waiting["history"][0]["actor_name"], "Tecnico demo");
    assert_eq!(waiting["history"][0]["part_name"], "GPU");
    assert_eq!(waiting["history"][0]["from_state_id"], 100);
    assert_eq!(waiting["history"][0]["at"], waiting["updated_at"]);
    assert_eq!(waiting["history"][1]["from_state_id"], Value::Null);
    let second = json!({"updated_at":waiting["updated_at"],"part_name":"RAM"});
    let operator = actor(false);
    let (a, b) = tokio::join!(
        db.update_repair(&operator, &r.id, second.clone()),
        db.update_repair(&operator, &r.id, second)
    );
    assert!(matches!(
        (a, b),
        (Ok(_), Err(smartassist_core::Error::Conflict(_)))
            | (Err(smartassist_core::Error::Conflict(_)), Ok(_))
    ));
    let detail = get(&db, &path).await;
    assert_eq!(detail["history"].as_array().unwrap().len(), 3);
    assert_eq!(detail["history"][0]["part_name"], "RAM");
    assert_eq!(detail["history"][1]["part_name"], "GPU");
    assert_eq!(detail["pin"], r.pin);
    assert_eq!(detail["resolution"], r.resolution);
    let entered: String =
        sqlx::query_scalar("SELECT entered_at FROM repair_state_clock WHERE repair_id=?")
            .bind(&r.id)
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(entered, waiting["updated_at"]);
    let status_path = format!("{path}/status");
    request(
        &db,
        false,
        "POST",
        &status_path,
        json!({"state_id":300,"updated_at":r.updated_at}),
        409,
    )
    .await;
    request(
        &db,
        false,
        "POST",
        &status_path,
        json!({"state_id":300,"updated_at":detail["updated_at"]}),
        200,
    )
    .await;
    assert_eq!(get(&db, &path).await["history"][0]["from_state_id"], 400);
    let page = get(&db, "/repairs").await;
    assert!(page[0].get("history").is_none());
    assert!(page[0].get("work_items").is_none());
    let public = db.public_tracking(&r.tracking_code, None).await.unwrap();
    for field in ["history", "work_items", "actor_name", "part_name"] {
        assert!(public.get(field).is_none());
    }
}

#[tokio::test]
async fn totals_and_work_survive_reopening_handover_and_catalog_edits() {
    let (dir, db, path, r) = fixture().await;
    let items = json!([{"name":"Ripristino sistema operativo","amount_cents":7000},
                       {"name":"Backup dati","amount_cents":3515}]);
    let ready = request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":r.updated_at,"state_id":600,"work_items":items}),
        200,
    )
    .await;
    assert_eq!(ready["total_amount"], 105.15);
    assert_eq!(ready["due_amount"], 95.15);
    assert_eq!(ready["advance_amount"], 10.0);
    assert_eq!(ready["quote_amount"], 80.0);
    assert_eq!(ready["resolution"], r.resolution);
    assert_eq!(ready["history"][0]["total_cents"], 10515);
    assert_eq!(ready["history"][0]["work_items"], items);
    assert_eq!(ready["work_items"], items);
    assert_eq!(db.stats().await.unwrap().closed_month, 0);
    let changed = json!({"revision":1,"items":[{"name":"Backup dati","amount_cents":1234}]});
    request(&db, true, "PUT", "/repair-prices", changed, 200).await;
    request(
        &db,
        false,
        "POST",
        &format!("{path}/handover"),
        json!({"updated_at":ready["updated_at"],"document_type":"none"}),
        200,
    )
    .await;
    assert_eq!(db.stats().await.unwrap().closed_month, 1);
    db.close().await;
    let db = Arc::new(
        SmartAssist::open(dir.path().join("demo.db"), [17; 32])
            .await
            .unwrap(),
    );
    let delivered = get(&db, &path).await;
    assert_eq!(delivered["history"][0]["from_state_id"], 600);
    assert_eq!(delivered["history"][0]["state_id"], 700);
    assert_eq!(delivered["work_items"], items);
    assert_eq!(
        get(&db, "/repair-prices").await["items"][0]["amount_cents"],
        1234
    );
    let mut old_editor = delivered;
    old_editor["state_id"] = json!(100);
    let reopened = request(&db, false, "PUT", &path, old_editor, 200).await;
    assert_eq!(reopened["work_items"], items);
    assert_eq!(db.stats().await.unwrap().closed_month, 0);
    let quick = format!("{path}/work");
    assert_eq!(
        get(&db, &quick).await,
        json!({"updated_at":reopened["updated_at"], "work_items":items})
    );
    let manual = request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":reopened["updated_at"],"total_amount":55}),
        200,
    )
    .await;
    assert_eq!(manual["work_items"], json!([]));
    let reverted = request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":manual["updated_at"],"total_amount":105.15}),
        200,
    )
    .await;
    assert_eq!(reverted["work_items"], json!([]));
    assert_eq!(reverted["history"][4]["work_items"], items);
    let free = json!([{"name":"Garanzia","amount_cents":0}]);
    request(&db,false,"PUT",&path,
        json!({"updated_at":reverted["updated_at"],"state_id":600,"advance_amount":0,"work_items":free}),200).await;
    assert_eq!(get(&db, &quick).await["work_items"], free);
}

#[tokio::test]
async fn reviewing_the_same_lines_is_not_a_second_job_and_manual_totals_can_replace_them() {
    let (_dir, db, path, r) = fixture().await;
    let items = json!([{"name":"Backup dati","amount_cents":3500}]);
    let initial = request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":r.updated_at, "state_id":600, "work_items":items}),
        200,
    )
    .await;
    let review = request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":initial["updated_at"], "state_id":600, "work_items":items}),
        200,
    )
    .await;
    assert_eq!(review["history"], initial["history"]);
    assert_eq!(review["work_items"], items);
    request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":review["updated_at"], "work_items":[]}),
        400,
    )
    .await;
    let manual = request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":review["updated_at"], "total_amount":35.0, "work_items":[]}),
        200,
    )
    .await;
    assert_eq!(manual["work_items"], json!([]));
    assert_eq!(manual["history"][1]["work_items"], items);
    assert_eq!(manual["history"][0]["total_cents"], 3500);
    assert_eq!(manual["pickup_token"], initial["pickup_token"]);
}

#[tokio::test]
async fn ticket_size_check_is_independent_of_accumulated_history() {
    let (_dir, db, path, ticket) = fixture().await;
    sqlx::query(
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<2000)
         INSERT INTO repair_work_events(repair_id,at,actor_id,actor_name,from_state_id,
              state_id,part_name,total_cents)
         SELECT ?, '2026-01-01 09:00:00','actor','Demo', 400,400,'Ricambio ' || i,0 FROM n",
    )
    .bind(&ticket.id)
    .execute(db.pool())
    .await
    .unwrap();
    assert!(get(&db, &path).await["history"].to_string().len() > 262144);
    let result = request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":ticket.updated_at,"state_id":400,"part_name":"GPU"}),
        200,
    )
    .await;
    assert_eq!(result["history"].as_array().unwrap().len(), 2002);
    assert_eq!(result["history"][0]["part_name"], "GPU");
}

#[tokio::test]
async fn list_is_shared_admin_only_versioned_and_validated() {
    let (_dir, db, _, _) = fixture().await;
    let path = "/repair-prices";
    let original = get(&db, path).await;
    assert_eq!(original["revision"], 1);
    for (i, cents) in [7000, 6500, 3500, 2500, 4000, 3000, 1200]
        .into_iter()
        .enumerate()
    {
        assert_eq!(original["items"][i]["amount_cents"], cents);
    }
    request(&db, false, "PUT", path, original.clone(), 403).await;
    let duplicate = json!({"revision":1,"items":[{"name":"x","amount_cents":0},{"name":" X ","amount_cents":400}]});
    request(&db, true, "PUT", path, duplicate, 400).await;
    let empty = json!({"revision":1,"items":[]});
    request(&db, true, "PUT", path, empty, 400).await;
    let revised = json!({"revision":1,"items":[{"name":" Garanzia ","amount_cents":0}]});
    let saved = request(&db, true, "PUT", path, revised, 200).await;
    assert_eq!(saved["revision"], 2);
    assert_eq!(saved["items"][0]["name"], "Garanzia");
    request(&db, true, "PUT", path, original, 409).await;
    assert_eq!(get(&db, path).await, saved);
}

#[tokio::test]
async fn work_edits_fail_atomically_on_invalid_input_or_database_error() {
    let (_dir, db, path, r) = fixture().await;
    let item = json!({"name":"Job","amount_cents":100});
    let original = get(&db, &path).await;
    request(
        &db,
        false,
        "PUT",
        &path,
        json!({"state_id":400,"part_name":"RAM"}),
        400,
    )
    .await;
    for mut patch in [
        json!({"state_id":400,"part_name":"  "}),
        json!({"state_id":400,"part_name":"R\nAM"}),
        json!({"state_id":400,"part_name":"x".repeat(129)}),
        json!({"state_id":100,"part_name":"RAM"}),
        json!({"state_id":100,"work_items":[item]}),
        json!({"state_id":600,"total_amount":2.5,"work_items":[item]}),
        json!({"state_id":600,"work_items":[]}),
        json!({"state_id":600,"work_items":[{"name":"X","amount_cents":0.1}]}),
        json!({"state_id":600,"work_items":[{"name":"X","amount_cents":-1}]}),
        json!({"state_id":600,"work_items":[{"name":"X","amount_cents":100000000000i64},item]}),
        json!({"state_id":600,"work_items":vec![item.clone();41]}),
    ] {
        patch["updated_at"] = json!(r.updated_at);
        request(&db, false, "PUT", &path, patch, 400).await;
    }
    sqlx::raw_sql(
        "CREATE TRIGGER reject_work BEFORE INSERT ON repair_work_events
                   BEGIN SELECT RAISE(ABORT,'Test only'); END;",
    )
    .execute(db.pool())
    .await
    .unwrap();
    request(
        &db,
        false,
        "PUT",
        &path,
        json!({"updated_at":r.updated_at,"state_id":600,"work_items":[item]}),
        500,
    )
    .await;
    assert_eq!(get(&db, &path).await, original);
    assert_eq!(db.stats().await.unwrap().ready_to_pickup, 0);
}

#[tokio::test]
async fn migrating_a_legacy_ticket_does_not_invent_work_or_reprice_it() {
    let (dir, db, path, r) = fixture().await;
    sqlx::raw_sql(
        "DROP TABLE repair_prices; DROP TABLE repair_work_events;
                   UPDATE repairs SET state_id=400,total_amount=34.55;",
    )
    .execute(db.pool())
    .await
    .unwrap();
    db.close().await;
    let db = Arc::new(
        SmartAssist::open(dir.path().join("demo.db"), [17; 32])
            .await
            .unwrap(),
    );
    let mut detail = get(&db, &path).await;
    assert_eq!(detail["history"], json!([]));
    assert_eq!(detail["work_items"], json!([]));
    assert_eq!(detail["total_amount"], 34.55);
    assert_eq!(detail["updated_at"], r.updated_at);
    detail["state_id"] = json!(600);
    let old_editor = request(&db, false, "PUT", &path, detail, 200).await;
    assert_eq!(old_editor["history"][0]["from_state_id"], 400);
    assert_eq!(old_editor["history"][0]["total_cents"], 3455);
    assert_eq!(get(&db, "/repair-prices").await["revision"], 1);
    db.delete_repair(&actor(true), &r.id).await.unwrap();
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM repair_work_events")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(n, 0);
}
