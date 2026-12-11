//! Autonomous operator authentication, user CRUD, local tickets, and audit queries.

use crate::crypto::{
    constant_eq, hash_password_async, keyed_digest, random_token, verify_password_async,
};
use crate::mfa::verify_totp_or_recovery;
use crate::store_db::{
    audit_event, bad, capabilities_json, check_limit, cookie_value, denied,
    issue_session_for_credentials_with_ttl, issue_session_with_ttl, now_rfc3339, now_unix,
    same_origin, unauthorized, ApiError, ApiResult, StoreState, SESSION_TTL_REMEMBER_SECS,
    SESSION_TTL_STANDARD_SECS,
};
use axum::extract::{Extension, Path, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{QueryBuilder, Row, Sqlite};
use std::sync::Arc;

pub const SESSION_COOKIE_NAME: &str = "birdesk_session";

/// Authenticated local technician/admin profile.
#[derive(Clone, Debug)]
pub struct StoreUser {
    pub id: String,
    pub name: String,
    pub email: String,
    pub is_admin: bool,
}

impl StoreUser {
    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "guid": self.id,
            "name": self.name,
            "email": self.email,
            "is_admin": self.is_admin,
            "role": if self.is_admin { "admin" } else { "technician" }
        })
    }
}

/// Authenticated browser/API session attached by middleware or handler.
#[derive(Clone, Debug)]
pub struct StoreSession {
    pub session_hash: String,
    pub csrf: String,
    pub user: StoreUser,
    pub mfa_enrollment_required: bool,
}

fn validate_username(raw: &str) -> ApiResult<&str> {
    let trimmed = raw.trim();
    if trimmed.len() < 3
        || trimmed.len() > 100
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    {
        return Err(bad("invalid_name"));
    }
    Ok(trimmed)
}

fn validate_password(raw: &str) -> ApiResult<&str> {
    if raw.chars().count() < 10 || raw.len() > 72 {
        return Err(bad("password_length_10_72"));
    }
    Ok(raw)
}

fn session_cookie_header(
    raw_id: &str,
    secure: bool,
    clear: bool,
    max_age_secs: i64,
) -> HeaderValue {
    let max_age = if clear {
        0
    } else {
        max_age_secs.clamp(1, SESSION_TTL_REMEMBER_SECS)
    };
    let val = if clear { "" } else { raw_id };
    let secure_attr = if secure { "; Secure" } else { "" };
    HeaderValue::from_str(&format!(
        "{SESSION_COOKIE_NAME}={val}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{secure_attr}"
    ))
    .unwrap()
}

/// Validate session cookie and enforce same-origin + `X-CSRF-Token` for mutating methods.
pub async fn authenticate(
    state: &StoreState,
    headers: &HeaderMap,
    method: &str,
) -> ApiResult<StoreSession> {
    let cfg = state.config.read().await.clone();
    let Some(raw_cookie) = cookie_value(headers, SESSION_COOKIE_NAME) else {
        return Err(unauthorized("unauthorized"));
    };
    let sess_hash = keyed_digest(&cfg.secret_key, raw_cookie);
    let ts = now_unix();
    let row = sqlx::query(
        "SELECT s.csrf, s.expires, s.created, u.id, u.name, u.email, u.is_admin, u.status,
                COALESCE((SELECT enabled FROM mfa WHERE user_id=u.id),0) mfa_enabled
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ?",
    )
    .bind(&sess_hash)
    .fetch_optional(&state.auth_db)
    .await?
    .ok_or_else(|| unauthorized("unauthorized"))?;

    if row.get::<i64, _>("expires") <= ts
        || row.get::<i64, _>("created") + SESSION_TTL_REMEMBER_SECS <= ts
        || row.get::<i64, _>("status") != 1
    {
        let _ = sqlx::query("DELETE FROM sessions WHERE id = ?")
            .bind(&sess_hash)
            .execute(&state.auth_db)
            .await;
        return Err(unauthorized("unauthorized"));
    }

    let csrf: String = row.get("csrf");
    if !matches!(method, "GET" | "HEAD" | "OPTIONS") {
        same_origin(&cfg, headers)?;
        let hdr_csrf = headers
            .get("x-csrf-token")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default();
        if !constant_eq(hdr_csrf, &csrf) {
            return Err(ApiError(StatusCode::FORBIDDEN, "csrf_failed"));
        }
    }

    // Sessions have a fixed 12-hour maximum lifetime. Do not write to SQLite on
    // every asset/API read or extend a stolen cookie indefinitely.
    Ok(StoreSession {
        session_hash: sess_hash,
        csrf,
        mfa_enrollment_required: cfg.require_mfa && row.get::<i64, _>("mfa_enabled") != 1,
        user: StoreUser {
            id: row.get("id"),
            name: row.get("name"),
            email: row.get("email"),
            is_admin: row.get::<i64, _>("is_admin") == 1,
        },
    })
}

