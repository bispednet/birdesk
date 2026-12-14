//! Synthetic loopback observations. No remote transport or installed Store.
use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use smartassist_store::{
    build_router, build_state,
    config::{StoreConfig, StoreMode},
    store_db::now_unix,
};
use tower::ServiceExt;

const ORIGIN: &str = "http://127.0.0.1:8095";
const PAIR: &str = "/birdesk/v1/local-time/pair";
const EVENTS: &str = "/birdesk/v1/local-time/events";

fn post(url: &str, data: Value) -> Request<Body> {
    Request::builder()
        .method("POST")
        .uri(url)
        .extension(ConnectInfo::<std::net::SocketAddr>(
            "127.0.0.1:4567".parse().unwrap(),
        ))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::to_vec(&data).unwrap()))
        .unwrap()
}

async fn send(app: &Router, req: Request<Body>, status: u16) -> Value {
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::from_u16(status).unwrap());
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap()
    }
}

fn observation(key: &str, id: &str, start: i64, kind: &str, elapsed: u64) -> Request<Body> {
    let mut req = post(
        EVENTS,
        json!({"device_id":"012345678","session_id":id,
        "started_at":start,"kind":kind,"elapsed_ms":elapsed*1000}),
    );
    req.headers_mut()
        .insert("authorization", format!("Bearer {key}").parse().unwrap());
    req
}

#[tokio::test]
async fn scoped_pairing_parallel_desktops_replay_and_logout() {
    let dir = tempfile::tempdir().unwrap();
    let state = build_state(StoreConfig::for_dir(
        dir.path().into(),
        StoreMode::Standalone,
        "127.0.0.1:8095".into(),
        ORIGIN.into(),
        [41u8; 32],
    ))
    .await
    .unwrap();
    let app = build_router(state.clone());
    let mut setup = post(
        "/birdesk/v1/auth/setup",
        json!({"username":"demo","password":uuid::Uuid::new_v4().to_string()}),
    );
    setup
        .headers_mut()
        .insert("origin", ORIGIN.parse().unwrap());
    let auth = app.clone().oneshot(setup).await.unwrap();
    assert!(auth.status().is_success());
    let cookie = auth.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    let response: Value =
        serde_json::from_slice(&auth.into_body().collect().await.unwrap().to_bytes()).unwrap();
    let csrf: axum::http::HeaderValue = response["csrf_token"].as_str().unwrap().parse().unwrap();
    let authorized = |path: &str| {
        let mut req = post(path, json!({}));
        req.headers_mut().insert("origin", ORIGIN.parse().unwrap());
        req.headers_mut().insert("cookie", cookie.parse().unwrap());
        req.headers_mut().insert("x-csrf-token", csrf.clone());
        req
    };
    send(&app, post(PAIR, json!({})), 401).await;
    let mut req = authorized(PAIR);
    req.headers_mut().remove("x-csrf-token");
    send(&app, req, 403).await;
    let pair = send(&app, authorized(PAIR), 200).await;
    let key = pair["token"].as_str().unwrap();
    assert!(send(&app, authorized(PAIR), 200).await == pair);
    let mut forbidden = Request::builder()
        .uri("/birdesk/v2/reports")
        .body(Body::empty())
        .unwrap();
    forbidden
        .headers_mut()
        .insert("authorization", format!("Bearer {key}").parse().unwrap());
    send(&app, forbidden, 401).await;
    let a = uuid::Uuid::new_v4().to_string();
    let b = uuid::Uuid::new_v4().to_string();
    let t = now_unix() - 60;
    let event =
        |id: &str, offset, kind: &str, elapsed| observation(key, id, t + offset, kind, elapsed);
    send(&app, observation(&"0".repeat(64), &a, t, "start", 0), 401).await;
    send(&app, event(&a, 0, "end", 50), 404).await;
    send(&app, event(&a, 0, "start", 0), 204).await;
    send(&app, event(&a, 0, "start", 0), 204).await;
    send(&app, event(&b, 20, "start", 0), 204).await;
    send(&app, event(&a, 0, "heartbeat", 30), 204).await;
    send(&app, event(&a, 0, "heartbeat", 20), 204).await;
    send(&app, event(&a, 0, "heartbeat", 1200), 400).await;
    send(&app, event(&a, 0, "end", 40), 204).await;
    send(&app, event(&a, 0, "end", 40), 204).await;
    send(&app, event(&a, 0, "heartbeat", 50), 204).await;
    send(&app, event(&b, 20, "heartbeat", 20), 204).await;
    let req = Request::builder()
        .uri("/birdesk/v2/reports")
        .header("cookie", &cookie)
        .body(Body::empty())
        .unwrap();
    let report = send(&app, req, 200).await;
    assert_eq!(report["summary"]["sessions"], 2);
    assert_eq!(report["summary"]["actual_seconds"], 60);
    assert_eq!(report["summary"]["technician_clock_seconds"], 40);
    assert_eq!(report["summary"]["billable_minutes"], 0);
    assert_eq!(report["entries"][0]["state"], "active");
    assert_eq!(report["entries"][1]["state"], "closed");
    assert!(app
        .clone()
        .oneshot(authorized("/birdesk/v1/auth/logout"))
        .await
        .unwrap()
        .status()
        .is_success());
    send(
        &app,
        event(&uuid::Uuid::new_v4().to_string(), 30, "start", 0),
        401,
    )
    .await;
    send(&app, event(&b, 20, "end", 40), 204).await;
    state.config.write().await.mode = StoreMode::Network;
    send(&app, event(&b, 20, "end", 40), 403).await;
}
