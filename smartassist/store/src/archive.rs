//! Encrypted `.bsa` archive export/import (with AES-256-GCM PIN re-keying) and Store mode control.

use crate::auth::StoreSession;
use crate::config::{update_mode_env, update_options_env, StoreMode};
use crate::crypto::{open_archive, open_text, seal_archive, seal_text};
use crate::store_db::{
    audit_event, bad, capabilities_json, denied, vacuum_into_temp, verify_smartassist_sqlite_bytes,
    ActiveSmart, ApiError, ApiResult, StoreState,
};
use anyhow::{bail, Context};
use axum::body::Body;
use axum::extract::{Extension, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::Response;
use axum::Json;
use base64::{engine::general_purpose, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row, Sqlite, Transaction};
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
    pub recovery_codes_reset: bool,
}

/// Produce an encrypted `.bsa` archive containing atomic SmartAssist + Auth SQLite snapshots.
pub async fn export_bsa_bytes(state: &StoreState, passphrase: &str) -> anyhow::Result<Vec<u8>> {
    if passphrase.chars().count() < 8 {
        anyhow::bail!("Archive passphrase must be at least 8 characters long");
    }
    let _guard = state.archive_lock.lock().await;
    let _maintenance = state.maintenance.read().await;
    let cfg = state.config.read().await.clone();
    let active = state.smart.read().await.clone();

    let (_tmp_smart, smart_bytes) = vacuum_into_temp(active.core.pool(), "smartassist").await?;
    let (_tmp_auth, auth_bytes) = vacuum_into_temp(&state.auth_db, "store-auth").await?;

    seal_archive(
        passphrase,
        cfg.mode.as_str(),
        &cfg.secret_key,
        &smart_bytes,
        Some(&auth_bytes),
    )
}

const IMPORT_JOURNAL: &str = "archive-import.pending.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RecoveryJournal {
    version: u32,
    id: String,
}

/// Recover both databases before opening any pool after an interrupted import.
/// The journal is removed only after data AND optional users have been committed.
pub async fn recover_interrupted_import(data_dir: &Path) -> anyhow::Result<bool> {
    let journal_path = data_dir.join(IMPORT_JOURNAL);
    if !journal_path.exists() {
        return Ok(false);
    }
    let raw = std::fs::read(&journal_path)?;
    if raw.len() > 4096 {
        bail!("Invalid archive recovery journal");
    }
    let journal: RecoveryJournal = serde_json::from_slice(&raw)?;
    if journal.version != 1 || uuid::Uuid::parse_str(&journal.id).is_err() {
        bail!("Invalid archive recovery journal");
    }
    // Validate BOTH snapshots before replacing either live file. UUID-only names
    // prevent the recovery marker from selecting paths outside the backup directory.
    let backup_dir = data_dir.join("backups");
    let smart =
        std::fs::read(backup_dir.join(format!("smartassist-pre-import-{}.sqlite3", journal.id)))?;
    let auth =
        std::fs::read(backup_dir.join(format!("store-auth-pre-import-{}.sqlite3", journal.id)))?;
    verify_smartassist_sqlite_bytes(&smart).await?;
    verify_auth_snapshot(&auth).await?;
    for (name, bytes) in [("smartassist.sqlite3", smart), ("store-auth.sqlite3", auth)] {
        let destination = data_dir.join(name);
        remove_sqlite_sidecars(&destination).await?;
        crate::config::write_private_file_atomic(&destination, &bytes)?;
    }
    remove_journal(&journal_path)?;
    Ok(true)
}

fn remove_journal(path: &Path) -> anyhow::Result<()> {
    std::fs::remove_file(path)?;
    #[cfg(unix)]
    if let Some(parent) = path.parent() {
        std::fs::File::open(parent)?.sync_all()?;
    }
    Ok(())
}

