//! Device telemetry is authenticated by the registered Ed25519 device key.
//! It is never a password substitute and cannot assign a device to a customer.
use super::*;
use smartassist_core::{NativeDevice, NativeEventKind, NativeSessionEvent};
use sodiumoxide::crypto::sign;

pub async fn authorize(
    State(c): State<Arc<Control>>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    if !constant(
        h.get("x-birdesk-bridge-key")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default(),
        &c.config.bridge_key,
    ) {
        return Err(denied());
    }
    if bearer(&h).is_none() {
        return Err(denied());
    }
    let s = auth::authenticate(&c, &h, "POST").await?;
    let target = v["device_id"]
        .as_str()
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 100
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        })
        .ok_or_else(|| bad("invalid_device_id"))?;
    if c.config.require_mfa {
        if s.mfa_enrollment_required {
            return Err(ApiError(StatusCode::FORBIDDEN, "mfa_required_for_remote"));
        }
        let done: Option<i64> = sqlx::query_scalar("SELECT mfa FROM tokens WHERE hash=?")
            .bind(digest(&s.token))
            .fetch_optional(&c.db)
            .await?;
        if done != Some(1) {
            return Err(ApiError(StatusCode::FORBIDDEN, "mfa_required_for_remote"));
        }
    }
    // All active Bisped technicians may start ad-hoc assistance. Possession of a
    // login never skips the receiver's password/consent check in the native engine.
    sqlx::query("DELETE FROM auth_grants WHERE expires<?")
        .bind(now() - 600)
        .execute(&c.db)
        .await?;
    sqlx::query(
        "INSERT INTO auth_grants(id,actor,device_id,native_id,created,expires) VALUES(?,?,?,?,?,?)",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(&s.user.id)
    .bind(target)
    .bind(&s.native_id)
    .bind(now())
    .bind(now() + 90)
    .execute(&c.db)
    .await?;
    c.audit(&s.user.id, "remote.authorized", target).await?;
    Ok(Json(
        json!({"allowed":true,"user_id":s.user.id,"device_id":target,"reason":"authenticated_technician"}),
    ))
}
#[derive(Deserialize)]
pub struct DeviceEvent {
    device_id: String,
    event_id: String,
    session_id: String,
    event_type: String,
    timestamp: i64,
    #[serde(default)]
    technician_id: String,
    #[serde(default)]
    connection_id: String,
    signature: String,
}
impl DeviceEvent {
    fn canonical(&self) -> ApiResult<String> {
        for s in [
            &self.device_id,
            &self.event_id,
            &self.session_id,
            &self.event_type,
            &self.technician_id,
            &self.connection_id,
        ] {
            if s.len() > 128 || s.chars().any(|c| c.is_control()) {
                return Err(bad("invalid_event"));
            }
        }
        if uuid::Uuid::parse_str(&self.event_id).is_err()
            || uuid::Uuid::parse_str(&self.session_id).is_err()
            || self.device_id.is_empty()
            || self.connection_id.is_empty()
        {
            return Err(bad("invalid_event"));
        }
        Ok(format!(
            "birdesk-event-v1\n{}\n{}\n{}\n{}\n{}\n{}\n{}",
            self.device_id,
            self.event_id,
            self.session_id,
            self.event_type,
            self.timestamp,
            self.technician_id,
            self.connection_id
        ))
    }
}
async fn native_pool(c: &Control) -> ApiResult<&SqlitePool> {
    c.native_db
        .get_or_try_init(|| async {
            let options = SqliteConnectOptions::new()
                .filename(c.config.data_dir.join("db_v2.sqlite3"))
                .read_only(true)
                .busy_timeout(Duration::from_secs(3));
            SqlitePoolOptions::new()
                .max_connections(2)
                .connect_with(options)
                .await
                .map_err(ApiError::from)
        })
        .await
}
pub async fn device_event(
    State(c): State<Arc<Control>>,
    Json(e): Json<DeviceEvent>,
) -> ApiResult<Json<Value>> {
    let payload = e.canonical()?;
    if now().abs_diff(e.timestamp) > 300 {
        return Err(bad("stale_event"));
    }
    let kind = match e.event_type.as_str() {
        "session_started" => NativeEventKind::Started,
        "session_heartbeat" => NativeEventKind::Heartbeat,
        "session_ended" => NativeEventKind::Ended,
        _ => return Err(bad("invalid_event_type")),
    };
    let native = native_pool(&c).await?;
    let row = sqlx::query("SELECT pk,uuid,info FROM peer WHERE id=?")
        .bind(&e.device_id)
        .fetch_optional(native)
        .await?
        .ok_or_else(denied)?;
    let pk: Vec<u8> = row.get("pk");
    let public = sign::PublicKey::from_slice(&pk).ok_or_else(denied)?;
    let signature = STANDARD.decode(&e.signature).map_err(|_| denied())?;
    let signature = sign::Signature::from_bytes(&signature).map_err(|_| denied())?;
    if !sign::verify_detached(&signature, payload.as_bytes(), &public) {
        return Err(denied());
    }
    // Invalid signatures must never consume the real device heartbeat quota.
    c.limit(&format!("device-events:{}", e.device_id), 180, 60)
        .await?;
    let info: Value = serde_json::from_str(&row.get::<String, _>("info")).unwrap_or(json!({}));
    c.smart
        .register_device(NativeDevice {
            id: e.device_id.clone(),
            native_uuid: STANDARD.encode(row.get::<Vec<u8>, _>("uuid")),
            platform: info["os"].as_str().unwrap_or_default().into(),
            hostname: info["hostname"].as_str().unwrap_or_default().into(),
            public_key_fingerprint: digest(&pk),
        })
        .await
        .map_err(|_| bad("device_register_failed"))?;
    let mut tx = c.db.begin().await?;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM device_events WHERE event_id=?)")
            .bind(&e.event_id)
            .fetch_one(&mut *tx)
            .await?;
    if exists {
        return Ok(Json(json!({"ok":true,"duplicate":true})));
    }
    let actor: Option<String> = if e.event_type == "session_started" {
        let grants=sqlx::query("SELECT DISTINCT actor FROM auth_grants WHERE device_id=? AND expires>=? AND created<=? AND (native_id=? OR native_id='')").bind(&e.device_id).bind(e.timestamp).bind(e.timestamp+5).bind(&e.technician_id).fetch_all(&mut *tx).await?;
        let actor = if grants.len() == 1 {
            Some(grants[0].get::<String, _>("actor"))
        } else {
            None
        };
        let n=sqlx::query("INSERT OR IGNORE INTO native_sessions(session_id,device_id,actor,connection_id,started) VALUES(?,?,?,?,?)").bind(&e.session_id).bind(&e.device_id).bind(&actor).bind(&e.connection_id).bind(e.timestamp).execute(&mut *tx).await?.rows_affected();
        if n != 1 {
            return Err(bad("session_already_started"));
        }
        actor
    } else {
        let row=sqlx::query("SELECT actor,started,ended FROM native_sessions WHERE session_id=? AND device_id=? AND connection_id=?").bind(&e.session_id).bind(&e.device_id).bind(&e.connection_id).fetch_optional(&mut *tx).await?.ok_or_else(||bad("session_start_required"))?;
        if row.get::<Option<i64>, _>("ended").is_some()
            || e.timestamp < row.get::<i64, _>("started")
        {
            return Err(bad("invalid_event_order"));
        }
        if e.event_type == "session_ended" {
            sqlx::query("UPDATE native_sessions SET ended=? WHERE session_id=?")
                .bind(e.timestamp)
                .bind(&e.session_id)
                .execute(&mut *tx)
                .await?;
        }
        row.get("actor")
    };
    // Reserve replay marker in the same control transaction. Domain handling is
    // idempotent on event_id; a retry after a crash between DB commits is safe.
    let event = NativeSessionEvent {
        event_id: e.event_id.clone(),
        device_id: e.device_id.clone(),
        session_id: e.session_id.clone(),
        kind,
        at_unix: e.timestamp,
        technician_native_id: e.technician_id,
        connection_id: e.connection_id,
    };
    let session = c
        .smart
        .record_session_event(event, actor.as_deref())
        .await
        .map_err(|_| bad("event_not_applied"))?;
    sqlx::query("INSERT INTO device_events(event_id,session_id,received) VALUES(?,?,?)")
        .bind(&e.event_id)
        .bind(&e.session_id)
        .bind(now())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"ok":true,"attributed":session.is_some()})))
}
/// Initial arrivals from native registration are visible as unassigned devices.
/// Registration is key binding, not account ownership or proof of technician consent.
pub async fn sync_devices(c: Arc<Control>) -> anyhow::Result<usize> {
    let native = native_pool(&c)
        .await
        .map_err(|_| anyhow::anyhow!("native inventory unavailable"))?;
    let rows = sqlx::query("SELECT id,uuid,pk,info FROM peer")
        .fetch_all(native)
        .await?;
    for r in &rows {
        let info: Value = serde_json::from_str(&r.get::<String, _>("info")).unwrap_or(json!({}));
        let pk: Vec<u8> = r.get("pk");
        if pk.len() != 32 {
            continue;
        }
        c.smart
            .register_device(NativeDevice {
                id: r.get("id"),
                native_uuid: STANDARD.encode(r.get::<Vec<u8>, _>("uuid")),
                platform: info["os"].as_str().unwrap_or_default().into(),
                hostname: info["hostname"].as_str().unwrap_or_default().into(),
                public_key_fingerprint: digest(pk),
            })
            .await?;
    }
    Ok(rows.len())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn canonical_rejects_delimiter_injection() {
        let e = DeviceEvent {
            device_id: "123456\nforged".into(),
            event_id: uuid::Uuid::new_v4().to_string(),
            session_id: uuid::Uuid::new_v4().to_string(),
            event_type: "session_started".into(),
            timestamp: 1,
            technician_id: "123456".into(),
            connection_id: "1".into(),
            signature: "".into(),
        };
        assert!(e.canonical().is_err());
    }
}