/// `GET /birdesk/v1/auth/me` — returns active session or `setup_required` when uninitialized.
pub async fn auth_me(State(state): State<Arc<StoreState>>, headers: HeaderMap) -> Response {
    let cfg = state.config.read().await.clone();
    let user_count: i64 = match sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&state.auth_db)
        .await
    {
        Ok(c) => c,
        Err(_) => {
            return ApiError(StatusCode::INTERNAL_SERVER_ERROR, "database_error").into_response()
        }
    };
    if user_count == 0 {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "error": "setup_required",
                "setup_required": true,
                "capabilities": capabilities_json(&cfg, false, true)
            })),
        )
            .into_response();
    }
    match authenticate(&state, &headers, "GET").await {
        Ok(sess) => {
            let mut resp = Json(json!({
                "authenticated": true,
                "mfa_enrollment_required": sess.mfa_enrollment_required,
                "user": sess.user.to_json(),
                "csrf_token": sess.csrf,
                "capabilities": session_capabilities(&cfg, sess.user.is_admin, sess.mfa_enrollment_required)
            }))
            .into_response();
            if let Ok(hv) = HeaderValue::from_str(&sess.csrf) {
                resp.headers_mut().insert("X-CSRF-Token", hv);
            }
            resp
        }
        Err(err) => err.into_response(),
    }
}

/// `POST /birdesk/v1/auth/setup` — creates initial shop admin only when zero users exist.
pub async fn auth_setup(
    State(state): State<Arc<StoreState>>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    let cfg = state.config.read().await.clone();
    same_origin(&cfg, &headers)?;
    check_limit(&state.auth_db, "store-setup", 10, 300).await?;

    let username = validate_username(body["username"].as_str().unwrap_or_default())?.to_owned();
    let password = validate_password(body["password"].as_str().unwrap_or_default())?;
    let email = body["email"].as_str().unwrap_or_default().trim().to_owned();

    let id = uuid::Uuid::new_v4().to_string();
    let stamp = now_rfc3339();
    let pw_hash = hash_password_async(password).await?;
    let mut tx = state.auth_db.begin().await?;
    let created=sqlx::query(
        "INSERT INTO users(id, name, email, is_admin, status, password_hash, created_at, updated_at)
         SELECT ?, ?, ?, 1, 1, ?, ?, ? WHERE NOT EXISTS(SELECT 1 FROM users)",
    )
    .bind(&id)
    .bind(&username)
    .bind(&email)
    .bind(&pw_hash)
    .bind(&stamp)
    .bind(&stamp)
    .execute(&mut *tx)
    .await?.rows_affected();
    if created != 1 {
        return Err(ApiError(StatusCode::CONFLICT, "setup_already_completed"));
    }
    tx.commit().await?;

    let _ = audit_event(&state.auth_db, &id, "store.setup_completed", &username).await;
    let remember = body["remember"].as_bool().unwrap_or(true);
    let session_ttl = if remember {
        SESSION_TTL_REMEMBER_SECS
    } else {
        SESSION_TTL_STANDARD_SECS
    };
    let (raw_sid, csrf) =
        issue_session_with_ttl(&state.auth_db, &cfg.secret_key, &id, session_ttl).await?;
    let user = StoreUser {
        id,
        name: username,
        email,
        is_admin: true,
    };

    let mut resp = Json(json!({
        "authenticated": true,
        "mfa_enrollment_required": cfg.require_mfa,
        "user": user.to_json(),
        "csrf_token": csrf,
        "capabilities": session_capabilities(&cfg, true, cfg.require_mfa)
    }))
    .into_response();
    resp.headers_mut().insert(
        header::SET_COOKIE,
        session_cookie_header(&raw_sid, cfg.cookie_secure, false, session_ttl),
    );
    Ok(resp)
}

