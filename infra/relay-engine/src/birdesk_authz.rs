//! birdesk admission policy. No bearer credential is sent on the raw relay stream.
use hbb_common::{log, ResultType};
use reqwest::{redirect::Policy, Client};
use serde_json::json;
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    SqlitePool,
};
use std::{path::PathBuf, sync::OnceLock, time::Duration};

static ADMISSION_CLIENT: OnceLock<Client> = OnceLock::new();
static GRANT_POOL: tokio::sync::OnceCell<SqlitePool> = tokio::sync::OnceCell::const_new();

fn valid_device_id(device_id: &str) -> bool {
    !device_id.is_empty()
        && device_id.len() <= 100
        && device_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub async fn authorize(token: &str, device_id: &str) -> bool {
    if !valid_device_id(device_id) || token.len() > 4096 {
        return false;
    }
    let url = std::env::var("BIRDESK_AUTHZ_URL").unwrap_or_default();
    if url.starts_with("http://") || url.starts_with("https://") {
        if token.is_empty() {
            return false;
        }
        let bridge_key = match std::env::var("BIRDESK_BRIDGE_KEY") {
            Ok(v) if v.len() >= 32 => v,
            _ => return false,
        };
        return authorize_at(token, device_id, &url, &bridge_key).await;
    }
    if !url.is_empty() {
        return false;
    }
    std::env::var("BIRDESK_RELAY_ONLY").as_deref() == Ok("1")
}

async fn authorize_at(token: &str, device_id: &str, url: &str, bridge_key: &str) -> bool {
    let client = if let Some(client) = ADMISSION_CLIENT.get() {
        client
    } else {
        let client = match Client::builder()
            .timeout(Duration::from_secs(3))
            .no_proxy()
            .redirect(Policy::none())
            .build()
        {
            Ok(v) => v,
            Err(_) => return false,
        };
        let _ = ADMISSION_CLIENT.set(client);
        ADMISSION_CLIENT
            .get()
            .expect("admission client initialized")
    };
    let response = match client
        .post(url)
        .bearer_auth(token)
        .header("X-Birdesk-Bridge-Key", bridge_key)
        .json(&json!({"device_id": device_id}))
        .send()
        .await
    {
        Ok(v) if v.status() == reqwest::StatusCode::OK => v,
        _ => return false,
    };
    match response.json::<serde_json::Value>().await {
        Ok(v) => {
            v.get("allowed").and_then(|v| v.as_bool()) == Some(true)
                && v.get("device_id").and_then(|v| v.as_str()) == Some(device_id)
        }
        Err(_) => false,
    }
}

async fn grant_pool() -> ResultType<&'static SqlitePool> {
    GRANT_POOL
        .get_or_try_init(|| async {
            let path = PathBuf::from(
                std::env::var("BIRDESK_GRANT_DB")
                    .unwrap_or_else(|_| "birdesk-grants.sqlite3".to_owned()),
            );
            let pool = SqlitePoolOptions::new()
                .max_connections(4)
                .connect_with(
                    SqliteConnectOptions::new()
                        .filename(path)
                        .create_if_missing(true)
                        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
                        .busy_timeout(Duration::from_secs(2)),
                )
                .await?;
            init_grants(&pool).await?;
            Ok(pool)
        })
        .await
}

async fn init_grants(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS birdesk_relay_grant (uuid TEXT PRIMARY KEY, \
        device_id TEXT NOT NULL, expires INTEGER NOT NULL, claims INTEGER NOT NULL DEFAULT 0)",
    )
    .execute(pool)
    .await?;
    Ok(())
}

async fn issue_with_pool(
    pool: &SqlitePool,
    relay_uuid: &str,
    device_id: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM birdesk_relay_grant WHERE expires < unixepoch() - 60")
        .execute(pool)
        .await?;
    sqlx::query(
        "INSERT INTO birdesk_relay_grant (uuid,device_id,expires) VALUES (?,?,unixepoch()+60)",
    )
    .bind(relay_uuid)
    .bind(device_id)
    .execute(pool)
    .await?;
    Ok(())
}

pub async fn issue_relay_grant(relay_uuid: &str, device_id: &str) -> bool {
    if uuid::Uuid::parse_str(relay_uuid).is_err() || !valid_device_id(device_id) {
        return false;
    }
    let pool = match grant_pool().await {
        Ok(v) => v,
        Err(_) => return false,
    };
    issue_with_pool(pool, relay_uuid, device_id).await.is_ok()
}

