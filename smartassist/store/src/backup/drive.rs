//! Google desktop consent. No secrets are sent to the relay, rendered in the UI or logged.
use super::{digest, now_unix, random_token, StoreConfig, StoreSession, StoreState};
use anyhow::{ensure, Context, Result};
use axum::{
    extract::Query,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::get,
    Router,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use reqwest::{header, Client};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{sync::Arc, time::Duration};
use tokio::{
    net::TcpListener,
    sync::{oneshot, Mutex},
};
use url::Url;

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const TOKEN: &str = "https://oauth2.googleapis.com/token";
const CONFIG: &str = "google-drive-desktop.json";
const TTL: u64 = 300;
const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3/files";
fn client() -> Result<Client> {
    Ok(Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(150))
        .build()?)
}
#[derive(Serialize, Deserialize)]
struct Desktop {
    client_id: String,
    #[serde(default)]
    client_secret: String,
}
impl Desktop {
    fn parse(value: &Value) -> Result<Self> {
        let cfg: Self = serde_json::from_value(value["installed"].clone())?;
        ensure!(
            cfg.client_id.ends_with(".apps.googleusercontent.com")
                && cfg.client_id.len() <= 160
                && cfg
                    .client_id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-.".contains(&c))
        );
        ensure!(cfg.client_secret.len() <= 256 && !cfg.client_secret.chars().any(char::is_control));
        // Ignore all redirect URIs, token URLs and other metadata from the file.
        Ok(cfg)
    }
    fn from_disk(cfg: &StoreConfig) -> Result<Self> {
        let path = cfg.data_dir.join(CONFIG);
        let info = path.symlink_metadata()?;
        ensure!(info.file_type().is_file() && info.len() <= 8192);
        Self::parse(&serde_json::from_slice(&std::fs::read(path)?)?)
    }
    async fn exchange(&self, http: &Client, params: &[(&str, &str)]) -> Result<Grant> {
        let mut fields = params.to_vec();
        fields.push(("client_id", &self.client_id));
        if !self.client_secret.is_empty() {
            fields.push(("client_secret", &self.client_secret));
        }
        let grant: Grant = http
            .post(TOKEN)
            .form(&fields)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        ensure!(!grant.access_token.is_empty());
        if let Some(scope) = grant.scope.as_ref() {
            ensure!(scope.split_whitespace().eq([SCOPE]));
        }
        Ok(grant)
    }
}
pub(super) fn configured(cfg: &StoreConfig) -> bool {
    Desktop::from_disk(cfg).is_ok()
}
#[derive(Deserialize)]
struct Grant {
    access_token: String,
    refresh_token: Option<String>,
    scope: Option<String>,
}
#[derive(Serialize, Deserialize)]
pub(super) struct Account {
    app: Desktop,
    refresh: String,
    pub email: String,
}
pub(super) struct Flow {
    pub owner: String,
    pub expires: i64,
    nonce: String,
    result: Option<Result<Account, ()>>,
}
impl Flow {
    pub fn status(&self) -> (&'static str, Option<&str>) {
        match &self.result {
            None => ("pending", None),
            Some(Ok(ac)) => ("ready", Some(&ac.email)),
            Some(Err(_)) => ("failed", None),
        }
    }
}
#[derive(Deserialize)]
struct Callback {
    state: String,
    code: Option<String>,
}
fn consent_url(app: &Desktop, redirect: &str, verifier: &str, nonce: &str) -> Result<String> {
    let mut url = Url::parse("https://accounts.google.com/o/oauth2/v2/auth")?;
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier));
    url.query_pairs_mut().extend_pairs([
        ("client_id", app.client_id.as_str()),
        ("redirect_uri", redirect),
        ("response_type", "code"),
        ("scope", SCOPE),
        ("access_type", "offline"),
        ("prompt", "select_account consent"),
        ("code_challenge", &challenge),
        ("code_challenge_method", "S256"),
        ("state", nonce),
    ]);
    Ok(url.into())
}
async fn receive(listener: TcpListener, nonce: String) -> Result<String> {
    let host = listener.local_addr()?.to_string();
    let (tx, rx) = oneshot::channel::<Option<String>>();
    let sender = Arc::new(Mutex::new(Some(tx)));
    const RETURN_MESSAGE: &str = "Torna in SmartAssist per controllare l'esito e confermare l'account. Puoi chiudere questa finestra.";
    let callback = move |headers: HeaderMap, Query(cb): Query<Callback>| {
        let enter = headers.get("host").and_then(|v| v.to_str().ok()) == Some(host.as_str())
            && crate::crypto::constant_eq(&nonce, &cb.state);
        let sender = sender.clone();
        async move {
            if !enter {
                return StatusCode::BAD_REQUEST.into_response();
            }
            let Some(tx) = sender.lock().await.take() else {
                return StatusCode::GONE.into_response();
            };
            let _ = tx.send(cb.code);
            let headers = [
                ("cache-control", "no-store"),
                ("referrer-policy", "no-referrer"),
                ("content-security-policy", "default-src 'none'"),
            ];
            (headers, RETURN_MESSAGE).into_response()
        }
    };
    let route = Router::new().route("/", get(callback));
    let (stop, shutdown) = oneshot::channel::<()>();
    let service = axum::serve(listener, route).with_graceful_shutdown(async {
        let _ = shutdown.await;
    });
    let handle = tokio::spawn(async move {
        let _ = service.await;
    });
    let result = tokio::time::timeout(Duration::from_secs(TTL), rx).await;
    let _ = stop.send(());
    let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    result??
        .filter(|c| !c.is_empty() && c.len() <= 4096)
        .context("Google consent cancelled")
}
async fn authorize(
    app: Desktop,
    listener: TcpListener,
    redirect: String,
    nonce: String,
    verifier: String,
) -> Result<Account> {
    let code = receive(listener, nonce).await?;
    let http = client()?;
    let grant = app
        .exchange(
            &http,
            &[
                ("grant_type", "authorization_code"),
                ("code", &code),
                ("code_verifier", &verifier),
                ("redirect_uri", &redirect),
            ],
        )
        .await?;
    let refresh = grant
        .refresh_token
        .filter(|s| !s.is_empty())
        .context("Offline consent required")?;
    let info: Value = http
        .get("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)")
        .bearer_auth(&grant.access_token)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let email = info["user"]["emailAddress"]
        .as_str()
        .filter(|s| s.contains('@') && s.len() <= 320)
        .context("Drive account unavailable")?
        .to_owned();
    Ok(Account {
        app,
        refresh,
        email,
    })
}
pub(super) async fn begin(
    state: &Arc<StoreState>,
    cfg: &StoreConfig,
    sess: &StoreSession,
) -> Result<String> {
    let app = Desktop::from_disk(cfg)?;
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let redirect = format!("http://{}/", listener.local_addr()?);
    let nonce = random_token();
    let verifier = random_token();
    let url = consent_url(&app, &redirect, &verifier, &nonce)?;
    let mut lock = state.backups.oauth.lock().await;
    ensure!(!lock
        .as_ref()
        .is_some_and(|p| p.expires > now_unix() && p.result.is_none()));
    *lock = Some(Flow {
        owner: sess.session_hash.clone(),
        expires: now_unix() + TTL as i64 + 60,
        nonce: nonce.clone(),
        result: None,
    });
    drop(lock);
    let weak = Arc::downgrade(state);
    tokio::spawn(async move {
        let result = authorize(app, listener, redirect, nonce.clone(), verifier)
            .await
            .map_err(|_| ());
        if let Some(state) = weak.upgrade() {
            if let Some(flow) = state
                .backups
                .oauth
                .lock()
                .await
                .as_mut()
                .filter(|p| p.nonce == nonce && p.expires > now_unix())
            {
                flow.result = Some(result);
            }
        }
    });
    Ok(url)
}
pub(super) async fn take(state: &StoreState, sess: &StoreSession) -> Option<Account> {
    let mut lock = state.backups.oauth.lock().await;
    let flow = lock.as_ref()?;
    if flow.expires <= now_unix()
        || flow.owner != sess.session_hash
        || !matches!(flow.result, Some(Ok(_)))
    {
        return None;
    }
    lock.take()?.result?.ok()
}

