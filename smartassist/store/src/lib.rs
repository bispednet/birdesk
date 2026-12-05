//! Autonomous SmartAssist Store HTTP server, static UI hosting, and router composition.

pub mod archive;
pub mod auth;
pub mod config;
pub mod crypto;
pub mod mfa;
pub mod store_db;

use crate::archive::{
    export_archive_handler, import_archive_handler, set_store_mode, store_info,
    update_store_options,
};
use crate::auth::{
    audit_events, auth_login, auth_logout, auth_me, auth_setup, comment_ticket, create_user,
    get_ticket, list_tickets, list_users, releases_all, reset_password, update_ticket, update_user,
};
use crate::config::StoreConfig;
use crate::mfa::{mfa_disable, mfa_enroll_confirm, mfa_enroll_start, mfa_status};
use crate::store_db::{check_limit, open_auth_db, ActiveSmart, StoreState};
use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Request, State};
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

static SMARTASSIST_ASSETS: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../workspace");

const MAX_ARCHIVE_UPLOAD_BYTES: usize = 128 * 1024 * 1024;

/// Build initialized `StoreState` backed by `smartassist.sqlite3` and `store-auth.sqlite3`.
pub async fn build_state(config: StoreConfig) -> anyhow::Result<Arc<StoreState>> {
    crypto::init_sodium();
    std::fs::create_dir_all(&config.data_dir)?;
    let auth_db = open_auth_db(&config.auth_db_path()).await?;
    let active_smart = ActiveSmart::open(&config.smartassist_db_path(), config.secret_key).await?;
    Ok(Arc::new(StoreState {
        config: RwLock::new(config),
        auth_db,
        smart: RwLock::new(active_smart),
        archive_lock: Mutex::new(()),
    }))
}

/// Build the complete Axum router for `smartassist-store`.
pub fn build_router(state: Arc<StoreState>) -> Router {
    let protected_v1 = Router::new()
        .route("/auth/logout", post(auth_logout))
        .route("/users", get(list_users).post(create_user))
        .route("/users/{id}", patch(update_user))
        .route("/users/{id}/password", post(reset_password))
        .route("/mfa/status", get(mfa_status))
        .route("/mfa/enroll/start", post(mfa_enroll_start))
        .route("/mfa/enroll/confirm", post(mfa_enroll_confirm))
        .route("/mfa/disable", post(mfa_disable))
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
            "/store/import-archive",
            post(import_archive_handler).layer(DefaultBodyLimit::max(MAX_ARCHIVE_UPLOAD_BYTES)),
        )
        .layer(middleware::from_fn_with_state(state.clone(), require_session));

    let v1 = Router::new()
        .route("/auth/me", get(auth_me))
        .route("/auth/setup", post(auth_setup))
        .route("/auth/login", post(auth_login))
        .route("/health", get(healthz))
        .nest("/public/smartassist", Router::new().fallback(dispatch_public_smartassist))
        .merge(protected_v1);

    let v2 = Router::new().fallback(dispatch_v2);
    let smartassist_api = Router::new()
        .route("/track", get(dispatch_public_track))
        .route("/track/{code}", get(dispatch_public_track))
        .fallback(dispatch_v2);

    Router::new()
        .route("/", get(|| async { Redirect::temporary("/smartassist/") }))
        .route("/smartassist", get(|| async { Redirect::permanent("/smartassist/") }))
        .route("/smartassist/", get(smartassist_index))
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .nest("/smartassist/api", smartassist_api)
        .nest("/birdesk/v1", v1)
        .nest("/birdesk/v2", v2)
        .fallback(smartassist_static_fallback)
        .layer(middleware::from_fn_with_state(state.clone(), security_headers))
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
    let app = build_router(state);
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    Ok(())
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

async fn require_session(
    State(state): State<Arc<StoreState>>,
    mut req: Request,
    next: Next,
) -> Response {
    let method = req.method().as_str().to_owned();
    match auth::authenticate(&state, req.headers(), &method).await {
        Ok(sess) => {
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
    let router = {
        let active = state.smart.read().await;
        active.v2_router.clone()
    };
    let mut clean_req = rebuild_clean_request(req);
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

async fn dispatch_public_track(
    State(state): State<Arc<StoreState>>,
    req: Request,
) -> Response {
    if check_limit(&state.auth_db, "repair-tracking:store", 120, 600)
        .await
        .is_err()
    {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    forward_public_smartassist(state, req).await
}

async fn forward_public_smartassist(state: Arc<StoreState>, req: Request) -> Response {
    let clean_req = rebuild_clean_request(req);
    let router = {
        let active = state.smart.read().await;
        active.public_router.clone()
    };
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
    let smart = state.smart.read().await.core.clone();
    let db_ok = sqlx::query("SELECT 1").execute(&state.auth_db).await.is_ok()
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
    let is_https = state.config.read().await.cookie_secure;
    let mut resp = next.run(req).await;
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