async fn claim_with_pool(
    pool: &SqlitePool,
    relay_uuid: &str,
    device_id: &str,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query(
        "UPDATE birdesk_relay_grant SET claims=claims+1 \
        WHERE uuid=? AND device_id=? AND claims<2 AND expires>=unixepoch()",
    )
    .bind(relay_uuid)
    .bind(device_id)
    .execute(pool)
    .await?;
    Ok(result.rows_affected() == 1)
}

pub async fn claim_relay_grant(relay_uuid: &str, device_id: &str) -> bool {
    if uuid::Uuid::parse_str(relay_uuid).is_err() || !valid_device_id(device_id) {
        return false;
    }
    let pool = match grant_pool().await {
        Ok(v) => v,
        Err(_) => return false,
    };
    // The target may reach hbbr just before its RelayResponse reaches hbbs.
    for _ in 0..15 {
        match claim_with_pool(pool, relay_uuid, device_id).await {
            Ok(true) => return true,
            Ok(false) => hbb_common::tokio::time::sleep(Duration::from_millis(100)).await,
            Err(_) => {
                log::error!("birdesk relay admission database unavailable");
                return false;
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use hbb_common::tokio;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    async fn policy_response(status: u16, body: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/authorize", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = vec![0_u8; 8192];
            let size = socket.read(&mut request).await.unwrap();
            let headers = String::from_utf8_lossy(&request[..size]).to_ascii_lowercase();
            assert!(headers.contains("authorization: bearer test-native-token"));
            assert!(headers.contains("x-birdesk-bridge-key: test-bridge-key"));
            let response = format!("HTTP/1.1 {status} Result\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            socket.write_all(response.as_bytes()).await.unwrap();
        });
        url
    }

    #[tokio::test]
    async fn admission_requires_explicit_target_bound_allow() {
        for (status, body, expected) in [
            (200, r#"{"allowed":true,"device_id":"device-a"}"#, true),
            (403, r#"{"allowed":true,"device_id":"device-a"}"#, false),
            (200, r#"{"allowed":false,"device_id":"device-a"}"#, false),
            (200, r#"{"allowed":true,"device_id":"device-b"}"#, false),
            (200, r#"{"allowed":"true","device_id":"device-a"}"#, false),
            (200, "not-json", false),
        ] {
            let url = policy_response(status, body).await;
            assert_eq!(
                authorize_at("test-native-token", "device-a", &url, "test-bridge-key").await,
                expected
            );
        }
        assert!(!authorize("", "device-a").await);
        assert!(!authorize("test-native-token", "").await);
    }

    #[tokio::test]
    async fn admission_unavailable_is_denied() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/authorize", listener.local_addr().unwrap());
        drop(listener);
        assert!(!authorize_at("test-native-token", "device-a", &url, "test-bridge-key").await);
    }

    #[tokio::test]
    async fn relay_grant_binds_target_and_allows_only_two_halves() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        init_grants(&pool).await.unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        issue_with_pool(&pool, &id, "device-a").await.unwrap();
        assert!(!claim_with_pool(&pool, &id, "device-b").await.unwrap());
        assert!(claim_with_pool(&pool, &id, "device-a").await.unwrap());
        assert!(claim_with_pool(&pool, &id, "device-a").await.unwrap());
        assert!(!claim_with_pool(&pool, &id, "device-a").await.unwrap());
        assert!(issue_with_pool(&pool, &id, "device-a").await.is_err());
    }

    #[tokio::test]
    async fn absent_and_expired_grants_are_denied() {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        init_grants(&pool).await.unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        assert!(!claim_with_pool(&pool, &id, "device-a").await.unwrap());
        issue_with_pool(&pool, &id, "device-a").await.unwrap();
        sqlx::query("UPDATE birdesk_relay_grant SET expires=0")
            .execute(&pool)
            .await
            .unwrap();
        assert!(!claim_with_pool(&pool, &id, "device-a").await.unwrap());
    }

    #[tokio::test]
    async fn tokenless_relay_only_still_validates_device_and_respects_authz_url() {
        assert!(!valid_device_id(""));
        assert!(!valid_device_id("bad id with spaces"));
        assert!(!valid_device_id("../etc/passwd"));
        assert!(valid_device_id("123456789"));
        assert!(valid_device_id("shop_pc-01"));
        assert!(!authorize("", "123456789").await);
    }
}
