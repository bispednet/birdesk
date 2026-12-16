//! Autonomous store state, SQLite auth/support schema, rate limiting, and audit helpers.

use crate::config::{StoreConfig, StoreMode};
use crate::crypto::{constant_eq, keyed_digest, random_token};
use anyhow::{Context, Result};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use smartassist_core::SmartAssist;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::SqlitePool;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{Mutex, RwLock};

/// Active SmartAssist core instance and its prebuilt Axum subrouters for hot-swap support.
#[derive(Clone)]
pub struct ActiveSmart {
    pub core: Arc<SmartAssist>,
    pub v2_router: axum::Router,
    pub public_router: axum::Router,
}

impl ActiveSmart {
    /// Open `smartassist.sqlite3` with `secret_key` and compose `/birdesk/v2` and public routers.
    pub async fn open(db_path: &Path, secret_key: [u8; 32]) -> Result<Self> {
        let core = Arc::new(SmartAssist::open(db_path, secret_key).await?);
        let directory = smartassist_core::remote_router(core.clone())
            .layer(axum::Extension(smartassist_core::LocalDeviceDirectory));
        let v2_router = smartassist_core::private_router(core.clone())
            .layer(axum::Extension(smartassist_core::LocalCheckout))
            .merge(directory);
        let public_router = smartassist_core::public_router(core.clone());
        Ok(Self {
            core,
            v2_router,
            public_router,
        })
    }
}

/// Shared application state for `smartassist-store`.
pub struct StoreState {
    /// OS-backed exclusive lock released even after a crash. Never remove the lock file.
    pub(crate) _instance_lock: std::fs::File,
    pub config: RwLock<StoreConfig>,
    pub auth_db: SqlitePool,
    pub smart: RwLock<ActiveSmart>,
    pub archive_lock: Mutex<()>,
    pub(crate) backups: crate::backup::Service,
    /// Archive swaps acquire exclusive access; normal HTTP operations retain a reader.
    pub maintenance: RwLock<()>,
    pub recovery_required: std::sync::atomic::AtomicBool,
}

/// Structured HTTP API error rendered cleanly as JSON `{"error": "<code>"}`.
#[derive(Debug)]
pub struct ApiError(pub StatusCode, pub &'static str);

pub type ApiResult<T> = std::result::Result<T, ApiError>;

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(_: sqlx::Error) -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, "database_error")
    }
}

impl From<anyhow::Error> for ApiError {
    fn from(_: anyhow::Error) -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, "internal_error")
    }
}

pub fn bad(code: &'static str) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, code)
}

pub fn denied() -> ApiError {
    ApiError(StatusCode::FORBIDDEN, "forbidden")
}

pub fn unauthorized(code: &'static str) -> ApiError {
    ApiError(StatusCode::UNAUTHORIZED, code)
}

pub fn now_unix() -> i64 {
    chrono::Utc::now().timestamp()
}

pub fn now_rfc3339() -> String {
    chrono::Utc::now().to_rfc3339()
}

/// Open and migrate `store-auth.sqlite3` with safe WAL concurrency defaults.
pub async fn open_auth_db(path: &Path) -> Result<SqlitePool> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Full)
        .busy_timeout(Duration::from_secs(5))
        .foreign_keys(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(8)
        .connect_with(options)
        .await
        .with_context(|| format!("Failed to open auth database {}", path.display()))?;

    for ddl in AUTH_SCHEMA_SQL {
        sqlx::query(*ddl).execute(&pool).await?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(pool)
}

const AUTH_SCHEMA_SQL: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        is_admin INTEGER NOT NULL DEFAULT 0,
        status INTEGER NOT NULL DEFAULT 1,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        csrf TEXT NOT NULL,
        expires INTEGER NOT NULL,
        created INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)",
    "CREATE TABLE IF NOT EXISTS local_time_keys (
        digest TEXT PRIMARY KEY,
        session_id TEXT UNIQUE REFERENCES sessions(id) ON DELETE SET NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS challenges (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS mfa (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        secret TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        pending_expires INTEGER NOT NULL DEFAULT 0,
        last_counter INTEGER NOT NULL DEFAULT -1
    )",
    "CREATE TABLE IF NOT EXISTS recovery (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        hash TEXT NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_recovery_user ON recovery(user_id)",
    "CREATE TABLE IF NOT EXISTS attempts (
        key TEXT PRIMARY KEY,
        count INTEGER NOT NULL,
        reset INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_attempts_reset ON attempts(reset)",
    "CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires)",
    "CREATE INDEX IF NOT EXISTS idx_challenges_expires ON challenges(expires)",
    "CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS support_requests (
        id TEXT PRIMARY KEY,
        number INTEGER UNIQUE NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        device_id TEXT NOT NULL DEFAULT '',
        customer_id TEXT,
        subject TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'new',
        tracking_hash TEXT NOT NULL,
        tracking_expires INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS support_comments (
        id TEXT PRIMARY KEY,
        ticket_id TEXT NOT NULL REFERENCES support_requests(id) ON DELETE CASCADE,
        author TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        internal INTEGER NOT NULL DEFAULT 0
    )",
    "CREATE INDEX IF NOT EXISTS idx_support_comments_ticket ON support_comments(ticket_id,created_at)",
    "CREATE INDEX IF NOT EXISTS idx_support_requests_status ON support_requests(status,number DESC)",
];

