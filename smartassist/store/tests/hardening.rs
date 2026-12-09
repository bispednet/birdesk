//! Behavioral regressions for the production audit: no real customer data is used.
use axum::{
    body::Body,
    http::{Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use smartassist_store::{
    build_router, build_state,
    config::{StoreConfig, StoreMode},
    store_db::{self, StoreState},
};
use std::sync::Arc;
use tower::ServiceExt;

const PASSWORD: &str = "FixturePassword2026!";
fn config(path: &std::path::Path, key: u8) -> StoreConfig {
    StoreConfig::for_dir(
        path.into(),
        StoreMode::Standalone,
        "127.0.0.1:8095".into(),
        "http://127.0.0.1:8095".into(),
        [key; 32],
    )
}
async fn request(
    app: &Router,
    method: &str,
    url: &str,
    cookie: &str,
    csrf: &str,
    body: Value,
) -> (StatusCode, Value, String) {
    let mut req = Request::builder()
        .method(method)
        .uri(url)
        .header("content-type", "application/json");
    if !cookie.is_empty() {
        req = req.header("cookie", cookie);
    }
    if !csrf.is_empty() {
        req = req.header("x-csrf-token", csrf);
    }
    let resp = app
        .clone()
        .oneshot(req.body(Body::from(body.to_string())).unwrap())
        .await
        .unwrap();
    let status = resp.status();
    let cookie = resp
        .headers()
        .get("set-cookie")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default()
        .to_owned();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, value, cookie)
}
async fn setup(app: &Router) -> (String, String) {
    let (status, value, cookie) = request(
        app,
        "POST",
        "/birdesk/v1/auth/setup",
        "",
        "",
        json!({"username":"admin_fixture","password":PASSWORD}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{value}");
    (cookie, value["csrf_token"].as_str().unwrap().into())
}
async fn repair(state: &StoreState, label: &str) -> String {
    let active = state.smart.read().await;
    active
        .core
        .create_repair(
            &smartassist_core::Principal {
                id: "fixture-actor".into(),
                name: "Fixture".into(),
                is_admin: true,
            },
            smartassist_core::Repair {
                customer_name: label.into(),
                mobile: "3330000000".into(),
                model: "Synthetic PC".into(),
                defect: "Fixture defect".into(),
                pin: "SYNTHETIC-PIN".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap()
        .id
}

#[tokio::test]
async fn concurrent_rate_limiter_never_overspends_its_budget() {
    let dir = tempfile::tempdir().unwrap();
    let pool = store_db::open_auth_db(&dir.path().join("auth.sqlite3"))
        .await
        .unwrap();
    let mut jobs = tokio::task::JoinSet::new();
    for _ in 0..40 {
        let pool = pool.clone();
        jobs.spawn(async move { store_db::check_limit(&pool, "concurrent-fixture", 5, 60).await });
    }
    let mut allowed = 0;
    while let Some(result) = jobs.join_next().await {
        match result.unwrap() {
            Ok(()) => allowed += 1,
            Err(error) => assert_eq!(error.0, StatusCode::TOO_MANY_REQUESTS),
        }
    }
    assert_eq!(allowed, 5);
    let count: i64 =
        sqlx::query_scalar("SELECT count FROM attempts WHERE key='concurrent-fixture'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(count, 5);
}

fn totp(secret: &str, step: i64) -> String {
    use hmac::{Hmac, Mac};
    let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let (mut bits, mut acc) = (0u32, 0u32);
    let mut key = Vec::new();
    for byte in secret.bytes() {
        acc = (acc << 5) | alphabet.iter().position(|v| *v == byte).unwrap() as u32;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            key.push((acc >> bits) as u8);
        }
    }
    let mut mac = <Hmac<sha1::Sha1> as Mac>::new_from_slice(&key).unwrap();
    mac.update(&(step as u64).to_be_bytes());
    let hash = mac.finalize().into_bytes();
    let i = (hash[19] & 15) as usize;
    let number = u32::from_be_bytes(hash[i..i + 4].try_into().unwrap()) & 0x7fff_ffff;
    format!("{:06}", number % 1_000_000)
}

#[tokio::test]
async fn required_mfa_allows_enrollment_but_blocks_customer_data_until_verified() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path(), 41);
    cfg.require_mfa = true;
    let state = build_state(cfg).await.unwrap();
    let app = build_router(state.clone());
    let (cookie, csrf) = setup(&app).await;
    let (status, me, _) =
        request(&app, "GET", "/birdesk/v1/auth/me", &cookie, "", Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["mfa_enrollment_required"], true);
    for url in [
        "/smartassist/api/stats",
        "/birdesk/v2/reports",
        "/birdesk/v1/users",
    ] {
        let (status, error, _) = request(&app, "GET", url, &cookie, "", Value::Null).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(error["error"], "mfa_enrollment_required");
    }
    let (status, enroll, _) = request(
        &app,
        "POST",
        "/birdesk/v1/mfa/enroll/start",
        &cookie,
        &csrf,
        json!({}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{enroll}");
    let secret = enroll["secret"].as_str().unwrap();
    let step = store_db::now_unix() / 30;
    let (status, confirmed, _) = request(
        &app,
        "POST",
        "/birdesk/v1/mfa/enroll/confirm",
        &cookie,
        &csrf,
        json!({"code":totp(secret,step)}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{confirmed}");
    assert_eq!(confirmed["recovery_codes"].as_array().unwrap().len(), 8);
    let (status, _, _) = request(
        &app,
        "GET",
        "/smartassist/api/stats",
        &cookie,
        "",
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (_, challenge, _) = request(
        &app,
        "POST",
        "/birdesk/v1/auth/login",
        "",
        "",
        json!({"username":"admin_fixture","password":PASSWORD}),
    )
    .await;
    assert_eq!(challenge["mfa_required"], true);
    let (status, login, new_cookie) = request(
        &app,
        "POST",
        "/birdesk/v1/auth/login",
        "",
        "",
        json!({"challenge":challenge["challenge"],"code":confirmed["recovery_codes"][0]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{login}");
    assert_eq!(login["mfa_enrollment_required"], false);
    let (status, _, _) = request(
        &app,
        "GET",
        "/smartassist/api/stats",
        &new_cookie,
        "",
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, value, _) = request(
        &app,
        "POST",
        "/birdesk/v1/mfa/disable",
        &new_cookie,
        login["csrf_token"].as_str().unwrap(),
        json!({"code":totp(secret,step+1)}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(value["error"], "mfa_required_by_policy");
    let (status, rotated, _) = request(
        &app,
        "POST",
        "/birdesk/v1/mfa/recovery/regenerate",
        &new_cookie,
        login["csrf_token"].as_str().unwrap(),
        json!({"code":confirmed["recovery_codes"][1]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{rotated}");
    assert_eq!(rotated["recovery_codes"].as_array().unwrap().len(), 8);
    assert_ne!(rotated["recovery_codes"], confirmed["recovery_codes"]);
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM recovery")
        .fetch_one(&state.auth_db)
        .await
        .unwrap();
    assert_eq!(count, 8);
}

#[tokio::test]
async fn self_password_rotation_checks_current_password_and_revokes_all_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let state = build_state(config(dir.path(), 42)).await.unwrap();
    let app = build_router(state.clone());
    let (cookie, csrf) = setup(&app).await;
    let (_, _, second) = request(
        &app,
        "POST",
        "/birdesk/v1/auth/login",
        "",
        "",
        json!({"username":"admin_fixture","password":PASSWORD}),
    )
    .await;
    let (status, _, _) = request(
        &app,
        "POST",
        "/birdesk/v1/auth/password",
        &cookie,
        &csrf,
        json!({"current_password":"wrong-fixture","new_password":"NewFixturePassword2026!"}),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, value, cleared) = request(
        &app,
        "POST",
        "/birdesk/v1/auth/password",
        &cookie,
        &csrf,
        json!({"current_password":PASSWORD,"new_password":"NewFixturePassword2026!"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{value}");
    assert_eq!(value["reauthenticate"], true);
    assert_eq!(cleared, "birdesk_session=");
    for old in [cookie, second] {
        assert_eq!(
            request(&app, "GET", "/birdesk/v1/auth/me", &old, "", Value::Null)
                .await
                .0,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        request(
            &app,
            "POST",
            "/birdesk/v1/auth/login",
            "",
            "",
            json!({"username":"admin_fixture","password":PASSWORD})
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        request(
            &app,
            "POST",
            "/birdesk/v1/auth/login",
            "",
            "",
            json!({"username":"admin_fixture","password":"NewFixturePassword2026!"})
        )
        .await
        .0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn untrusted_host_and_scheme_downgrade_fail_while_probes_work() {
    let dir = tempfile::tempdir().unwrap();
    let mut cfg = config(dir.path(), 43);
    cfg.public_url = "https://desk.example.test".into();
    cfg.cookie_secure = true;
    cfg.mode = StoreMode::Network;
    cfg.http_bind = "0.0.0.0:8095".into();
    let app = build_router(build_state(cfg).await.unwrap());
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/birdesk/v1/auth/me")
                .header("host", "rebinding.example.test")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::MISDIRECTED_REQUEST);
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/birdesk/v1/auth/setup")
                .header("host", "desk.example.test")
                .header("origin", "http://desk.example.test:443")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({"username":"admin_fixture","password":PASSWORD}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::FORBIDDEN);
    assert_eq!(resp.headers()["cache-control"], "no-store");
    let resp = app
        .oneshot(
            Request::builder()
                .uri("/readyz")
                .header("host", "127.0.0.1:8095")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
}

#[tokio::test]
async fn public_tracking_post_and_all_aliases_share_the_limit() {
    let dir = tempfile::tempdir().unwrap();
    let state = build_state(config(dir.path(), 44)).await.unwrap();
    let app = build_router(state.clone());
    sqlx::query("INSERT INTO attempts(key,count,reset) VALUES('repair-tracking:local',120,?)")
        .bind(store_db::now_unix() + 600)
        .execute(&state.auth_db)
        .await
        .unwrap();
    for (method, url) in [
        ("GET", "/smartassist/api/track?code=fixture"),
        ("POST", "/smartassist/api/track"),
        ("GET", "/birdesk/v1/public/smartassist/track?code=fixture"),
        ("POST", "/birdesk/v1/public/smartassist/track"),
    ] {
        assert_eq!(
            request(
                &app,
                method,
                url,
                "",
                "",
                json!({"code":"fixture","phone":"3330000000"})
            )
            .await
            .0,
            StatusCode::TOO_MANY_REQUESTS,
            "{method} {url}"
        );
    }
}

async fn stores() -> (
    tempfile::TempDir,
    Arc<StoreState>,
    tempfile::TempDir,
    Arc<StoreState>,
    String,
) {
    let source_dir = tempfile::tempdir().unwrap();
    let target_dir = tempfile::tempdir().unwrap();
    let source = build_state(config(source_dir.path(), 45)).await.unwrap();
    let target = build_state(config(target_dir.path(), 46)).await.unwrap();
    store_db::ensure_initial_admin(&source.auth_db, "source_admin", PASSWORD)
        .await
        .unwrap();
    store_db::ensure_initial_admin(&target.auth_db, "target_admin", PASSWORD)
        .await
        .unwrap();
    repair(&source, "Source synthetic customer").await;
    let old_id = repair(&target, "Target original synthetic customer").await;
    (source_dir, source, target_dir, target, old_id)
}

#[tokio::test]
async fn undecryptable_mfa_archive_fails_before_customer_database_changes() {
    let (_srcdir, source, _dstdir, target, old_id) = stores().await;
    sqlx::query(
        "INSERT INTO mfa(user_id,secret,enabled) SELECT id,'not-encrypted',1 FROM users LIMIT 1",
    )
    .execute(&source.auth_db)
    .await
    .unwrap();
    let bytes = smartassist_store::archive::export_bsa_bytes(&source, PASSWORD)
        .await
        .unwrap();
    assert!(smartassist_store::archive::import_bsa_bytes(
        &target, PASSWORD, &bytes, true, "fixture"
    )
    .await
    .is_err());
    let current = target
        .smart
        .read()
        .await
        .core
        .get_repair(&old_id)
        .await
        .unwrap();
    assert_eq!(current.customer_name, "Target original synthetic customer");
    assert_eq!(current.pin, "SYNTHETIC-PIN");
    assert!(!target
        .config
        .read()
        .await
        .data_dir
        .join("archive-import.pending.json")
        .exists());
}

#[tokio::test]
async fn failed_backup_never_closes_or_replaces_the_live_database() {
    let (_srcdir, source, dstdir, target, old_id) = stores().await;
    let bytes = smartassist_store::archive::export_bsa_bytes(&source, PASSWORD)
        .await
        .unwrap();
    std::fs::write(
        dstdir.path().join("backups"),
        b"fixture-blocks-backup-directory",
    )
    .unwrap();
    assert!(smartassist_store::archive::import_bsa_bytes(
        &target, PASSWORD, &bytes, false, "fixture"
    )
    .await
    .is_err());
    assert_eq!(
        target
            .smart
            .read()
            .await
            .core
            .get_repair(&old_id)
            .await
            .unwrap()
            .customer_name,
        "Target original synthetic customer"
    );
    assert!(!target
        .recovery_required
        .load(std::sync::atomic::Ordering::Acquire));
}

#[tokio::test]
async fn restart_recovers_both_databases_from_an_interrupted_import() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path(), 47);
    let state = build_state(cfg.clone()).await.unwrap();
    store_db::ensure_initial_admin(&state.auth_db, "original_admin", PASSWORD)
        .await
        .unwrap();
    let id = repair(&state, "Preserved fixture").await;
    let (_smart_tmp, smart) =
        store_db::vacuum_into_temp(state.smart.read().await.core.pool(), "smart")
            .await
            .unwrap();
    let (_auth_tmp, auth) = store_db::vacuum_into_temp(&state.auth_db, "auth")
        .await
        .unwrap();
    let transaction = uuid::Uuid::new_v4().to_string();
    let backups = dir.path().join("backups");
    std::fs::create_dir_all(&backups).unwrap();
    smartassist_store::config::write_private_file_atomic(
        &backups.join(format!("smartassist-pre-import-{transaction}.sqlite3")),
        &smart,
    )
    .unwrap();
    smartassist_store::config::write_private_file_atomic(
        &backups.join(format!("store-auth-pre-import-{transaction}.sqlite3")),
        &auth,
    )
    .unwrap();
    smartassist_store::config::write_private_file_atomic(
        &dir.path().join("archive-import.pending.json"),
        json!({"version":1,"id":transaction}).to_string().as_bytes(),
    )
    .unwrap();
    state.smart.read().await.core.close().await;
    state.auth_db.close().await;
    drop(state);
    std::fs::write(
        cfg.smartassist_db_path(),
        b"simulated interrupted replacement",
    )
    .unwrap();
    std::fs::write(
        cfg.auth_db_path(),
        b"simulated interrupted auth replacement",
    )
    .unwrap();
    let recovered = build_state(cfg).await.unwrap();
    assert_eq!(
        recovered
            .smart
            .read()
            .await
            .core
            .get_repair(&id)
            .await
            .unwrap()
            .customer_name,
        "Preserved fixture"
    );
    let name: String = sqlx::query_scalar("SELECT name FROM users")
        .fetch_one(&recovered.auth_db)
        .await
        .unwrap();
    assert_eq!(name, "original_admin");
    assert!(!dir.path().join("archive-import.pending.json").exists());
}

#[tokio::test]
async fn support_ticket_pagination_counts_all_matches_and_filters_on_server() {
    let dir = tempfile::tempdir().unwrap();
    let state = build_state(config(dir.path(), 48)).await.unwrap();
    let app = build_router(state.clone());
    let (cookie, _) = setup(&app).await;
    let mut tx = state.auth_db.begin().await.unwrap();
    for n in 1..=120i64 {
        sqlx::query("INSERT INTO support_requests(id,number,created_at,updated_at,customer_name,email,subject,description,status,tracking_hash,tracking_expires) VALUES(?,?,'2026-01-01','2026-01-01','Synthetic Fixture','fixture@invalid.test','Synthetic ticket','Synthetic text',?,'fixture-hash',0)")
            .bind(format!("fixture-{n}")).bind(n).bind(if n<=90 {"new"} else {"closed"}).execute(&mut *tx).await.unwrap();
    }
    tx.commit().await.unwrap();
    let (status, page, _) = request(
        &app,
        "GET",
        "/birdesk/v1/tickets?limit=25&offset=80&status=open&q=Fixture",
        &cookie,
        "",
        Value::Null,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page["total"], 90);
    assert_eq!(page["open_count"], 90);
    assert_eq!(page["items"].as_array().unwrap().len(), 10);
    assert_eq!(page["has_more"], false);
    let (_, literal, _) = request(
        &app,
        "GET",
        "/birdesk/v1/tickets?q=%25&status=all",
        &cookie,
        "",
        Value::Null,
    )
    .await;
    assert_eq!(literal["total"], 0);
}

#[tokio::test]
async fn exclusive_store_lock_prevents_offline_swap_while_service_is_live() {
    let dir = tempfile::tempdir().unwrap();
    let cfg = config(dir.path(), 49);
    let state = build_state(cfg.clone()).await.unwrap();
    assert!(build_state(cfg.clone()).await.is_err());
    state.smart.read().await.core.close().await;
    state.auth_db.close().await;
    drop(state);
    assert!(build_state(cfg).await.is_ok());
}

#[test]
fn initialization_preserves_effective_secrets_mfa_and_refuses_force_key_loss() {
    let dir = tempfile::tempdir().unwrap();
    let binary = env!("CARGO_BIN_EXE_smartassist-store");
    let first = std::process::Command::new(binary)
        .args([
            "init-network",
            dir.path().to_str().unwrap(),
            "--wizard-setup",
        ])
        .env("BIRDESK_SECRET_KEY", hex::encode([61u8; 32]))
        .env("BIRDESK_STORE_MODE", "network")
        .env("BIRDESK_HTTP_BIND", "127.0.0.1:8095")
        .env("BIRDESK_PUBLIC_URL", "https://fixture.invalid.test")
        .env("BIRDESK_COOKIE_SECURE", "true")
        .env("BIRDESK_REQUIRE_MFA", "true")
        .output()
        .unwrap();
    assert!(
        first.status.success(),
        "{}",
        String::from_utf8_lossy(&first.stderr)
    );
    let initial = StoreConfig::load(dir.path()).unwrap();
    assert_eq!(initial.secret_key, [61; 32]);
    assert!(initial.require_mfa);
    assert_eq!(initial.public_url, "https://fixture.invalid.test");
    let before = std::fs::read(dir.path().join("store.env")).unwrap();
    let second = std::process::Command::new(binary)
        .args([
            "init-standalone",
            dir.path().to_str().unwrap(),
            "--wizard-setup",
        ])
        .output()
        .unwrap();
    assert!(
        second.status.success(),
        "{}",
        String::from_utf8_lossy(&second.stderr)
    );
    assert_eq!(std::fs::read(dir.path().join("store.env")).unwrap(), before);
    let force = std::process::Command::new(binary)
        .args([
            "init-standalone",
            dir.path().to_str().unwrap(),
            "--force",
            "--wizard-setup",
        ])
        .output()
        .unwrap();
    assert!(!force.status.success());
    assert_eq!(std::fs::read(dir.path().join("store.env")).unwrap(), before);
    std::fs::remove_file(dir.path().join("store.env")).unwrap();
    let missing = std::process::Command::new(binary)
        .args(["run", dir.path().to_str().unwrap()])
        .output()
        .unwrap();
    assert!(!missing.status.success());
    assert!(!dir.path().join("store.env").exists());
}

#[tokio::test]
async fn credentials_rotated_after_verification_cannot_issue_a_new_session() {
    let dir = tempfile::tempdir().unwrap();
    let state = build_state(config(dir.path(), 50)).await.unwrap();
    store_db::ensure_initial_admin(&state.auth_db, "fixture_admin", PASSWORD)
        .await
        .unwrap();
    let row: (String, String) = sqlx::query_as("SELECT id,password_hash FROM users")
        .fetch_one(&state.auth_db)
        .await
        .unwrap();
    assert!(store_db::issue_session_for_credentials(
        &state.auth_db,
        &[50; 32],
        &row.0,
        Some(&row.1)
    )
    .await
    .unwrap()
    .is_some());
    let mut tx = state.auth_db.begin().await.unwrap();
    sqlx::query("UPDATE users SET password_hash='rotated-fixture-hash' WHERE id=?")
        .bind(&row.0)
        .execute(&mut *tx)
        .await
        .unwrap();
    sqlx::query("DELETE FROM sessions WHERE user_id=?")
        .bind(&row.0)
        .execute(&mut *tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert!(store_db::issue_session_for_credentials(
        &state.auth_db,
        &[50; 32],
        &row.0,
        Some(&row.1)
    )
    .await
    .unwrap()
    .is_none());
    let sessions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions")
        .fetch_one(&state.auth_db)
        .await
        .unwrap();
    assert_eq!(sessions, 0);
}
