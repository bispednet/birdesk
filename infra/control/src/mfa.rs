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
    if code.len() > 64 {
        return Ok(false);
    }
    let row =
        sqlx::query("SELECT secret,enabled,last_counter,pending_expires FROM mfa WHERE user_id=?")
            .bind(id)
            .fetch_optional(&c.db)
            .await?;
    let Some(row) = row else { return Ok(false) };
    if pending {
        if row.get::<i64, _>("enabled") != 0 || row.get::<i64, _>("pending_expires") < now() {
            return Ok(false);
        }
    } else if row.get::<i64, _>("enabled") != 1 {
        return Ok(false);
    }
    let secret = c.unseal(&row.get::<String, _>("secret"))?;
    if code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()) {
        for counter in [now() / 30 - 1, now() / 30, now() / 30 + 1] {
            if counter > row.get::<i64, _>("last_counter")
                && totp(&secret, counter).is_some_and(|s| constant(&s, code))
            {
                let n =
                    sqlx::query("UPDATE mfa SET last_counter=? WHERE user_id=? AND last_counter<?")
                        .bind(counter)
                        .bind(id)
                        .bind(counter)
                        .execute(&c.db)
                        .await?
                        .rows_affected();
                return Ok(n == 1);
            }
        }
    }
    if !pending {
        let n = sqlx::query("DELETE FROM recovery WHERE user_id=? AND hash=?")
            .bind(id)
            .bind(digest(format!(
                "{id}:{}",
                code.to_lowercase().replace(['-', ' '], "")
            )))
            .execute(&c.db)
            .await?
            .rows_affected();
        return Ok(n == 1);
    }
    Ok(false)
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
pub async fn enroll_confirm(
    State(c): State<Arc<Control>>,
    Extension(s): Extension<Session>,
    Json(v): Json<Value>,
) -> ApiResult<Json<Value>> {
    c.limit(&format!("mfa-confirm:{}", s.user.id), 8, 300)
        .await?;
    if !verify(&c, &s.user.id, v["code"].as_str().unwrap_or_default(), true).await? {
        return Err(denied());
    }
    let mut tx = c.db.begin().await?;
    sqlx::query("UPDATE mfa SET enabled=1,pending_expires=0 WHERE user_id=?")
        .bind(&s.user.id)
        .execute(&mut *tx)
        .await?;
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
    if !verify(
        &c,
        &s.user.id,
        v["code"].as_str().unwrap_or_default(),
        false,
    )
    .await?
    {
        return Err(denied());
    }
    let mut tx = c.db.begin().await?;
    for sql in [
        "DELETE FROM mfa WHERE user_id=?",
        "DELETE FROM recovery WHERE user_id=?",
        "DELETE FROM tokens WHERE user_id=?",
        "DELETE FROM sessions WHERE user_id=?",
    ] {
        sqlx::query(sql).bind(&s.user.id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    c.audit(&s.user.id, "mfa.disabled", &s.user.id).await?;
    Ok(Json(json!({"enabled":false,"reauthenticate":true})))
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
}
