use super::*;
use axum::Extension;
use hmac::{Hmac, Mac};
use sha1::Sha1;

fn base32(bytes: &[u8]) -> String {
    let alphabet = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut result = String::new();
    let mut b = 0u32;
    let mut n = 0;
    for x in bytes {
        b = (b << 8) | *x as u32;
        n += 8;
        while n >= 5 {
            n -= 5;
            result.push(alphabet[((b >> n) & 31) as usize] as char);
        }
    }
    if n > 0 {
        result.push(alphabet[((b << (5 - n)) & 31) as usize] as char)
    }
    result
}
fn decode32(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut b = 0u32;
    let mut n = 0;
    for c in s.bytes() {
        let v = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
            .iter()
            .position(|x| *x == c)?;
        b = (b << 5) | v as u32;
        n += 5;
        if n >= 8 {
            n -= 8;
            out.push((b >> n) as u8);
        }
    }
    Some(out)
}
fn totp(secret: &str, counter: i64) -> Option<String> {
    let key = decode32(secret)?;
    let mut mac = Hmac::<Sha1>::new_from_slice(&key).ok()?;
    mac.update(&(counter as u64).to_be_bytes());
    let b = mac.finalize().into_bytes();
    let i = (b[19] & 15) as usize;
    let v = u32::from_be_bytes(b[i..i + 4].try_into().ok()?) & 0x7fff_ffff;
    Some(format!("{:06}", v % 1_000_000))
}
pub(crate) async fn verify(c: &Control, id: &str, code: &str, pending: bool) -> ApiResult<bool> {
    Ok(verify_proof(c, id, code, pending).await?.is_some())
}

// Return the exact encrypted secret that was verified. Enrollment/rotation must
// compare this revision at commit time, so concurrent setup cannot swap secrets.
async fn verify_proof(
    c: &Control,
    id: &str,
    code: &str,
    pending: bool,
) -> ApiResult<Option<String>> {
    if code.len() > 64 {
        return Ok(None);
    }
    let row =
        sqlx::query("SELECT secret,enabled,last_counter,pending_expires FROM mfa WHERE user_id=?")
            .bind(id)
            .fetch_optional(&c.db)
            .await?;
    let Some(row) = row else { return Ok(None) };
    if pending {
        if row.get::<i64, _>("enabled") != 0 || row.get::<i64, _>("pending_expires") < now() {
            return Ok(None);
        }
    } else if row.get::<i64, _>("enabled") != 1 {
        return Ok(None);
    }
    let sealed: String = row.get("secret");
    let secret = c.unseal(&sealed)?;
    if code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()) {
        for counter in [now() / 30 - 1, now() / 30, now() / 30 + 1] {
            if counter > row.get::<i64, _>("last_counter")
                && totp(&secret, counter).is_some_and(|s| constant(&s, code))
            {
                let n =
                    sqlx::query("UPDATE mfa SET last_counter=? WHERE user_id=? AND last_counter<? AND secret=? AND enabled=? AND (?=0 OR pending_expires>=?)")
                        .bind(counter)
                        .bind(id)
                        .bind(counter).bind(&sealed).bind(if pending {0}else{1})
                        .bind(if pending {1}else{0}).bind(now())
                        .execute(&c.db)
                        .await?
                        .rows_affected();
                return Ok((n == 1).then_some(sealed));
            }
        }
    }
    if !pending {
        let n = sqlx::query("DELETE FROM recovery WHERE user_id=? AND hash=? AND EXISTS(SELECT 1 FROM mfa WHERE user_id=? AND secret=? AND enabled=1)")
            .bind(id)
            .bind(digest(format!(
                "{id}:{}",
                code.to_lowercase().replace(['-', ' '], "")
            )))
            .bind(id).bind(&sealed)
            .execute(&c.db)
            .await?
            .rows_affected();
        return Ok((n == 1).then_some(sealed));
    }
    Ok(None)
}
pub async fn status(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
) -> ApiResult<Json<Value>> {
    let enabled: Option<i64> = sqlx::query_scalar("SELECT enabled FROM mfa WHERE user_id=?")
        .bind(&s.user.id)
        .fetch_optional(&c.db)
        .await?;
    let remaining: i64 = sqlx::query_scalar("SELECT count(*) FROM recovery WHERE user_id=?")
        .bind(&s.user.id)
        .fetch_one(&c.db)
        .await?;
    Ok(Json(
        json!({"enabled":enabled==Some(1),"recovery_codes_remaining":remaining,"required_for_remote":c.config.require_mfa,"methods":["totp"],"applies_to":["portal","desktop"]}),
    ))
}
pub async fn enroll_start(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
) -> ApiResult<Json<Value>> {
    c.limit(&format!("mfa-enroll:{}", s.user.id), 5, 300)
        .await?;
    let mut bytes = [0u8; 20];
    rand::thread_rng().fill_bytes(&mut bytes);
    let secret = base32(&bytes);
    let n=sqlx::query("INSERT INTO mfa(user_id,secret,pending_expires) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET secret=excluded.secret,pending_expires=excluded.pending_expires,last_counter=-1 WHERE enabled=0").bind(&s.user.id).bind(c.seal(&secret)).bind(now()+600).execute(&c.db).await?.rows_affected();
    if n != 1 {
        return Err(bad("mfa_already_enabled"));
    }
    let label: String =
        url::form_urlencoded::byte_serialize(format!("birdesk:{}", s.user.name).as_bytes())
            .collect();
    Ok(Json(
        json!({"secret":secret,"otpauth_uri":format!("otpauth://totp/{label}?secret={secret}&issuer=birdesk&algorithm=SHA1&digits=6&period=30"),"expires_in":600}),
    ))
}
async fn enable_pending(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    id: &str,
    proof: &str,
) -> ApiResult<()> {
    let enabled = sqlx::query("UPDATE mfa SET enabled=1,pending_expires=0 WHERE user_id=? AND secret=? AND enabled=0 AND pending_expires>=?")
        .bind(id).bind(proof).bind(now()).execute(&mut **tx).await?.rows_affected();
    if enabled != 1 {
        return Err(ApiError(StatusCode::CONFLICT, "mfa_enrollment_changed"));
    }
    Ok(())
}

