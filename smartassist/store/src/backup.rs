//! Store-only backups. Nothing here runs on the public relay or on individual LAN desks.
mod drive;
mod usb;
use crate::{
    auth::StoreSession,
    config::{write_private_file_atomic, StoreConfig},
    crypto::{
        open_archive, open_text, random_token, seal_archive, seal_text, verify_password_async,
    },
    store_db::{
        audit_event, bad, check_limit, denied, now_unix, vacuum_into_temp,
        verify_smartassist_sqlite_bytes, ApiError, ApiResult, StoreState,
    },
};
use anyhow::{ensure, Context, Result};
use axum::{
    extract::{ConnectInfo, Extension, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use std::{
    fs,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::sync::Mutex;

const DAY: i64 = 86400;
const WINDOW: i64 = 7 * DAY;
const KEEP: usize = 8;
const SETTINGS: &str = "automatic-backup-v1.sealed";
const EPOCH: &str = "automatic-backup-epoch";

#[derive(Default)]
pub(crate) struct Service {
    pub(crate) serial: Arc<Mutex<()>>,
    oauth: Mutex<Option<drive::Flow>>,
    key_issued: Mutex<Option<(String, i64)>>,
    write_failed: std::sync::atomic::AtomicBool,
}
#[derive(Serialize, Deserialize)]
struct Snapshot {
    at: i64,
    sha256: String,
}
impl Snapshot {
    fn path(&self, dir: &Path) -> PathBuf {
        dir.join("backups")
            .join("automatic")
            .join(format!("SmartAssist-{}-{}.bsa", self.at, self.sha256))
    }
    fn read(&self, dir: &Path) -> Result<Vec<u8>> {
        let file = self.path(dir);
        ensure!(file.symlink_metadata()?.file_type().is_file());
        let bytes = fs::read(file)?;
        ensure!(digest(&bytes) == self.sha256);
        Ok(bytes)
    }
}
#[derive(Serialize, Deserialize)]
struct Plan {
    since: i64,
    epoch: String,
    enabled: bool,
    interval_days: i64,
    key: String,
    key_saved: bool,
    copies: Vec<Snapshot>,
    local_at: i64,
    external_at: i64,
    external_kind: Option<String>,
    drive: Option<drive::Account>,
    drive_at: i64,
    #[serde(default)]
    usb_id: Option<String>,
    #[serde(default)]
    usb_at: i64,
    retry_at: i64,
    error: Option<String>,
}
fn digest(b: &[u8]) -> String {
    hex::encode(Sha256::digest(b))
}
fn settings_key(cfg: &StoreConfig) -> [u8; 32] {
    Sha256::new()
        .chain_update(b"smartassist-backup-settings-v1")
        .chain_update(cfg.secret_key)
        .finalize()
        .into()
}
pub(crate) async fn invalidate(state: &StoreState, dir: &Path, epoch: &str) -> Result<()> {
    let marker = format!("{}:{epoch}", now_unix());
    write_private_file_atomic(&dir.join(EPOCH), marker.as_bytes())?;
    *state.backups.oauth.lock().await = None;
    *state.backups.key_issued.lock().await = None;
    Ok(())
}
impl Plan {
    fn new(now: i64) -> Self {
        Self {
            since: now,
            epoch: String::new(),
            enabled: true,
            interval_days: 7,
            key: random_token(),
            key_saved: false,
            copies: vec![],
            local_at: 0,
            external_at: 0,
            external_kind: None,
            drive: None,
            drive_at: 0,
            usb_id: None,
            usb_at: 0,
            retry_at: 0,
            error: None,
        }
    }
    fn load(cfg: &StoreConfig) -> Result<Self> {
        let path = cfg.data_dir.join(SETTINGS);
        // Never silently generate a new recovery key over a damaged config.
        let mut p: Self = if path.try_exists()? {
            let sealed = fs::read_to_string(path)?;
            let raw =
                open_text(&settings_key(cfg), &sealed).context("backup settings unreadable")?;
            serde_json::from_str(&raw)?
        } else {
            ensure!(
                !cfg.data_dir.join("backups/automatic").try_exists()?,
                "missing backup settings"
            );
            Self::new(now_unix())
        };
        let epoch = cfg.data_dir.join(EPOCH);
        if epoch.try_exists()? {
            let current = fs::read_to_string(epoch)?;
            if p.epoch != current {
                if let Some((stamp, _)) = current.split_once(':') {
                    p.since = stamp.parse::<i64>()?.clamp(0, now_unix());
                }
                p.epoch = current;
                p.local_at = 0;
                p.external_at = 0;
                p.drive_at = 0;
                // Never send an imported customer database to a previous owner's Drive.
                p.drive = None;
                p.usb_id = None;
                p.usb_at = 0;
                p.key_saved = false;
                p.external_kind = None;
                p.retry_at = 0;
                p.error = None;
            }
        }
        Ok(p)
    }
    fn pending_usb(&self) -> bool {
        self.usb_id.is_some() && self.local_at > self.usb_at
    }
    fn save(&self, cfg: &StoreConfig) -> Result<()> {
        let sealed = seal_text(&settings_key(cfg), &serde_json::to_string(self)?);
        write_private_file_atomic(&cfg.data_dir.join(SETTINGS), sealed.as_bytes())
    }
    fn due(&self, now: i64) -> bool {
        let interval = self.interval_days * DAY;
        self.enabled
            && now >= self.retry_at
            && (self.local_at == 0
                || now - self.local_at >= interval
                || self.drive.is_some()
                    && (self.drive_at == 0
                        || self.local_at > self.drive_at
                        || now - self.drive_at >= interval))
    }
    fn age(&self, now: i64) -> i64 {
        (now - if self.external_at > 0 {
            self.external_at
        } else {
            self.since
        })
        .max(0)
    }
    fn latest(&self) -> Result<&Snapshot> {
        let newest = self.copies.last().context("missing backup")?;
        ensure!(self.local_at != 0 && newest.at == self.local_at);
        Ok(newest)
    }
    fn mark_manual(&mut self, sha: &str) -> Result<()> {
        let copy = self.latest()?;
        ensure!(self.key_saved && copy.sha256 == sha);
        // A week-old file confirmed today remains a week-old backup.
        self.external_at = copy.at;
        self.external_kind = Some("manual".into());
        Ok(())
    }
    fn fail(&mut self, error: &str, now: i64) {
        self.retry_at = now + 3600;
        self.error = Some(error.into());
    }
}

// Store operator accounts for disaster recovery, but never active sessions or pairing keys.
async fn snapshot(state: &StoreState, cfg: &StoreConfig, key: String) -> Result<Vec<u8>> {
    let (smart, auth) = {
        let _lock = state.archive_lock.lock().await;
        let _lease = state.maintenance.read().await;
        ensure!(!state
            .recovery_required
            .load(std::sync::atomic::Ordering::Acquire));
        let active = state.smart.read().await;
        let (_tmp, smart) = vacuum_into_temp(active.core.pool(), "smartassist").await?;
        let temp = tempfile::tempdir_in(&cfg.data_dir)?;
        let path = temp.path().join("operators.sqlite3");
        sqlx::query("VACUUM INTO ?")
            .bind(path.to_string_lossy().as_ref())
            .execute(&state.auth_db)
            .await?;
        let db = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(SqliteConnectOptions::new().filename(&path))
            .await?;
        for statement in [
            "DELETE FROM sessions",
            "DELETE FROM challenges",
            "DELETE FROM local_time_keys",
            "DELETE FROM attempts",
        ] {
            sqlx::query(statement).execute(&db).await?;
        }
        sqlx::query("VACUUM").execute(&db).await?;
        db.close().await;
        (smart, tokio::fs::read(path).await?)
    };
    verify_smartassist_sqlite_bytes(&smart).await?;
    crate::archive::verify_auth_snapshot(&auth).await?;
    let mode = cfg.mode.as_str().to_owned();
    let source = cfg.secret_key;
    tokio::task::spawn_blocking(move || {
        let bytes = seal_archive(&key, &mode, &source, &smart, Some(&auth))?;
        let check = open_archive(&key, &bytes)?;
        ensure!(
            check.source_secret_key == source
                && check.smartassist_db == smart
                && check.auth_db.as_ref() == Some(&auth)
        );
        Ok(bytes)
    })
    .await?
}

async fn make_copy(
    state: &StoreState,
    cfg: &StoreConfig,
    plan: &mut Plan,
    now: i64,
) -> Result<Vec<u8>> {
    let bytes = snapshot(state, cfg, plan.key.clone()).await?;
    let info = Snapshot {
        at: now,
        sha256: digest(&bytes),
    };
    let path = info.path(&cfg.data_dir);
    write_private_file_atomic(&path, &bytes)?;
    ensure!(info.read(&cfg.data_dir)? == bytes);
    plan.local_at = now;
    // Two manual snapshots in one second still need separate external verification.
    plan.usb_at = 0;
    plan.drive_at = 0;
    plan.copies.push(info);
    plan.error = None;
    plan.retry_at = 0;
    plan.save(cfg)?;
    // Rotate only known managed names, after the newer copy has been re-read and committed.
    while plan.copies.len() > KEEP {
        let old = plan.copies[0].path(&cfg.data_dir);
        if old.try_exists()? {
            fs::remove_file(old)?;
        }
        plan.copies.remove(0);
    }
    plan.save(cfg)?;
    Ok(bytes)
}
async fn run_locked(state: &StoreState, force: bool) -> Result<()> {
    run_with_media(state, force, usb::available).await
}
async fn run_with_media(
    state: &StoreState,
    force: bool,
    enumerate: impl FnOnce(&StoreConfig) -> Vec<usb::Medium>,
) -> Result<()> {
    let cfg = state.config.read().await.clone();
    if state
        .recovery_required
        .load(std::sync::atomic::Ordering::Acquire)
    {
        return Ok(());
    }
    let mut plan = Plan::load(&cfg)?;
    let now = now_unix();
    let usb_device = if let Some(id) = plan
        .usb_id
        .as_ref()
        .filter(|_| (plan.enabled || force) && (plan.pending_usb() || plan.due(now) || force))
    {
        enumerate(&cfg).into_iter().find(|medium| &medium.id == id)
    } else {
        None
    };
    let resume_usb =
        plan.enabled && plan.pending_usb() && usb_device.is_some() && now >= plan.retry_at;
    if !force && !plan.due(now) && !resume_usb {
        return Ok(());
    }
    // Avoid backing up an empty setup wizard. Run again immediately after provisioning.
    let ready: i64 =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users WHERE status=1 AND is_admin=1)")
            .fetch_one(&state.auth_db)
            .await?;
    if ready == 0 {
        return Ok(());
    }
    plan.save(&cfg)?;
    let retry = !force
        && plan.local_at > 0
        && now - plan.local_at < plan.interval_days * DAY
        && (resume_usb || (plan.drive.is_some() && plan.local_at > plan.drive_at));
    let cached = if retry {
        plan.latest().and_then(|s| s.read(&cfg.data_dir)).ok()
    } else {
        None
    };
    let reused = cached.is_some();
    let bytes = match cached {
        Some(copy) => copy,
        None => match make_copy(state, &cfg, &mut plan, now).await {
            Ok(b) => b,
            Err(_) => {
                let mut saved = Plan::load(&cfg)?;
                saved.fail("local", now);
                saved.save(&cfg)?;
                let _ = audit_event(&state.auth_db, "system", "backup.local_failed", "").await;
                return Ok(());
            }
        },
    };
    if !reused {
        let _ = audit_event(&state.auth_db, "system", "backup.local_verified", "").await;
    }
    if let Some(medium) = usb_device {
        let at = plan.local_at;
        let saved = tokio::task::spawn_blocking(move || usb::save(&medium, at, &bytes)).await?;
        if saved.is_ok() {
            plan.usb_at = at;
            plan.external_at = at;
            plan.external_kind = Some("usb".into());
            plan.retry_at = 0;
            plan.error = None;
            let _ = audit_event(&state.auth_db, "system", "backup.usb_verified", "").await;
        } else {
            plan.fail("usb", now);
            let _ = audit_event(&state.auth_db, "system", "backup.usb_failed", "").await;
        }
        plan.save(&cfg)?;
    } else if let Some(ref mut account) = plan.drive {
        let name = format!(
            "SmartAssist-{}-{}.bsa",
            chrono::DateTime::from_timestamp(plan.local_at, 0)
                .context("date")?
                .format("%Y%m%d-%H%M%S"),
            &digest(&bytes)[..12]
        );
        if drive::configured(&cfg) && drive::upload(account, &name, bytes).await.is_ok() {
            plan.drive_at = plan.local_at;
            plan.external_at = plan.local_at;
            plan.external_kind = Some("drive".into());
            plan.retry_at = 0;
            plan.error = None;
            let _ = audit_event(&state.auth_db, "system", "backup.drive_verified", "").await;
        } else {
            plan.fail("drive", now);
            let _ = audit_event(&state.auth_db, "system", "backup.drive_failed", "").await;
        }
        plan.save(&cfg)?;
    }
    Ok(())
}
async fn run_job(state: &StoreState, force: bool) {
    let failed = run_locked(state, force).await.is_err();
    if failed {
        eprintln!("SmartAssist: backup unavailable, check storage and configuration");
    }
    state
        .backups
        .write_failed
        .store(failed, std::sync::atomic::Ordering::Release);
}
pub(crate) async fn schedule(state: Arc<StoreState>) {
    loop {
        if let Ok(_guard) = state.backups.serial.try_lock() {
            run_job(&state, false).await;
        }
        tokio::time::sleep(Duration::from_secs(60)).await;
    }
}

fn local(peer: &Option<Extension<ConnectInfo<SocketAddr>>>, cfg: &StoreConfig) -> bool {
    peer.as_ref()
        .is_some_and(|Extension(ConnectInfo(addr))| addr.ip().is_loopback())
        && url::Url::parse(&cfg.public_url)
            .ok()
            .is_some_and(|url| matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")))
}
pub(crate) async fn status(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
) -> ApiResult<Json<Value>> {
    if !sess.user.is_admin {
        return Err(denied());
    }
    let cfg = state.config.read().await.clone();
    let now = now_unix();
    let is_local = local(&peer, &cfg);
    let p = match Plan::load(&cfg) {
        Ok(p) => p,
        Err(_) => {
            return Ok(Json(
                json!({"error":"config","enabled":false,"interval_days":7,"busy":false,"oauth":"none","local_admin":is_local}),
            ))
        }
    };
    let mut flow = state.backups.oauth.lock().await;
    if flow.as_ref().is_some_and(|f| f.expires <= now) {
        *flow = None;
    }
    let pending = flow
        .as_ref()
        .filter(|f| is_local && f.owner == sess.session_hash);
    let (oauth, email) = pending.map_or(("none", None), |f| f.status());
    let media = if is_local {
        usb::available(&cfg)
    } else {
        Vec::new()
    };
    let present = media.iter().any(|m| p.usb_id.as_ref() == Some(&m.id));
    let error = if state
        .backups
        .write_failed
        .load(std::sync::atomic::Ordering::Acquire)
    {
        Some("local")
    } else {
        p.error.as_deref()
    };
    Ok(Json(json!({
        "enabled":p.enabled,"interval_days":p.interval_days,"local_at":p.local_at,
        "external_at":p.external_at,"external_kind":p.external_kind,"days_without_external":p.age(now)/DAY,
        "overdue": p.age(now)>=WINDOW, "error":error,"busy":state.backups.serial.try_lock().is_err(),
        "local_admin": is_local,"key_saved":p.key_saved,"oauth":oauth,"pending_email":email,
        "drive_email":p.drive.as_ref().map(|d|&d.email),
        "google_configured":drive::configured(&cfg),
        "usb_supported":cfg!(windows), "usb_options":media,"usb_paired":p.usb_id.is_some(),
        "usb_present":present, "usb_pending":p.pending_usb()
    })))
}
async fn recheck(state: &StoreState, sess: &StoreSession, body: &Value) -> ApiResult<()> {
    check_limit(
        &state.auth_db,
        &format!("backup-password:{}", sess.user.id),
        5,
        300,
    )
    .await?;
    let pw = body["password"]
        .as_str()
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .ok_or_else(denied)?;
    let hash: Option<String> = sqlx::query_scalar(
        "SELECT password_hash FROM users WHERE id=? AND is_admin=1 AND status=1",
    )
    .bind(&sess.user.id)
    .fetch_optional(&state.auth_db)
    .await?;
    if !verify_password_async(&hash.ok_or_else(denied)?, pw).await? {
        return Err(bad("invalid_credentials"));
    }
    Ok(())
}
pub(crate) async fn action(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    Json(body): Json<Value>,
) -> ApiResult<Response> {
    if !sess.user.is_admin {
        return Err(denied());
    }
    let cfg = state.config.read().await.clone();
    let command = body["action"].as_str().unwrap_or_default();
    if matches!(
        command,
        "key"
            | "connect"
            | "disconnect"
            | "confirm"
            | "cancel"
            | "key_saved"
            | "usb_pair"
            | "usb_unpair"
    ) && !local(&peer, &cfg)
    {
        return Err(denied());
    }
    let guard = state
        .backups
        .serial
        .clone()
        .try_lock_owned()
        .map_err(|_| ApiError(StatusCode::CONFLICT, "backup_busy"))?;
    let mut plan = Plan::load(&cfg).map_err(|_| bad("backup_configuration_unreadable"))?;
    if matches!(
        command,
        "key" | "connect" | "disconnect" | "usb_pair" | "usb_unpair"
    ) {
        recheck(&state, &sess, &body).await?
    }
    let mut queue = false;
    let mut response = Json(json!({"ok":true})).into_response();
    match command {
        "settings" => {
            plan.interval_days = body["interval_days"]
                .as_i64()
                .filter(|n| matches!(n, 1 | 7))
                .ok_or_else(|| bad("invalid_interval"))?;
            plan.enabled = body["enabled"]
                .as_bool()
                .ok_or_else(|| bad("invalid_schedule"))?;
            queue = plan.due(now_unix());
        }
        "key" => {
            *state.backups.key_issued.lock().await =
                Some((sess.session_hash.clone(), now_unix() + 600));
            response = Json(json!({"key":plan.key})).into_response();
        }
        "key_saved" => {
            let mut issued = state.backups.key_issued.lock().await;
            if !issued
                .as_ref()
                .is_some_and(|(owner, expiry)| owner == &sess.session_hash && *expiry > now_unix())
            {
                return Err(bad("download_key_first"));
            }
            *issued = None;
            plan.key_saved = true;
        }
        "run" => {
            check_limit(
                &state.auth_db,
                &format!("manual-backup:{}", sess.user.id),
                6,
                600,
            )
            .await?;
            queue = true;
        }
        "copy" => {
            let latest = plan.latest().map_err(|_| bad("backup_missing"))?;
            let data = latest
                .read(&cfg.data_dir)
                .map_err(|_| bad("backup_missing"))?;
            response = (
                [
                    (header::CONTENT_TYPE, "application/octet-stream"),
                    (
                        header::CONTENT_DISPOSITION,
                        "attachment; filename=\"SmartAssist.bsa\"",
                    ),
                ],
                data,
            )
                .into_response()
        }
        "verify" => {
            if body["external_confirmed"] != true {
                return Err(bad("confirm_external_storage"));
            }
            let hash = body["sha256"].as_str().unwrap_or_default();
            plan.mark_manual(hash).map_err(|_| bad("backup_mismatch"))?;
        }
        "usb_pair" => {
            if !plan.key_saved || plan.usb_id.is_some() || plan.drive.is_some() {
                return Err(bad("backup_setup_required"));
            }
            let requested = body["id"].as_str().ok_or_else(|| bad("usb_missing"))?;
            let medium = usb::available(&cfg)
                .into_iter()
                .find(|m| m.id == requested)
                .ok_or_else(|| bad("usb_missing"))?;
            *state.backups.oauth.lock().await = None;
            plan.usb_id = Some(medium.id);
            plan.usb_at = 0;
            plan.enabled = true;
            queue = true;
        }
        "usb_unpair" => {
            plan.usb_id = None;
            plan.usb_at = 0;
            if plan.error.as_deref() == Some("usb") {
                plan.error = None;
                plan.retry_at = 0;
            }
        }
        "connect" => {
            if plan.drive.is_some()
                || plan.usb_id.is_some()
                || !plan.key_saved
                || !drive::configured(&cfg)
            {
                return Err(bad("backup_setup_required"));
            }
            let url = drive::begin(&state, &cfg, &sess)
                .await
                .map_err(|_| bad("invalid_google_client"))?;
            response = Json(json!({"url":url})).into_response();
        }
        "confirm" => {
            if plan.drive.is_some()
                || plan.usb_id.is_some()
                || !plan.key_saved
                || !drive::configured(&cfg)
            {
                return Err(bad("backup_setup_required"));
            }
            plan.drive = Some(
                drive::take(&state, &sess)
                    .await
                    .ok_or_else(|| bad("google_connection_expired"))?,
            );
            plan.drive_at = 0;
            plan.enabled = true;
            queue = true;
        }
        "cancel" => {
            *state.backups.oauth.lock().await = None;
        }
        "disconnect" => {
            *state.backups.oauth.lock().await = None;
            plan.drive = None;
            plan.drive_at = 0;
            if plan.error.as_deref() == Some("drive") {
                plan.error = None;
                plan.retry_at = 0;
            }
        }
        _ => return Err(bad("unknown_backup_action")),
    }
    if command != "copy" {
        plan.save(&cfg)?;
    }
    let _ = audit_event(
        &state.auth_db,
        &sess.user.id,
        &format!("backup.{command}"),
        "",
    )
    .await;
    if queue {
        tokio::spawn(async move {
            let _guard = guard;
            run_job(&state, true).await;
        });
    }
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        archive::import_bsa_bytes, build_state, config::StoreMode, store_db::ensure_initial_admin,
    };
    fn config(dir: &Path, seed: u8) -> StoreConfig {
        StoreConfig::for_dir(
            dir.to_owned(),
            StoreMode::Standalone,
            "127.0.0.1:8095".into(),
            "http://127.0.0.1:8095".into(),
            [seed; 32],
        )
    }
    #[test]
    fn weekly_due_inclusive_pause_and_retry() {
        let mut p = Plan::new(DAY);
        assert!(p.due(DAY));
        p.local_at = DAY;
        assert!(!p.due(8 * DAY - 1));
        assert!(p.due(8 * DAY));
        assert!(p.age(8 * DAY) >= WINDOW);
        p.enabled = false;
        assert!(!p.due(9 * DAY));
        assert!(p.age(9 * DAY) >= WINDOW);
        p.enabled = true;
        p.interval_days = 1;
        p.fail("local", 8 * DAY);
        assert!(!p.due(8 * DAY + 3599));
        assert!(p.due(8 * DAY + 3600));
    }
    #[test]
    fn damaged_settings_are_not_replaced() {
        let tmp = tempfile::tempdir().unwrap();
        let cfg = config(tmp.path(), 3);
        let plan = Plan::new(now_unix());
        plan.save(&cfg).unwrap();
        assert!(!fs::read_to_string(tmp.path().join(SETTINGS))
            .unwrap()
            .contains(&plan.key));
        assert!(Plan::load(&config(tmp.path(), 5)).is_err());
        assert!(Plan::load(&cfg).unwrap().key == plan.key);
        fs::write(tmp.path().join(SETTINGS), b"invalid").unwrap();
        assert!(Plan::load(&cfg).is_err());
    }
    #[tokio::test]
    async fn encrypted_local_copy_is_restorable_and_never_resets_external_warning() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = config(dir.path(), 1);
        let state = build_state(cfg.clone()).await.unwrap();
        run_locked(&state, false).await.unwrap();
        assert!(!dir.path().join(SETTINGS).exists());
        ensure_initial_admin(&state.auth_db, "demo-admin", "Synthetic-Only!005")
            .await
            .unwrap();
        let mut p = Plan::new(now_unix() - 8 * DAY);
        p.save(&cfg).unwrap();
        run_locked(&state, false).await.unwrap();
        p = Plan::load(&cfg).unwrap();
        assert!(p.error.is_none());
        assert_eq!(p.copies.len(), 1);
        assert!(p.age(now_unix()) >= WINDOW);
        let file = p.latest().unwrap().read(dir.path()).unwrap();
        assert!(open_archive("wrong-phrase", &file).is_err());
        run_locked(&state, false).await.unwrap();
        assert_eq!(Plan::load(&cfg).unwrap().copies.len(), 1);
        assert!(p.mark_manual(&digest(&file)).is_err());
        p.key_saved = true;
        assert!(p.mark_manual("wrong-file").is_err());
        assert_eq!(p.external_at, 0);
        p.mark_manual(&digest(&file)).unwrap();
        assert_eq!(p.external_at, p.local_at);
        p.save(&cfg).unwrap();
        let other = tempfile::tempdir().unwrap();
        let dest = build_state(config(other.path(), 2)).await.unwrap();
        let report = import_bsa_bytes(&dest, &p.key, &file, true, "demo")
            .await
            .unwrap();
        assert!(report.users_replaced);
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&dest.auth_db)
            .await
            .unwrap();
        assert_eq!(count, 1);
        import_bsa_bytes(&state, &p.key, &file, false, "demo")
            .await
            .unwrap();
        p = Plan::load(&cfg).unwrap();
        assert_eq!(p.external_at, 0);
        assert!(p.due(now_unix()));
        assert!(p.latest().is_err());
    }
    #[tokio::test]
    async fn unattended_usb_waits_for_selected_volume_then_verifies_it_once() {
        let dir = tempfile::tempdir().unwrap();
        let medium = tempfile::tempdir().unwrap();
        let cfg = config(dir.path(), 1);
        let state = build_state(cfg.clone()).await.unwrap();
        ensure_initial_admin(&state.auth_db, "demo-admin", "Synthetic-Only!005")
            .await
            .unwrap();
        let mut p = Plan::new(now_unix() - 8 * DAY);
        p.key_saved = true;
        p.usb_id = Some("chosen".into());
        p.save(&cfg).unwrap();
        run_with_media(&state, false, |_| vec![]).await.unwrap();
        let p = Plan::load(&cfg).unwrap();
        assert!(p.pending_usb());
        assert_eq!(p.external_at, 0);
        let device = |id: &str, letter: &str| usb::Medium {
            id: id.into(),
            label: letter.into(),
            root: medium.path().into(),
        };
        run_with_media(&state, false, |_| vec![device("other", "G:")])
            .await
            .unwrap();
        assert_eq!(fs::read_dir(medium.path()).unwrap().count(), 0);
        assert_eq!(Plan::load(&cfg).unwrap().external_at, 0);
        run_with_media(&state, false, |_| vec![device("chosen", "K:")])
            .await
            .unwrap();
        let done = Plan::load(&cfg).unwrap();
        assert!(!done.pending_usb());
        assert_eq!(done.external_kind.as_deref(), Some("usb"));
        assert_eq!(done.external_at, p.local_at);
        assert_eq!(done.copies.len(), 1);
        let name = fs::read_dir(medium.path().join("SmartAssist-Backups"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let actual = fs::read(name).unwrap();
        assert!(open_archive(&p.key, &actual).is_ok());
        assert_eq!(digest(&actual), p.latest().unwrap().sha256);
        run_with_media(&state, false, |_| {
            panic!("completed backup must not poll the device")
        })
        .await
        .unwrap();
        import_bsa_bytes(&state, &p.key, &actual, false, "demo")
            .await
            .unwrap();
        let restored = Plan::load(&cfg).unwrap();
        assert!(restored.usb_id.is_none());
        assert!(!restored.key_saved);
    }
    #[tokio::test]
    async fn rotation_only_touches_managed_copies_and_failure_preserves_history() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = config(dir.path(), 1);
        let state = build_state(cfg.clone()).await.unwrap();
        ensure_initial_admin(&state.auth_db, "demo-admin", "Synthetic-Only!005")
            .await
            .unwrap();
        let mut p = Plan::new(now_unix() - 15 * DAY);
        for n in 0..KEEP {
            let item = Snapshot {
                at: n as i64 + 1,
                sha256: digest(&[n as u8]),
            };
            write_private_file_atomic(&item.path(dir.path()), &[n as u8]).unwrap();
            p.copies.push(item);
        }
        let oldest = p.copies[0].path(dir.path());
        let manual = oldest.parent().unwrap().join("manual.bsa");
        fs::write(&manual, b"synthetic").unwrap();
        p.save(&cfg).unwrap();
        run_locked(&state, false).await.unwrap();
        let p = Plan::load(&cfg).unwrap();
        assert_eq!(p.copies.len(), KEEP);
        assert!(!oldest.exists());
        assert!(manual.exists());
        let path = p.latest().unwrap().path(dir.path());
        fs::write(&path, b"damaged").unwrap();
        assert!(p.latest().unwrap().read(dir.path()).is_err());
        let auto = path.parent().unwrap();
        fs::rename(auto, dir.path().join("offline")).unwrap();
        fs::write(auto, b"synthetic failure").unwrap();
        run_locked(&state, true).await.unwrap();
        let saved = Plan::load(&cfg).unwrap();
        assert_eq!(saved.error.as_deref(), Some("local"));
        assert_eq!(saved.local_at, p.local_at);
        assert_eq!(saved.external_at, 0);
        assert!(!saved.due(now_unix()));
    }
}
