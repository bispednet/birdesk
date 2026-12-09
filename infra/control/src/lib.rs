//! birdesk identity boundary. Browser, native client and SmartAssist share one authority.
//! No production Python process, no default accounts, no credentials in URLs/logs.
mod auth;
pub mod events;
mod mfa;
mod public;
#[cfg(test)]
mod tests;

use axum::{
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get, post},
    Json, Router,
};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use smartassist_core::{Principal, SmartAssist};
use sodiumoxide::crypto::secretbox;
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    Row, SqlitePool,
};
use std::{path::PathBuf, sync::Arc, time::Duration};
use subtle::ConstantTimeEq;

pub type ApiResult<T> = Result<T, ApiError>;
#[derive(Debug)]
pub struct ApiError(pub StatusCode, pub &'static str);
impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1,"message":self.1}))).into_response()
    }
}
impl From<sqlx::Error> for ApiError {
    fn from(_: sqlx::Error) -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, "database_error")
    }
}
impl From<anyhow::Error> for ApiError {
    fn from(_: anyhow::Error) -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, "operation_failed")
    }
}
pub(crate) fn denied() -> ApiError {
    ApiError(StatusCode::UNAUTHORIZED, "authentication_required")
}
pub(crate) fn bad(code: &'static str) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, code)
}
pub(crate) fn now() -> i64 {
    chrono::Utc::now().timestamp()
}
pub(crate) fn digest(v: impl AsRef<[u8]>) -> String {
    hex::encode(Sha256::digest(v.as_ref()))
}
pub(crate) fn random() -> String {
    let mut b = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}
pub(crate) fn constant(a: &str, b: &str) -> bool {
    a.as_bytes().ct_eq(b.as_bytes()).into()
}

