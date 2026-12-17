//! Autonomous SmartAssist Store HTTP server, static UI hosting, and router composition.

pub mod archive;
pub mod auth;
mod backup;
pub mod config;
pub mod crypto;
mod local_time;
pub mod mfa;
pub mod store_db;

use crate::archive::{
    export_archive_handler, import_archive_handler, set_store_mode, store_info,
    update_store_options,
};
use crate::auth::{
    audit_events, auth_login, auth_logout, auth_me, auth_setup, change_password, comment_ticket,
    create_user, get_ticket, list_tickets, list_users, releases_all, reset_password, update_ticket,
    update_user,
};
use crate::config::StoreConfig;
use crate::mfa::{
    mfa_disable, mfa_enroll_confirm, mfa_enroll_start, mfa_regenerate_recovery, mfa_status,
};
use crate::store_db::{check_limit, open_auth_db, ActiveSmart, StoreState};
use axum::body::Body;
use axum::extract::{ConnectInfo, DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use include_dir::{include_dir, Dir};
use serde_json::json;
use smartassist_core::Principal;
use std::sync::Arc;
use tokio::sync::{Mutex, RwLock};
use tower::ServiceExt;

static SMARTASSIST_ASSETS: Dir<'_> = include_dir!("$OUT_DIR/smartassist-assets");

const MAX_ARCHIVE_UPLOAD_BYTES: usize = 128 * 1024 * 1024;

/// Build initialized `StoreState` backed by `smartassist.sqlite3` and `store-auth.sqlite3`.
pub async fn build_state(config: StoreConfig) -> anyhow::Result<Arc<StoreState>> {
    crypto::init_sodium();
    config::validate_bind(&config.http_bind, config.mode)?;
    config::validate_public_url(&config.public_url)?;
    std::fs::create_dir_all(&config.data_dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&config.data_dir, std::fs::Permissions::from_mode(0o700))?;
    }
    let lock_path = config.data_dir.join("store.instance.lock");
    let mut lock_options = std::fs::OpenOptions::new();
    lock_options
        .read(true)
        .write(true)
        .create(true)
        .truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        lock_options.mode(0o600);
    }
    let instance_lock = lock_options.open(lock_path)?;
    instance_lock.try_lock().map_err(|_|anyhow::anyhow!("Another SmartAssist Store uses this data directory; stop it before offline administration"))?;
    archive::recover_interrupted_import(&config.data_dir).await?;
    let auth_db = open_auth_db(&config.auth_db_path()).await?;
    let active_smart = ActiveSmart::open(&config.smartassist_db_path(), config.secret_key).await?;
    Ok(Arc::new(StoreState {
        _instance_lock: instance_lock,
        config: RwLock::new(config),
        auth_db,
        smart: RwLock::new(active_smart),
        archive_lock: Mutex::new(()),
        backups: backup::Service::default(),
        maintenance: RwLock::new(()),
        recovery_required: std::sync::atomic::AtomicBool::new(false),
    }))
}

/// Build the complete Axum router for `smartassist-store`.
pub fn build_router(state: Arc<StoreState>) -> Router {
    let protected_v1 = Router::new()
        .route("/local-time/pair", post(local_time::pair))
        .route("/auth/logout", post(auth_logout))
        .route("/auth/password", post(change_password))
        .route("/users", get(list_users).post(create_user))
        .route("/users/{id}", patch(update_user))
        .route("/users/{id}/password", post(reset_password))
        .route("/mfa/status", get(mfa_status))
        .route("/mfa/enroll/start", post(mfa_enroll_start))
        .route("/mfa/enroll/confirm", post(mfa_enroll_confirm))
        .route("/mfa/disable", post(mfa_disable))
        .route("/mfa/recovery/regenerate", post(mfa_regenerate_recovery))
        .route("/tickets", get(list_tickets))
        .route("/tickets/{id}", get(get_ticket).patch(update_ticket))
        .route("/tickets/{id}/comments", post(comment_ticket))
        .route("/audit-events", get(audit_events))
        .route("/releases/all", get(releases_all))
        .route("/store/info", get(store_info))
        .route("/store/mode", post(set_store_mode))
        .route("/store/options", post(update_store_options))
        .route("/store/export", post(export_archive_handler))
        .route(
            "/store/backups",
            get(backup::status)
                .post(backup::action)
                .layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            "/store/import-archive",
            post(import_archive_handler).layer(DefaultBodyLimit::max(MAX_ARCHIVE_UPLOAD_BYTES)),
        )
        .layer(middleware::from_fn_with_state(
            state.clone(),
            require_session,
        ));

    let v1 = Router::new()
        .route(
            "/local-time/events",
            post(local_time::event).layer(DefaultBodyLimit::max(1024)),
        )
        .route("/auth/me", get(auth_me))
        .route("/auth/setup", post(auth_setup))
        .route("/auth/login", post(auth_login))
        .route("/health", get(healthz))
        .nest(
            "/public/smartassist",
            Router::new()
                .route(
                    "/track",
                    get(dispatch_public_smartassist).post(dispatch_public_smartassist),
                )
                .route("/track/{code}", get(dispatch_public_smartassist)),
        )
        .merge(protected_v1);

    let v2 = Router::new().fallback(dispatch_v2);
    let smartassist_api = Router::new()
        .route("/identity", get(dispatch_public_smartassist))
        .route(
            "/track",
            get(dispatch_public_track).post(dispatch_public_track),
        )
        .route("/track/{code}", get(dispatch_public_track))
        .fallback(dispatch_v2);

    Router::new()
        .route("/", get(|| async { Redirect::temporary("/smartassist/") }))
        .route(
            "/smartassist",
            get(|| async { Redirect::permanent("/smartassist/") }),
        )
        .route("/smartassist/", get(smartassist_index))
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .nest("/smartassist/api", smartassist_api)
        .nest("/birdesk/v1", v1)
        .nest("/birdesk/v2", v2)
        .fallback(smartassist_static_fallback)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            security_headers,
        ))
        .with_state(state)
}

