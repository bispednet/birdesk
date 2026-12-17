//! Regression tests exercise the HTTP boundary and persisted state, not just source patterns.
use super::*;
use axum::{extract::Query, Extension};
use http_body_util::BodyExt;
use tower::ServiceExt;

pub(crate) async fn fixture() -> (tempfile::TempDir, Arc<Control>) {
    let directory = tempfile::tempdir().unwrap();
    let native = axum::Router::new()
        .route("/api/currentUser", axum::routing::post(|| async {
            Json(json!({"guid":"11111111-1111-4111-8111-111111111111","name":"Fixture","email":"fixture@example.invalid","admin":true,"active":true,"status":1}))
        }))
        .route("/api/login", axum::routing::post(|| async {
            Json(json!({"access_token":"native-fixture-token","type":"access_token"}))
        }))
        .route("/api/logout", axum::routing::post(|| async { Json(json!({"ok":true})) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let native_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        axum::serve(listener, native).await.unwrap();
    });
    let smart = Arc::new(
        SmartAssist::open(directory.path().join("smart.sqlite3"), [7; 32])
            .await
            .unwrap(),
    );
    let config = Config {
        data_dir: directory.path().join("control"),
        public_url: "https://support.example.invalid".into(),
        native_url,
        secret: [7; 32],
        bridge_key: "fixture-bridge-key-is-long-enough-123".into(),
        development: false,
        require_mfa: true,
        session_seconds: 28800,
    };
    let control = Control::open(config, smart).await.unwrap();
    (directory, control)
}

pub(crate) fn technician() -> Session {
    Session {
        user: Identity {
            id: "11111111-1111-4111-8111-111111111111".into(),
            guid: "11111111-1111-4111-8111-111111111111".into(),
            name: "Fixture".into(),
            email: "fixture@example.invalid".into(),
            is_admin: true,
        },
        token: "native-fixture-token".into(),
        csrf: "fixture-csrf".into(),
        cookie_hash: Some(digest("fixture-cookie")),
        native_id: "123456789".into(),
        mfa_enrollment_required: false,
    }
}
#[tokio::test]
async fn anonymous_portal_settings_publish_shop_name_and_only_opted_in_contacts() {
    let (_dir, c) = fixture().await;
    let app = router(c.clone()).layer(middleware::from_fn(security_headers));
    let read = |path| {
        app.clone()
            .oneshot(Request::builder().uri(path).body(Body::empty()).unwrap())
    };
    let initial = response_json(read("/birdesk/v1/public/settings").await.unwrap()).await;
    assert_eq!(initial["company_name"], "Laboratorio");
    sqlx::query(
        "UPDATE shop_config SET name='Laboratorio demo',vat='00000000001',
         phone='private-phone',email='private@example.test',sms_text='private-message'",
    )
    .execute(c.smart.pool())
    .await
    .unwrap();
    for path in ["/birdesk/v1/public/settings", "/birdesk/v1/settings"] {
        let response = read(path).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()["cache-control"], "no-store");
        assert!(response.headers()["content-security-policy"]
            .to_str()
            .unwrap()
            .contains("img-src 'self' data:;"));
        let mut data = response_json(response).await;
        // Avoid printing operator-configured values in failing test diagnostics.
        for (field, key) in [
            ("support_email", "BIRDESK_SUPPORT_EMAIL"),
            ("support_phone", "BIRDESK_SUPPORT_PHONE"),
        ] {
            let actual = data.as_object_mut().unwrap().remove(field).unwrap();
            assert!(actual == std::env::var(key).unwrap_or_default().trim());
        }
        assert_eq!(
            data,
            json!({
                "brand_name":"birdesk",
                "company_name":"Laboratorio demo",
                "native_console_url":"/smartassist/",
                "public_url":"https://support.example.invalid",
            })
        );
    }
}