/// `POST /birdesk/v1/auth/login` — verifies local Argon2id credentials and optional TOTP challenge.
pub async fn auth_login(
    State(state): State<Arc<StoreState>>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    let cfg = state.config.read().await.clone();
    same_origin(&cfg, &headers)?;
    let remember = body["remember"].as_bool().unwrap_or(false);
    let session_ttl = if remember {
        SESSION_TTL_REMEMBER_SECS
    } else {
        SESSION_TTL_STANDARD_SECS
    };

    if let Some(challenge_token) = body["challenge"].as_str().filter(|s| !s.is_empty()) {
        if challenge_token.len() != 64 {
            return Err(unauthorized("invalid_or_expired_code"));
        }
        check_limit(&state.auth_db, "login:mfa:global", 120, 300).await?;
        let chal_hash = keyed_digest(&cfg.secret_key, challenge_token);
        let ts = now_unix();
        let row = sqlx::query(
            "SELECT c.user_id, c.expires, u.name, u.email, u.is_admin, u.status, u.password_hash
             FROM challenges c JOIN users u ON u.id = c.user_id
             WHERE c.id = ?",
        )
        .bind(&chal_hash)
        .fetch_optional(&state.auth_db)
        .await?
        .ok_or_else(|| unauthorized("invalid_or_expired_code"))?;

        if row.get::<i64, _>("expires") <= ts || row.get::<i64, _>("status") != 1 {
            return Err(unauthorized("invalid_or_expired_code"));
        }
        let user_id: String = row.get("user_id");
        check_limit(&state.auth_db, &format!("login:mfa:{user_id}"), 12, 300).await?;
        let code = body["code"].as_str().unwrap_or_default();
        if !verify_totp_or_recovery(&state, &user_id, code, false).await? {
            return Err(unauthorized("invalid_or_expired_code"));
        }
        if sqlx::query("DELETE FROM challenges WHERE id = ? AND expires>?")
            .bind(&chal_hash)
            .bind(ts)
            .execute(&state.auth_db)
            .await?
            .rows_affected()
            != 1
        {
            return Err(unauthorized("invalid_or_expired_code"));
        }

        let verified_hash: String = row.get("password_hash");
        let (raw_sid, csrf) = issue_session_for_credentials_with_ttl(
            &state.auth_db,
            &cfg.secret_key,
            &user_id,
            Some(&verified_hash),
            session_ttl,
        )
        .await?
        .ok_or_else(|| unauthorized("invalid_credentials"))?;
        let is_admin = row.get::<i64, _>("is_admin") == 1;
        let user = StoreUser {
            id: user_id.clone(),
            name: row.get("name"),
            email: row.get("email"),
            is_admin,
        };
        let _ = audit_event(&state.auth_db, &user_id, "auth.login_mfa", &user.name).await;
        return Ok(build_login_response(
            &cfg,
            &user,
            &raw_sid,
            &csrf,
            false,
            session_ttl,
        ));
    }

    let username = body["username"].as_str().unwrap_or_default().trim();
    let password = body["password"].as_str().unwrap_or_default();
    if username.is_empty() || username.len() > 100 || password.is_empty() || password.len() > 128 {
        return Err(unauthorized("invalid_credentials"));
    }
    check_limit(&state.auth_db, "login:store:global", 120, 300).await?;
    check_limit(
        &state.auth_db,
        &format!("login:{}", username.to_ascii_lowercase()),
        15,
        300,
    )
    .await?;

    let row = sqlx::query(
        "SELECT id, name, email, is_admin, status, password_hash FROM users WHERE name = ?",
    )
    .bind(username)
    .fetch_optional(&state.auth_db)
    .await?;

    let Some(r) = row else {
        // Perform constant work parity even on unknown user.
        let _ = hash_password_async("dummy-timing-balance-password").await;
        return Err(unauthorized("invalid_credentials"));
    };

    let stored_hash: String = r.get("password_hash");
    if !verify_password_async(&stored_hash, password).await? || r.get::<i64, _>("status") != 1 {
        return Err(unauthorized("invalid_credentials"));
    }

    let user_id: String = r.get("id");
    let mfa_enabled: Option<i64> = sqlx::query_scalar("SELECT enabled FROM mfa WHERE user_id = ?")
        .bind(&user_id)
        .fetch_optional(&state.auth_db)
        .await?;

    if mfa_enabled == Some(1) {
        let raw_challenge = random_token();
        let chal_hash = keyed_digest(&cfg.secret_key, &raw_challenge);
        sqlx::query("DELETE FROM challenges WHERE expires<=?")
            .bind(now_unix())
            .execute(&state.auth_db)
            .await?;
        let issued=sqlx::query("INSERT INTO challenges(id,user_id,expires) SELECT ?,id,? FROM users WHERE id=? AND status=1 AND password_hash=?")
            .bind(&chal_hash).bind(now_unix()+300).bind(&user_id).bind(&stored_hash)
            .execute(&state.auth_db).await?.rows_affected();
        if issued != 1 {
            return Err(unauthorized("invalid_credentials"));
        }
        return Ok(Json(json!({
            "mfa_required": true,
            "challenge": raw_challenge,
            "methods": ["totp", "recovery"]
        }))
        .into_response());
    }

    let is_admin = r.get::<i64, _>("is_admin") == 1;
    let user = StoreUser {
        id: user_id.clone(),
        name: r.get("name"),
        email: r.get("email"),
        is_admin,
    };
    let (raw_sid, csrf) = issue_session_for_credentials_with_ttl(
        &state.auth_db,
        &cfg.secret_key,
        &user_id,
        Some(&stored_hash),
        session_ttl,
    )
    .await?
    .ok_or_else(|| unauthorized("invalid_credentials"))?;
    let _ = audit_event(&state.auth_db, &user_id, "auth.login", &user.name).await;
    Ok(build_login_response(
        &cfg,
        &user,
        &raw_sid,
        &csrf,
        cfg.require_mfa,
        session_ttl,
    ))
}

