//! Encrypted `.bsa` archive export/import (with AES-256-GCM PIN re-keying) and Store mode control.

use crate::auth::StoreSession;
use crate::config::{update_mode_env, update_options_env, StoreMode};
use crate::crypto::{open_archive, open_text, seal_archive, seal_text};
use crate::store_db::{
    audit_event, bad, capabilities_json, denied, now_unix, vacuum_into_temp,
    verify_smartassist_sqlite_bytes, ActiveSmart, ApiError, ApiResult, StoreState,
};
use axum::body::Body;
use axum::extract::{Extension, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use axum::Json;
use base64::{engine::general_purpose, Engine as _};
use serde::Serialize;
use serde_json::{json, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::Row;
use std::path::Path;
use std::sync::Arc;

#[derive(Debug, Serialize)]
pub struct ImportReport {
    pub rekeyed_pins: i64,
    pub customers_count: i64,
    pub repairs_count: i64,
    pub source_mode: String,
    pub users_replaced: bool,
    pub reauthenticate: bool,
}

/// Produce an encrypted `.bsa` archive containing atomic SmartAssist + Auth SQLite snapshots.
pub async fn export_bsa_bytes(state: &StoreState, passphrase: &str) -> anyhow::Result<Vec<u8>> {
    if passphrase.chars().count() < 8 {
        anyhow::bail!("Archive passphrase must be at least 8 characters long");
    }
    let _guard = state.archive_lock.lock().await;
    let cfg = state.config.read().await.clone();
    let active = state.smart.read().await.clone();

    let (_tmp_smart, smart_bytes) =
        vacuum_into_temp(active.core.pool(), "smartassist").await?;
    let (_tmp_auth, auth_bytes) =
        vacuum_into_temp(&state.auth_db, "store-auth").await?;

    seal_archive(
        passphrase,
        cfg.mode.as_str(),
        &cfg.secret_key,
        &smart_bytes,
        Some(&auth_bytes),
    )
}

/// Decrypt, verify, and atomically install a `.bsa` archive into `state`, re-encrypting PINs cleanly.
pub async fn import_bsa_bytes(
    state: &StoreState,
    passphrase: &str,
    archive_bytes: &[u8],
    replace_users: bool,
    actor_id: &str,
) -> anyhow::Result<ImportReport> {
    let _lock = state.archive_lock.lock().await;
    let opened = open_archive(passphrase, archive_bytes)?;
    verify_smartassist_sqlite_bytes(&opened.smartassist_db).await?;

    let cfg = state.config.read().await.clone();
    let db_path = cfg.smartassist_db_path();
    let incoming_path = cfg.data_dir.join(format!("smartassist.incoming-{}.sqlite3", now_unix()));
    tokio::fs::write(&incoming_path, &opened.smartassist_db).await?;

    let rekeyed_pins = if opened.source_secret_key != cfg.secret_key {
        smartassist_core::migration::rekey_database_file(
            &incoming_path,
            opened.source_secret_key,
            cfg.secret_key,
        )
        .await?
    } else {
        0
    };

    let backup_dir = cfg.data_dir.join("backups");
    tokio::fs::create_dir_all(&backup_dir).await?;
    let backup_path = backup_dir.join(format!("smartassist-pre-import-{}.sqlite3", now_unix()));

    // Acquire exclusive SmartAssist swap lock so no concurrent HTTP handlers hold open queries.
    let mut smart_guard = state.smart.write().await;

    // Create a clean backup of current live DB before closing pool.
    if db_path.exists() {
        let _ = vacuum_into_temp(smart_guard.core.pool(), "backup")
            .await
            .map(|(_t, bytes)| std::fs::write(&backup_path, bytes));
    }

    // Close active SQLite connection pool cleanly (required on Windows before renaming files).
    smart_guard.core.pool().close().await;
    remove_sqlite_sidecars(&db_path).await;
    if db_path.exists() {
        tokio::fs::remove_file(&db_path).await?;
    }
    if let Err(err) = tokio::fs::rename(&incoming_path, &db_path).await {
        // Attempt backup restoration on swap error.
        if backup_path.exists() {
            let _ = tokio::fs::copy(&backup_path, &db_path).await;
        }
        if let Ok(restored) = ActiveSmart::open(&db_path, cfg.secret_key).await {
            *smart_guard = restored;
        }
        return Err(err.into());
    }

    let next_smart = match ActiveSmart::open(&db_path, cfg.secret_key).await {
        Ok(s) => s,
        Err(err) => {
            if backup_path.exists() {
                remove_sqlite_sidecars(&db_path).await;
                let _ = tokio::fs::copy(&backup_path, &db_path).await;
                if let Ok(restored) = ActiveSmart::open(&db_path, cfg.secret_key).await {
                    *smart_guard = restored;
                }
            }
            return Err(err);
        }
    };

    let customers_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM customers")
        .fetch_one(next_smart.core.pool())
        .await?;
    let repairs_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM repairs")
        .fetch_one(next_smart.core.pool())
        .await?;

    *smart_guard = next_smart;
    drop(smart_guard);

    let mut users_replaced = false;
    let mut reauthenticate = false;
    if replace_users {
        if let Some(auth_bytes) = opened.auth_db.as_deref() {
            import_auth_users(
                &state.auth_db,
                auth_bytes,
                &opened.source_secret_key,
                &cfg.secret_key,
            )
            .await?;
            users_replaced = true;
            reauthenticate = true;
        }
    }

    let _ = audit_event(
        &state.auth_db,
        actor_id,
        "store.archive_imported",
        &format!(
            "customers={customers_count},repairs={repairs_count},rekeyed_pins={rekeyed_pins},users_replaced={users_replaced}"
        ),
    )
    .await;

    Ok(ImportReport {
        rekeyed_pins,
        customers_count,
        repairs_count,
        source_mode: opened.header.source_mode,
        users_replaced,
        reauthenticate,
    })
}

async fn remove_sqlite_sidecars(db_path: &Path) {
    for suffix in ["-wal", "-shm"] {
        let sidecar = Path::new(&format!("{}{}", db_path.display(), suffix)).to_path_buf();
        if sidecar.exists() {
            let _ = tokio::fs::remove_file(sidecar).await;
        }
    }
}

async fn import_auth_users(
    target_pool: &sqlx::SqlitePool,
    auth_bytes: &[u8],
    source_key: &[u8; 32],
    target_key: &[u8; 32],
) -> anyhow::Result<()> {
    let tmp = tempfile::tempdir()?;
    let path = tmp.path().join("src-auth.sqlite3");
    tokio::fs::write(&path, auth_bytes).await?;
    let opts = SqliteConnectOptions::new()
        .filename(&path)
        .read_only(true);
    let src_pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(opts)
        .await?;

    let src_users = sqlx::query(
        "SELECT id, name, email, is_admin, status, password_hash, created_at, updated_at FROM users",
    )
    .fetch_all(&src_pool)
    .await?;

    let src_mfa = sqlx::query(
        "SELECT user_id, secret, enabled, pending_expires, last_counter FROM mfa",
    )
    .fetch_all(&src_pool)
    .await
    .unwrap_or_default();

    src_pool.close().await;

    if src_users.is_empty() {
        return Ok(());
    }

    let mut tx = target_pool.begin().await?;
    sqlx::query("DELETE FROM sessions").execute(&mut *tx).await?;
    sqlx::query("DELETE FROM recovery").execute(&mut *tx).await?;
    sqlx::query("DELETE FROM mfa").execute(&mut *tx).await?;
    sqlx::query("DELETE FROM users").execute(&mut *tx).await?;

    for row in src_users {
        sqlx::query(
            "INSERT INTO users(id, name, email, is_admin, status, password_hash, created_at, updated_at)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(row.get::<String, _>("id"))
        .bind(row.get::<String, _>("name"))
        .bind(row.get::<String, _>("email"))
        .bind(row.get::<i64, _>("is_admin"))
        .bind(row.get::<i64, _>("status"))
        .bind(row.get::<String, _>("password_hash"))
        .bind(row.get::<String, _>("created_at"))
        .bind(row.get::<String, _>("updated_at"))
        .execute(&mut *tx)
        .await?;
    }

    for row in src_mfa {
        let user_id: String = row.get("user_id");
        let sealed_src: String = row.get("secret");
        let Some(plain_secret) = open_text(source_key, &sealed_src) else {
            continue;
        };
        let re_sealed = seal_text(target_key, &plain_secret);
        sqlx::query(
            "INSERT INTO mfa(user_id, secret, enabled, pending_expires, last_counter)
             VALUES(?, ?, ?, ?, ?)",
        )
        .bind(user_id)
        .bind(re_sealed)
        .bind(row.get::<i64, _>("enabled"))
        .bind(row.get::<i64, _>("pending_expires"))
        .bind(row.get::<i64, _>("last_counter"))
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(())
}

/// `GET /birdesk/v1/store/info` — operational summary of Standalone/Network store & database size.
pub async fn store_info(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
) -> ApiResult<Json<Value>> {
    let cfg = state.config.read().await.clone();
    let smart = state.smart.read().await.core.clone();

    let customers_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM customers")
        .fetch_one(smart.pool())
        .await?;
    let repairs_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM repairs")
        .fetch_one(smart.pool())
        .await?;
    let users_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&state.auth_db)
        .await?;

    let mut resp = json!({
        "mode": cfg.mode.as_str(),
        "http_bind": cfg.http_bind,
        "public_url": cfg.public_url,
        "require_mfa": cfg.require_mfa,
        "cookie_secure": cfg.cookie_secure,
        "vps_relay_server": cfg.vps_relay_server,
        "vps_public_key": cfg.vps_public_key,
        "capabilities": capabilities_json(&cfg, sess.user.is_admin, false),
        "stats": {
            "customers": customers_count,
            "repairs": repairs_count,
            "users": users_count
        }
    });
    if sess.user.is_admin {
        resp["data_dir"] = json!(cfg.data_dir.display().to_string());
    }
    Ok(Json(resp))
}

/// `POST /birdesk/v1/store/options` — update security (`require_mfa`) and optional VPS relay metadata.
pub async fn update_store_options(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(denied());
    }
    let _lock = state.archive_lock.lock().await;
    let require_mfa = body.get("require_mfa").and_then(|v| v.as_bool());
    let vps_relay_server = body.get("vps_relay_server").and_then(|v| v.as_str());
    let vps_public_key = body.get("vps_public_key").and_then(|v| v.as_str());

    if require_mfa.is_none() && vps_relay_server.is_none() && vps_public_key.is_none() {
        return Err(bad("missing_options"));
    }

    let data_dir = state.config.read().await.data_dir.clone();
    let updated = update_options_env(&data_dir, require_mfa, vps_relay_server, vps_public_key)
        .map_err(|_| bad("invalid_store_options"))?;

    {
        let mut cfg = state.config.write().await;
        cfg.require_mfa = updated.require_mfa;
        cfg.vps_relay_server = updated.vps_relay_server.clone();
        cfg.vps_public_key = updated.vps_public_key.clone();
    }

    let _ = audit_event(
        &state.auth_db,
        &sess.user.id,
        "store.options_changed",
        &format!(
            "require_mfa={},relay={}",
            updated.require_mfa, updated.vps_relay_server
        ),
    )
    .await;

    Ok(Json(json!({
        "ok": true,
        "require_mfa": updated.require_mfa,
        "vps_relay_server": updated.vps_relay_server,
        "vps_public_key": updated.vps_public_key,
        "mode": updated.mode.as_str(),
        "http_bind": updated.http_bind,
        "public_url": updated.public_url
    })))
}

/// `POST /birdesk/v1/store/mode` — toggle `standalone` <-> `network` configuration in `store.env`.
pub async fn set_store_mode(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(denied());
    }
    let _lock = state.archive_lock.lock().await;
    let mode_raw = body["mode"].as_str().unwrap_or_default();
    let next_mode = StoreMode::parse(mode_raw).map_err(|_| bad("invalid_mode"))?;
    let bind_override = body["http_bind"].as_str();
    let url_override = body["public_url"].as_str();

    let data_dir = state.config.read().await.data_dir.clone();
    let (next_bind, next_url) = update_mode_env(&data_dir, next_mode, bind_override, url_override)
        .map_err(|_| bad("invalid_mode_config"))?;

    {
        let mut cfg = state.config.write().await;
        cfg.mode = next_mode;
        cfg.http_bind = next_bind.clone();
        cfg.public_url = next_url.clone();
        cfg.cookie_secure = next_url.starts_with("https://");
    }

    let _ = audit_event(
        &state.auth_db,
        &sess.user.id,
        "store.mode_changed",
        &format!("mode={},bind={},url={}", next_mode.as_str(), next_bind, next_url),
    )
    .await;

    Ok(Json(json!({
        "ok": true,
        "mode": next_mode.as_str(),
        "http_bind": next_bind,
        "public_url": next_url,
        "restart_required": true
    })))
}

/// `POST /birdesk/v1/store/export` — generate encrypted `.bsa` archive download.
pub async fn export_archive_handler(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    if !sess.user.is_admin {
        return Err(denied());
    }
    let passphrase = body["passphrase"].as_str().unwrap_or_default();
    if passphrase.chars().count() < 8 {
        return Err(bad("passphrase_minimum_8"));
    }

    let bytes = export_bsa_bytes(&state, passphrase)
        .await
        .map_err(|_| ApiError(StatusCode::INTERNAL_SERVER_ERROR, "archive_export_failed"))?;

    let _ = audit_event(
        &state.auth_db,
        &sess.user.id,
        "store.archive_exported",
        &format!("bytes={}", bytes.len()),
    )
    .await;

    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S");
    let filename = format!("birdesk-archivio-{stamp}.bsa");
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    resp.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    if let Ok(cd) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        resp.headers_mut().insert(header::CONTENT_DISPOSITION, cd);
    }
    Ok(resp)
}