/// Ensure a normalized capability object matching frontend `BirdeskAuth.capabilities`.
pub fn capabilities_json(config: &StoreConfig, is_admin: bool, setup_required: bool) -> Value {
    json!({
        "vps_auth_required": false,
        "store_mode": config.mode.as_str(),
        "is_standalone": config.mode == StoreMode::Standalone,
        "local_users": true,
        "can_manage_archive": is_admin,
        "setup_required": setup_required
    })
}

/// Record a rate-limited attempt bucket and reject with `429 Too Many Requests` when exceeded.
pub async fn check_limit(
    pool: &SqlitePool,
    key: &str,
    max: i64,
    window_secs: i64,
) -> ApiResult<()> {
    if key.len() > 256 || max <= 0 || window_secs <= 0 {
        return Err(bad("invalid_rate_limit"));
    }
    let ts = now_unix();
    // One SQLite statement owns the decision and increment. A read-then-write check
    // allowed concurrent requests to all observe the same remaining attempt.
    let count: Option<i64> = sqlx::query_scalar(
        "INSERT INTO attempts(key,count,reset) VALUES(?,1,?)
         ON CONFLICT(key) DO UPDATE SET
           count=CASE WHEN attempts.reset<=? THEN 1 ELSE attempts.count+1 END,
           reset=CASE WHEN attempts.reset<=? THEN excluded.reset ELSE attempts.reset END
         WHERE attempts.reset<=? OR attempts.count<? RETURNING count",
    )
    .bind(key)
    .bind(ts + window_secs)
    .bind(ts)
    .bind(ts)
    .bind(ts)
    .bind(max)
    .fetch_optional(pool)
    .await?;
    // Expired random-username buckets must not accumulate indefinitely.
    sqlx::query("DELETE FROM attempts WHERE reset<=?")
        .bind(ts)
        .execute(pool)
        .await?;
    if count.is_none() {
        return Err(ApiError(StatusCode::TOO_MANY_REQUESTS, "rate_limited"));
    }
    Ok(())
}

/// Append an entry to the local store audit trail.
pub async fn audit_event(pool: &SqlitePool, actor: &str, action: &str, target: &str) -> Result<()> {
    sqlx::query("INSERT INTO audit(created, actor, action, target) VALUES(?, ?, ?, ?)")
        .bind(now_rfc3339())
        .bind(actor)
        .bind(action)
        .bind(target)
        .execute(pool)
        .await?;
    Ok(())
}

/// Verify that mutating requests originate from either `public_url` or the active HTTP `Host`.
pub fn same_origin(config: &StoreConfig, headers: &HeaderMap) -> ApiResult<()> {
    let Some(origin_hdr) = headers.get("origin").and_then(|v| v.to_str().ok()) else {
        // Browsers normally send Origin on state-changing fetch requests; when absent,
        // verify Referer if provided, otherwise rely on CSRF token validation for non-browser clients.
        if let Some(referer) = headers.get("referer").and_then(|v| v.to_str().ok()) {
            return verify_url_authority(config, headers, referer);
        }
        return Ok(());
    };
    if origin_hdr == "null" {
        return Err(ApiError(StatusCode::FORBIDDEN, "csrf_failed"));
    }
    verify_url_authority(config, headers, origin_hdr)
}