fn build_login_response(
    cfg: &crate::config::StoreConfig,
    user: &StoreUser,
    raw_sid: &str,
    csrf: &str,
    mfa_enrollment_required: bool,
    session_ttl: i64,
) -> Response {
    let mut resp = Json(json!({
        "authenticated": true,
        "mfa_enrollment_required": mfa_enrollment_required,
        "user": user.to_json(),
        "csrf_token": csrf,
        "capabilities": session_capabilities(cfg, user.is_admin, mfa_enrollment_required)
    }))
    .into_response();
    resp.headers_mut().insert(
        header::SET_COOKIE,
        session_cookie_header(raw_sid, cfg.cookie_secure, false, session_ttl),
    );
    resp
}

fn session_capabilities(cfg: &crate::config::StoreConfig, admin: bool, enrollment: bool) -> Value {
    let mut result = capabilities_json(cfg, admin, false);
    result["mfa_enrollment_required"] = json!(enrollment);
    result
}

/// Enforce mandatory MFA without locking new operators out of the enrollment flow.
pub fn require_business_access(sess: &StoreSession) -> ApiResult<()> {
    if sess.mfa_enrollment_required {
        return Err(ApiError(StatusCode::FORBIDDEN, "mfa_enrollment_required"));
    }
    Ok(())
}