#[derive(Clone)]
pub struct Config {
    pub data_dir: PathBuf,
    pub public_url: String,
    pub native_url: String,
    pub secret: [u8; 32],
    pub bridge_key: String,
    pub development: bool,
    pub require_mfa: bool,
    pub session_seconds: i64,
}
impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        let data_dir =
            PathBuf::from(std::env::var("BIRDESK_DATA_DIR").unwrap_or_else(|_| "./data".into()));
        let development = std::env::var("BIRDESK_ENV").unwrap_or_default() == "development";
        let public_url = std::env::var("BIRDESK_PUBLIC_URL")?
            .trim_end_matches('/')
            .to_owned();
        let u = url::Url::parse(&public_url)?;
        anyhow::ensure!(
            u.host_str().is_some()
                && u.username().is_empty()
                && u.password().is_none()
                && u.query().is_none()
                && u.fragment().is_none()
                && u.path() == "/",
            "BIRDESK_PUBLIC_URL must be an origin"
        );
        anyhow::ensure!(
            u.scheme() == "https" || (development && u.scheme() == "http"),
            "HTTPS required"
        );
        let native_url = std::env::var("BIRDESK_NATIVE_API_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:21114".into());
        let n = url::Url::parse(&native_url)?;
        anyhow::ensure!(
            n.scheme() == "http"
                && n.host_str().is_some_and(|x| x == "127.0.0.1")
                && n.username().is_empty()
                && n.password().is_none()
                && n.path() == "/"
                && n.query().is_none()
                && n.fragment().is_none(),
            "native API must use the IPv4 loopback listener"
        );
        let encoded = std::env::var("BIRDESK_SECRET_KEY")?;
        let bytes = STANDARD
            .decode(&encoded)
            .or_else(|_| base64::engine::general_purpose::URL_SAFE.decode(&encoded))?;
        let secret: [u8; 32] = bytes
            .try_into()
            .map_err(|_| anyhow::anyhow!("BIRDESK_SECRET_KEY must be 32 random bytes, base64"))?;
        let bridge_key = std::env::var("BIRDESK_BRIDGE_KEY")?;
        anyhow::ensure!(bridge_key.len() >= 32, "bridge key too short");
        Ok(Self {
            data_dir,
            public_url: u.origin().ascii_serialization(),
            native_url: n.origin().ascii_serialization(),
            secret,
            bridge_key,
            development,
            require_mfa: std::env::var("BIRDESK_REQUIRE_MFA").unwrap_or_else(|_| "true".into())
                != "false",
            session_seconds: 28800,
        })
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Identity {
    pub id: String,
    pub guid: String,
    pub name: String,
    pub email: String,
    pub is_admin: bool,
}
#[derive(Clone)]
pub struct Session {
    pub user: Identity,
    pub token: String,
    pub csrf: String,
    pub cookie_hash: Option<String>,
    pub native_id: String,
    pub mfa_enrollment_required: bool,
}
pub struct Control {
    pub config: Config,
    pub db: SqlitePool,
    pub smart: Arc<SmartAssist>,
    pub client: reqwest::Client,
    pub(crate) native_db: tokio::sync::OnceCell<SqlitePool>,
}
impl Control {
    pub async fn open(config: Config, smart: Arc<SmartAssist>) -> anyhow::Result<Arc<Self>> {
        sodiumoxide::init().map_err(|_| anyhow::anyhow!("crypto init"))?;
        std::fs::create_dir_all(&config.data_dir)?;
        let path = config.data_dir.join("birdesk-control.sqlite3");
        let db = SqlitePoolOptions::new()
            .max_connections(8)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(&path)
                    .create_if_missing(true)
                    .foreign_keys(true)
                    .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
                    .busy_timeout(Duration::from_secs(5)),
            )
            .await?;
        sqlx::raw_sql(include_str!("schema.sql"))
            .execute(&db)
            .await?;
        // Existing installations predate expiring rate buckets. Do not retain
        // arbitrary login names or invalid public tracking hashes indefinitely.
        let columns = sqlx::query("PRAGMA table_info(rate_limits)")
            .fetch_all(&db)
            .await?;
        if !columns
            .iter()
            .any(|r| r.get::<String, _>("name") == "expires")
        {
            sqlx::query("ALTER TABLE rate_limits ADD COLUMN expires INTEGER NOT NULL DEFAULT 0")
                .execute(&db)
                .await?;
        }
        sqlx::query("CREATE INDEX IF NOT EXISTS rate_limit_expiry ON rate_limits(expires)")
            .execute(&db)
            .await?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
        }
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .build()?;
        Ok(Arc::new(Self {
            config,
            db,
            smart,
            client,
            native_db: tokio::sync::OnceCell::new(),
        }))
    }
    pub(crate) fn seal(&self, plain: &str) -> String {
        let nonce = secretbox::gen_nonce();
        let mut b = nonce.0.to_vec();
        b.extend(secretbox::seal(
            plain.as_bytes(),
            &nonce,
            &secretbox::Key(self.config.secret),
        ));
        STANDARD.encode(b)
    }
    pub(crate) fn unseal(&self, encoded: &str) -> ApiResult<String> {
        let b = STANDARD.decode(encoded).map_err(|_| denied())?;
        if b.len() < secretbox::NONCEBYTES + secretbox::MACBYTES {
            return Err(denied());
        }
        let n = secretbox::Nonce::from_slice(&b[..secretbox::NONCEBYTES]).ok_or_else(denied)?;
        let p = secretbox::open(
            &b[secretbox::NONCEBYTES..],
            &n,
            &secretbox::Key(self.config.secret),
        )
        .map_err(|_| denied())?;
        String::from_utf8(p).map_err(|_| denied())
    }
    pub(crate) async fn native(
        &self,
        method: reqwest::Method,
        path: &str,
        token: Option<&str>,
        body: Option<Value>,
    ) -> ApiResult<Value> {
        let mut r = self
            .client
            .request(method, format!("{}{}", self.config.native_url, path));
        if let Some(t) = token {
            r = r.bearer_auth(t)
        }
        if let Some(b) = body {
            r = r.json(&b)
        }
        let r = r
            .send()
            .await
            .map_err(|_| ApiError(StatusCode::SERVICE_UNAVAILABLE, "native_unavailable"))?;
        let status = r.status();
        if !status.is_success() {
            return Err(if status.as_u16() < 500 {
                denied()
            } else {
                ApiError(StatusCode::SERVICE_UNAVAILABLE, "native_unavailable")
            });
        }
        let bytes = bounded_response(r, 8 * 1024 * 1024).await?;
        let v: Value = serde_json::from_slice(&bytes)
            .map_err(|_| ApiError(StatusCode::BAD_GATEWAY, "native_invalid_response"))?;
        if v.get("error")
            .is_some_and(|v| !v.is_null() && v.as_str() != Some(""))
        {
            return Err(denied());
        }
        if v["msg"].as_str().is_some_and(|s| s.starts_with("error")) {
            return Err(bad("native_operation_rejected"));
        }
        Ok(v)
    }
    pub(crate) async fn identity(&self, token: &str) -> ApiResult<Identity> {
        let v = self
            .native(
                reqwest::Method::POST,
                "/api/currentUser",
                Some(token),
                Some(json!({"id":"","uuid":""})),
            )
            .await?;
        if v.get("active") == Some(&Value::Bool(false))
            || v.get("status").and_then(Value::as_i64) == Some(0)
        {
            return Err(denied());
        }
        let guid = v
            .get("guid")
            .or_else(|| v.get("id"))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(denied)?
            .to_owned();
        Ok(Identity {
            id: guid.clone(),
            guid,
            name: v["name"].as_str().unwrap_or_default().into(),
            email: v["email"].as_str().unwrap_or_default().into(),
            is_admin: v["admin"]
                .as_bool()
                .or_else(|| v["is_admin"].as_bool())
                .unwrap_or(false),
        })
    }
    pub(crate) async fn audit(&self, actor: &str, event: &str, subject: &str) -> ApiResult<()> {
        sqlx::query("INSERT INTO audit(id,at,actor,event,subject) VALUES(?,?,?,?,?)")
            .bind(uuid::Uuid::new_v4().to_string())
            .bind(now())
            .bind(actor)
            .bind(event)
            .bind(subject)
            .execute(&self.db)
            .await?;
        Ok(())
    }
    pub async fn rate_limit_tracking(&self, ip: String) -> ApiResult<()> {
        self.limit(&format!("repair-tracking:{ip}"), 120, 600).await
    }
    pub(crate) async fn limit(&self, bucket: &str, max: i64, seconds: i64) -> ApiResult<()> {
        let window = now() / seconds;
        let key = digest(bucket);
        let count:i64=sqlx::query_scalar("INSERT INTO rate_limits(bucket,window,count,expires) VALUES(?,?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN window=excluded.window THEN count+1 ELSE 1 END,window=excluded.window,expires=excluded.expires RETURNING count").bind(key).bind(window).bind((window+1)*seconds).fetch_one(&self.db).await?;
        if count > max {
            return Err(ApiError(StatusCode::TOO_MANY_REQUESTS, "rate_limited"));
        }
        Ok(())
    }

    /// Delete only expired authentication/abuse-control state. Business records,
    /// signed device events and audit history are deliberately retained.
    pub async fn maintenance(&self) -> anyhow::Result<()> {
        let mut tx = self.db.begin().await?;
        for statement in [
            "DELETE FROM sessions WHERE expires<=?",
            "DELETE FROM tokens WHERE expires<=?",
            "DELETE FROM challenges WHERE expires<=?",
            "DELETE FROM rate_limits WHERE expires<=?",
            "DELETE FROM support_request_keys WHERE expires<=?",
        ] {
            sqlx::query(statement).bind(now()).execute(&mut *tx).await?;
        }
        sqlx::query("DELETE FROM auth_grants WHERE expires<?")
            .bind(now() - 600)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}

