//! Outgoing desktop sessions on a paired Windows Technician workstation.
//! Keep the observations independent of the receiver's signed server events.
use reqwest::blocking::Client;
use serde::Serialize;
use std::{
    fs::File,
    io::Read,
    path::PathBuf,
    sync::mpsc::{self, Receiver, RecvTimeoutError, Sender},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const ENDPOINT: &str = "http://127.0.0.1:8095/birdesk/v1/local-time/events";
const HEARTBEAT: Duration = Duration::from_secs(10);

struct End {
    elapsed_ms: u64,
    flushed: Sender<()>,
}

pub(crate) struct Session {
    started: Instant,
    stop: Sender<End>,
}

#[derive(Serialize)]
struct Event {
    session_id: String,
    device_id: String,
    kind: &'static str,
    started_at: i64,
    elapsed_ms: u64,
}

fn device_id(peer: &str) -> Option<String> {
    let id = peer.replace(' ', "");
    // Exclude IP addresses, server-qualified IDs and non-Birdesk endpoints.
    ((6..=16).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit())).then_some(id)
}

fn pairing_key() -> Option<String> {
    let path = PathBuf::from(std::env::var_os("LOCALAPPDATA")?)
        .join("Birdesk")
        .join("SmartAssist")
        .join("local-time.key");
    let mut raw = String::new();
    File::open(path)
        .ok()?
        .take(128)
        .read_to_string(&mut raw)
        .ok()?;
    let key = raw.trim();
    (key.len() == 64 && key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
        .then(|| key.to_owned())
}

impl Session {
    pub(crate) fn start(peer: &str) -> Option<Self> {
        let started = Instant::now();
        let event = Event {
            session_id: uuid::Uuid::new_v4().to_string(),
            device_id: device_id(peer)?,
            kind: "start",
            started_at: SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs() as i64,
            elapsed_ms: 0,
        };
        // Snapshot the pairing once. A later sign-in must never move a running
        // session to a different technician.
        let key = pairing_key()?;
        let (stop, receiver) = mpsc::channel();
        thread::Builder::new()
            .name("smartassist-time".into())
            .spawn(move || {
                if let Ok(client) = Client::builder()
                    .no_proxy()
                    .redirect(reqwest::redirect::Policy::none())
                    .connect_timeout(Duration::from_millis(400))
                    .timeout(Duration::from_millis(1200))
                    .build()
                {
                    observe(started, receiver, event, |observation| {
                        match client
                            .post(ENDPOINT)
                            .bearer_auth(&key)
                            .json(observation)
                            .send()
                        {
                            Ok(response) if response.status().is_success() => Delivery::Accepted,
                            Ok(response) if response.status().is_client_error() => {
                                Delivery::Rejected
                            }
                            _ => Delivery::Retry,
                        }
                    });
                }
            })
            .ok()?;
        Some(Self { started, stop })
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let (flushed, ack) = mpsc::channel();
        let end = End {
            elapsed_ms: self.started.elapsed().as_millis() as u64,
            flushed,
        };
        // Give the worker a bounded chance to flush on normal process shutdown.
        // The captured duration excludes all network and cleanup delays.
        if self.stop.send(end).is_ok() {
            let _ = ack.recv_timeout(Duration::from_millis(300));
        }
    }
}

enum Delivery {
    Accepted,
    Rejected,
    Retry,
}

fn observe(
    started: Instant,
    stop: Receiver<End>,
    mut event: Event,
    mut post: impl FnMut(&Event) -> Delivery,
) {
    let mut ending = None;
    let mut retries_after_close = 0;
    loop {
        let delay = match post(&event) {
            Delivery::Rejected => return,
            Delivery::Accepted if event.kind == "end" => {
                if let Some(End { flushed, .. }) = ending {
                    let _ = flushed.send(());
                }
                return;
            }
            Delivery::Accepted => {
                event.kind = "heartbeat";
                HEARTBEAT.saturating_sub(
                    started
                        .elapsed()
                        .saturating_sub(Duration::from_millis(event.elapsed_ms)),
                )
            }
            Delivery::Retry if ending.is_some() => {
                if retries_after_close >= 3 {
                    return;
                }
                retries_after_close += 1;
                thread::sleep(Duration::from_millis(300));
                continue;
            }
            Delivery::Retry => Duration::from_secs(2),
        };
        if ending.is_none() {
            match stop.recv_timeout(delay) {
                Ok(end) => ending = Some(end),
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
        // Always retry an unacknowledged start with the same UUID and zero
        // elapsed time, even if a quick disconnect has already queued the end.
        if event.kind != "start" {
            if let Some(end) = &ending {
                event.kind = "end";
                event.elapsed_ms = end.elapsed_ms;
            } else {
                event.elapsed_ms = started.elapsed().as_millis() as u64;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_numeric_birdesk_peers_are_tracked() {
        assert_eq!(device_id("12 345 678").as_deref(), Some("12345678"));
        for peer in ["", "123", "127.0.0.1", "123456@other", "12345678901234567"] {
            assert!(device_id(peer).is_none());
        }
    }

    #[test]
    fn short_session_keeps_id_and_disconnect_time_on_start_retry() {
        let (tx, rx) = mpsc::channel();
        let (flushed, ack) = mpsc::channel();
        tx.send(End {
            elapsed_ms: 128,
            flushed,
        })
        .unwrap();
        let event = Event {
            session_id: uuid::Uuid::new_v4().to_string(),
            device_id: "123456".into(),
            kind: "start",
            started_at: 1700000000,
            elapsed_ms: 0,
        };
        let id = event.session_id.clone();
        let mut sent = vec![];
        observe(Instant::now(), rx, event, |e| {
            assert_eq!(e.session_id, id);
            sent.push((e.kind, e.elapsed_ms));
            if sent.len() == 1 {
                Delivery::Retry
            } else {
                Delivery::Accepted
            }
        });
        assert_eq!(sent, [("start", 0), ("start", 0), ("end", 128)]);
        assert!(ack.try_recv().is_ok());
    }
}