/// `POST /birdesk/v1/auth/password` — authenticated self-service password rotation.
pub async fn change_password(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    check_limit(
        &state.auth_db,
        &format!("password-change:{}", sess.user.id),
        5,
        300,
    )
    .await?;
    let current = body["current_password"].as_str().unwrap_or_default();
    let new = validate_password(body["new_password"].as_str().unwrap_or_default())?;
    if current.is_empty() || current.len() > 128 || constant_eq(current, new) {
        return Err(bad("invalid_password_change"));
    }
    let stored: String =
        sqlx::query_scalar("SELECT password_hash FROM users WHERE id=? AND status=1")
            .bind(&sess.user.id)
            .fetch_one(&state.auth_db)
            .await?;
    if !verify_password_async(&stored, current).await? {
        return Err(unauthorized("invalid_credentials"));
    }
    let next_hash = hash_password_async(new).await?;
    let mut tx = state.auth_db.begin().await?;
    let changed =
        sqlx::query("UPDATE users SET password_hash=?,updated_at=? WHERE id=? AND password_hash=?")
            .bind(next_hash)
            .bind(now_rfc3339())
            .bind(&sess.user.id)
            .bind(stored)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    if changed != 1 {
        return Err(ApiError(StatusCode::CONFLICT, "password_changed"));
    }
    for query in [
        "DELETE FROM sessions WHERE user_id=?",
        "DELETE FROM challenges WHERE user_id=?",
    ] {
        sqlx::query(query)
            .bind(&sess.user.id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    let _ = audit_event(
        &state.auth_db,
        &sess.user.id,
        "user.password_changed",
        &sess.user.id,
    )
    .await;
    let cfg = state.config.read().await;
    let mut resp = Json(json!({"ok":true,"reauthenticate":true})).into_response();
    resp.headers_mut().insert(
        header::SET_COOKIE,
        session_cookie_header("", cfg.cookie_secure, true, 0),
    );
    Ok(resp)
}

/// `POST /birdesk/v1/auth/logout` — deletes active session and expires cookie.
pub async fn auth_logout(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
) -> ApiResult<Response> {
    let cfg = state.config.read().await.clone();
    sqlx::query("DELETE FROM sessions WHERE id = ?")
        .bind(&sess.session_hash)
        .execute(&state.auth_db)
        .await?;
    let _ = audit_event(
        &state.auth_db,
        &sess.user.id,
        "auth.logout",
        &sess.user.name,
    )
    .await;
    let mut resp = StatusCode::NO_CONTENT.into_response();
    resp.headers_mut().insert(
        header::SET_COOKIE,
        session_cookie_header("", cfg.cookie_secure, true, 0),
    );
    Ok(resp)
}

/// `GET /birdesk/v1/users` — list shop technician accounts (admin only).
pub async fn list_users(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    let rows = sqlx::query(
        "SELECT id, name, email, is_admin, status, created_at FROM users ORDER BY is_admin DESC, name ASC",
    )
    .fetch_all(&state.auth_db)
    .await?;

    let items: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let id: String = r.get("id");
            json!({
                "id": id,
                "guid": id,
                "name": r.get::<String, _>("name"),
                "email": r.get::<String, _>("email"),
                "is_admin": r.get::<i64, _>("is_admin") == 1,
                "status": r.get::<i64, _>("status"),
                "created_at": r.get::<String, _>("created_at")
            })
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

/// `POST /birdesk/v1/users` — create a shop technician or admin user.
pub async fn create_user(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    let name = validate_username(body["name"].as_str().unwrap_or_default())?.to_owned();
    let password = validate_password(body["password"].as_str().unwrap_or_default())?;
    let email = body["email"].as_str().unwrap_or_default().trim().to_owned();
    let is_admin = body["is_admin"].as_bool().unwrap_or(false);

    let exists: Option<String> = sqlx::query_scalar("SELECT id FROM users WHERE name = ?")
        .bind(&name)
        .fetch_optional(&state.auth_db)
        .await?;
    if exists.is_some() {
        return Err(ApiError(StatusCode::CONFLICT, "user_already_exists"));
    }

    let id = uuid::Uuid::new_v4().to_string();
    let stamp = now_rfc3339();
    let pw_hash = hash_password_async(password).await?;
    sqlx::query(
        "INSERT INTO users(id, name, email, is_admin, status, password_hash, created_at, updated_at)
         VALUES(?, ?, ?, ?, 1, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&name)
    .bind(&email)
    .bind(if is_admin { 1 } else { 0 })
    .bind(&pw_hash)
    .bind(&stamp)
    .bind(&stamp)
    .execute(&state.auth_db)
    .await?;

    let _ = audit_event(&state.auth_db, &sess.user.id, "user.created", &name).await;
    Ok(Json(json!({
        "id": id,
        "guid": id,
        "name": name,
        "email": email,
        "is_admin": is_admin,
        "status": 1
    })))
}

/// `PATCH /birdesk/v1/users/{id}` — update role or enabled status.
pub async fn update_user(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    if id == sess.user.id && (body["status"] == 0 || body["is_admin"] == false) {
        return Err(bad("cannot_disable_own_admin"));
    }
    let mut tx = state.auth_db.begin().await?;
    sqlx::query("UPDATE users SET updated_at=updated_at WHERE id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    let existing = sqlx::query("SELECT email, is_admin, status FROM users WHERE id = ?")
        .bind(&id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;

    let email = body["email"]
        .as_str()
        .map(|s| s.trim().to_owned())
        .unwrap_or_else(|| existing.get("email"));
    let is_admin = body["is_admin"]
        .as_bool()
        .map(|b| if b { 1 } else { 0 })
        .unwrap_or_else(|| existing.get("is_admin"));
    let status = body["status"]
        .as_i64()
        .map(|n| if n == 0 { 0 } else { 1 })
        .unwrap_or_else(|| existing.get("status"));

    if existing.get::<i64, _>("is_admin") == 1
        && existing.get::<i64, _>("status") == 1
        && (is_admin != 1 || status != 1)
    {
        let count: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE is_admin=1 AND status=1")
                .fetch_one(&mut *tx)
                .await?;
        if count <= 1 {
            return Err(bad("cannot_disable_last_admin"));
        }
    }
    sqlx::query(
        "UPDATE users SET email = ?, is_admin = ?, status = ?, updated_at = ? WHERE id = ?",
    )
    .bind(&email)
    .bind(is_admin)
    .bind(status)
    .bind(now_rfc3339())
    .bind(&id)
    .execute(&mut *tx)
    .await?;

    if status == 0 {
        sqlx::query("DELETE FROM sessions WHERE user_id = ?")
            .bind(&id)
            .execute(&mut *tx)
            .await?;
    }
    if status == 0 {
        sqlx::query("DELETE FROM challenges WHERE user_id=?")
            .bind(&id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    let _ = audit_event(&state.auth_db, &sess.user.id, "user.updated", &id).await;
    Ok(Json(json!({ "ok": true })))
}

/// `POST /birdesk/v1/users/{id}/password` — reset a technician's password (admin only).
pub async fn reset_password(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(ApiError(StatusCode::FORBIDDEN, "administrator_required"));
    }
    let password = validate_password(body["password"].as_str().unwrap_or_default())?;
    let pw_hash = hash_password_async(password).await?;
    let mut tx = state.auth_db.begin().await?;
    let n = sqlx::query("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?")
        .bind(&pw_hash)
        .bind(now_rfc3339())
        .bind(&id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if n != 1 {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    sqlx::query("DELETE FROM sessions WHERE user_id = ? AND id != ?")
        .bind(&id)
        .bind(&sess.session_hash)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM challenges WHERE user_id=?")
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let _ = audit_event(&state.auth_db, &sess.user.id, "user.password_reset", &id).await;
    Ok(Json(json!({ "ok": true })))
}

/// `GET /birdesk/v1/audit-events` — recent security/store events (admin only).
pub async fn audit_events(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(denied());
    }
    let rows = sqlx::query(
        "SELECT id, created, actor, action, target FROM audit ORDER BY id DESC LIMIT 200",
    )
    .fetch_all(&state.auth_db)
    .await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<i64, _>("id"),
                "created": r.get::<String, _>("created"),
                "actor": r.get::<String, _>("actor"),
                "action": r.get::<String, _>("action"),
                "target": r.get::<String, _>("target")
            })
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

/// `GET /birdesk/v1/releases/all` — empty list in autonomous shop store (VPS no longer distributes logins).
pub async fn releases_all(Extension(_sess): Extension<StoreSession>) -> Json<Value> {
    Json(json!({ "items": [] }))
}

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct TicketQuery {
    limit: Option<i64>,
    offset: i64,
    q: String,
    status: String,
}

fn ticket_filters(query: &mut QueryBuilder<Sqlite>, args: &TicketQuery, open_only: bool) {
    query.push(" WHERE 1=1");
    if !args.q.trim().is_empty() {
        let escaped = args
            .q
            .trim()
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        let search = format!("%{escaped}%");
        query.push(" AND (");
        for (index, field) in [
            "customer_name",
            "email",
            "phone",
            "device_id",
            "subject",
            "description",
            "CAST(number AS TEXT)",
        ]
        .iter()
        .enumerate()
        {
            if index > 0 {
                query.push(" OR ");
            }
            query
                .push(*field)
                .push(" LIKE ")
                .push_bind(search.clone())
                .push(" ESCAPE '\\'");
        }
        query.push(")");
    }
    if open_only || args.status == "open" {
        query.push(" AND status NOT IN ('resolved','closed')");
    } else if args.status == "closed" {
        query.push(" AND status IN ('resolved','closed')");
    } else if !args.status.is_empty() && args.status != "all" {
        query.push(" AND status=").push_bind(args.status.clone());
    }
}

/// Search/paginate on the server. Lists include comment counts, details fetch comments once.
pub async fn list_tickets(
    State(state): State<Arc<StoreState>>,
    Extension(_sess): Extension<StoreSession>,
    Query(args): Query<TicketQuery>,
) -> ApiResult<Json<Value>> {
    if args.q.len() > 256
        || !matches!(
            args.status.as_str(),
            "" | "all"
                | "open"
                | "closed"
                | "new"
                | "in_progress"
                | "waiting_customer"
                | "resolved"
        )
    {
        return Err(bad("invalid_ticket_filter"));
    }
    let limit = args.limit.unwrap_or(50).clamp(1, 100);
    let offset = args.offset.max(0);
    let mut count = QueryBuilder::<Sqlite>::new("SELECT COUNT(*) FROM support_requests");
    ticket_filters(&mut count, &args, false);
    let total: i64 = count.build_query_scalar().fetch_one(&state.auth_db).await?;
    let mut count = QueryBuilder::<Sqlite>::new("SELECT COUNT(*) FROM support_requests");
    ticket_filters(&mut count, &args, true);
    let open_count: i64 = count.build_query_scalar().fetch_one(&state.auth_db).await?;
    let mut query=QueryBuilder::<Sqlite>::new(
        "SELECT r.*,(SELECT COUNT(*) FROM support_comments c WHERE c.ticket_id=r.id) comment_count FROM support_requests r"
    );
    ticket_filters(&mut query, &args, false);
    query
        .push(" ORDER BY number DESC,id DESC LIMIT ")
        .push_bind(limit)
        .push(" OFFSET ")
        .push_bind(offset);
    let rows = query.build().fetch_all(&state.auth_db).await?;
    let items: Vec<Value> = rows.iter().map(ticket_summary).collect();
    Ok(Json(
        json!({"items":items,"total":total,"limit":limit,"offset":offset,
        "has_more":offset.saturating_add(items.len() as i64)<total,"open_count":open_count}),
    ))
}

/// `GET /birdesk/v1/tickets/{id}` — ticket details with internal and public comments.
pub async fn get_ticket(
    State(state): State<Arc<StoreState>>,
    Extension(_sess): Extension<StoreSession>,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let row = sqlx::query("SELECT * FROM support_requests WHERE id = ?")
        .bind(&id)
        .fetch_optional(&state.auth_db)
        .await?
        .ok_or(ApiError(StatusCode::NOT_FOUND, "not_found"))?;
    Ok(Json(ticket_json(&state, row).await?))
}

/// `PATCH /birdesk/v1/tickets/{id}` — update local support ticket workflow status.
pub async fn update_ticket(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let status = body["status"].as_str().map(str::trim).unwrap_or_default();
    if !matches!(
        status,
        "new" | "in_progress" | "waiting_customer" | "resolved" | "closed"
    ) {
        return Err(bad("invalid_status"));
    }
    let n = sqlx::query("UPDATE support_requests SET status = ?, updated_at = ? WHERE id = ?")
        .bind(status)
        .bind(now_rfc3339())
        .bind(&id)
        .execute(&state.auth_db)
        .await?
        .rows_affected();
    if n != 1 {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    let _ = audit_event(&state.auth_db, &sess.user.id, "support.updated", &id).await;
    Ok(Json(json!({ "ok": true })))
}

/// `POST /birdesk/v1/tickets/{id}/comments` — add comment to local support ticket.
pub async fn comment_ticket(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let text = body["body"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 12000 && !s.contains('\0'))
        .ok_or_else(|| bad("invalid_field"))?;
    let internal = body["internal"].as_bool().unwrap_or(false);
    let cid = uuid::Uuid::new_v4().to_string();
    let stamp = now_rfc3339();
    let mut tx = state.auth_db.begin().await?;
    let exists: Option<String> = sqlx::query_scalar("SELECT id FROM support_requests WHERE id = ?")
        .bind(&id)
        .fetch_optional(&mut *tx)
        .await?;
    if exists.is_none() {
        return Err(ApiError(StatusCode::NOT_FOUND, "not_found"));
    }
    sqlx::query(
        "INSERT INTO support_comments(id, ticket_id, author, body, created_at, internal)
         VALUES(?, ?, ?, ?, ?, ?)",
    )
    .bind(&cid)
    .bind(&id)
    .bind(&sess.user.name)
    .bind(text)
    .bind(&stamp)
    .bind(if internal { 1 } else { 0 })
    .execute(&mut *tx)
    .await?;
    sqlx::query("UPDATE support_requests SET updated_at = ? WHERE id = ?")
        .bind(&stamp)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({
        "id": cid,
        "body": text,
        "author": sess.user.name,
        "created_at": stamp,
        "internal": internal
    })))
}

async fn ticket_json(state: &StoreState, row: sqlx::sqlite::SqliteRow) -> ApiResult<Value> {
    let id: String = row.get("id");
    let comments = sqlx::query(
        "SELECT id, author, body, created_at, internal
         FROM support_comments
         WHERE ticket_id = ?
         ORDER BY created_at, id",
    )
    .bind(&id)
    .fetch_all(&state.auth_db)
    .await?;

    let comment_values: Vec<Value> = comments
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<String, _>("id"),
                "author": r.get::<String, _>("author"),
                "body": r.get::<String, _>("body"),
                "created_at": r.get::<String, _>("created_at"),
                "internal": r.get::<i64, _>("internal") == 1
            })
        })
        .collect();

    let mut result = ticket_summary(&row);
    result["comments"] = json!(comment_values);
    result["comment_count"] = json!(result["comments"].as_array().map_or(0, Vec::len));
    Ok(result)
}

fn ticket_summary(row: &sqlx::sqlite::SqliteRow) -> Value {
    json!({
        "id": row.get::<String,_>("id"),
        "number": row.get::<i64, _>("number").to_string(),
        "name": row.get::<String, _>("customer_name"),
        "email": row.get::<String, _>("email"),
        "phone": row.get::<String, _>("phone"),
        "device_id": row.get::<String, _>("device_id"),
        "customer_id": row.get::<Option<String>, _>("customer_id"),
        "subject": row.get::<String, _>("subject"),
        "description": row.get::<String, _>("description"),
        "status": row.get::<String, _>("status"),
        "created_at": row.get::<String, _>("created_at"),
        "updated_at": row.get::<String, _>("updated_at"),
        "priority": "normal", "comments":[],
        "comment_count":row.try_get::<i64,_>("comment_count").unwrap_or(0)
    })
}
