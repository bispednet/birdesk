//! Integration and security tests for `smartassist-store`.

use axum::body::Body;
use axum::http::{header, Request, StatusCode};
use base64::{engine::general_purpose, Engine as _};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use smartassist_store::config::{validate_bind, StoreConfig, StoreMode};
use smartassist_store::{build_router, build_state};
use sqlx::{sqlite::SqliteConnectOptions, sqlite::SqlitePoolOptions};
use tempfile::tempdir;
use tower::ServiceExt;

const DEMO_LOGO: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

#[tokio::test]
async fn anonymous_identity_lists_only_the_six_sign_in_fields_and_enforces_csp() {
    let dir = tempdir().unwrap();
    let state = build_state(StoreConfig::for_dir(
        dir.path().to_path_buf(),
        StoreMode::Standalone,
        "127.0.0.1:8095".into(),
        "http://127.0.0.1:8095".into(),
        [67; 32],
    ))
    .await
    .unwrap();
    let core = state.smart.read().await.core.clone();
    let app = build_router(state);
    let request = |method, path| {
        app.clone().oneshot(
            Request::builder()
                .method(method)
                .uri(path)
                .body(Body::empty())
                .unwrap(),
        )
    };
    let path = "/smartassist/api/identity";
    let neutral = json!({
        "name":"Laboratorio", "tagline":"", "logo_data_url":"",
        "website_url":"", "terms_url":"", "support_url":""
    });
    assert_eq!(
        body_json(request("GET", path).await.unwrap()).await,
        neutral
    );
    let public = json!({
        "name":"Demo", "tagline":"Test", "logo_data_url":DEMO_LOGO,
        "website_url":"https://demo.example", "terms_url":"https://demo.example/terms",
        "support_url":"https://demo.example/help"
    });
    let mut shop = public.clone();
    shop.as_object_mut().unwrap().extend(
        json!({
            "address":"Hidden", "vat":"00000000001", "phone":"00000", "email":"demo@example.test",
            "sms_text":"Hidden", "pickup_notice":"Hidden", "whatsapp_templates":{"parts":"Hidden"}
        })
        .as_object()
        .unwrap()
        .clone(),
    );
    core.save_shop_config(
        &smartassist_core::Principal {
            id: "admin-demo".into(),
            name: "Test".into(),
            is_admin: true,
        },
        serde_json::from_value(shop).unwrap(),
    )
    .await
    .unwrap();
    let resp = request("GET", path).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    assert_eq!(resp.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(resp.headers()[header::REFERRER_POLICY], "no-referrer");
    assert!(!resp.headers().contains_key(header::SET_COOKIE));
    assert_eq!(body_json(resp).await, public);
    let page = request("GET", "/smartassist/").await.unwrap();
    assert!(page.headers()[header::CONTENT_SECURITY_POLICY]
        .to_str()
        .unwrap()
        .contains("img-src 'self' data:;"));
    assert_eq!(
        request("POST", path).await.unwrap().status(),
        StatusCode::METHOD_NOT_ALLOWED
    );
    assert_eq!(
        request("GET", "/smartassist/api/meta")
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    // Unknown or invalid legacy values cannot become active public links or image data.
    sqlx::query("UPDATE shop_branding SET logo_data_url='invalid', website_url='file:///demo'")
        .execute(core.pool())
        .await
        .unwrap();
    let mut expected = public;
    expected["logo_data_url"] = json!("");
    expected["website_url"] = json!("");
    assert_eq!(
        body_json(request("GET", path).await.unwrap()).await,
        expected
    );
}

#[tokio::test]
async fn branding_archive_keeps_explicit_values_and_only_inherits_legacy_for_same_vat() {
    use smartassist_core::{Principal, ShopConfig};
    use smartassist_store::archive::{export_bsa_bytes, import_bsa_bytes};

    let src_dir = tempdir().unwrap();
    let dest_dir = tempdir().unwrap();
    let config = |dir: &tempfile::TempDir, key| {
        StoreConfig::for_dir(
            dir.path().to_path_buf(),
            StoreMode::Standalone,
            "127.0.0.1:8095".into(),
            "http://127.0.0.1:8095".into(),
            [key; 32],
        )
    };
    let src = build_state(config(&src_dir, 65)).await.unwrap();
    let dest = build_state(config(&dest_dir, 66)).await.unwrap();
    let admin = Principal {
        id: "manager-demo".into(),
        name: "Test".into(),
        is_admin: true,
    };
    let phrase = "synthetic archive";
    let logo = DEMO_LOGO;
    let mut shop = ShopConfig {
        name: "Demo".into(),
        vat: "IT00000000001".into(),
        logo_data_url: Some(logo.to_string()),
        website_url: Some("https://demo.example".to_string()),
        terms_url: Some("https://demo.example/terms".to_string()),
        support_url: Some("https://demo.example/download".to_string()),
        pickup_notice: Some("Demo\nritiro".to_string()),
        ..Default::default()
    };
    let source = src.smart.read().await.core.clone();
    source.save_shop_config(&admin, shop.clone()).await.unwrap();
    let archive = export_bsa_bytes(&src, phrase).await.unwrap();
    import_bsa_bytes(&dest, phrase, &archive, false, &admin.id)
        .await
        .unwrap();
    let read = || async { dest.smart.read().await.core.shop_config().await.unwrap() };
    let restored = read().await;
    assert_eq!(restored.logo_data_url, shop.logo_data_url);
    assert_eq!(restored.website_url, shop.website_url);
    assert_eq!(restored.terms_url, shop.terms_url);
    assert_eq!(restored.support_url, shop.support_url);
    assert_eq!(restored.pickup_notice, shop.pickup_notice);

    // A restore must reject malformed data before the live archive is switched.
    sqlx::query("UPDATE shop_branding SET logo_data_url='invalid'")
        .execute(source.pool())
        .await
        .unwrap();
    let invalid = export_bsa_bytes(&src, phrase).await.unwrap();
    assert!(import_bsa_bytes(&dest, phrase, &invalid, false, &admin.id)
        .await
        .is_err());
    assert_eq!(read().await.logo_data_url, shop.logo_data_url);
    shop.logo_data_url = Some(String::new());
    source.save_shop_config(&admin, shop.clone()).await.unwrap();
    let empty = export_bsa_bytes(&src, phrase).await.unwrap();
    import_bsa_bytes(&dest, phrase, &empty, false, &admin.id)
        .await
        .unwrap();
    assert_eq!(read().await.logo_data_url.as_deref(), Some(""));

    // Simulate older .bsa files, one from the same workshop and one from another.
    sqlx::query("DROP TABLE shop_branding")
        .execute(source.pool())
        .await
        .unwrap();
    for (vat, expected) in [
        ("00000000001", Some(logo)),
        ("IT00000000002", None),
        ("", None),
    ] {
        shop.logo_data_url = Some(logo.to_string());
        if vat.is_empty() {
            shop.vat.clear();
        }
        dest.smart
            .read()
            .await
            .core
            .save_shop_config(&admin, shop.clone())
            .await
            .unwrap();
        sqlx::query("UPDATE shop_config SET vat=?,name='Legacy'")
            .bind(vat)
            .execute(source.pool())
            .await
            .unwrap();
        let legacy = export_bsa_bytes(&src, phrase).await.unwrap();
        import_bsa_bytes(&dest, phrase, &legacy, false, &admin.id)
            .await
            .unwrap();
        let imported = read().await;
        assert_eq!(imported.name, "Legacy");
        assert_eq!(imported.logo_data_url.as_deref(), expected);
        assert_eq!(imported.terms_url.is_some(), expected.is_some());
        assert_eq!(imported.pickup_notice.is_some(), expected.is_some());
    }
}

async fn body_bytes(resp: axum::response::Response) -> Vec<u8> {
    resp.into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec()
}

async fn body_json(resp: axum::response::Response) -> Value {
    let bytes = body_bytes(resp).await;
    serde_json::from_slice(&bytes).expect("valid JSON response")
}

fn extract_cookie(resp: &axum::response::Response) -> String {
    resp.headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.split(';').next())
        .unwrap_or_default()
        .to_owned()
}

async fn workshop_mode(app: &axum::Router, cookie: &str, enabled: bool, operators: usize) {
    for path in ["/smartassist/api/meta", "/smartassist/api/stats"] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("cookie", cookie)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let data = body_json(response).await;
        assert_eq!(data["multi_technician"], enabled, "{path}");
        if path.ends_with("meta") {
            assert_eq!(data["operators"].as_array().unwrap().len(), operators);
        }
    }
}

