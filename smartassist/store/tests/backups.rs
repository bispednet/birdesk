//! End-to-end Store API with a disposable administrator and database.
use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{Request, StatusCode},
    response::Response,
    Router,
};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use smartassist_store::{
    build_router, build_state,
    config::{StoreConfig, StoreMode},
};
use tower::ServiceExt;
struct TestApp {
    router: Router,
    cookie: String,
    csrf: String,
}
async fn bytes(r: Response) -> Vec<u8> {
    r.into_body().collect().await.unwrap().to_bytes().to_vec()
}
impl TestApp {
    async fn call(&self, local: bool, action: Value) -> Response {
        let mut req = Request::builder()
            .uri("/birdesk/v1/store/backups")
            .header("host", "127.0.0.1:8095")
            .header("cookie", &self.cookie)
            .header("x-csrf-token", &self.csrf)
            .header("origin", "http://127.0.0.1:8095");
        if local {
            req = req.extension(ConnectInfo::<std::net::SocketAddr>(
                "127.0.0.1:41000".parse().unwrap(),
            ));
        }
        let req = if action.is_null() {
            req.body(Body::empty())
        } else {
            req.method("POST")
                .header("content-type", "application/json")
                .body(Body::from(action.to_string()))
        }
        .unwrap();
        self.router.clone().oneshot(req).await.unwrap()
    }
    async fn get(&self, local: bool) -> Value {
        let r = self.call(local, Value::Null).await;
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()["cache-control"], "no-store");
        serde_json::from_slice(&bytes(r).await).unwrap()
    }
}
#[tokio::test]
async fn backup_api_requires_local_reauthentication_and_verified_external_copy() {
    let tmp = tempfile::tempdir().unwrap();
    let cfg = StoreConfig::for_dir(
        tmp.path().to_owned(),
        StoreMode::Standalone,
        "127.0.0.1:8095".into(),
        "http://127.0.0.1:8095".into(),
        [54; 32],
    );
    let state = build_state(cfg).await.unwrap();
    let router = build_router(state.clone());
    let pw = "Synthetic-Only!005";
    let setup = router
        .clone()
        .oneshot(
            Request::builder()
                .uri("/birdesk/v1/auth/setup")
                .method("POST")
                .header("content-type", "application/json")
                .header("origin", "http://127.0.0.1:8095")
                .body(Body::from(
                    json!({"username":"demo-backup","password":pw}).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(setup.status(), StatusCode::OK);
    let cookie = setup.headers()["set-cookie"]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();
    let setup: Value = serde_json::from_slice(&bytes(setup).await).unwrap();
    let csrf = setup["csrf_token"].as_str().unwrap().to_string();
    let mut t = TestApp {
        router,
        cookie,
        csrf: String::new(),
    };
    let run = json!({"action":"run"});
    assert_eq!(
        t.call(true, run.clone()).await.status(),
        StatusCode::FORBIDDEN
    );
    t.csrf = csrf;
    let initial = t.get(true).await;
    assert_eq!(initial["interval_days"], 7);
    assert_eq!(initial["local_admin"], true);
    assert_eq!(initial["enabled"], true);
    assert_eq!(initial["google_configured"], false);
    assert_eq!(initial["usb_paired"], false);
    assert_eq!(t.get(false).await["usb_options"], json!([]));
    assert_eq!(
        t.call(
            false,
            json!({"action":"usb_pair","id":"invalid","password":pw})
        )
        .await
        .status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(t.get(false).await["local_admin"], false);
    assert_eq!(
        t.call(true, json!({"action":"key_saved"})).await.status(),
        StatusCode::BAD_REQUEST
    );
    let key = json!({"action":"key","password":pw});
    assert_eq!(
        t.call(false, key.clone()).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        t.call(true, json!({"action":"key","password":"wrong"}))
            .await
            .status(),
        StatusCode::BAD_REQUEST
    );
    let result = t.call(true, key).await;
    assert_eq!(result.status(), StatusCode::OK);
    let secret: Value = serde_json::from_slice(&bytes(result).await).unwrap();
    assert!(secret["key"].as_str().unwrap().len() >= 32);
    assert_eq!(
        t.call(true, json!({"action":"key_saved"})).await.status(),
        StatusCode::OK
    );
    assert_eq!(
        t.call(
            true,
            json!({"action":"usb_pair","id":"invalid","password":pw})
        )
        .await
        .status(),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(t.call(true,json!({"action":"connect","password":pw,"client":{"installed":{"client_id":"test.apps.googleusercontent.com"}}})).await.status(),StatusCode::BAD_REQUEST);
    assert_eq!(t.call(true, run).await.status(), StatusCode::OK);
    tokio::time::timeout(std::time::Duration::from_secs(30), async {
        while t.get(true).await["busy"] == true {
            tokio::time::sleep(std::time::Duration::from_millis(40)).await;
        }
    })
    .await
    .unwrap();
    let status = t.get(true).await;
    assert!(status["local_at"].as_i64().unwrap() > 0);
    assert_eq!(status["external_at"], 0);
    assert!(status.get("key").is_none());
    let response = t.call(true, json!({"action":"copy"})).await;
    assert_eq!(response.status(), StatusCode::OK);
    let file = bytes(response).await;
    let archive =
        smartassist_store::crypto::open_archive(secret["key"].as_str().unwrap(), &file).unwrap();
    let auth = tmp.path().join("test-snapshot.sqlite3");
    std::fs::write(&auth, archive.auth_db.unwrap()).unwrap();
    let db = sqlx::sqlite::SqlitePoolOptions::new()
        .connect_with(
            sqlx::sqlite::SqliteConnectOptions::new()
                .filename(auth)
                .read_only(true),
        )
        .await
        .unwrap();
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions")
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(n, 0);
    db.close().await;
    let hash = hex::encode(Sha256::digest(&file));
    assert_ne!(
        t.call(true, json!({"action":"verify","sha256":hash}))
            .await
            .status(),
        StatusCode::OK
    );
    assert_ne!(
        t.call(
            true,
            json!({"action":"verify","external_confirmed":true,"sha256":"bad"})
        )
        .await
        .status(),
        StatusCode::OK
    );
    assert_eq!(t.get(true).await["external_at"], 0);
    assert_eq!(
        t.call(
            true,
            json!({"action":"verify","external_confirmed":true,"sha256":hash})
        )
        .await
        .status(),
        StatusCode::OK
    );
    assert_eq!(t.get(true).await["external_at"], status["local_at"]);
    assert_eq!(
        t.call(
            true,
            json!({"action":"settings","enabled":false,"interval_days":1})
        )
        .await
        .status(),
        StatusCode::OK
    );
    assert_eq!(t.get(true).await["enabled"], false);
    sqlx::query("UPDATE users SET is_admin=0")
        .execute(&state.auth_db)
        .await
        .unwrap();
    assert_eq!(
        t.call(true, Value::Null).await.status(),
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        t.call(true, json!({"action":"run"})).await.status(),
        StatusCode::FORBIDDEN
    );
}
