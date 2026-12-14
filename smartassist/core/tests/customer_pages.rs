//! Synthetic directory with duplicates, same-name contacts and multiple devices.
use axum::{
    body::Body,
    http::{Request, StatusCode},
    Extension,
};
use http_body_util::BodyExt;
use smartassist_core::{
    private_router, Customer, CustomerFilter, Principal, RepairFilter, SmartAssist,
};
use std::sync::Arc;
use tower::ServiceExt;

async fn directory() -> (tempfile::TempDir, Arc<SmartAssist>) {
    let tmp = tempfile::tempdir().unwrap();
    let app = Arc::new(
        SmartAssist::open(tmp.path().join("directory.db"), [51; 32])
            .await
            .unwrap(),
    );
    sqlx::raw_sql(
        "WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<126)
         INSERT INTO customers(id,name,mobile,customer_type,city,email,created_at)
         SELECT printf('C%03d',i),'Same Name','000000','Privato','Roma','', '2025-01-01' FROM seq ORDER BY i DESC;
         UPDATE customers SET customer_type='Azienda',name='Zeta 100%_!',city='Città QA',
            phone='+39 (0565) 111-222',email='client@example.test',created_at='2026-02-01' WHERE id='C126';
         INSERT INTO customer_duplicate_review(customer_id,group_code) VALUES
            ('C001','D002'), ('C025','D001'), ('C076','D002'), ('C126','D001');
         INSERT INTO repairs(id,year,number,created_at,updated_at,customer_id,customer_name,mobile,model,defect)
            VALUES('R1',2026,1,'2026-01-01','2026-01-01','C126','Zeta','000','QA','QA');
         INSERT INTO remote_devices(id,customer_id,created_at,last_seen_at)
            VALUES('dev-a','C126','2026-02-01','2026-02-01'),('dev-b','C126','2026-02-01','2026-02-01');"
    ).execute(app.pool()).await.unwrap();
    (tmp, app)
}

async fn get(app: &Arc<SmartAssist>, query: &str) -> (Vec<Customer>, i64) {
    let response = private_router(app.clone())
        .layer(Extension(Principal {
            id: "fixture".into(),
            name: "QA".into(),
            is_admin: false,
        }))
        .oneshot(
            Request::builder()
                .uri(format!("/customers?{query}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let total = response.headers()["x-total-count"]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    let body = response.into_body().collect().await.unwrap().to_bytes();
    let rows: Vec<serde_json::Value> = serde_json::from_slice(&body).unwrap();
    for row in &rows {
        assert_eq!(row["has_remote"], row["id"] == "C126");
        if row["id"] == "C126" {
            assert_eq!(row["duplicate_group"], "D001");
        }
    }
    (serde_json::from_slice(&body).unwrap(), total)
}

#[tokio::test]
async fn total_is_independent_of_the_page_and_sorting_breaks_ties() {
    let (_tmp, app) = directory().await;
    let (default, total) = get(&app, "").await;
    assert_eq!((default.len(), total), (100, 126));
    let mut ids = Vec::new();
    for offset in [0, 50, 100, 150] {
        let (page, total) = get(&app, &format!("limit=50&offset={offset}")).await;
        assert_eq!(total, 126);
        assert!(page.len() <= 50);
        ids.extend(page.into_iter().map(|c| c.id));
    }
    assert_eq!(
        ids,
        (1..=126).map(|i| format!("C{i:03}")).collect::<Vec<_>>()
    );
    for order in ["recent", "repairs"] {
        let (rows, total) = get(&app, &format!("sort={order}&limit=1")).await;
        assert_eq!(total, 126);
        assert_eq!(rows[0].id, "C126");
    }
    let (page, total) = get(&app, "q=Same&offset=125").await;
    assert!(page.is_empty());
    assert_eq!(total, 125);
}

#[tokio::test]
async fn search_and_advanced_filters_are_composable_and_count_customers_once() {
    let (_tmp, app) = directory().await;
    for q in ["q=Citt%C3%A0", "q=100%25%5F%21", "q=%25", "q=%5F", "q=%2B39%200565%20111%20222",
        "q=Zeta&city=QA&phone=0565111&email=example&customer_type=Azienda&has_repairs=true&has_remote=true&duplicate_group=d001"]
    {
        let (rows, total) = get(&app, q).await;
        assert_eq!(total, 1, "{q}");
        assert_eq!(rows[0].id, "C126");
        assert_eq!(rows[0].total_repairs, 1);
    }
    let (rows, total) = get(&app, "duplicate_group=*&limit=2").await;
    assert_eq!(total, 4);
    assert_eq!(
        (&rows[0].id, &rows[1].id),
        (&"C025".to_string(), &"C126".to_string())
    );
    assert_eq!(
        get(
            &app,
            "has_remote=false&has_repairs=false&customer_type=Privato"
        )
        .await
        .1,
        125
    );
    assert_eq!(
        get(&app, "has_remote=false&duplicate_group=D001").await.1,
        1
    );
    assert!(app.get_customer("C126").await.unwrap().has_remote);
    assert!(
        app.list_repairs_page(&RepairFilter::default())
            .await
            .unwrap()
            .0[0]
            .has_remote
    );
    for group in ["D12", "D12X", "invalid", "D0%_"] {
        assert!(app
            .list_customers_page(&CustomerFilter {
                duplicate_group: group.into(),
                ..Default::default()
            })
            .await
            .is_err());
    }
}