fn verify_url_authority(
    config: &StoreConfig,
    _headers: &HeaderMap,
    candidate_url: &str,
) -> ApiResult<()> {
    let parsed = url::Url::parse(candidate_url)
        .map_err(|_| ApiError(StatusCode::FORBIDDEN, "csrf_failed"))?;
    if !matches!(parsed.scheme(), "http" | "https")
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err(ApiError(StatusCode::FORBIDDEN, "csrf_failed"));
    }
    let configured = url::Url::parse(&config.public_url)
        .map_err(|_| ApiError(StatusCode::FORBIDDEN, "csrf_failed"))?;
    // Origin includes scheme: https://host:443 is not http://host:443.
    if parsed.origin() == configured.origin() {
        return Ok(());
    }
    // Preserve convenient localhost/127.0.0.1/::1 access only for a loopback listener.
    if config
        .http_bind
        .parse::<std::net::SocketAddr>()
        .is_ok_and(|a| a.ip().is_loopback())
        && is_loopback_host(parsed.host_str().unwrap_or_default())
        && is_loopback_host(configured.host_str().unwrap_or_default())
        && parsed.scheme() == configured.scheme()
        && parsed.port_or_known_default() == configured.port_or_known_default()
    {
        return Ok(());
    }
    Err(ApiError(StatusCode::FORBIDDEN, "csrf_failed"))
}

fn is_loopback_host(host: &str) -> bool {
    host.eq_ignore_ascii_case("localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

/// Reject DNS-rebinding/Host spoofing before returning HTML, tokens or local data.
/// Missing Host is retained for in-process Router calls; HTTP servers require it on the wire.
pub fn valid_host(config: &StoreConfig, headers: &HeaderMap) -> bool {
    let Some(host) = headers.get(header::HOST).and_then(|v| v.to_str().ok()) else {
        return true;
    };
    if host.contains(['/', '@', '#', '?']) || host.chars().any(char::is_whitespace) {
        return false;
    }
    let scheme = if config.cookie_secure {
        "https"
    } else {
        "http"
    };
    verify_url_authority(config, headers, &format!("{scheme}://{host}")).is_ok()
}

pub const SESSION_TTL_STANDARD_SECS: i64 = 12 * 3600;
pub const SESSION_TTL_REMEMBER_SECS: i64 = 30 * 24 * 3600;

/// Helper to create a new login session row + return `(session_id, csrf_token)`.
pub async fn issue_session(
    pool: &SqlitePool,
    secret_key: &[u8; 32],
    user_id: &str,
) -> Result<(String, String)> {
    issue_session_with_ttl(pool, secret_key, user_id, SESSION_TTL_STANDARD_SECS).await
}

/// Helper to create a new login session row with explicit TTL + return `(session_id, csrf_token)`.
pub async fn issue_session_with_ttl(
    pool: &SqlitePool,
    secret_key: &[u8; 32],
    user_id: &str,
    ttl_secs: i64,
) -> Result<(String, String)> {
    issue_session_for_credentials_with_ttl(pool, secret_key, user_id, None, ttl_secs)
        .await?
        .context("Active user unavailable for new session")
}

/// The credential check and session insertion are one SQLite write. A concurrent
/// password reset either invalidates this issuance or revokes the newly created row.
pub async fn issue_session_for_credentials(
    pool: &SqlitePool,
    secret_key: &[u8; 32],
    user_id: &str,
    expected_hash: Option<&str>,
) -> Result<Option<(String, String)>> {
    issue_session_for_credentials_with_ttl(
        pool,
        secret_key,
        user_id,
        expected_hash,
        SESSION_TTL_STANDARD_SECS,
    )
    .await
}

/// Issues a login session bound to `expected_hash` with an explicit bounded lifetime.
pub async fn issue_session_for_credentials_with_ttl(
    pool: &SqlitePool,
    secret_key: &[u8; 32],
    user_id: &str,
    expected_hash: Option<&str>,
    ttl_secs: i64,
) -> Result<Option<(String, String)>> {
    let bounded_ttl = ttl_secs.clamp(1, SESSION_TTL_REMEMBER_SECS);
    let ts = now_unix();
    sqlx::query("DELETE FROM sessions WHERE expires<=?")
        .bind(ts)
        .execute(pool)
        .await?;
    sqlx::query("DELETE FROM challenges WHERE expires<=?")
        .bind(ts)
        .execute(pool)
        .await?;
    let raw_id = random_token();
    let csrf = random_token();
    let id_hash = keyed_digest(secret_key, &raw_id);
    let inserted = sqlx::query(
        "INSERT INTO sessions(id,user_id,csrf,expires,created)
        SELECT ?,id,?,?,? FROM users WHERE id=? AND status=1 AND (? IS NULL OR password_hash=?)",
    )
    .bind(id_hash)
    .bind(&csrf)
    .bind(ts + bounded_ttl)
    .bind(ts)
    .bind(user_id)
    .bind(expected_hash)
    .bind(expected_hash)
    .execute(pool)
    .await?
    .rows_affected();
    Ok((inserted == 1).then_some((raw_id, csrf)))
}

/// Extract cookie value by name from Cookie header.
pub fn cookie_value<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    let raw = headers.get("cookie")?.to_str().ok()?;
    for part in raw.split(';') {
        let trimmed = part.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if constant_eq(k.trim(), name) {
                return Some(v.trim());
            }
        }
    }
    None
}

