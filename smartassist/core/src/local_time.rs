//! Observations from the local Technician only. The host authenticates the
//! operator and scopes the connection identifier to the reporting capability.
use crate::{Error, Principal, Result, SmartAssist};
use chrono::{DateTime, SecondsFormat, Utc};
use serde::Deserialize;
use sqlx::Row;

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LocalKind {
    Start,
    Heartbeat,
    End,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LocalObservation {
    pub session_id: String,
    pub device_id: String,
    pub kind: LocalKind,
    pub started_at: i64,
    pub elapsed_ms: u64,
}

fn stamp(seconds: i64) -> Result<String> {
    DateTime::<Utc>::from_timestamp(seconds, 0)
        .map(|v| v.to_rfc3339_opts(SecondsFormat::Millis, true))
        .ok_or_else(|| Error::Validation("Data non valida".into()))
}

impl SmartAssist {
    /// Each successful desktop login owns one interval. No pending request,
    /// polling by the UI or rendezvous registration is needed for local time.
    pub async fn record_local_time(
        &self,
        operator: &Principal,
        connection: &str,
        event: &LocalObservation,
    ) -> Result<()> {
        let start = event.kind == LocalKind::Start;
        let end = event.kind == LocalKind::End;
        let seconds = (event.elapsed_ms / 1000) as i64;
        let observed = event
            .started_at
            .checked_add(seconds)
            .ok_or_else(|| Error::Validation("Intervallo non valido".into()))?;
        if !(6..=16).contains(&event.device_id.len())
            || !event.device_id.bytes().all(|b| b.is_ascii_digit())
            || event.session_id.len() != 36
            || uuid::Uuid::parse_str(&event.session_id).is_err()
            || connection.len() != 64
            || !connection.bytes().all(|b| b.is_ascii_hexdigit())
            || (start && event.elapsed_ms != 0)
            || !(-5..=120).contains(&Utc::now().timestamp().saturating_sub(observed))
        {
            return Err(Error::Validation(
                "Evento di teleassistenza non valido".into(),
            ));
        }
        let began = stamp(event.started_at)?;
        let at = stamp(observed)?;
        let key = format!("local:{connection}");
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let current = sqlx::query(
            "SELECT id, technician_id, device_id, started_at, state, actual_seconds
             FROM remote_sessions WHERE native_connection_id=?",
        )
        .bind(&key)
        .fetch_optional(&mut *tx)
        .await?;
        let id = if let Some(row) = current {
            if row.get::<String, _>("technician_id") != operator.id
                || row.get::<String, _>("device_id") != event.device_id
                || row.get::<String, _>("started_at") != began
            {
                return Err(Error::Forbidden);
            }
            // Duplicate deliveries, e.g. after a lost HTTP response, are no-ops.
            // A delayed packet must never reopen a closed or confirmed entry.
            let previous = row.get::<i64, _>("actual_seconds");
            if start
                || row.get::<String, _>("state") != "active"
                || seconds < previous
                || (!end && seconds == previous)
            {
                return Ok(());
            }
            let id: String = row.get("id");
            let closed = end.then_some(&at);
            sqlx::query(
                "UPDATE remote_sessions SET actual_seconds=?,last_heartbeat_at=?,
                state=?,ended_at=?,close_reason=?,revision=revision+1 WHERE id=?",
            )
            .bind(seconds)
            .bind(&at)
            .bind(if end { "closed" } else { "active" })
            .bind(closed)
            .bind(if end { "native_disconnected" } else { "" })
            .bind(&id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                "UPDATE remote_session_intervals SET observed_until=?,closed_at=?
                WHERE session_id=? AND closed_at IS NULL",
            )
            .bind(&at)
            .bind(closed)
            .bind(&id)
            .execute(&mut *tx)
            .await?;
            id
        } else {
            if !start {
                return Err(Error::NotFound);
            }
            let id = uuid::Uuid::new_v4().to_string();
            // The address book is the only source of customer identity. Do not
            // claim online presence or alter an existing association.
            sqlx::query(
                "INSERT INTO remote_devices(id,created_at,last_seen_at) VALUES(?,?,'')
                ON CONFLICT(id) DO NOTHING",
            )
            .bind(&event.device_id)
            .bind(&began)
            .execute(&mut *tx)
            .await?;
            sqlx::query("INSERT INTO remote_sessions(id,device_id,technician_id,technician_name,
                customer_id,state,verification,requested_at,started_at,last_heartbeat_at,native_connection_id)
                SELECT ?,id,?,?,customer_id,'active','native',?,?,?,? FROM remote_devices WHERE id=?")
                .bind(&id).bind(&operator.id).bind(&operator.name)
                .bind(&began).bind(&began).bind(&began).bind(&key).bind(&event.device_id)
                .execute(&mut *tx).await?;
            sqlx::query(
                "INSERT INTO remote_session_intervals(id,session_id,started_at,observed_until)
                VALUES(?,?,?,?)",
            )
            .bind(uuid::Uuid::new_v4().to_string())
            .bind(&id)
            .bind(&began)
            .bind(&began)
            .execute(&mut *tx)
            .await?;
            id
        };
        // Heartbeats advance the same observation. Retain the two lifecycle
        // events rather than accumulating thousands of audit rows per day.
        if start || end {
            let kind = if start {
                "local_started"
            } else {
                "local_ended"
            };
            sqlx::query(
                "INSERT INTO remote_session_events(event_id,session_id,kind,at) VALUES(?,?,?,?)",
            )
            .bind(uuid::Uuid::new_v4().to_string())
            .bind(&id)
            .bind(kind)
            .bind(&at)
            .execute(&mut *tx)
            .await?;
            self.audit(&mut tx, &operator.id, kind, "remote_session", &id)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}
