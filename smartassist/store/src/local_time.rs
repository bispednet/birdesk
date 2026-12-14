//! Dedicated write-only capability for the standalone Windows installation.
//! No customer data, login cookies or passwords are passed to Technician.
use crate::{
    auth::StoreSession,
    config::StoreMode,
    crypto::keyed_digest,
    store_db::{denied, now_unix, unauthorized, ApiResult, StoreState, SESSION_TTL_REMEMBER_SECS},
};
use axum::{
    extract::{ConnectInfo, Extension, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};
use smartassist_core::{LocalKind, LocalObservation, Principal};
use sqlx::Row;
use std::{net::SocketAddr, sync::Arc, time::Duration};

pub async fn pair(
    State(state): State<Arc<StoreState>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Extension(session): Extension<StoreSession>,
) -> ApiResult<Json<Value>> {
    let cfg = state.config.read().await;
    if cfg.mode != StoreMode::Standalone || !peer.ip().is_loopback() {
        return Err(denied());
    }
    // Stable across webview reloads, strictly separate from the session cookie.
    let token = keyed_digest(
        &cfg.secret_key,
        &format!("local-time-v1:{}", session.session_hash),
    );
    let digest = keyed_digest(&cfg.secret_key, &token);
    let expired = now_unix() - 86400;
    let mut tx = state.auth_db.begin().await?;
    sqlx::query("DELETE FROM local_time_keys WHERE expires<?")
        .bind(expired)
        .execute(&mut *tx)
        .await?;
    let inserted = sqlx::query(
        "INSERT INTO local_time_keys(digest,session_id,user_id,expires)
        SELECT ?,id,user_id,MIN(expires,created+?) FROM sessions WHERE id=?
        ON CONFLICT(session_id) DO UPDATE SET digest=excluded.digest",
    )
    .bind(digest)
    .bind(SESSION_TTL_REMEMBER_SECS)
    .bind(&session.session_hash)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if inserted != 1 {
        return Err(denied());
    }
    tx.commit().await?;
    Ok(Json(json!({"token":token})))
}

pub async fn event(
    State(state): State<Arc<StoreState>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(event): Json<LocalObservation>,
) -> ApiResult<Response> {
    let cfg = state.config.read().await;
    if cfg.mode != StoreMode::Standalone
        || !peer.ip().is_loopback()
        || headers.contains_key(header::ORIGIN)
        || headers.contains_key(header::COOKIE)
    {
        return Err(denied());
    }
    let raw = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .filter(|v| v.len() == 64 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| unauthorized("invalid_time_key"))?;
    let digest = keyed_digest(&cfg.secret_key, raw);
    let row = sqlx::query(
        "SELECT u.id,u.name,k.expires,s.expires AS logged_until,
          COALESCE((SELECT enabled FROM mfa WHERE user_id=u.id),0) AS mfa
         FROM local_time_keys k JOIN users u ON u.id=k.user_id
         LEFT JOIN sessions s ON s.id=k.session_id AND s.user_id=k.user_id
         WHERE k.digest=? AND u.status=1",
    )
    .bind(&digest)
    .fetch_optional(&state.auth_db)
    .await?
    .ok_or_else(|| unauthorized("invalid_time_key"))?;
    let now = now_unix();
    let expires: i64 = row.get("expires");
    let active = row
        .get::<Option<i64>, _>("logged_until")
        .is_some_and(|t| t > now)
        && expires > now
        && (!cfg.require_mfa || row.get::<i64, _>("mfa") == 1);
    // Logout revokes new starts. A previously started connection can still
    // finish under its original operator; it cannot switch to another pairing.
    if (!active && event.kind == LocalKind::Start) || expires + 86400 <= now {
        return Err(unauthorized("expired_time_key"));
    }
    let operator = Principal {
        id: row.get("id"),
        name: row.get("name"),
        is_admin: false,
    };
    let connection = keyed_digest(
        &cfg.secret_key,
        &format!("local-connection:{digest}:{}", event.session_id),
    );
    drop(cfg);
    let smart = state.smart.read().await;
    Ok(
        match smart
            .core
            .record_local_time(&operator, &connection, &event)
            .await
        {
            Ok(()) => StatusCode::NO_CONTENT.into_response(),
            Err(e) => e.into_response(),
        },
    )
}

pub async fn expire(state: Arc<StoreState>) {
    let mut interval = tokio::time::interval(Duration::from_secs(15));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        interval.tick().await;
        let _lease = state.maintenance.read().await;
        if state
            .recovery_required
            .load(std::sync::atomic::Ordering::Acquire)
        {
            continue;
        }
        let smart = state.smart.read().await;
        if smart.core.expire_stale_sessions().await.is_err() {
            eprintln!("SmartAssist: session expiry deferred");
        }
    }
}