pub async fn enroll_confirm(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    c.limit(&format!("mfa-confirm:{}", s.user.id), 8, 300)
        .await?;
    let proof = verify_proof(&c, &s.user.id, v["code"].as_str().unwrap_or_default(), true)
        .await?
        .ok_or_else(denied)?;
    let mut tx = c.db.begin().await?;
    enable_pending(&mut tx, &s.user.id, &proof).await?;
    sqlx::query("DELETE FROM recovery WHERE user_id=?")
        .bind(&s.user.id)
        .execute(&mut *tx)
        .await?;
    let mut codes = Vec::new();
    for _ in 0..8 {
        let mut b = [0u8; 10];
        rand::thread_rng().fill_bytes(&mut b);
        let code = hex::encode(b);
        sqlx::query("INSERT INTO recovery(user_id,hash) VALUES(?,?)")
            .bind(&s.user.id)
            .bind(digest(format!("{}:{code}", s.user.id)))
            .execute(&mut *tx)
            .await?;
        codes.push(code);
    }
    sqlx::query("DELETE FROM sessions WHERE user_id=?")
        .bind(&s.user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM tokens WHERE user_id=?")
        .bind(&s.user.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM challenges WHERE user_id=?")
        .bind(&s.user.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    c.audit(&s.user.id, "mfa.enabled", &s.user.id).await?;
    Ok(Json(
        json!({"enabled":true,"recovery_codes":codes,"reauthenticate":true}),
    ))
}
pub async fn disable(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    c.limit(&format!("mfa-disable:{}", s.user.id), 5, 300)
        .await?;
    let proof = verify_proof(
        &c,
        &s.user.id,
        v["code"].as_str().unwrap_or_default(),
        false,
    )
    .await?
    .ok_or_else(denied)?;
    let mut tx = c.db.begin().await?;
    let current =
        sqlx::query("UPDATE mfa SET enabled=enabled WHERE user_id=? AND secret=? AND enabled=1")
            .bind(&s.user.id)
            .bind(&proof)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    if current != 1 {
        return Err(ApiError(StatusCode::CONFLICT, "mfa_enrollment_changed"));
    }
    for sql in [
        "DELETE FROM mfa WHERE user_id=?",
        "DELETE FROM recovery WHERE user_id=?",
        "DELETE FROM tokens WHERE user_id=?",
        "DELETE FROM sessions WHERE user_id=?",
        "DELETE FROM challenges WHERE user_id=?",
    ] {
        sqlx::query(sql).bind(&s.user.id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    c.audit(&s.user.id, "mfa.disabled", &s.user.id).await?;
    Ok(Json(json!({"enabled":false,"reauthenticate":true})))
}

/// Rotate recovery codes after a verified second factor, without weakening MFA
/// or forcing the operator to disable and enroll it again.
pub async fn regenerate_recovery(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    c.limit(&format!("mfa-recovery:{}", s.user.id), 5, 300)
        .await?;
    let proof = verify_proof(
        &c,
        &s.user.id,
        v["code"].as_str().unwrap_or_default(),
        false,
    )
    .await?
    .ok_or_else(denied)?;
    let mut tx = c.db.begin().await?;
    let current =
        sqlx::query("UPDATE mfa SET enabled=enabled WHERE user_id=? AND secret=? AND enabled=1")
            .bind(&s.user.id)
            .bind(&proof)
            .execute(&mut *tx)
            .await?
            .rows_affected();
    if current != 1 {
        return Err(ApiError(StatusCode::CONFLICT, "mfa_enrollment_changed"));
    }
    sqlx::query("DELETE FROM recovery WHERE user_id=?")
        .bind(&s.user.id)
        .execute(&mut *tx)
        .await?;
    let mut codes = Vec::new();
    for _ in 0..8 {
        let mut bytes = [0u8; 10];
        rand::thread_rng().fill_bytes(&mut bytes);
        let code = hex::encode(bytes);
        sqlx::query("INSERT INTO recovery(user_id,hash) VALUES(?,?)")
            .bind(&s.user.id)
            .bind(digest(format!("{}:{code}", s.user.id)))
            .execute(&mut *tx)
            .await?;
        codes.push(code);
    }
    sqlx::query(
        "INSERT INTO audit(id,at,actor,event,subject) VALUES(?,?,?,'mfa.recovery_rotated',?)",
    )
    .bind(uuid::Uuid::new_v4().to_string())
    .bind(now())
    .bind(&s.user.id)
    .bind(&s.user.id)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(json!({"enabled":true,"recovery_codes":codes})))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rfc6238_vectors() {
        let s = base32(b"12345678901234567890");
        assert_eq!(totp(&s, 59 / 30).unwrap(), "287082");
        assert_eq!(totp(&s, 1111111109 / 30).unwrap(), "081804");
        assert_eq!(decode32(&s).unwrap(), b"12345678901234567890");
    }
    #[tokio::test]
    async fn concurrent_enrollment_cannot_enable_an_unverified_replacement_secret() {
        let (_directory, c) = crate::tests::fixture().await;
        let session = crate::tests::technician();
        let original = enroll_start(State(c.clone()), Extension(session.clone()))
            .await
            .unwrap()
            .0;
        let code = totp(original["secret"].as_str().unwrap(), now() / 30).unwrap();
        let proof = verify_proof(&c, &session.user.id, &code, true)
            .await
            .unwrap()
            .unwrap();
        let replacement = enroll_start(State(c.clone()), Extension(session.clone()))
            .await
            .unwrap()
            .0;
        assert_ne!(original["secret"], replacement["secret"]);
        let mut tx = c.db.begin().await.unwrap();
        assert_eq!(
            enable_pending(&mut tx, &session.user.id, &proof)
                .await
                .unwrap_err()
                .1,
            "mfa_enrollment_changed"
        );
        tx.rollback().await.unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT enabled FROM mfa WHERE user_id=?")
                .bind(&session.user.id)
                .fetch_one(&c.db)
                .await
                .unwrap(),
            0
        );
    }
}