/// Validate/re-key in an isolated private staging directory, then switch the live database.
/// A durable recovery journal and mandatory snapshots cover interruptions across the two DBs.
pub async fn import_bsa_bytes(
    state: &StoreState,
    passphrase: &str,
    archive_bytes: &[u8],
    replace_users: bool,
    actor_id: &str,
) -> anyhow::Result<ImportReport> {
    let _backup = state.backups.serial.lock().await;
    let _lock = state.archive_lock.lock().await;
    let opened = open_archive(passphrase, archive_bytes)?;
    verify_smartassist_sqlite_bytes(&opened.smartassist_db).await?;
    let cfg = state.config.read().await.clone();
    let db_path = cfg.smartassist_db_path();
    let staging = tempfile::tempdir_in(&cfg.data_dir)?;
    let incoming_path = staging.path().join("smartassist.sqlite3");
    crate::config::write_private_file_atomic(&incoming_path, &opened.smartassist_db)?;
    let rekeyed_pins = smartassist_core::migration::rekey_database_file(
        &incoming_path,
        opened.source_secret_key,
        cfg.secret_key,
    )
    .await?;
    // Opening the staging DB runs every migration and verifies encrypted PINs,
    // including the same-key case, before a live file is touched.
    let prepared = ActiveSmart::open(&incoming_path, cfg.secret_key).await?;
    // A snapshot may predate a sale or belong to a different counter.
    // Require a fresh check of the journal before re-enabling the RT.
    // A manual mapping exception belongs to the original till.
    sqlx::query(
        "UPDATE checkout_settings SET enabled=0,restore_review=1,enforce_department_kind=1,
         revision=revision+1 WHERE id=1",
    )
    .execute(prepared.core.pool())
    .await?;
    // A snapshot may have caught a department change in flight at another
    // register. Keep its record, but never replay or resolve it on this one.
    sqlx::query("UPDATE checkout_department_log SET outcome='archived' WHERE outcome='pending'")
        .execute(prepared.core.pool())
        .await?;
    smartassist_core::migration::verify_integrity(prepared.core.pool()).await?;
    let customers_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM customers")
        .fetch_one(prepared.core.pool())
        .await?;
    let repairs_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM repairs")
        .fetch_one(prepared.core.pool())
        .await?;
    let prepared_users = if replace_users {
        let bytes = opened
            .auth_db
            .as_deref()
            .context("Archive does not contain operator accounts")?;
        Some(prepare_auth_users(bytes, &opened.source_secret_key, &cfg.secret_key).await?)
    } else {
        None
    };
    let users_replaced = prepared_users.is_some();
    let recovery_codes_reset = users_replaced && opened.source_secret_key != cfg.secret_key;

    // Every ordinary HTTP request keeps a shared maintenance lease until completion.
    // No password reset, session creation, or CRM write can cross this snapshot/swap.
    let _maintenance = state.maintenance.write().await;
    let mut smart_guard = state.smart.write().await;
    anyhow::ensure!(
        !sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM checkout_attempts WHERE status='pending')"
        )
        .fetch_one(smart_guard.core.pool())
        .await?,
        "Prima del ripristino verifica lo scontrino in sospeso nel giornale della cassa."
    );
    anyhow::ensure!(
        !sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM checkout_department_log WHERE outcome='pending')"
        )
        .fetch_one(smart_guard.core.pool())
        .await?,
        "Prima del ripristino riapri Configura reparti e verifica la modifica in sospeso."
    );
    prepared
        .core
        .prepare_restored_branding(&smart_guard.core)
        .await?;
    sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
        .execute(prepared.core.pool())
        .await?;
    prepared.core.close().await;
    std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(&incoming_path)?
        .sync_all()?;

    let backup_dir = cfg.data_dir.join("backups");
    tokio::fs::create_dir_all(&backup_dir).await?;
    let journal = RecoveryJournal {
        version: 1,
        id: uuid::Uuid::new_v4().to_string(),
    };
    let backup_path = backup_dir.join(format!("smartassist-pre-import-{}.sqlite3", journal.id));
    let auth_backup_path = backup_dir.join(format!("store-auth-pre-import-{}.sqlite3", journal.id));
    let (_smart_tmp, smart_backup) = vacuum_into_temp(smart_guard.core.pool(), "backup").await?;
    let (_auth_tmp, auth_backup) = vacuum_into_temp(&state.auth_db, "auth-backup").await?;
    crate::config::write_private_file_atomic(&backup_path, &smart_backup)?;
    crate::config::write_private_file_atomic(&auth_backup_path, &auth_backup)?;
    let journal_path = cfg.data_dir.join(IMPORT_JOURNAL);
    // A previous backup can never cover the newly imported database.
    crate::backup::invalidate(state, &cfg.data_dir, &journal.id).await?;
    crate::config::write_private_file_atomic(&journal_path, &serde_json::to_vec(&journal)?)?;

    let mut auth_commit_uncertain = false;
    let result: anyhow::Result<()> = async {
        let mut auth_tx = if let Some(users) = &prepared_users {
            let mut tx = state.auth_db.begin().await?;
            apply_auth_users(&mut tx, users).await?;
            Some(tx)
        } else {
            None
        };
        smart_guard.core.close().await;
        remove_sqlite_sidecars(&db_path).await?;
        // Atomic replacement retains the previous file until this operation succeeds.
        // Never unlink the live DB first, including on Windows.
        tokio::fs::rename(&incoming_path, &db_path).await?;
        #[cfg(unix)]
        std::fs::File::open(&cfg.data_dir)?.sync_all()?;
        let next = ActiveSmart::open(&db_path, cfg.secret_key).await?;
        if let Some(tx) = auth_tx.take() {
            if let Err(error) = tx.commit().await {
                auth_commit_uncertain = true;
                next.core.close().await;
                return Err(error.into());
            }
        }
        *smart_guard = next;
        Ok(())
    }
    .await;

    if let Err(error) = result {
        if auth_commit_uncertain {
            // An I/O error while committing may have an uncertain outcome. Preserve
            // the journal and restore BOTH snapshots on restart, never just CRM.
            state
                .recovery_required
                .store(true, std::sync::atomic::Ordering::Release);
            return Err(
                error.context("Authentication commit uncertain; restart to restore both snapshots")
            );
        }
        // Auth changes have not committed on any failure path above. Roll back the
        // database to the verified pre-import snapshot and reopen the same service.
        smart_guard.core.close().await;
        let restoration: anyhow::Result<()> = async {
            remove_sqlite_sidecars(&db_path).await?;
            crate::config::write_private_file_atomic(&db_path, &smart_backup)?;
            *smart_guard = ActiveSmart::open(&db_path, cfg.secret_key).await?;
            remove_journal(&journal_path)?;
            Ok(())
        }
        .await;
        if let Err(restore_error) = restoration {
            state
                .recovery_required
                .store(true, std::sync::atomic::Ordering::Release);
            return Err(error.context(format!(
                "Import rollback needs service restart: {restore_error}"
            )));
        }
        return Err(error);
    }
    if let Err(error) = remove_journal(&journal_path) {
        // A retained journal means a restart will restore BOTH pre-import snapshots.
        // Do not acknowledge success or serve new writes in this ambiguous state.
        state
            .recovery_required
            .store(true, std::sync::atomic::Ordering::Release);
        return Err(error.context(
            "Import committed but recovery journal could not be retired; restart required",
        ));
    }
    let _ = audit_event(&state.auth_db,actor_id,"store.archive_imported",
        &format!("customers={customers_count},repairs={repairs_count},rekeyed_pins={rekeyed_pins},users_replaced={users_replaced}")).await;
    Ok(ImportReport {
        rekeyed_pins,
        customers_count,
        repairs_count,
        source_mode: opened.header.source_mode,
        users_replaced,
        reauthenticate: users_replaced,
        recovery_codes_reset,
    })
}