/// Bind TCP listener from `state.config.http_bind` and serve until shutdown signal.
pub async fn serve(state: Arc<StoreState>) -> anyhow::Result<()> {
    let cfg = state.config.read().await.clone();
    let listener = tokio::net::TcpListener::bind(&cfg.http_bind).await?;
    eprintln!(
        "smartassist-store ({}) listening on http://{} -> {}/smartassist/",
        cfg.mode.as_str(),
        cfg.http_bind,
        cfg.public_url.trim_end_matches('/')
    );
    let expiry = tokio::spawn(local_time::expire(state.clone()));
    let backups = tokio::spawn(backup::schedule(state.clone()));
    let app = build_router(state);
    let result = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await;
    expiry.abort();
    backups.abort();
    result?;
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut signal) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            signal.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! { _ = ctrl_c => {}, _ = terminate => {} }
}

async fn require_session(
    State(state): State<Arc<StoreState>>,
    mut req: Request,
    next: Next,
) -> Response {
    let method = req.method().as_str().to_owned();
    match auth::authenticate(&state, req.headers(), &method).await {
        Ok(sess) => {
            let path = req
                .uri()
                .path()
                .strip_prefix("/birdesk/v1")
                .unwrap_or(req.uri().path());
            if !matches!(
                path,
                "/auth/logout"
                    | "/auth/password"
                    | "/mfa/status"
                    | "/mfa/enroll/start"
                    | "/mfa/enroll/confirm"
            ) {
                if let Err(err) = auth::require_business_access(&sess) {
                    return err.into_response();
                }
            }
            req.extensions_mut().insert(sess);
            next.run(req).await
        }
        Err(err) => err.into_response(),
    }
}

async fn dispatch_v2(State(state): State<Arc<StoreState>>, req: Request) -> Response {
    let method = req.method().as_str().to_owned();
    let sess = match auth::authenticate(&state, req.headers(), &method).await {
        Ok(s) => s,
        Err(err) => return err.into_response(),
    };
    if let Err(err) = auth::require_business_access(&sess) {
        return err.into_response();
    }
    // Keep the read guard until dispatch completes. Archive import must wait for
    // in-flight handlers before closing/replacing their connection pool.
    let active = state.smart.read().await;
    let router = active.v2_router.clone();
    let mut clean_req = rebuild_clean_request(req);
    // The operator roster belongs to the active Store, never to an imported
    // workshop database. Expose only active identifiers and display names.
    let path = clean_req.uri().path();
    let need_directory = match method.as_str() {
        "GET" => matches!(path, "/meta" | "/stats" | "/repairs"),
        "PUT" => path == "/workshop-options" || path.starts_with("/repairs/"),
        "POST" => {
            path == "/repairs" || (path.starts_with("/repairs/") && path.ends_with("/status"))
        }
        _ => false,
    };
    if need_directory {
        // The dashboard and status shortcuts need only the one/two threshold.
        // Avoid loading and sorting the whole directory on each refresh.
        let query = if matches!(path, "/stats" | "/workshop-options")
            || (method == "GET" && path == "/repairs")
            || path.ends_with("/status")
        {
            "SELECT id,name FROM users WHERE status=1 LIMIT 2"
        } else {
            "SELECT id,name FROM users WHERE status=1 ORDER BY name COLLATE NOCASE,id"
        };
        let rows = sqlx::query_as::<_, (String, String)>(query)
            .fetch_all(&state.auth_db)
            .await;
        let Ok(rows) = rows else {
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        };
        clean_req
            .extensions_mut()
            .insert(smartassist_core::OperatorDirectory(rows));
    }
    clean_req.extensions_mut().insert(Principal {
        id: sess.user.id,
        name: sess.user.name,
        is_admin: sess.user.is_admin,
    });
    match router.oneshot(clean_req).await {
        Ok(resp) => resp,
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn dispatch_public_smartassist(
    State(state): State<Arc<StoreState>>,
    req: Request,
) -> Response {
    forward_public_smartassist(state, req).await
}

async fn dispatch_public_track(State(state): State<Arc<StoreState>>, req: Request) -> Response {
    forward_public_smartassist(state, req).await
}

async fn forward_public_smartassist(state: Arc<StoreState>, req: Request) -> Response {
    let peer = req
        .extensions()
        .get::<ConnectInfo<std::net::SocketAddr>>()
        .map(|info| info.0.ip().to_string())
        .unwrap_or_else(|| "local".into());
    if let Err(err) =
        check_limit(&state.auth_db, &format!("repair-tracking:{peer}"), 120, 600).await
    {
        return err.into_response();
    }
    let clean_req = rebuild_clean_request(req);
    let active = state.smart.read().await;
    let router = active.public_router.clone();
    match router.oneshot(clean_req).await {
        Ok(resp) => resp,
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// Strip outer router `UrlParams` / `MatchedPath` extensions before dispatching into inner subrouter.
fn rebuild_clean_request(req: Request) -> Request {
    let (parts, body) = req.into_parts();
    let mut next = Request::new(body);
    *next.method_mut() = parts.method;
    *next.uri_mut() = parts.uri;
    *next.version_mut() = parts.version;
    *next.headers_mut() = parts.headers;
    next
}

async fn healthz(State(state): State<Arc<StoreState>>) -> impl IntoResponse {
    let cfg = state.config.read().await.clone();
    Json(json!({
        "ok": true,
        "service": "smartassist-store",
        "mode": cfg.mode.as_str()
    }))
}

async fn readyz(State(state): State<Arc<StoreState>>) -> Response {
    let cfg = state.config.read().await.clone();
    let active = state.smart.read().await;
    let smart = &active.core;
    let db_ok = !state
        .recovery_required
        .load(std::sync::atomic::Ordering::Acquire)
        && sqlx::query("SELECT 1")
            .execute(&state.auth_db)
            .await
            .is_ok()
        && sqlx::query("SELECT 1").execute(smart.pool()).await.is_ok();
    if db_ok {
        Json(json!({ "ready": true, "mode": cfg.mode.as_str() })).into_response()
    } else {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "ready": false, "mode": cfg.mode.as_str() })),
        )
            .into_response()
    }
}