async fn install_session(c: &Control) {
    let s = technician();
    sqlx::query("INSERT INTO tokens(hash,user_id,native_id,expires,mfa) VALUES(?,?,?,?,0)")
        .bind(digest(&s.token))
        .bind(&s.user.id)
        .bind(&s.native_id)
        .bind(now() + 600)
        .execute(&c.db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO sessions(token_hash,token,user_id,csrf,expires) VALUES(?,?,?,?,?)")
        .bind(digest("fixture-cookie"))
        .bind(c.seal(&s.token))
        .bind(&s.user.id)
        .bind(&s.csrf)
        .bind(now() + 600)
        .execute(&c.db)
        .await
        .unwrap();
}
fn support_body() -> Value {
    json!({"name":"Fixture Customer","email":"fixture@example.invalid","phone":"","device_id":"123456789","subject":"A support request","description":"A sufficiently detailed fixture request.","consent":true,"website":""})
}
fn idempotency_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert(
        "idempotency-key",
        uuid::Uuid::new_v4().to_string().parse().unwrap(),
    );
    headers
}
async fn response_json(response: Response) -> Value {
    serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes()).unwrap()
}

#[test]
fn proxy_cannot_bypass_account_or_release_policy() {
    for path in [
        "/api/user",
        "/api/user/",
        "/api/user/password",
        "/api/enable-users",
        "/api/settings/config/s3",
        "/api/software/download/file",
        "/api/backup",
        "/api/oidc/auth",
        "/api/user%2Fpassword",
        "/api/../login",
        "/api//user",
    ] {
        assert!(!auth::proxy_route_allowed(path), "must deny {path}");
    }
    for path in [
        "/api/currentUser",
        "/api/heartbeat",
        "/api/ab/peers",
        "/api/user/profile",
        "/api/user-list",
    ] {
        assert!(auth::proxy_route_allowed(path), "must preserve {path}");
    }
}
#[test]
fn password_limits_measure_characters_and_utf8_bytes() {
    assert!(auth::validate_new_password(&json!("long-password-123")).is_ok());
    assert_eq!(
        auth::validate_new_password(&json!("short")).unwrap_err().1,
        "password_minimum_14"
    );
    assert!(auth::validate_new_password(&json!("é".repeat(36))).is_ok());
    assert_eq!(
        auth::validate_new_password(&json!("é".repeat(37)))
            .unwrap_err()
            .1,
        "password_maximum_72_bytes"
    );
}

#[tokio::test]
async fn cookies_require_csrf_and_matching_origin_but_bearer_does_not() {
    let (_dir, c) = fixture().await;
    install_session(&c).await;
    let app = router(c.clone());
    for (origin, csrf) in [
        ("https://support.example.invalid", "wrong"),
        ("https://other.invalid", "fixture-csrf"),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/birdesk/v1/auth/logout")
                    .header("cookie", "birdesk_session=fixture-cookie")
                    .header("origin", origin)
                    .header("x-csrf-token", csrf)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/birdesk/v1/auth/me")
                .header("cookie", "birdesk_session=fixture-cookie")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/logout")
                .header("authorization", "Bearer native-fixture-token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM tokens")
            .fetch_one(&c.db)
            .await
            .unwrap(),
        0
    );
}

#[tokio::test]
async fn support_retry_is_idempotent_encrypted_and_conflicting_reuse_is_rejected() {
    let (_dir, c) = fixture().await;
    let headers = idempotency_headers();
    let first = public::request_support(State(c.clone()), headers.clone(), Json(support_body()))
        .await
        .unwrap()
        .0;
    for _ in 0..8 {
        let replay =
            public::request_support(State(c.clone()), headers.clone(), Json(support_body()))
                .await
                .unwrap()
                .0;
        assert_eq!(first, replay);
    }
    let mut other = support_body();
    other["subject"] = json!("A different subject");
    let error = public::request_support(State(c.clone()), headers.clone(), Json(other))
        .await
        .unwrap_err();
    assert_eq!(error.0, StatusCode::CONFLICT);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM support_requests")
            .fetch_one(&c.db)
            .await
            .unwrap(),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM audit WHERE event='support.requested'")
            .fetch_one(&c.db)
            .await
            .unwrap(),
        1
    );
    let saved: String = sqlx::query_scalar("SELECT response FROM support_request_keys")
        .fetch_one(&c.db)
        .await
        .unwrap();
    assert!(!saved.contains(first["tracking_token"].as_str().unwrap()));
    assert_eq!(
        serde_json::from_str::<Value>(&c.unseal(&saved).unwrap()).unwrap(),
        first
    );
}