async fn remove_sqlite_sidecars(db_path: &Path) -> anyhow::Result<()> {
    for suffix in ["-wal", "-shm"] {
        let sidecar = std::path::PathBuf::from(format!("{}{}", db_path.display(), suffix));
        match tokio::fs::remove_file(&sidecar).await {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

struct ImportedUser {
    id: String,
    name: String,
    email: String,
    is_admin: i64,
    status: i64,
    password_hash: String,
    created_at: String,
    updated_at: String,
}
struct ImportedMfa {
    user_id: String,
    secret: String,
    enabled: i64,
    pending_expires: i64,
    last_counter: i64,
}
struct PreparedUsers {
    users: Vec<ImportedUser>,
    mfa: Vec<ImportedMfa>,
    recovery: Vec<(String, String)>,
}

pub(crate) async fn verify_auth_snapshot(bytes: &[u8]) -> anyhow::Result<()> {
    let tmp = tempfile::tempdir()?;
    let path = tmp.path().join("auth.sqlite3");
    crate::config::write_private_file_atomic(&path, bytes)?;
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(SqliteConnectOptions::new().filename(&path).read_only(true))
        .await?;
    smartassist_core::migration::verify_integrity(&pool).await?;
    for name in ["users", "sessions", "challenges", "mfa", "recovery"] {
        let present: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name=?")
                .bind(name)
                .fetch_one(&pool)
                .await?;
        if present != 1 {
            bail!("Archive authentication schema is incomplete");
        }
    }
    pool.close().await;
    Ok(())
}

async fn prepare_auth_users(
    bytes: &[u8],
    source_key: &[u8; 32],
    target_key: &[u8; 32],
) -> anyhow::Result<PreparedUsers> {
    verify_auth_snapshot(bytes).await?;
    let tmp = tempfile::tempdir()?;
    let path = tmp.path().join("auth.sqlite3");
    crate::config::write_private_file_atomic(&path, bytes)?;
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(SqliteConnectOptions::new().filename(&path).read_only(true))
        .await?;
    let mut users = Vec::new();
    for row in sqlx::query(
        "SELECT id,name,email,is_admin,status,password_hash,created_at,updated_at FROM users",
    )
    .fetch_all(&pool)
    .await?
    {
        users.push(ImportedUser {
            id: row.try_get("id")?,
            name: row.try_get("name")?,
            email: row.try_get("email")?,
            is_admin: row.try_get("is_admin")?,
            status: row.try_get("status")?,
            password_hash: row.try_get("password_hash")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
        });
    }
    if !users.iter().any(|u| u.is_admin == 1 && u.status == 1) {
        bail!("Archive must retain at least one enabled administrator");
    }
    let mut mfa = Vec::new();
    for row in sqlx::query("SELECT user_id,secret,enabled,pending_expires,last_counter FROM mfa")
        .fetch_all(&pool)
        .await?
    {
        let sealed: String = row.try_get("secret")?;
        let secret = open_text(source_key, &sealed)
            .context("Archive MFA secret cannot be decrypted; import refused")?;
        mfa.push(ImportedMfa {
            user_id: row.try_get("user_id")?,
            secret: seal_text(target_key, &secret),
            enabled: row.try_get("enabled")?,
            pending_expires: row.try_get("pending_expires")?,
            last_counter: row.try_get("last_counter")?,
        });
    }
    let mut recovery = Vec::new();
    // Recovery codes are keyed hashes, so cannot be re-keyed without their plaintext.
    // Preserve them for same-store restores; explicitly report reset on cross-key imports.
    if source_key == target_key {
        for row in sqlx::query("SELECT user_id,hash FROM recovery")
            .fetch_all(&pool)
            .await?
        {
            recovery.push((row.try_get("user_id")?, row.try_get("hash")?));
        }
    }
    pool.close().await;
    Ok(PreparedUsers {
        users,
        mfa,
        recovery,
    })
}

async fn apply_auth_users(
    tx: &mut Transaction<'_, Sqlite>,
    prepared: &PreparedUsers,
) -> anyhow::Result<()> {
    for query in [
        "DELETE FROM sessions",
        "DELETE FROM challenges",
        "DELETE FROM recovery",
        "DELETE FROM mfa",
        "DELETE FROM users",
    ] {
        sqlx::query(query).execute(&mut **tx).await?;
    }
    for user in &prepared.users {
        sqlx::query("INSERT INTO users(id,name,email,is_admin,status,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
            .bind(&user.id).bind(&user.name).bind(&user.email).bind(user.is_admin).bind(user.status)
            .bind(&user.password_hash).bind(&user.created_at).bind(&user.updated_at).execute(&mut **tx).await?;
    }
    for mfa in &prepared.mfa {
        sqlx::query("INSERT INTO mfa(user_id,secret,enabled,pending_expires,last_counter) VALUES(?,?,?,?,?)")
            .bind(&mfa.user_id).bind(&mfa.secret).bind(mfa.enabled).bind(mfa.pending_expires).bind(mfa.last_counter)
            .execute(&mut **tx).await?;
    }
    for (id, hash) in &prepared.recovery {
        sqlx::query("INSERT INTO recovery(user_id,hash) VALUES(?,?)")
            .bind(id)
            .bind(hash)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

/// `GET /birdesk/v1/store/info` — operational summary of Standalone/Network store & database size.
pub async fn store_info(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
) -> ApiResult<Json<Value>> {
    let cfg = state.config.read().await.clone();
    let _maintenance = state.maintenance.read().await;
    let active = state.smart.read().await;
    let smart = &active.core;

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
    let _maintenance = state.maintenance.read().await;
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
    let _maintenance = state.maintenance.read().await;
    let mode_raw = body["mode"].as_str().unwrap_or_default();
    let next_mode = StoreMode::parse(mode_raw).map_err(|_| bad("invalid_mode"))?;
    let bind_override = body["http_bind"].as_str();
    let url_override = body["public_url"].as_str();

    let data_dir = state.config.read().await.data_dir.clone();
    let (next_bind, next_url) = update_mode_env(&data_dir, next_mode, bind_override, url_override)
        .map_err(|_| bad("invalid_mode_config"))?;

    // Bind, origin and Secure-cookie policy describe the RUNNING listener and
    // must not change until the persisted configuration is loaded on restart.

    let _ = audit_event(
        &state.auth_db,
        &sess.user.id,
        "store.mode_changed",
        &format!(
            "mode={},bind={},url={}",
            next_mode.as_str(),
            next_bind,
            next_url
        ),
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

    let report = import_bsa_bytes(
        &state,
        passphrase,
        &archive_bytes,
        replace_users,
        &sess.user.id,
    )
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
        "reauthenticate": report.reauthenticate,
        "recovery_codes_reset": report.recovery_codes_reset
    })))
}
