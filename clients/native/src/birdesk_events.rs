//! Signed receiver observations, sent in order. A lost endpoint cannot claim a completed session.
use hbb_common::{
    config::Config,
    log,
    sodiumoxide::{base64, crypto::sign},
    tokio::{self, sync::oneshot},
};
use serde::Serialize;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub struct SessionEvents {
    finish: Option<oneshot::Sender<u64>>,
}

#[derive(Clone, Serialize)]
struct DeviceEvent {
    device_id: String,
    event_id: String,
    session_id: String,
    event_type: String,
    timestamp: u64,
    technician_id: String,
    technician_name: String,
    connection_id: String,
    signature: String,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub fn canonical_event(
    device: &str,
    event: &str,
    session: &str,
    kind: &str,
    timestamp: u64,
    technician: &str,
    connection: &str,
) -> String {
    format!("birdesk-event-v1\n{device}\n{event}\n{session}\n{kind}\n{timestamp}\n{technician}\n{connection}")
}

impl DeviceEvent {
    fn signed(&self, kind: &str, timestamp: u64, key: &sign::SecretKey) -> Self {
        let mut event = self.clone();
        event.event_id = uuid::Uuid::new_v4().to_string();
        event.event_type = kind.to_owned();
        event.timestamp = timestamp;
        let canonical = canonical_event(
            &event.device_id,
            &event.event_id,
            &event.session_id,
            kind,
            timestamp,
            &event.technician_id,
            &event.connection_id,
        );
        event.signature = base64::encode(
            sign::sign_detached(canonical.as_bytes(), key).as_ref(),
            base64::Variant::Original,
        );
        event
    }
}

impl SessionEvents {
    pub fn start(
        technician_id: String,
        technician_name: String,
        connection_id: i32,
    ) -> Option<Self> {
        if crate::birdesk_config::api_server().is_empty() {
            return None;
        }
        let device_id = Config::get_id();
        if [device_id.as_str(), technician_id.as_str()]
            .iter()
            .any(|v| v.contains(['\n', '\r']))
        {
            log::warn!("birdesk accounting rejected a non-canonical identity");
            return None;
        }
        let (secret, _) = Config::get_key_pair();
        let key = sign::SecretKey::from_slice(&secret)?;
        let client = match reqwest::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(5))
            .build()
        {
            Ok(client) => client,
            Err(_) => {
                log::warn!("birdesk accounting HTTPS client unavailable");
                return None;
            }
        };
        let event = DeviceEvent {
            device_id,
            event_id: String::new(),
            session_id: uuid::Uuid::new_v4().to_string(),
            event_type: String::new(),
            timestamp: now(),
            technician_id,
            technician_name: technician_name.chars().take(128).collect(),
            connection_id: connection_id.to_string(),
            signature: String::new(),
        };
        let started_at = event.timestamp;
        let (finish, mut ended) = oneshot::channel();
        tokio::spawn(async move {
            post(&client, &event.signed("session_started", started_at, &key)).await;
            loop {
                tokio::select! {
                    finished_at = &mut ended => {
                        if let Ok(timestamp) = finished_at {
                            post(&client, &event.signed("session_ended", timestamp, &key)).await;
                        }
                        break;
                    }
                    _ = tokio::time::sleep(Duration::from_secs(30)) => {
                        post(&client, &event.signed("session_heartbeat", now(), &key)).await;
                    }
                }
            }
        });
        Some(Self {
            finish: Some(finish),
        })
    }
}

impl Drop for SessionEvents {
    fn drop(&mut self) {
        if let Some(finish) = self.finish.take() {
            if finish.send(now()).is_err() {
                log::warn!("birdesk accounting worker stopped before close observation");
            }
        }
    }
}

async fn post(client: &reqwest::Client, event: &DeviceEvent) {
    let url = format!(
        "{}/birdesk/v2/device-events",
        crate::birdesk_config::api_server()
    );
    // Same signed event ID on retry: the server's deduplication makes retries idempotent.
    for attempt in 0..3 {
        match client.post(&url).json(event).send().await {
            Ok(response) if response.status().is_success() => return,
            Ok(response) if response.status().is_client_error() => {
                log::warn!(
                    "birdesk accounting observation rejected (HTTP {})",
                    response.status().as_u16()
                );
                return;
            }
            _ => {}
        }
        if attempt < 2 {
            tokio::time::sleep(Duration::from_secs(1 << attempt)).await;
        }
    }
    log::warn!("birdesk accounting observation not delivered; session needs review");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signed_wire_contract_and_tampering() {
        let (pk, sk) = sign::gen_keypair();
        let payload = canonical_event(
            "123456789",
            "event",
            "session",
            "session_started",
            1700000000,
            "987654321",
            "42",
        );
        assert_eq!(payload, "birdesk-event-v1\n123456789\nevent\nsession\nsession_started\n1700000000\n987654321\n42");
        let signature = sign::sign_detached(payload.as_bytes(), &sk);
        assert!(sign::verify_detached(&signature, payload.as_bytes(), &pk));
        assert!(!sign::verify_detached(
            &signature,
            payload.replace("started", "ended").as_bytes(),
            &pk
        ));
    }
}