/// `POST /birdesk/v1/store/import-archive` — verify and import `.bsa` bundle with PIN re-keying.
pub async fn import_archive_handler(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(denied());
    }
    let passphrase = body["passphrase"].as_str().unwrap_or_default();
    if passphrase.chars().count() < 8 {
        return Err(bad("passphrase_minimum_8"));
    }
    let encoded = body["archive_base64"].as_str().unwrap_or_default().trim();
    if encoded.is_empty() {
        return Err(bad("archive_missing"));
    }
    let replace_users = body["replace_users"].as_bool().unwrap_or(false);

    let archive_bytes = general_purpose::STANDARD
        .decode(encoded)
        .or_else(|_| general_purpose::STANDARD_NO_PAD.decode(encoded))
        .map_err(|_| bad("archive_invalid_base64"))?;

    let report = import_bsa_bytes(&state, passphrase, &archive_bytes, replace_users, &sess.user.id)
        .await
        .map_err(|err| {
            eprintln!("smartassist-store archive import error: {err:#}");
            let msg = err.to_string().to_ascii_lowercase();
            if msg.contains("passphrase") {
                ApiError(StatusCode::BAD_REQUEST, "archive_invalid_passphrase")
            } else {
                ApiError(StatusCode::BAD_REQUEST, "archive_import_failed")
            }
        })?;

    Ok(Json(json!({
        "ok": true,
        "rekeyed_pins": report.rekeyed_pins,
        "customers_count": report.customers_count,
        "repairs_count": report.repairs_count,
        "source_mode": report.source_mode,
        "users_replaced": report.users_replaced,
        "reauthenticate": report.reauthenticate
    })))
}
