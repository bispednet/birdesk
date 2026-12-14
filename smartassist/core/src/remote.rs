use crate::{
    repairs::{n, opt, s},
    *,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{sqlite::SqliteRow, QueryBuilder, Sqlite};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NativeEventKind {
    Started,
    Heartbeat,
    Ended,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NativeSessionEvent {
    pub event_id: String,
    pub device_id: String,
    pub session_id: String,
    pub kind: NativeEventKind,
    pub at_unix: i64,
    pub technician_native_id: String,
    pub connection_id: String,
}
const SESSION_SELECT:&str="SELECT s.*,c.name customer_name,x.export_id FROM remote_sessions s LEFT JOIN customers c ON c.id=s.customer_id LEFT JOIN billing_export_sessions x ON x.session_id=s.id";
fn session(row: &SqliteRow) -> RemoteSession {
    RemoteSession {
        id: s(row, "id"),
        device_id: s(row, "device_id"),
        technician_id: s(row, "technician_id"),
        technician_name: s(row, "technician_name"),
        customer_id: opt(row, "customer_id"),
        customer_name: opt(row, "customer_name"),
        repair_id: opt(row, "repair_id"),
        state: s(row, "state"),
        verification: s(row, "verification"),
        requested_at: s(row, "requested_at"),
        started_at: opt(row, "started_at"),
        ended_at: opt(row, "ended_at"),
        last_heartbeat_at: opt(row, "last_heartbeat_at"),
        actual_seconds: n(row, "actual_seconds"),
        billable_minutes: n(row, "billable_minutes"),
        hourly_rate_cents: n(row, "hourly_rate_cents"),
        billing_status: s(row, "billing_status"),
        billing_note: s(row, "billing_note"),
        note: s(row, "note"),
        close_reason: s(row, "close_reason"),
        billing_confirmed_at: opt(row, "billing_confirmed_at"),
        export_id: opt(row, "export_id"),
    }
}
fn device(row: &SqliteRow) -> Device {
    let seen = s(row, "last_seen_at");
    let online = parse_time(&seen).is_some_and(|t| (Utc::now() - t).num_seconds() < 90);
    Device {
        id: s(row, "id"),
        alias: s(row, "alias"),
        platform: s(row, "platform"),
        hostname: s(row, "hostname"),
        customer_id: opt(row, "customer_id"),
        customer_name: opt(row, "customer_name"),
        created_at: s(row, "created_at"),
        last_seen_at: seen,
        notes: s(row, "notes"),
        online,
        revision: n(row, "revision"),
    }
}
pub(crate) fn parse_time(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|t| t.with_timezone(&Utc))
}
fn scope(p: &Principal, row: &RemoteSession) -> Result<()> {
    if !p.is_admin && p.id != row.technician_id {
        Err(Error::Forbidden)
    } else {
        Ok(())
    }
}
impl SmartAssist {
    /// Called exclusively by the host after resolving a native rendezvous registration.
    /// RegisterPK establishes identity binding, not proof of a currently connected session.
    pub async fn register_device(&self, input: NativeDevice) -> Result<Device> {
        if input.id.is_empty()
            || input.id.len() > 128
            || input.native_uuid.len() > 128
            || input.hostname.len() > 255
            || input.platform.len() > 128
        {
            return Err(Error::Validation("Identità dispositivo non valida".into()));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let exists =
            sqlx::query("SELECT native_uuid,public_key_fingerprint FROM remote_devices WHERE id=?")
                .bind(&input.id)
                .fetch_optional(&mut *tx)
                .await?;
        if let Some(ref old) = exists {
            let known = s(old, "public_key_fingerprint");
            if !known.is_empty()
                && !input.public_key_fingerprint.is_empty()
                && known != input.public_key_fingerprint
            {
                return Err(Error::Conflict(
                    "Chiave dispositivo cambiata: richiesta revisione amministratore".into(),
                ));
            }
        }
        sqlx::query("INSERT INTO remote_devices(id,platform,hostname,created_at,last_seen_at,native_uuid,public_key_fingerprint) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET platform=excluded.platform,hostname=excluded.hostname,native_uuid=COALESCE(remote_devices.native_uuid,excluded.native_uuid),public_key_fingerprint=CASE WHEN remote_devices.public_key_fingerprint='' THEN excluded.public_key_fingerprint ELSE remote_devices.public_key_fingerprint END")
   .bind(&input.id).bind(&input.platform).bind(&input.hostname).bind(now()).bind("").bind(clean_optional(Some(input.native_uuid))).bind(&input.public_key_fingerprint).execute(&mut *tx).await?;
        if exists.is_none() {
            self.audit(
                &mut tx,
                "native-rendezvous",
                "new_device",
                "device",
                &input.id,
            )
            .await?;
        }
        tx.commit().await?;
        self.get_device(&input.id).await
    }
    pub async fn get_device(&self, id: &str) -> Result<Device> {
        let row=sqlx::query("SELECT d.*,c.name customer_name FROM remote_devices d LEFT JOIN customers c ON c.id=d.customer_id WHERE d.id=?").bind(id).fetch_optional(&self.pool).await?.ok_or(Error::NotFound)?;
        Ok(device(&row))
    }
    pub async fn list_devices(&self, query: &str) -> Result<Vec<Device>> {
        let p = format!("%{}%", query.trim());
        let rows=sqlx::query("SELECT d.*,c.name customer_name FROM remote_devices d LEFT JOIN customers c ON c.id=d.customer_id WHERE d.id LIKE ? OR d.alias LIKE ? OR d.hostname LIKE ? OR c.name LIKE ? ORDER BY d.last_seen_at DESC LIMIT 2000").bind(&p).bind(&p).bind(&p).bind(&p).fetch_all(&self.pool).await?;
        Ok(rows.iter().map(device).collect())
    }
    pub async fn customer_devices(&self, customer_id: &str) -> Result<Vec<Device>> {
        self.get_customer(customer_id).await?;
        // A customer's full list must not depend on the 2,000 most recent directory rows.
        let rows = sqlx::query(
            "SELECT d.*,c.name customer_name FROM remote_devices d
             JOIN customers c ON c.id=d.customer_id WHERE d.customer_id=?
             ORDER BY d.alias COLLATE NOCASE,d.id",
        )
        .bind(customer_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.iter().map(device).collect())
    }

    pub(crate) async fn link_device(
        &self,
        p: &Principal,
        id: &str,
        customer_id: Option<String>,
        expected_revision: Option<i64>,
        local: bool,
    ) -> Result<Device> {
        if local && (!(6..=16).contains(&id.len()) || !id.bytes().all(|b| b.is_ascii_digit())) {
            return Err(Error::Validation(
                "Inserisci solo le 6–16 cifre dell’ID Birdesk".into(),
            ));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        if let Some(ref customer) = customer_id {
            let exists: bool =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM customers WHERE id=?)")
                    .bind(customer)
                    .fetch_one(&mut *tx)
                    .await?;
            if !exists {
                return Err(Error::NotFound);
            }
        }
        let current = sqlx::query("SELECT customer_id,revision FROM remote_devices WHERE id=?")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?;
        let changed =
            || Error::Conflict("Associazione cambiata. Verifica il cliente e riprova.".into());
        let action = if let Some(row) = current {
            let previous = opt(&row, "customer_id");
            let revision = n(&row, "revision");
            if expected_revision.is_some_and(|v| v != revision)
                || (previous.is_some() && previous != customer_id && expected_revision.is_none())
            {
                return Err(changed());
            }
            if previous == customer_id {
                tx.commit().await?;
                return self.get_device(id).await;
            }
            let result = sqlx::query(
                "UPDATE remote_devices SET customer_id=?,revision=revision+1 WHERE id=? AND revision=?",
            )
                .bind(&customer_id)
                .bind(id)
                .bind(revision)
                .execute(&mut *tx)
                .await?;
            if result.rows_affected() != 1 {
                return Err(changed());
            }
            if customer_id.is_none() {
                "unlink"
            } else if previous.is_some() {
                "reassign"
            } else {
                "associate"
            }
        } else {
            if !local || customer_id.is_none() || expected_revision.is_some() {
                return Err(Error::NotFound);
            }
            // A local address book entry is not a native registration or proof of presence.
            sqlx::query("INSERT INTO remote_devices(id,customer_id,created_at,last_seen_at,revision) VALUES(?,?,?,'',1)")
                .bind(id)
                .bind(customer_id)
                .bind(now())
                .execute(&mut *tx)
                .await?;
            "associate"
        };
        // Existing repairs, sessions and invoices keep their original customer.
        self.audit(&mut tx, &p.id, action, "device", id).await?;
        tx.commit().await?;
        self.get_device(id).await
    }
    pub async fn update_device(
        &self,
        p: &Principal,
        id: &str,
        alias: Option<String>,
        notes: Option<String>,
    ) -> Result<Device> {
        if alias.as_ref().is_some_and(|s| s.len() > 255)
            || notes.as_ref().is_some_and(|s| s.len() > 16384)
        {
            return Err(Error::Validation("Testo troppo lungo".into()));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let result=sqlx::query("UPDATE remote_devices SET alias=COALESCE(?,alias),notes=COALESCE(?,notes),revision=revision+1 WHERE id=?").bind(alias).bind(notes).bind(id).execute(&mut *tx).await?;
        if result.rows_affected() == 0 {
            return Err(Error::NotFound);
        }
        self.audit(&mut tx, &p.id, "update", "device", id).await?;
        tx.commit().await?;
        self.get_device(id).await
    }
    pub async fn create_session(&self, p: &Principal, input: NewSession) -> Result<RemoteSession> {
        if input.note.len() > 16384 {
            return Err(Error::Validation("Nota troppo lunga".into()));
        }
        self.get_device(&input.device_id).await?;
        let customer_id = clean_optional(input.customer_id);
        if let Some(ref cid) = customer_id {
            self.get_customer(cid).await?;
        }
        let repair_id = clean_optional(input.repair_id);
        if let Some(ref rid) = repair_id {
            let r = self.get_repair(rid).await?;
            if customer_id.as_deref() != Some(r.customer_id.as_str()) {
                return Err(Error::Validation(
                    "La scheda deve appartenere al cliente della sessione".into(),
                ));
            }
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO remote_sessions(id,device_id,technician_id,technician_name,customer_id,repair_id,state,requested_at,note) VALUES(?,?,?,?,?,?,'requested',?,?)")
   .bind(&id).bind(&input.device_id).bind(&p.id).bind(&p.name).bind(customer_id).bind(repair_id).bind(now()).bind(input.note).execute(&mut *tx).await?;
        self.audit(&mut tx, &p.id, "request", "remote_session", &id)
            .await?;
        tx.commit().await?;
        self.get_session(p, &id).await
    }
    pub async fn get_session(&self, p: &Principal, id: &str) -> Result<RemoteSession> {
        let result = self.session_unscoped(id).await?;
        scope(p, &result)?;
        Ok(result)
    }
    pub(crate) async fn session_unscoped(&self, id: &str) -> Result<RemoteSession> {
        let row = sqlx::query(sqlx::AssertSqlSafe(format!(
            "{SESSION_SELECT} WHERE s.id=?"
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(Error::NotFound)?;
        Ok(session(&row))
    }
    pub async fn list_sessions(
        &self,
        p: &Principal,
        filter: SessionFilter,
    ) -> Result<Vec<RemoteSession>> {
        validate_filter(&filter)?;
        if !p.is_admin && filter.technician_id.as_ref().is_some_and(|id| id != &p.id) {
            return Err(Error::Forbidden);
        }
        let mut q = QueryBuilder::<Sqlite>::new(SESSION_SELECT);
        q.push(" WHERE 1=1");
        if !p.is_admin {
            q.push(" AND s.technician_id=").push_bind(p.id.clone());
        } else if let Some(id) = filter.technician_id {
            q.push(" AND s.technician_id=").push_bind(id);
        }
        if let Some(state) = filter.state {
            q.push(" AND s.state=").push_bind(state);
        }
        if let Some(customer) = filter.customer_id {
            if customer == "__unassociated__" {
                q.push(" AND s.customer_id IS NULL");
            } else {
                q.push(" AND s.customer_id=").push_bind(customer);
            }
        }
        if let Some(from) = filter.from {
            q.push(" AND COALESCE(s.started_at,s.requested_at)>=")
                .push_bind(day_bound(&from, false)?);
        }
        if let Some(to) = filter.to {
            q.push(" AND COALESCE(s.started_at,s.requested_at)<")
                .push_bind(day_bound(&to, true)?);
        }
        q.push(" ORDER BY s.requested_at DESC LIMIT 50000");
        let rows = q.build().fetch_all(&self.pool).await?;
        Ok(rows.iter().map(session).collect())
    }
    pub async fn associate_session(
        &self,
        p: &Principal,
        id: &str,
        customer_id: Option<String>,
    ) -> Result<RemoteSession> {
        let _guard = self.writes.lock().await;
        let current = self.get_session(p, id).await?;
        if current.billing_status == "confirmed" {
            return Err(Error::Conflict(
                "Sessione già confermata per fatturazione".into(),
            ));
        }
        let customer_id = clean_optional(customer_id);
        if let Some(ref cid) = customer_id {
            self.get_customer(cid).await?;
        }
        let mut tx = self.pool.begin().await?;
        if sqlx::query("UPDATE remote_sessions SET customer_id=?,repair_id=CASE WHEN customer_id IS ? THEN repair_id ELSE NULL END,revision=revision+1 WHERE id=? AND billing_status<>'confirmed'").bind(&customer_id).bind(&customer_id).bind(id).execute(&mut *tx).await?.rows_affected()!=1 {
            return Err(Error::Conflict("Sessione già confermata per fatturazione".into()));
        }
        self.audit(&mut tx, &p.id, "associate", "remote_session", id)
            .await?;
        tx.commit().await?;
        self.get_session(p, id).await
    }
    /// Stops the administrative timer only. The client must separately disconnect transport.
    pub async fn stop_session(&self, p: &Principal, id: &str) -> Result<RemoteSession> {
        let _guard = self.writes.lock().await;
        let old = self.get_session(p, id).await?;
        if old.state == "closed" {
            return Ok(old);
        }
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE remote_sessions SET state='closed',ended_at=COALESCE(last_heartbeat_at,?),close_reason='operator_stopped_accounting',revision=revision+1 WHERE id=?").bind(now()).bind(id).execute(&mut *tx).await?;
        sqlx::query("UPDATE remote_session_intervals SET closed_at=observed_until WHERE session_id=? AND closed_at IS NULL").bind(id).execute(&mut *tx).await?;
        self.audit(&mut tx, &p.id, "stop_accounting", "remote_session", id)
            .await?;
        tx.commit().await?;
        self.get_session(p, id).await
    }
    pub async fn pending_session_for(
        &self,
        actor_id: &str,
        device_id: &str,
    ) -> Result<Option<String>> {
        let cutoff = (Utc::now() - chrono::Duration::minutes(10))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let rows=sqlx::query("SELECT id FROM remote_sessions WHERE technician_id=? AND device_id=? AND state='requested' AND requested_at>=? ORDER BY requested_at DESC LIMIT 2").bind(actor_id).bind(device_id).bind(cutoff).fetch_all(&self.pool).await?;
        Ok(if rows.len() == 1 {
            Some(s(&rows[0], "id"))
        } else {
            None
        })
    }
    /// The host MUST first verify device signature, replay window and native account grant.
    /// `actor_id` is the authenticated host account, never an id/name asserted by the device.
    /// Ambiguous/unattributed starts deliberately return None without creating billable time.
    pub async fn record_session_event(
        &self,
        event: NativeSessionEvent,
        actor_id: Option<&str>,
    ) -> Result<Option<RemoteSession>> {
        if uuid::Uuid::parse_str(&event.event_id).is_err()
            || uuid::Uuid::parse_str(&event.session_id).is_err()
            || event.connection_id.len() > 128
            || event.technician_native_id.len() > 128
        {
            return Err(Error::Validation("Evento non valido".into()));
        }
        if (i128::from(Utc::now().timestamp()) - i128::from(event.at_unix)).abs() > 300 {
            return Err(Error::Validation("Evento fuori finestra temporale".into()));
        }
        let at = DateTime::<Utc>::from_timestamp(event.at_unix, 0)
            .ok_or_else(|| Error::Validation("Data evento non valida".into()))?
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let _guard = self.writes.lock().await;
        let existing = sqlx::query("SELECT e.session_id,e.kind,e.at,s.device_id,s.technician_id,l.native_session_id,l.connection_id,l.technician_native_id FROM remote_session_events e JOIN remote_sessions s ON s.id=e.session_id JOIN native_session_links l ON l.session_id=s.id WHERE e.event_id=?")
            .bind(&event.event_id)
            .fetch_optional(&self.pool)
            .await?;
        if let Some(row) = existing {
            let kind = match event.kind {
                NativeEventKind::Started => "started",
                NativeEventKind::Heartbeat => "heartbeat",
                NativeEventKind::Ended => "ended",
            };
            if s(&row, "device_id") != event.device_id
                || s(&row, "native_session_id") != event.session_id
                || s(&row, "connection_id") != event.connection_id
                || s(&row, "technician_native_id") != event.technician_native_id
                || s(&row, "at") != at
                || s(&row, "kind") != kind
                || actor_id.is_some_and(|actor| actor != s(&row, "technician_id"))
            {
                return Err(Error::Forbidden);
            }
            return Ok(Some(self.session_unscoped(&s(&row, "session_id")).await?));
        }
        let mut tx = self.pool.begin().await?;
        let link=sqlx::query("SELECT l.*,s.device_id,s.technician_id,s.state,s.last_heartbeat_at FROM native_session_links l JOIN remote_sessions s ON s.id=l.session_id WHERE l.native_session_id=?").bind(&event.session_id).fetch_optional(&mut *tx).await?;
        let id = if let Some(link) = link {
            if s(&link, "device_id") != event.device_id
                || s(&link, "connection_id") != event.connection_id
                || s(&link, "technician_native_id") != event.technician_native_id
                || actor_id.is_some_and(|actor| actor != s(&link, "technician_id"))
            {
                return Err(Error::Forbidden);
            }
            if matches!(event.kind, NativeEventKind::Started) {
                return Err(Error::Conflict("Connessione nativa già associata".into()));
            }
            let id = s(&link, "session_id");
            if s(&link, "state") == "closed" {
                return Ok(Some(self.session_unscoped(&id).await?));
            }
            if opt(&link, "last_heartbeat_at")
                .as_deref()
                .is_some_and(|last| last > at.as_str())
            {
                return Err(Error::Validation(
                    "Evento precedente all'ultimo heartbeat".into(),
                ));
            }
            id
        } else {
            if !matches!(event.kind, NativeEventKind::Started) {
                return Ok(None);
            }
            let Some(actor) = actor_id else {
                return Ok(None);
            };
            let cutoff = (Utc::now() - chrono::Duration::minutes(10))
                .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
            let pending=sqlx::query("SELECT id FROM remote_sessions WHERE technician_id=? AND device_id=? AND state='requested' AND requested_at>=? ORDER BY requested_at DESC LIMIT 2").bind(actor).bind(&event.device_id).bind(cutoff).fetch_all(&mut *tx).await?;
            if pending.len() != 1 {
                return Ok(None);
            }
            let id = s(&pending[0], "id");
            sqlx::query("INSERT INTO native_session_links(session_id,native_session_id,connection_id,technician_native_id) VALUES(?,?,?,?)").bind(&id).bind(&event.session_id).bind(&event.connection_id).bind(&event.technician_native_id).execute(&mut *tx).await?;
            sqlx::query("UPDATE remote_sessions SET state='active',verification='native',started_at=?,last_heartbeat_at=?,native_connection_id=?,revision=revision+1 WHERE id=?").bind(&at).bind(&at).bind(&event.session_id).bind(&id).execute(&mut *tx).await?;
            sqlx::query("INSERT INTO remote_session_intervals(id,session_id,started_at,observed_until) VALUES(?,?,?,?)").bind(uuid::Uuid::new_v4().to_string()).bind(&id).bind(&at).bind(&at).execute(&mut *tx).await?;
            id
        };
        if !matches!(event.kind, NativeEventKind::Started) {
            let interval=sqlx::query("SELECT * FROM remote_session_intervals WHERE session_id=? AND closed_at IS NULL ORDER BY started_at DESC LIMIT 1").bind(&id).fetch_optional(&mut *tx).await?;
            if let Some(interval) = interval {
                let last = parse_time(&s(&interval, "observed_until"))
                    .ok_or_else(|| Error::Validation("Intervallo non valido".into()))?;
                if event.at_unix - last.timestamp() > 90 {
                    sqlx::query(
                        "UPDATE remote_session_intervals SET closed_at=observed_until WHERE id=?",
                    )
                    .bind(s(&interval, "id"))
                    .execute(&mut *tx)
                    .await?;
                    // Do not bill time with no verified observations. At most the heartbeat grace is counted.
                    let start = DateTime::<Utc>::from_timestamp(event.at_unix - 90, 0)
                        .unwrap()
                        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
                    sqlx::query("INSERT INTO remote_session_intervals(id,session_id,started_at,observed_until,closed_at) VALUES(?,?,?,?,?)").bind(uuid::Uuid::new_v4().to_string()).bind(&id).bind(start).bind(&at).bind(if matches!(event.kind,NativeEventKind::Ended){Some(at.clone())}else{None}).execute(&mut *tx).await?;
                } else {
                    sqlx::query("UPDATE remote_session_intervals SET observed_until=?,closed_at=? WHERE id=?").bind(&at).bind(if matches!(event.kind,NativeEventKind::Ended){Some(at.clone())}else{None}).bind(s(&interval,"id")).execute(&mut *tx).await?;
                }
            }
            let seconds:i64=sqlx::query_scalar("SELECT COALESCE(SUM(MAX(0,CAST(strftime('%s',observed_until) AS INTEGER)-CAST(strftime('%s',started_at) AS INTEGER))),0) FROM remote_session_intervals WHERE session_id=?").bind(&id).fetch_one(&mut *tx).await?;
            sqlx::query("UPDATE remote_sessions SET last_heartbeat_at=?,actual_seconds=?,revision=revision+1 WHERE id=?").bind(&at).bind(seconds).bind(&id).execute(&mut *tx).await?;
            if matches!(event.kind, NativeEventKind::Ended) {
                sqlx::query("UPDATE remote_sessions SET state='closed',ended_at=?,close_reason='native_disconnected' WHERE id=?").bind(&at).bind(&id).execute(&mut *tx).await?;
            }
        }
        sqlx::query("UPDATE remote_devices SET last_seen_at=? WHERE id=?")
            .bind(&at)
            .bind(&event.device_id)
            .execute(&mut *tx)
            .await?;
        let kind = match event.kind {
            NativeEventKind::Started => "started",
            NativeEventKind::Heartbeat => "heartbeat",
            NativeEventKind::Ended => "ended",
        };
        sqlx::query(
            "INSERT INTO remote_session_events(event_id,session_id,kind,at) VALUES(?,?,?,?)",
        )
        .bind(&event.event_id)
        .bind(&id)
        .bind(kind)
        .bind(&at)
        .execute(&mut *tx)
        .await?;
        self.audit(
            &mut tx,
            "verified-native-device",
            kind,
            "remote_session",
            &id,
        )
        .await?;
        tx.commit().await?;
        Ok(Some(self.session_unscoped(&id).await?))
    }
    pub async fn expire_stale_sessions(&self) -> Result<u64> {
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let cutoff = (Utc::now() - chrono::Duration::seconds(120))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let count=sqlx::query("UPDATE remote_sessions SET state='closed',ended_at=last_heartbeat_at,close_reason='heartbeat_timeout',revision=revision+1 WHERE state='active' AND last_heartbeat_at<?").bind(cutoff).execute(&mut *tx).await?.rows_affected();
        sqlx::query("UPDATE remote_session_intervals SET closed_at=observed_until WHERE closed_at IS NULL AND session_id IN (SELECT id FROM remote_sessions WHERE state='closed')").execute(&mut *tx).await?;
        let cutoff = (Utc::now() - chrono::Duration::minutes(10))
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        sqlx::query("UPDATE remote_sessions SET state='closed',ended_at=?,close_reason='request_expired',revision=revision+1 WHERE state='requested' AND requested_at<?").bind(now()).bind(cutoff).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(count)
    }
    pub async fn report(&self, p: &Principal, filter: SessionFilter) -> Result<Report> {
        let entries = self.list_sessions(p, filter).await?;
        if entries.len() >= 50000 {
            return Err(Error::Validation(
                "Troppi record: restringere il periodo del report per evitare risultati incompleti"
                    .into(),
            ));
        }
        let mut summary = ReportSummary::default();
        let mut customers = BTreeMap::<String, ReportGroup>::new();
        let mut techs = BTreeMap::<String, ReportGroup>::new();
        let mut intervals = BTreeMap::<String, Vec<(i64, i64)>>::new();
        for entry in &entries {
            summary.sessions += 1;
            summary.actual_seconds += entry.actual_seconds;
            let billable = if entry.billing_status == "confirmed" {
                entry.billable_minutes
            } else {
                0
            };
            let amount = (billable * entry.hourly_rate_cents + 30) / 60;
            summary.billable_minutes += billable;
            summary.billable_amount_cents += amount;
            if entry.billing_status == "confirmed" {
                summary.confirmed_sessions += 1;
            }
            if entry.customer_id.is_none() {
                summary.unassociated_seconds += entry.actual_seconds;
            }
            let ck = entry
                .customer_id
                .clone()
                .unwrap_or_else(|| "__unassociated__".into());
            let cg = customers.entry(ck.clone()).or_insert_with(|| ReportGroup {
                id: ck,
                name: entry
                    .customer_name
                    .clone()
                    .unwrap_or_else(|| "Senza anagrafica".into()),
                ..Default::default()
            });
            cg.sessions += 1;
            cg.actual_seconds += entry.actual_seconds;
            cg.billable_minutes += billable;
            cg.billable_amount_cents += amount;
            let tg = techs
                .entry(entry.technician_id.clone())
                .or_insert_with(|| ReportGroup {
                    id: entry.technician_id.clone(),
                    name: entry.technician_name.clone(),
                    ..Default::default()
                });
            tg.sessions += 1;
            tg.actual_seconds += entry.actual_seconds;
            tg.billable_minutes += billable;
            tg.billable_amount_cents += amount;
        }
        // Bounded batches eliminate one SQL round trip per session in long reports.
        let technicians: BTreeMap<&str, &str> = entries
            .iter()
            .map(|entry| (entry.id.as_str(), entry.technician_id.as_str()))
            .collect();
        for chunk in entries.chunks(500) {
            let mut query=QueryBuilder::<Sqlite>::new("SELECT session_id,started_at,observed_until FROM remote_session_intervals WHERE session_id IN (");
            {
                let mut ids = query.separated(",");
                for entry in chunk {
                    ids.push_bind(&entry.id);
                }
            }
            query.push(")");
            for row in query.build().fetch_all(&self.pool).await? {
                if let (Some(start), Some(end), Some(technician)) = (
                    parse_time(&s(&row, "started_at")),
                    parse_time(&s(&row, "observed_until")),
                    technicians.get(s(&row, "session_id").as_str()),
                ) {
                    intervals
                        .entry((*technician).to_owned())
                        .or_default()
                        .push((start.timestamp(), end.timestamp()));
                }
            }
        }
        for (tech, times) in intervals {
            let seconds = union_seconds(times);
            summary.technician_clock_seconds += seconds;
            if let Some(t) = techs.get_mut(&tech) {
                t.technician_clock_seconds = seconds;
            }
        }
        Ok(Report{summary,by_customer:customers.into_values().collect(),by_technician:techs.into_values().collect(),entries,accounting_basis:"Intervalli verificati dal dispositivo. Le sessioni concorrenti sommano ore di connessione; technician_clock_seconds unisce gli intervalli per tecnico. Fatturabile solo dopo conferma amministratore. Il filtro include le sessioni iniziate nel periodo (Europe/Rome).".into()})
    }
}
fn validate_filter(filter: &SessionFilter) -> Result<()> {
    if let Some(ref state) = filter.state {
        if !["requested", "active", "closed"].contains(&state.as_str()) {
            return Err(Error::Validation("Filtro stato non valido".into()));
        }
    }
    if let Some(ref f) = filter.from {
        day_bound(f, false)?;
    }
    if let Some(ref t) = filter.to {
        day_bound(t, true)?;
    }
    if filter
        .from
        .as_ref()
        .zip(filter.to.as_ref())
        .is_some_and(|(f, t)| f > t)
    {
        return Err(Error::Validation("Intervallo date non valido".into()));
    }
    Ok(())
}
fn day_bound(value: &str, next: bool) -> Result<String> {
    use chrono::TimeZone;
    let mut date = chrono::NaiveDate::parse_from_str(value, "%Y-%m-%d")
        .map_err(|_| Error::Validation("Data richiesta nel formato YYYY-MM-DD".into()))?;
    if next {
        date = date
            .succ_opt()
            .ok_or_else(|| Error::Validation("Data non valida".into()))?;
    }
    let local = chrono_tz::Europe::Rome
        .from_local_datetime(&date.and_hms_opt(0, 0, 0).unwrap())
        .single()
        .ok_or_else(|| Error::Validation("Data ambigua".into()))?;
    Ok(local
        .with_timezone(&Utc)
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
}
pub(crate) fn union_seconds(mut intervals: Vec<(i64, i64)>) -> i64 {
    intervals.sort_unstable();
    let mut total = 0;
    let mut active: Option<(i64, i64)> = None;
    for (start, end) in intervals {
        if end <= start {
            continue;
        }
        match active {
            Some((s, e)) if start <= e => active = Some((s, e.max(end))),
            Some((s, e)) => {
                total += e - s;
                active = Some((start, end));
            }
            None => active = Some((start, end)),
        }
    }
    if let Some((s, e)) = active {
        total += e - s;
    }
    total
}