#[tokio::test]
async fn concurrent_support_retries_create_one_ticket() {
    let (_dir, c) = fixture().await;
    let headers = idempotency_headers();
    let mut tasks = Vec::new();
    for _ in 0..4 {
        let c = c.clone();
        let headers = headers.clone();
        tasks.push(tokio::spawn(async move {
            public::request_support(State(c), headers, Json(support_body()))
                .await
                .unwrap()
                .0
        }));
    }
    let first = tasks.remove(0).await.unwrap();
    for task in tasks {
        assert_eq!(task.await.unwrap(), first);
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM support_requests")
            .fetch_one(&c.db)
            .await
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn url_query_pagination_and_filters_work_through_the_http_router() {
    let (_dir, c) = fixture().await;
    install_session(&c).await;
    sqlx::query("INSERT INTO mfa(user_id,secret,enabled) VALUES(?,?,1)")
        .bind(&technician().user.id)
        .bind(c.seal("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"))
        .execute(&c.db)
        .await
        .unwrap();
    sqlx::query("UPDATE tokens SET mfa=1")
        .execute(&c.db)
        .await
        .unwrap();
    for n in 0..2 {
        let mut body = support_body();
        body["subject"] = json!(format!("Fixture ticket {n}"));
        let _ = public::request_support(State(c.clone()), HeaderMap::new(), Json(body))
            .await
            .unwrap();
    }
    let app = router(c);
    for path in [
        "/birdesk/v1/tickets?limit=1&offset=1&status=open&q=Fixture%20ticket",
        "/birdesk/v1/audit?limit=1&offset=1",
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("authorization", "Bearer native-fixture-token")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK, "{path}");
        let page = response_json(response).await;
        assert_eq!(page["total"], 2, "{path}");
        assert_eq!(page["limit"], 1, "{path}");
        assert_eq!(page["offset"], 1, "{path}");
        assert_eq!(page["has_more"], false, "{path}");
        assert_eq!(page["items"].as_array().unwrap().len(), 1, "{path}");
    }
    for endpoint in ["tickets", "audit"] {
        for query in ["limit=0", "offset=-1", "limit=bad", "limit=1&limit=2"] {
            let path = format!("/birdesk/v1/{endpoint}?{query}");
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri(&path)
                        .header("authorization", "Bearer native-fixture-token")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::BAD_REQUEST, "{path}");
        }
    }
}