/// Build an atomic `VACUUM INTO` temporary snapshot of any SQLite pool.
pub async fn vacuum_into_temp(
    pool: &SqlitePool,
    prefix: &str,
) -> Result<(tempfile::TempDir, Vec<u8>)> {
    let tmp = tempfile::tempdir()?;
    let snap_path = tmp.path().join(format!("{prefix}-snapshot.sqlite3"));
    sqlx::query("VACUUM INTO ?")
        .bind(snap_path.to_string_lossy().as_ref())
        .execute(pool)
        .await?;
    let bytes = tokio::fs::read(&snap_path).await?;
    Ok((tmp, bytes))
}

/// Seed initial admin user if `users` table is empty (used by `init-standalone`/`init-network` CLI).
pub async fn ensure_initial_admin(
    pool: &SqlitePool,
    username: &str,
    password: &str,
) -> Result<bool> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(pool)
        .await?;
    if count > 0 {
        return Ok(false);
    }
    if username.trim().len() < 3
        || username.trim().len() > 100
        || !username
            .trim()
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        || password.chars().count() < 10
        || password.len() > 72
    {
        anyhow::bail!("Invalid administrator name or password (minimum 10 characters, maximum 72 UTF-8 bytes)");
    }
    let pw_hash = crate::crypto::hash_password_async(password).await?;
    let id = uuid::Uuid::new_v4().to_string();
    let stamp = now_rfc3339();
    let created=sqlx::query(
        "INSERT INTO users(id, name, email, is_admin, status, password_hash, created_at, updated_at)
         SELECT ?, ?, '', 1, 1, ?, ?, ? WHERE NOT EXISTS(SELECT 1 FROM users)",
    )
    .bind(&id)
    .bind(username.trim())
    .bind(&pw_hash)
    .bind(&stamp)
    .bind(&stamp)
    .execute(pool)
    .await?.rows_affected();
    if created != 1 {
        return Ok(false);
    }
    audit_event(pool, "system", "admin.initialized", username.trim()).await?;
    Ok(true)
}

/// Validate that a bytes buffer is a readable SQLite SmartAssist database with expected tables.
pub async fn verify_smartassist_sqlite_bytes(bytes: &[u8]) -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let path = tmp.path().join("verify.sqlite3");
    tokio::fs::write(&path, bytes).await?;
    let opts = SqliteConnectOptions::new().filename(&path).read_only(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(opts)
        .await
        .context("Uploaded SmartAssist database is not a valid SQLite file")?;

    let integrity: String = sqlx::query_scalar("PRAGMA quick_check(1)")
        .fetch_one(&pool)
        .await
        .context("SQLite quick_check failed")?;
    if !integrity.eq_ignore_ascii_case("ok") {
        anyhow::bail!("SQLite quick_check reported errors: {integrity}");
    }
    for required_table in ["customers", "repairs", "shop_config"] {
        let present: Option<String> =
            sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
                .bind(required_table)
                .fetch_optional(&pool)
                .await?;
        if present.is_none() {
            anyhow::bail!("Archive SmartAssist database misses required table '{required_table}'");
        }
    }
    smartassist_core::migration::verify_integrity(&pool).await?;
    pool.close().await;
    Ok(())
}
