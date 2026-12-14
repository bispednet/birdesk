//! Synthetic Store and monolith tests. No native connection is opened.
use axum::{
    body::Body,
    http::{Request, StatusCode},
    Extension, Router,
};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use smartassist_core::*;
use std::sync::Arc;
use tower::ServiceExt;

async fn request(router: &Router, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let req = Request::builder()
        .uri(path)
        .header("content-type", "application/json")
        .method(if body.is_some() { "PUT" } else { "GET" })
        .body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
        .unwrap();
    let response = router.clone().oneshot(req).await.unwrap();
    let status = response.status();
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, serde_json::from_slice(&body).unwrap_or_default())
}

#[tokio::test]
async fn only_store_can_add_numeric_ids_and_transfers_require_a_current_revision() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("store-test.db");
    let store = Arc::new(SmartAssist::open(&path, [47; 32]).await.unwrap());
    let tech = Principal {
        id: "tech-test".into(),
        name: "Synthetic".into(),
        is_admin: false,
    };
    let mut ids = Vec::new();
    for name in ["Alpha", "Beta"] {
        let c = store
            .create_customer(
                &tech,
                Customer {
                    name: name.into(),
                    mobile: "0000000".into(),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        ids.push(c.id);
    }
    let url = "/devices/10000001/customer";
    let link = json!({"customer_id":ids[0]});
    let anon = remote_router(store.clone()).layer(Extension(LocalDeviceDirectory));
    assert!(!request(&anon, url, Some(link.clone())).await.0.is_success());
    let server = remote_router(store.clone()).layer(Extension(tech.clone()));
    assert_eq!(
        request(&server, url, Some(link.clone())).await.0,
        StatusCode::NOT_FOUND
    );
    let router = anon.layer(Extension(tech.clone()));
    for invalid in ["1234", "123abc", "12345678901234567"] {
        assert_eq!(
            request(
                &router,
                &format!("/devices/{invalid}/customer"),
                Some(link.clone())
            )
            .await
            .0,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        request(
            &router,
            url,
            Some(json!({"customer_id":ids[0],"password":"fixture"}))
        )
        .await
        .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let (status, device) = request(&router, url, Some(link.clone())).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(device["online"], false);
    assert_eq!(device["last_seen_at"], "");
    assert_eq!(device["customer_id"], ids[0]);
    assert_eq!(
        request(&router, url, Some(link.clone())).await.1["revision"],
        device["revision"]
    );
    assert_eq!(
        request(&router, "/devices/10000002/customer", Some(link))
            .await
            .0,
        StatusCode::OK
    );
    let customer_path = format!("/customers/{}/devices", ids[0]);
    assert_eq!(
        request(&router, &customer_path, None)
            .await
            .1
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let session = store
        .create_session(
            &tech,
            NewSession {
                device_id: "10000001".into(),
                customer_id: Some(ids[0].clone()),
                repair_id: None,
                note: String::new(),
            },
        )
        .await
        .unwrap();
    assert_eq!(
        request(&router, url, Some(json!({"customer_id":ids[1]})))
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        request(&router, url, Some(json!({"customer_id":null})))
            .await
            .0,
        StatusCode::CONFLICT
    );
    let (status, changed) = request(
        &router,
        url,
        Some(json!({"customer_id":ids[1],"expected_revision":device["revision"]})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(changed["customer_id"], ids[1]);
    assert_eq!(
        request(
            &router,
            url,
            Some(json!({"customer_id":null,"expected_revision":device["revision"]}))
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        request(
            &router,
            url,
            Some(json!({"customer_id":null,"expected_revision":changed["revision"]}))
        )
        .await
        .0,
        StatusCode::OK
    );
    assert!(store.customer_devices(&ids[1]).await.unwrap().is_empty());
    assert_eq!(
        store
            .get_session(&tech, &session.id)
            .await
            .unwrap()
            .customer_id
            .as_ref(),
        Some(&ids[0])
    );
    store.close().await;
    let reopened = SmartAssist::open(&path, [47; 32]).await.unwrap();
    let list = reopened.customer_devices(&ids[0]).await.unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].id, "10000002");
    assert!(reopened.get_customer(&ids[0]).await.unwrap().has_remote);
    assert!(!reopened.get_customer(&ids[1]).await.unwrap().has_remote);
    reopened.close().await;
}