#[tokio::test]
async fn ticket_pages_report_true_totals_and_filter_without_loading_all_comments() {
    let (_dir, c) = fixture().await;
    for n in 0..4 {
        let mut v = support_body();
        v["subject"] = json!(format!("Fixture ticket {n}"));
        let item = public::request_support(State(c.clone()), HeaderMap::new(), Json(v))
            .await
            .unwrap()
            .0;
        if n == 0 {
            let _ = public::ticket_update(
                State(c.clone()),
                Extension(technician()),
                axum::extract::Path(item["id"].as_str().unwrap().into()),
                Json(json!({"status":"resolved"})),
            )
            .await
            .unwrap();
        }
    }
    let query: public::TicketQuery =
        serde_json::from_value(json!({"limit":2,"offset":0,"status":"open"})).unwrap();
    let page = public::tickets(State(c.clone()), Extension(technician()), Query(query))
        .await
        .unwrap()
        .0;
    assert_eq!(page["total"], 3);
    assert_eq!(page["open_count"], 3);
    assert_eq!(page["has_more"], true);
    assert_eq!(page["items"].as_array().unwrap().len(), 2);
    assert_eq!(page["items"][0]["comments"], json!([]));
    let query: public::TicketQuery =
        serde_json::from_value(json!({"limit":2,"offset":2,"status":"open"})).unwrap();
    let last = public::tickets(State(c.clone()), Extension(technician()), Query(query))
        .await
        .unwrap()
        .0;
    assert_eq!(last["total"], 3);
    assert_eq!(last["has_more"], false);
    assert_eq!(last["items"].as_array().unwrap().len(), 1);
    let query: public::TicketQuery = serde_json::from_value(json!({"status":"closed"})).unwrap();
    assert_eq!(
        public::tickets(State(c.clone()), Extension(technician()), Query(query))
            .await
            .unwrap()
            .0["total"],
        1
    );
    let query: public::TicketQuery = serde_json::from_value(json!({"q":"%"})).unwrap();
    assert_eq!(
        public::tickets(State(c.clone()), Extension(technician()), Query(query))
            .await
            .unwrap()
            .0["total"],
        0
    );
}

#[tokio::test]
async fn tracking_body_keeps_private_comments_and_contact_details_private() {
    let (_dir, c) = fixture().await;
    let created = public::request_support(State(c.clone()), HeaderMap::new(), Json(support_body()))
        .await
        .unwrap()
        .0;
    let id = created["id"].as_str().unwrap().to_owned();
    let _ = public::ticket_comment(
        State(c.clone()),
        Extension(technician()),
        axum::extract::Path(id),
        Json(json!({"body":"Private staff note","internal":true})),
    )
    .await
    .unwrap();
    let app = router(c).layer(middleware::from_fn(security_headers));
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/track")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({"token":created["tracking_token"]}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["cache-control"], "no-store");
    let data = response_json(response).await;
    assert!(data.get("email").is_none());
    assert!(data.get("phone").is_none());
    assert_eq!(data["comments"], json!([]));
}

#[tokio::test]
async fn cleanup_expires_security_state_without_removing_audit() {
    let (_dir, c) = fixture().await;
    c.limit("fixture:old", 3, 60).await.unwrap();
    sqlx::query("UPDATE rate_limits SET expires=0")
        .execute(&c.db)
        .await
        .unwrap();
    c.audit("fixture", "retained", "record").await.unwrap();
    c.maintenance().await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM rate_limits")
            .fetch_one(&c.db)
            .await
            .unwrap(),
        0
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM audit")
            .fetch_one(&c.db)
            .await
            .unwrap(),
        1
    );
}

#[tokio::test]
async fn user_revocation_removes_pending_challenges_and_all_sessions() {
    let (_dir, c) = fixture().await;
    install_session(&c).await;
    let id = technician().user.id;
    sqlx::query("INSERT INTO challenges(hash,payload,user_id,username,native_id,expires) VALUES('fixture','encrypted',?,'Fixture','',?)")
        .bind(&id).bind(now()+600).execute(&c.db).await.unwrap();
    auth::revoke_user(&c, &id).await.unwrap();
    for table in ["sessions", "tokens", "challenges"] {
        let sql = format!("SELECT count(*) FROM {table}");
        assert_eq!(
            sqlx::query_scalar::<_, i64>(sqlx::AssertSqlSafe(sql))
                .fetch_one(&c.db)
                .await
                .unwrap(),
            0
        );
    }
}