fn session_url(raw: &str) -> Result<Url> {
    let url = Url::parse(raw)?;
    ensure!(
        url.scheme() == "https"
            && url.host_str() == Some("www.googleapis.com")
            && url.port().is_none()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && url.path() == "/upload/drive/v3/files"
            && url
                .query_pairs()
                .any(|(k, v)| k == "upload_id" && !v.is_empty())
    );
    Ok(url)
}
fn verify_uploaded(file: &Value, name: &str, hash: &str, size: u64) -> Result<()> {
    ensure!(
        file["name"] == name
            && file["trashed"] == false
            && file["sha256Checksum"] == hash
            && file["size"].as_str().and_then(|v| v.parse::<u64>().ok()) == Some(size)
    );
    Ok(())
}
pub(super) async fn upload(account: &mut Account, name: &str, bytes: Vec<u8>) -> Result<()> {
    let http = client()?;
    let grant = account
        .app
        .exchange(
            &http,
            &[
                ("grant_type", "refresh_token"),
                ("refresh_token", &account.refresh),
            ],
        )
        .await?;
    if let Some(new) = grant.refresh_token.filter(|s| !s.is_empty()) {
        account.refresh = new;
    }
    let auth = &grant.access_token;
    let size = bytes.len() as u64;
    let hash = digest(&bytes);
    let response = http
        .post(UPLOAD)
        .query(&[("uploadType", "resumable"), ("fields", "id")])
        .bearer_auth(auth)
        .header("X-Upload-Content-Type", "application/octet-stream")
        .header("X-Upload-Content-Length", size)
        .json(&json!({"name":name,"mimeType":"application/octet-stream"}))
        .send()
        .await?
        .error_for_status()?;
    let url = session_url(
        response
            .headers()
            .get(header::LOCATION)
            .context("Google upload session")?
            .to_str()?,
    )?;
    let done = http
        .put(url)
        .bearer_auth(auth)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_LENGTH, size)
        .body(bytes)
        .send()
        .await?;
    ensure!(done.status().is_success());
    let saved: Value = done.json().await?;
    let id = saved["id"].as_str().context("missing file id")?;
    ensure!(
        !id.is_empty()
            && id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
    );
    // A successful HTTP transfer alone is not proof of a recoverable external copy.
    let check: Value = http
        .get(format!("https://www.googleapis.com/drive/v3/files/{id}"))
        .query(&[("fields", "name,size,sha256Checksum,trashed")])
        .bearer_auth(auth)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    verify_uploaded(&check, name, &hash, size)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desktop_only_and_narrow_scope() {
        let config = json!({"installed":{"client_id":"test.apps.googleusercontent.com","client_secret":"demo","auth_uri":"https://example.invalid/"}});
        assert!(Desktop::parse(&json!({"web":config["installed"]})).is_err());
        let target = consent_url(
            &Desktop::parse(&config).unwrap(),
            "http://127.0.0.1:50987/",
            "demo-verifier",
            "demo-state",
        )
        .unwrap();
        let url = Url::parse(&target).unwrap();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        let query = url
            .query_pairs()
            .collect::<std::collections::HashMap<_, _>>();
        assert_eq!(query["scope"], SCOPE);
        assert_eq!(query["code_challenge_method"], "S256");
        assert!(!query.contains_key("client_secret") && !target.contains("demo-verifier"));
    }
    #[test]
    fn upload_verification_needs_actual_hash_and_size() {
        let mut file =
            json!({"name":"test.bsa","sha256Checksum":"abc","size":"42","trashed":false});
        assert!(verify_uploaded(&file, "test.bsa", "abc", 42).is_ok());
        assert!(verify_uploaded(&file, "test.bsa", "def", 42).is_err());
        assert!(verify_uploaded(&file, "test.bsa", "abc", 44).is_err());
        file["trashed"] = json!(true);
        assert!(verify_uploaded(&file, "test.bsa", "abc", 42).is_err());
        assert!(
            session_url("https://www.googleapis.com/upload/drive/v3/files?upload_id=test").is_ok()
        );
        assert!(
            session_url("https://example.invalid/upload/drive/v3/files?upload_id=test").is_err()
        );
    }
    #[tokio::test]
    async fn callback_is_bound_to_the_local_port_and_flow() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(receive(listener, "test-state".into()));
        let http = Client::builder().no_proxy().build().unwrap();
        assert_eq!(
            http.get(format!("http://{addr}/?code=demo&state=other"))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST
        );
        assert!(http
            .get(format!("http://{addr}/?code=demo&state=test-state"))
            .send()
            .await
            .unwrap()
            .status()
            .is_success());
        assert_eq!(task.await.unwrap().unwrap(), "demo");
    }
}