pub(crate) async fn bounded_response(
    mut response: reqwest::Response,
    max: usize,
) -> ApiResult<Vec<u8>> {
    if response.content_length().is_some_and(|n| n > max as u64) {
        return Err(ApiError(
            StatusCode::BAD_GATEWAY,
            "native_response_too_large",
        ));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| ApiError(StatusCode::BAD_GATEWAY, "native_invalid_response"))?
    {
        if bytes.len().saturating_add(chunk.len()) > max {
            return Err(ApiError(
                StatusCode::BAD_GATEWAY,
                "native_response_too_large",
            ));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
pub(crate) fn same_origin(c: &Control, h: &HeaderMap) -> ApiResult<()> {
    if h.get("origin").is_some_and(|v| {
        v.to_str().ok().map(|s| s.trim_end_matches('/')) != Some(c.config.public_url.as_str())
    }) || h.get("sec-fetch-site").is_some_and(|v| v == "cross-site")
    {
        return Err(ApiError(StatusCode::FORBIDDEN, "origin_rejected"));
    }
    Ok(())
}
pub(crate) fn bearer(h: &HeaderMap) -> Option<&str> {
    h.get("authorization")?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
        .filter(|s| !s.is_empty() && s.len() < 4096)
}
pub(crate) fn cookie(h: &HeaderMap) -> Option<&str> {
    h.get("cookie")?
        .to_str()
        .ok()?
        .split(';')
        .map(str::trim)
        .find_map(|s| s.strip_prefix("birdesk_session="))
        .filter(|s| s.len() < 128)
}

pub async fn protect(
    State(c): State<Arc<Control>>,
    mut r: Request,
    next: Next,
) -> ApiResult<Response> {
    let s = auth::authenticate(&c, r.headers(), r.method().as_str()).await?;
    if s.mfa_enrollment_required
        && ![
            "/birdesk/v1/auth/me",
            "/birdesk/v1/auth/logout",
            "/birdesk/v1/auth/password",
            "/birdesk/v1/mfa/status",
            "/birdesk/v1/mfa/enroll/start",
            "/birdesk/v1/mfa/enroll/confirm",
        ]
        .contains(&r.uri().path())
    {
        return Err(ApiError(StatusCode::FORBIDDEN, "mfa_enrollment_required"));
    }
    if r.method() == "POST"
        && (r.uri().path() == "/sessions" || r.uri().path() == "/birdesk/v2/sessions")
    {
        events::sync_devices(c.clone()).await.map_err(|_| {
            ApiError(
                StatusCode::SERVICE_UNAVAILABLE,
                "native_inventory_unavailable",
            )
        })?;
    }
    r.extensions_mut().insert(Principal {
        id: s.user.id.clone(),
        name: s.user.name.clone(),
        is_admin: s.user.is_admin,
    });
    r.extensions_mut().insert(s);
    Ok(next.run(r).await)
}
pub fn protected(router: Router, c: Arc<Control>) -> Router {
    router.layer(middleware::from_fn_with_state(c, protect))
}
pub fn router(c: Arc<Control>) -> Router {
    let private = Router::new()
        .route("/birdesk/v1/auth/me", get(auth::me))
        .route("/birdesk/v1/auth/logout", post(auth::logout))
        .route("/birdesk/v1/auth/password", post(auth::change_password))
        .route("/birdesk/v1/mfa/status", get(mfa::status))
        .route("/birdesk/v1/mfa/enroll/start", post(mfa::enroll_start))
        .route("/birdesk/v1/mfa/enroll/confirm", post(mfa::enroll_confirm))
        .route("/birdesk/v1/mfa/disable", post(mfa::disable))
        .route(
            "/birdesk/v1/mfa/recovery/regenerate",
            post(mfa::regenerate_recovery),
        )
        .route(
            "/birdesk/v1/users",
            get(auth::users).post(auth::create_user),
        )
        .route(
            "/birdesk/v1/users/{id}",
            axum::routing::patch(auth::update_user),
        )
        .route("/birdesk/v1/audit", get(auth::audit_list))
        .route("/birdesk/v1/releases/all", get(public::all_releases))
        .route("/birdesk/v1/tickets", get(public::tickets))
        .route(
            "/birdesk/v1/tickets/{id}",
            get(public::ticket).patch(public::ticket_update),
        )
        .route(
            "/birdesk/v1/tickets/{id}/comments",
            post(public::ticket_comment),
        )
        .with_state(c.clone());
    let public=Router::new()
  .route("/birdesk/v1/auth/login",post(auth::login))
  .route("/api/login",post(auth::desktop_login))
  .route("/api/login-options",get(||async{Json(json!([]))}))
  .route("/birdesk/v1/auth/native-session",get(auth::native_session))
  .route("/api/{*path}",any(auth::proxy))
  .route("/birdesk/v1/internal/authorize",post(events::authorize))
  .route("/birdesk/v2/device-events",post(events::device_event))
  .route("/birdesk/v1/public/settings",get(public::settings))
  .route("/birdesk/v1/public/releases",get(public::releases))
  .route("/birdesk/v1/public/requests",post(public::request_support))
  .route("/birdesk/v1/settings",get(public::settings))
  .route("/birdesk/v1/releases",get(public::releases))
  .route("/birdesk/v1/downloads/{id}",get(public::download))
  .route("/birdesk/v1/support-request",post(public::request_support))
  .route("/birdesk/v1/track",post(public::track_body))
  .route("/birdesk/v1/track/comments",post(public::track_comment_body))
  .route("/birdesk/v1/track/{token}",get(public::track))
  .route("/birdesk/v1/track/{token}/comments",post(public::track_comment))
  .route("/healthz",get(||async{Json(json!({"ok":true,"version":env!("CARGO_PKG_VERSION"),"runtime":"rust-monolith"}))}))
  .route("/readyz",get(public::ready)).with_state(c.clone());
    public.merge(protected(private, c))
}
pub async fn security_headers(r: Request, next: Next) -> Response {
    let mut response = next.run(r).await;
    let h = response.headers_mut();
    for (k,v) in [("x-content-type-options","nosniff"),("referrer-policy","no-referrer"),("x-frame-options","DENY"),("permissions-policy","camera=(), microphone=(), geolocation=()"),("content-security-policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'")] {h.insert(http::header::HeaderName::from_static(k),http::HeaderValue::from_static(v));}
    // Public embedded assets set their own validators/cache policy. Every API
    // response remains no-store unless its handler explicitly says otherwise.
    h.entry(http::header::CACHE_CONTROL)
        .or_insert(http::HeaderValue::from_static("no-store"));
    response
}
