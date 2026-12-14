//! Synthetic workshop data only.
use axum::{
    body::{to_bytes, Body},
    http::{Request, StatusCode},
    Extension,
};
use serde_json::Value;
use smartassist_core::{remote_router, Principal, SmartAssist};
use std::sync::Arc;
use tower::ServiceExt;

fn tech() -> Principal {
    Principal {
        id: "qa".into(),
        name: "Fixture tech".into(),
        is_admin: false,
    }
}

async fn get(app: &Arc<SmartAssist>, period: &str) -> (StatusCode, Value) {
    let resp = remote_router(app.clone())
        .layer(Extension(tech()))
        .oneshot(
            Request::get(format!("/reports/lab?period={period}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = resp.status();
    if status == StatusCode::OK {
        assert_eq!(resp.headers()["cache-control"], "no-store");
    }
    let body = to_bytes(resp.into_body(), 1 << 20).await.unwrap();
    (status, serde_json::from_slice(&body).unwrap())
}

#[tokio::test]
async fn separate_periods_categories_durations_and_permissions() {
    let temp = tempfile::tempdir().unwrap();
    let app = Arc::new(
        SmartAssist::open(temp.path().join("demo.db"), [7; 32])
            .await
            .unwrap(),
    );
    sqlx::raw_sql(
        "INSERT INTO customers(id,name,mobile) VALUES ('c','PrivateExample','');
         INSERT INTO repairs(id,year,number,created_at,updated_at,state_id,customer_id,customer_name,mobile,device_category,model,defect,total_amount,advance_amount)
         VALUES ('a',2023,1,'2023-12-31 22:30:00','2024-02-01 02:00:00',700,'c','PrivateExample','','PC','X','secret',34.29,10.0),
                ('b',2024,2,'2024-02-29 17:20:00','2024-02-29 18:40:00',700,'c','PrivateExample','','Tablet','Y','secret',14.0,2.0),
                ('c',2024,3,'2024-02-29 17:40:00','2024-02-29 17:40:00',100,'c','PrivateExample','','Tablet','Y','secret',45.0,0);
         INSERT INTO repair_lifecycle VALUES ('a','2024-01-01 01:00:00'),('b','2024-02-29 18:40:00');"
    ).execute(app.pool()).await.unwrap();
    let req = Request::get("/reports/lab?period=2024")
        .body(Body::empty())
        .unwrap();
    assert_ne!(
        remote_router(app.clone())
            .oneshot(req)
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    for p in [
        "2024-00",
        "2024-13",
        "2025-02-29",
        "2024-2",
        "2024-01-01T10",
        "0000",
        "2024&compare=2024",
        "2024&compare=2023-02",
        "2024-01&compare=2023",
        "2024&compare=9998",
        "2024&compare=abc",
    ] {
        assert_eq!(get(&app, p).await.0, StatusCode::BAD_REQUEST);
    }
    let (status, r) = get(&app, "2024").await;
    assert_eq!(status, StatusCode::OK);
    assert!(!r.to_string().contains("PrivateExample"));
    assert_eq!(r["timeline"].as_array().unwrap().len(), 12);
    assert_eq!(r["timeline"][0]["opened"], 0);
    assert_eq!(r["timeline"][0]["delivered"], 1);
    assert_eq!(r["summary"]["opened"], 2);
    assert_eq!(r["summary"]["delivered"], 2);
    assert_eq!(r["summary"]["value_cents"], 4829);
    assert_eq!(r["summary"]["average_cents"], 2415);
    assert_eq!(r["timeline"][0]["average_cents"], 3429);
    assert_eq!(r["by_category"]["Tablet"]["average_cents"], 1400);
    assert!(r.get("comparison").is_none());
    assert_eq!(r["summary"]["stay_seconds"], 13800);
    assert_eq!(r["summary"]["measured"], 2);
    assert_eq!(r["by_category"]["Tablet"]["opened"], 2);
    assert_eq!(r["by_category"]["PC"]["value_cents"], 3429);
    let r = get(&app, "2024-02").await.1;
    assert_eq!(r["timeline"].as_array().unwrap().len(), 29);
    assert_eq!(r["timeline"][28]["delivered"], 1);
    let r = get(&app, "2024-02-29").await.1;
    assert_eq!(r["timeline"].as_array().unwrap().len(), 24);
    assert_eq!(r["timeline"][17]["opened"], 2);
    assert_eq!(r["timeline"][18]["delivered"], 1);
    assert_eq!(r["timeline"][18]["average_cents"], 1400);
    assert_eq!(get(&app, "2026").await.1["summary"]["value_cents"], 0);

    // A free repair is still a delivery. The annual average must be weighted
    // across different months and device categories, with one final rounding.
    sqlx::raw_sql(
        "UPDATE repairs SET state_id=700,total_amount=0 WHERE id='c';
         INSERT INTO repair_lifecycle VALUES ('c','2024-02-29 19:45:00');",
    )
    .execute(app.pool())
    .await
    .unwrap();
    let (status, r) = get(&app, "2024&compare=2023").await;
    assert_eq!(status, StatusCode::OK);
    assert!(!r.to_string().contains("PrivateExample"));
    assert_eq!(r["through"], "2024-12-31");
    assert_eq!(r["summary"]["average_cents"], 1610);
    assert_eq!(r["timeline"][1]["average_cents"], 700);
    assert_eq!(r["comparison"]["period"], "2023");
    assert_eq!(r["comparison"]["through"], "2023-12-31");
    assert_eq!(r["comparison"]["timeline"][11]["opened"], 1);
    assert_eq!(r["comparison"]["summary"]["delivered"], 0);
    assert_eq!(r["comparison"]["summary"]["average_cents"], Value::Null);
    assert_eq!(
        get(&app, "2024-02-29").await.1["timeline"][19]["average_cents"],
        0
    );
}

#[tokio::test]
async fn administrative_closure_never_counts_and_reopen_starts_new_stay() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("history.db");
    let app = SmartAssist::open(&file, [7; 32]).await.unwrap();
    let now = chrono::Utc::now().with_timezone(&chrono_tz::Europe::Rome);
    let year = now.format("%Y").to_string();
    sqlx::raw_sql(
        "INSERT INTO customers(id,name,mobile) VALUES ('c','Fixture','');
         INSERT INTO repairs(id,year,number,created_at,updated_at,state_id,customer_id,customer_name,mobile,model,defect,total_amount)
         VALUES ('a',2019,1,'2019-01-02 12:00:00','2019-01-03 12:00:00',700,'c','Fixture','','X','fault',12);
         INSERT INTO repair_history_baseline VALUES ('a','2020-01-01T00:00:00Z',100);"
    ).execute(app.pool()).await.unwrap();
    app.close().await;
    let app = Arc::new(SmartAssist::open(&file, [7; 32]).await.unwrap());
    app.set_repair_status(&tech(), "a", 700).await.unwrap();
    assert_eq!(app.stats().await.unwrap().closed_month, 0);
    let r = get(&app, "2019").await.1;
    assert_eq!(r["summary"]["opened"], 0);
    assert_eq!(r["summary"]["delivered"], 0);
    assert_eq!(r["excluded_history"], 1);
    let comparison = get(&app, &format!("{year}&compare=2019")).await.1;
    assert_eq!(comparison["excluded_history"], 1);
    assert_eq!(comparison["through"], now.date_naive().to_string());
    assert_eq!(comparison["comparison"]["summary"]["delivered"], 0);
    assert_eq!(comparison["comparison"]["summary"]["value_cents"], 0);
    app.set_repair_status(&tech(), "a", 100).await.unwrap();
    app.set_repair_status(&tech(), "a", 700).await.unwrap();
    let r = get(&app, &year).await.1;
    assert_eq!(r["summary"]["opened"], 1);
    assert_eq!(r["summary"]["delivered"], 1);
    assert_eq!(r["summary"]["value_cents"], 1200);
    assert_eq!(r["summary"]["measured"], 1);
    assert!(r["summary"]["stay_seconds"].as_i64().unwrap() < 60);
    assert_eq!(r["excluded_history"], 0);
    assert_eq!(app.stats().await.unwrap().closed_month, 1);
    assert_eq!(get(&app, "2019").await.1["summary"]["opened"], 0);
}