#[test]
fn standalone_rejects_wildcard_bind_and_network_allows_lan() {
    assert!(validate_bind("127.0.0.1:8095", StoreMode::Standalone).is_ok());
    assert!(validate_bind("0.0.0.0:8095", StoreMode::Standalone).is_err());
    assert!(validate_bind("192.168.1.10:8095", StoreMode::Standalone).is_err());
    assert!(validate_bind("0.0.0.0:8095", StoreMode::Network).is_ok());
    assert!(validate_bind("192.168.1.10:8095", StoreMode::Network).is_ok());
}

#[tokio::test]
async fn first_run_setup_then_conflict_csrf_and_mode_switch() {
    let dir = tempdir().unwrap();
    let cfg = StoreConfig::for_dir(
        dir.path().to_path_buf(),
        StoreMode::Standalone,
        "127.0.0.1:8095".into(),
        "http://127.0.0.1:8095".into(),
        [11u8; 32],
    );
    smartassist_store::config::write_store_env(
        dir.path(),
        StoreMode::Standalone,
        "127.0.0.1:8095",
        "http://127.0.0.1:8095",
        &hex::encode([11u8; 32]),
        false,
        true,
    )
    .unwrap();
    let state = build_state(cfg).await.unwrap();
    let app = build_router(state);

    // 1. Uninitialized store prompts setup_required.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/birdesk/v1/auth/me")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    let me = body_json(resp).await;
    assert_eq!(me["setup_required"], true);
    assert_eq!(me["capabilities"]["vps_auth_required"], false);
    assert_eq!(me["capabilities"]["store_mode"], "standalone");

    // 2. Weak setup password rejected.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("content-type", "application/json")
                .header("origin", "http://127.0.0.1:8095")
                .body(Body::from(
                    serde_json::to_vec(&json!({"username":"admin","password":"123"})).unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::BAD_REQUEST);

    // 3. Initial setup succeeds cleanly and sets cookie + CSRF.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("content-type", "application/json")
                .header("origin", "http://127.0.0.1:8095")
                .body(Body::from(
                    serde_json::to_vec(
                        &json!({"username":"titolare","password":"PasswordSicura2026"}),
                    )
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let cookie = extract_cookie(&resp);
    let setup_body = body_json(resp).await;
    let csrf = setup_body["csrf_token"].as_str().unwrap().to_owned();
    assert_eq!(setup_body["user"]["name"], "titolare");
    assert_eq!(setup_body["user"]["is_admin"], true);

    // 4. Repeat setup blocked permanently.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("content-type", "application/json")
                .header("origin", "http://127.0.0.1:8095")
                .body(Body::from(
                    serde_json::to_vec(
                        &json!({"username":"altro","password":"PasswordSicura2026"}),
                    )
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);

    // 5. Mutation without CSRF rejected; foreign origin rejected; valid CSRF mode switch succeeds.
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/store/mode")
                .header("content-type", "application/json")
                .header("cookie", &cookie)
                .body(Body::from(
                    serde_json::to_vec(&json!({"mode":"network"})).unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/store/mode")
                .header("content-type", "application/json")
                .header("cookie", &cookie)
                .header("x-csrf-token", &csrf)
                .header("origin", "https://evil.example")
                .header("host", "127.0.0.1:8095")
                .body(Body::from(
                    serde_json::to_vec(&json!({"mode":"network"})).unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);

    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/store/mode")
                .header("content-type", "application/json")
                .header("cookie", &cookie)
                .header("x-csrf-token", &csrf)
                .header("origin", "http://127.0.0.1:8095")
                .header("host", "127.0.0.1:8095")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "mode": "network",
                        "public_url": "http://192.168.1.50:8095"
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let mode_body = body_json(resp).await;
    assert_eq!(mode_body["mode"], "network");
    assert_eq!(mode_body["http_bind"], "0.0.0.0:8095");
    assert_eq!(mode_body["public_url"], "http://192.168.1.50:8095");

    let persisted = StoreConfig::load(dir.path()).unwrap();
    assert_eq!(persisted.mode, StoreMode::Network);
    assert_eq!(persisted.http_bind, "0.0.0.0:8095");

    // Admin updates runtime store options (require_mfa + VPS relay endpoint)
    let opt_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/store/options")
                .header("content-type", "application/json")
                .header("cookie", &cookie)
                .header("x-csrf-token", &csrf)
                .header("origin", "http://127.0.0.1:8095")
                .header("host", "127.0.0.1:8095")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "require_mfa": true,
                        "vps_relay_server": "relay.bisped.example:21116",
                        "vps_public_key": "Base64KeyExample=="
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(opt_resp.status(), StatusCode::OK);
    let opt_body = body_json(opt_resp).await;
    assert_eq!(opt_body["ok"], true);
    assert_eq!(opt_body["require_mfa"], true);
    assert_eq!(opt_body["vps_relay_server"], "relay.bisped.example:21116");
    assert_eq!(opt_body["vps_public_key"], "Base64KeyExample==");

    // Verify /birdesk/v1/store/info reflects updated options
    let info_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/birdesk/v1/store/info")
                .header("cookie", &cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    // Enabling mandatory MFA immediately narrows the old session to enrollment routes.
    assert_eq!(info_resp.status(), StatusCode::FORBIDDEN);
    assert_eq!(
        body_json(info_resp).await["error"],
        "mfa_enrollment_required"
    );

    // Verify options persist in store.env
    let reloaded = StoreConfig::load(dir.path()).unwrap();
    assert!(reloaded.require_mfa);
    assert_eq!(reloaded.vps_relay_server, "relay.bisped.example:21116");
    assert_eq!(reloaded.vps_public_key, "Base64KeyExample==");
}

#[tokio::test]
async fn workshop_assignment_uses_active_store_users_until_an_explicit_choice() {
    let dir = tempdir().unwrap();
    let cfg = StoreConfig::for_dir(
        dir.path().to_path_buf(),
        StoreMode::Standalone,
        "127.0.0.1:8095".into(),
        "http://127.0.0.1:8095".into(),
        [29u8; 32],
    );
    let app = build_router(build_state(cfg).await.unwrap());
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({"username":"demo_admin","password":"WorkshopTestOnly77!"}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let cookie = extract_cookie(&response);
    let admin = body_json(response).await;
    let send = |method: &str, path: &str, payload: Value| {
        app.clone().oneshot(
            Request::builder()
                .method(method)
                .uri(path)
                .header("cookie", &cookie)
                .header("x-csrf-token", admin["csrf_token"].as_str().unwrap())
                .header("content-type", "application/json")
                .body(if payload.is_null() {
                    Body::empty()
                } else {
                    Body::from(payload.to_string())
                })
                .unwrap(),
        )
    };
    let view = |url: &str| send("GET", url, Value::Null);
    let new = json!({"customer_name":"Test workshop","mobile":"0000000000","state_id":300});
    let first = send("POST", "/smartassist/api/repairs", new.clone())
        .await
        .unwrap();
    assert_eq!(first.status(), StatusCode::CREATED);
    let first = body_json(first).await;
    assert_eq!(first["workflow"]["assignee_id"], "");
    let url = format!("/smartassist/api/repairs/{}", first["id"].as_str().unwrap());
    for state in [200, 300] {
        let response = send("POST", &format!("{url}/status"), json!({"state_id":state}))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }
    let ticket = body_json(view(&url).await.unwrap()).await;
    assert_eq!(ticket["workflow"]["assignee_id"], "");
    let filter = "/smartassist/api/repairs?mine=true";
    assert_eq!(
        body_json(view(filter).await.unwrap()).await[0]["id"],
        first["id"]
    );
    let account = send(
        "POST",
        "/birdesk/v1/users",
        json!({
            "name":"demo_second", "password":"WorkshopTestOnly78!", "is_admin":false
        }),
    )
    .await
    .unwrap();
    assert_eq!(account.status(), StatusCode::OK);
    workshop_mode(&app, &cookie, true, 2).await;
    assert_eq!(body_json(view(filter).await.unwrap()).await, json!([]));
    let roster = body_json(view("/smartassist/api/meta").await.unwrap()).await;
    let second = roster["operators"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "demo_second")
        .unwrap();
    let user_path = format!("/birdesk/v1/users/{}", second["id"].as_str().unwrap());
    assert_eq!(
        send("PATCH", &user_path, json!({"status":0}))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    workshop_mode(&app, &cookie, false, 0).await;
    let mode = "/smartassist/api/workshop-options";
    assert_eq!(
        send("PUT", mode, json!({"multi_technician":true}))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    workshop_mode(&app, &cookie, true, 1).await;
    let second = body_json(send("POST", "/smartassist/api/repairs", new).await.unwrap()).await;
    assert_eq!(second["workflow"]["assignee_name"], "demo_admin");
    assert_eq!(
        send("PUT", mode, json!({"multi_technician":false}))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    assert_eq!(
        send("PATCH", &user_path, json!({"status":1}))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    workshop_mode(&app, &cookie, false, 0).await;
    assert_eq!(
        body_json(view(filter).await.unwrap())
            .await
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[tokio::test]
async fn cross_store_encrypted_archive_export_import_rekeys_pins_and_users() {
    // Source Store (Standalone, key [21; 32])
    let dir_src = tempdir().unwrap();
    let cfg_src = StoreConfig::for_dir(
        dir_src.path().to_path_buf(),
        StoreMode::Standalone,
        "127.0.0.1:8095".into(),
        "http://127.0.0.1:8095".into(),
        [21u8; 32],
    );
    let state_src = build_state(cfg_src).await.unwrap();
    let app_src = build_router(state_src);

    // Setup admin in Source
    let resp = app_src
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(
                        &json!({"username":"admin_src","password":"PasswordSrc2026!"}),
                    )
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let cookie_src = extract_cookie(&resp);
    let csrf_src = body_json(resp).await["csrf_token"]
        .as_str()
        .unwrap()
        .to_owned();
    workshop_mode(&app_src, &cookie_src, false, 0).await;

    // Create a second technician user in Source
    let resp = app_src
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/users")
                .header("content-type", "application/json")
                .header("cookie", &cookie_src)
                .header("x-csrf-token", &csrf_src)
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "name": "tecnico_banco",
                        "password": "TecnicoPassword1",
                        "is_admin": false
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // The operator roster must come from the active Store, not ticket history.
    workshop_mode(&app_src, &cookie_src, true, 2).await;
    let response = app_src
        .clone()
        .oneshot(
            Request::builder()
                .uri("/smartassist/api/meta")
                .header("cookie", &cookie_src)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let meta = body_json(response).await;
    let roster = meta["operators"].as_array().unwrap();
    assert_eq!(roster.len(), 2);
    let tech = roster
        .iter()
        .find(|r| r["name"] == "tecnico_banco")
        .unwrap();
    assert_eq!(tech.as_object().unwrap().len(), 2);
    // Create a repair with a secret PIN via /smartassist/api/repairs
    let resp = app_src
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/smartassist/api/repairs")
                .header("content-type", "application/json")
                .header("cookie", &cookie_src)
                .header("x-csrf-token", &csrf_src)
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "customer_name": "Mario Rossi Test",
                        "state_id": 600,
                        "mobile": "3330001122",
                        "customer_type": "Privato",
                        "model": "ThinkPad X1",
                        "defect": "Sostituzione SSD",
                        "pin": "PIN-9988-SEG"
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // A real authenticated POST records the notice, without a phone or message payload.
    let ticket = body_json(resp).await;
    let response = app_src
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/smartassist/api/repairs/{}/pickup-notice",
                    ticket["id"].as_str().unwrap()
                ))
                .header("content-type", "application/json")
                .header("cookie", &cookie_src)
                .header("x-csrf-token", &csrf_src)
                .body(Body::from(
                    json!({"pickup_token": ticket["pickup_token"]}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let notice = body_json(response).await;
    assert!(notice["pickup_notified_at"]
        .as_str()
        .unwrap()
        .ends_with('Z'));
    assert!(notice.get("pin").is_none() && notice.get("mobile").is_none());

    // Both the confirmed price and the independent shop catalog travel in the archive.
    let lines = json!([{"name":"Montaggio SSD demo","amount_cents":3050}]);
    let prices = json!([{"name":"Montaggio SSD demo","amount_cents":3500}]);
    for (url, body) in [
        (
            format!(
                "/smartassist/api/repairs/{}",
                ticket["id"].as_str().unwrap()
            ),
            json!({"updated_at":ticket["updated_at"],"work_items":lines,
                "workflow":{"assignee_id":tech["id"],"outcome":"replaced","warranty":"product"}}),
        ),
        (
            "/smartassist/api/repair-prices".to_owned(),
            json!({"revision":1,"items":prices}),
        ),
    ] {
        let response = app_src
            .clone()
            .oneshot(
                Request::builder()
                    .method("PUT")
                    .uri(url)
                    .header("content-type", "application/json")
                    .header("cookie", &cookie_src)
                    .header("x-csrf-token", &csrf_src)
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    }

    // Override the automatic two-user default. The import must keep this
    // choice together with the existing technician and activity history.
    let response = app_src
        .clone()
        .oneshot(
            Request::builder()
                .method("PUT")
                .uri("/smartassist/api/workshop-options")
                .header("content-type", "application/json")
                .header("cookie", &cookie_src)
                .header("x-csrf-token", &csrf_src)
                .body(Body::from(json!({"multi_technician":false}).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    workshop_mode(&app_src, &cookie_src, false, 0).await;
    // Export encrypted .bsa bundle
    let resp = app_src
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/store/export")
                .header("content-type", "application/json")
                .header("cookie", &cookie_src)
                .header("x-csrf-token", &csrf_src)
                .body(Body::from(
                    serde_json::to_vec(&json!({"passphrase":"ArchivioNegozio2026!"})).unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let bsa_bytes = body_bytes(resp).await;
    assert!(bsa_bytes.starts_with(b"BIRDESK_BSA_V1\0\0"));

    // Destination Store (Network LAN, completely DIFFERENT secret key [88; 32])
    let dir_dst = tempdir().unwrap();
    let cfg_dst = StoreConfig::for_dir(
        dir_dst.path().to_path_buf(),
        StoreMode::Network,
        "0.0.0.0:8095".into(),
        "http://192.168.1.99:8095".into(),
        [88u8; 32],
    );
    let state_dst = build_state(cfg_dst).await.unwrap();
    let app_dst = build_router(state_dst);

    let resp = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(
                        &json!({"username":"admin_dst","password":"PasswordDst2026!"}),
                    )
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let cookie_dst = extract_cookie(&resp);
    let csrf_dst = body_json(resp).await["csrf_token"]
        .as_str()
        .unwrap()
        .to_owned();

    // Wrong passphrase must reject cleanly
    let bad_resp = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/store/import-archive")
                .header("content-type", "application/json")
                .header("cookie", &cookie_dst)
                .header("x-csrf-token", &csrf_dst)
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "passphrase": "passphrase-sbagliata",
                        "archive_base64": general_purpose::STANDARD.encode(&bsa_bytes),
                        "replace_users": true
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(bad_resp.status(), StatusCode::BAD_REQUEST);

    // Tampered archive byte must reject cleanly
    let mut tampered = bsa_bytes.clone();
    let last_idx = tampered.len() - 1;
    tampered[last_idx] ^= 0x5A;
    let tamper_resp = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/store/import-archive")
                .header("content-type", "application/json")
                .header("cookie", &cookie_dst)
                .header("x-csrf-token", &csrf_dst)
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "passphrase": "ArchivioNegozio2026!",
                        "archive_base64": general_purpose::STANDARD.encode(&tampered),
                        "replace_users": true
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(tamper_resp.status(), StatusCode::BAD_REQUEST);

    // Valid import succeeds, re-keys PIN cleanly, and imports operators
    let import_resp = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/store/import-archive")
                .header("content-type", "application/json")
                .header("cookie", &cookie_dst)
                .header("x-csrf-token", &csrf_dst)
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "passphrase": "ArchivioNegozio2026!",
                        "archive_base64": general_purpose::STANDARD.encode(&bsa_bytes),
                        "replace_users": true
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(import_resp.status(), StatusCode::OK);
    let report = body_json(import_resp).await;
    assert_eq!(report["ok"], true);
    assert_eq!(report["rekeyed_pins"], 1);
    assert_eq!(report["customers_count"], 1);
    assert_eq!(report["repairs_count"], 1);
    assert_eq!(report["users_replaced"], true);

    // Login on Destination using the migrated non-admin technician from Source!
    let login_resp = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/login")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "username": "tecnico_banco",
                        "password": "TecnicoPassword1"
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(login_resp.status(), StatusCode::OK);
    let tech_cookie = extract_cookie(&login_resp);
    workshop_mode(&app_dst, &tech_cookie, false, 0).await;

    // Fetch repairs list on Destination via /smartassist/api/repairs
    let repairs_resp = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .uri("/smartassist/api/repairs")
                .header("cookie", &tech_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(repairs_resp.status(), StatusCode::OK);
    let repairs = body_json(repairs_resp).await;
    let items = repairs.as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["customer_name"], "Mario Rossi Test");
    assert_eq!(items[0]["pickup_notified_at"], notice["pickup_notified_at"]);
    assert_eq!(
        items[0]["pickup_last_notified_at"],
        notice["pickup_notified_at"]
    );
    assert_eq!(items[0]["pickup_overdue"], false);
    assert_eq!(items[0]["pin_present"], true);
    assert!(items[0]["pin"].as_str().unwrap_or_default().is_empty());

    // Fetch single repair detail and verify PIN decrypted cleanly under Store Destination key [88; 32]
    let repair_id = items[0]["id"].as_str().unwrap();
    let detail_resp = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/smartassist/api/repairs/{repair_id}"))
                .header("cookie", &tech_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = detail_resp.status();
    let headers = detail_resp.headers().clone();
    let raw_bytes = body_bytes(detail_resp).await;
    let body_text = String::from_utf8_lossy(&raw_bytes);
    assert_eq!(
        status,
        StatusCode::OK,
        "detail error status={status} headers={headers:?} body={body_text}"
    );
    let detail: Value = serde_json::from_slice(&raw_bytes).unwrap();
    assert_eq!(detail["work_items"], lines);
    assert_eq!(detail["history"][0]["work_items"], lines);
    assert_eq!(detail["workflow"]["assignee_id"], tech["id"]);
    assert_eq!(detail["workflow"]["assignee_name"], tech["name"]);
    assert_eq!(detail["workflow"]["warranty"], "product");
    assert_eq!(detail["workflow"]["outcome"], "replaced");
    assert!(detail["workflow"]["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["action"] == "assigned"));
    let mine = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .uri("/smartassist/api/repairs?mine=true")
                .header("cookie", &tech_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(mine.status(), StatusCode::OK);
    assert_eq!(body_json(mine).await[0]["id"], detail["id"]);
    assert_eq!(detail["total_amount"], 30.50);
    let catalog = app_dst
        .clone()
        .oneshot(
            Request::builder()
                .uri("/smartassist/api/repair-prices")
                .header("cookie", &tech_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(catalog.status(), StatusCode::OK);
    assert_eq!(body_json(catalog).await["items"], prices);
    assert_eq!(detail["pin"], "PIN-9988-SEG");

    // Verify raw SQLite storage on Destination does NOT store plaintext PIN
    let raw_opts = SqliteConnectOptions::new()
        .filename(dir_dst.path().join("smartassist.sqlite3"))
        .read_only(true);
    let raw_pool = SqlitePoolOptions::new()
        .connect_with(raw_opts)
        .await
        .unwrap();
    let raw_pin: String = sqlx::query_scalar("SELECT pin FROM repairs LIMIT 1")
        .fetch_one(&raw_pool)
        .await
        .unwrap();
    assert_ne!(raw_pin, "PIN-9988-SEG");
    assert!(!raw_pin.contains("9988"));
}

#[tokio::test]
async fn minimum_password_10_chars_and_remember_session_ttl() {
    let dir = tempdir().unwrap();
    let cfg = StoreConfig::for_dir(
        dir.path().to_path_buf(),
        StoreMode::Standalone,
        "127.0.0.1:8095".into(),
        "http://127.0.0.1:8095".into(),
        [44u8; 32],
    );
    let state = build_state(cfg).await.unwrap();
    let app = build_router(state);

    // 9 characters must be rejected
    let short_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({"username":"admin","password":"NineChar9"}))
                        .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(short_resp.status(), StatusCode::BAD_REQUEST);

    // 10 characters must succeed cleanly
    let ok_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({"username":"admin","password":"TenChars10"}))
                        .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(ok_resp.status(), StatusCode::OK);

    // Standard login (remember=false) uses 12h cookie (Max-Age=43200)
    let std_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/login")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "username": "admin",
                        "password": "TenChars10",
                        "remember": false
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(std_resp.status(), StatusCode::OK);
    let std_set_cookie = std_resp
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap()
        .to_owned();
    assert!(std_set_cookie.contains("Max-Age=43200"), "{std_set_cookie}");

    // Persistent login (remember=true) uses 30-day cookie (Max-Age=2592000) and authenticates /auth/me
    let rem_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/login")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::to_vec(&json!({
                        "username": "admin",
                        "password": "TenChars10",
                        "remember": true
                    }))
                    .unwrap(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(rem_resp.status(), StatusCode::OK);
    let rem_set_cookie = rem_resp
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap()
        .to_owned();
    assert!(
        rem_set_cookie.contains("Max-Age=2592000"),
        "{rem_set_cookie}"
    );
    let rem_cookie = extract_cookie(&rem_resp);

    let me_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/birdesk/v1/auth/me")
                .header("cookie", &rem_cookie)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(me_resp.status(), StatusCode::OK);
}