#[tokio::test]
async fn recovery_rotation_invalidates_old_codes_and_new_codes_are_single_use() {
    let (_dir, c) = fixture().await;
    let user = technician().user.id;
    let old = "0123456789abcdef0123";
    sqlx::query("INSERT INTO mfa(user_id,secret,enabled) VALUES(?,?,1)")
        .bind(&user)
        .bind(c.seal("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"))
        .execute(&c.db)
        .await
        .unwrap();
    sqlx::query("INSERT INTO recovery(user_id,hash) VALUES(?,?)")
        .bind(&user)
        .bind(digest(format!("{user}:{old}")))
        .execute(&c.db)
        .await
        .unwrap();
    let result = mfa::regenerate_recovery(
        State(c.clone()),
        Extension(technician()),
        Json(json!({"code":old})),
    )
    .await
    .unwrap()
    .0;
    let codes = result["recovery_codes"].as_array().unwrap();
    assert_eq!(codes.len(), 8);
    assert!(!mfa::verify(&c, &user, old, false).await.unwrap());
    let code = codes[0].as_str().unwrap();
    let (a, b) = tokio::join!(
        mfa::verify(&c, &user, code, false),
        mfa::verify(&c, &user, code, false)
    );
    assert_ne!(
        a.unwrap(),
        b.unwrap(),
        "only one concurrent recovery-code use may succeed"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM recovery")
            .fetch_one(&c.db)
            .await
            .unwrap(),
        7
    );
}

#[tokio::test]
async fn enabling_mfa_denies_old_first_factor_tokens() {
    let (_dir, c) = fixture().await;
    install_session(&c).await;
    sqlx::query("INSERT INTO mfa(user_id,secret,enabled) VALUES(?,?,1)")
        .bind(&technician().user.id)
        .bind(c.seal("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"))
        .execute(&c.db)
        .await
        .unwrap();
    let response = router(c)
        .oneshot(
            Request::builder()
                .uri("/birdesk/v1/auth/me")
                .header("authorization", "Bearer native-fixture-token")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn internal_remote_authorization_requires_bridge_and_mfa() {
    let (_dir, c) = fixture().await;
    install_session(&c).await;
    let mut headers = HeaderMap::new();
    headers.insert(
        "authorization",
        "Bearer native-fixture-token".parse().unwrap(),
    );
    let error = events::authorize(
        State(c.clone()),
        headers.clone(),
        Json(json!({"device_id":"123456789"})),
    )
    .await
    .unwrap_err();
    assert_eq!(error.0, StatusCode::UNAUTHORIZED);
    headers.insert("x-birdesk-bridge-key", c.config.bridge_key.parse().unwrap());
    let error = events::authorize(
        State(c.clone()),
        headers.clone(),
        Json(json!({"device_id":"123456789"})),
    )
    .await
    .unwrap_err();
    assert_eq!(error.1, "mfa_required_for_remote");
    sqlx::query("INSERT INTO mfa(user_id,secret,enabled) VALUES(?,?,1)")
        .bind(&technician().user.id)
        .bind(c.seal("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"))
        .execute(&c.db)
        .await
        .unwrap();
    sqlx::query("UPDATE tokens SET mfa=1")
        .execute(&c.db)
        .await
        .unwrap();
    let granted = events::authorize(
        State(c.clone()),
        headers,
        Json(json!({"device_id":"123456789"})),
    )
    .await
    .unwrap()
    .0;
    assert_eq!(granted["allowed"], true);
    assert_eq!(granted["device_id"], "123456789");
}

#[tokio::test]
async fn mandatory_mfa_allows_enrollment_but_blocks_private_data_and_native_proxy() {
    let (_dir, c) = fixture().await;
    install_session(&c).await;
    let app = router(c);
    for (path, status) in [
        ("/birdesk/v1/auth/me", StatusCode::OK),
        ("/birdesk/v1/mfa/status", StatusCode::OK),
        ("/birdesk/v1/tickets", StatusCode::FORBIDDEN),
        ("/birdesk/v1/users", StatusCode::FORBIDDEN),
        ("/api/ab", StatusCode::FORBIDDEN),
    ] {
        let response = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("authorization", "Bearer native-fixture-token")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), status, "{path}");
        let payload = response_json(response).await;
        if path == "/birdesk/v1/auth/me" {
            assert_eq!(payload["mfa_enrollment_required"], true);
        }
    }
}