async fn smartassist_index() -> Response {
    serve_asset("index.html")
}

async fn smartassist_static_fallback(req: Request) -> Response {
    if !matches!(*req.method(), http::Method::GET | http::Method::HEAD) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(rel) = req.uri().path().strip_prefix("/smartassist/") else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let clean = rel.trim_start_matches('/');
    if clean.is_empty() {
        return serve_asset("index.html");
    }
    if clean.contains("..") || clean.contains('\\') || clean.starts_with("tests/") {
        return StatusCode::NOT_FOUND.into_response();
    }
    serve_asset(clean)
}

fn serve_asset(rel: &str) -> Response {
    let Some(file) = SMARTASSIST_ASSETS.get_file(rel) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mime = match rel.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "woff2" => "font/woff2",
        "json" => "application/json; charset=utf-8",
        _ => "application/octet-stream",
    };
    let mut resp = Response::new(Body::from(file.contents()));
    resp.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
    resp.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-store, must-revalidate"),
    );
    resp
}

async fn security_headers(
    State(state): State<Arc<StoreState>>,
    req: Request,
    next: Next,
) -> Response {
    let cfg = state.config.read().await.clone();
    let is_https = cfg.cookie_secure;
    let operational_probe = matches!(
        req.uri().path(),
        "/healthz" | "/readyz" | "/birdesk/v1/health"
    );
    if !operational_probe && !store_db::valid_host(&cfg, req.headers()) {
        return (
            StatusCode::MISDIRECTED_REQUEST,
            Json(json!({"error":"untrusted_host"})),
        )
            .into_response();
    }
    let private_response = req.uri().path().starts_with("/birdesk/")
        || req.uri().path().starts_with("/smartassist/api");
    if state
        .recovery_required
        .load(std::sync::atomic::Ordering::Acquire)
        && !operational_probe
    {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({"error":"recovery_required"})),
        )
            .into_response();
    }
    // Store administration methods take archive_lock before their own maintenance
    // lease. Excluding them here keeps a single lock order and prevents deadlocks.
    let _maintenance = if req.uri().path().starts_with("/birdesk/v1/store/") {
        None
    } else {
        Some(state.maintenance.read().await)
    };
    let mut resp = next.run(req).await;
    if private_response {
        resp.headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        resp.headers_mut()
            .insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
    }
    let h = resp.headers_mut();
    h.insert(
        "X-Content-Type-Options",
        HeaderValue::from_static("nosniff"),
    );
    h.insert("X-Frame-Options", HeaderValue::from_static("DENY"));
    h.insert("Referrer-Policy", HeaderValue::from_static("no-referrer"));
    h.insert(
        "Permissions-Policy",
        HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
    );
    h.insert(
        "Content-Security-Policy",
        HeaderValue::from_static(
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        ),
    );
    if is_https {
        h.insert(
            "Strict-Transport-Security",
            HeaderValue::from_static("max-age=31536000"),
        );
    }
    resp
}
