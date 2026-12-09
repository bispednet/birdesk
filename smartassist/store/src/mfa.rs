//! Optional RFC 6238 TOTP second-factor and recovery-code support for local operators.

use crate::auth::StoreSession;
use crate::crypto::{keyed_digest, open_text, seal_text};
use crate::store_db::{audit_event, bad, check_limit, denied, now_unix, ApiResult, StoreState};
use axum::extract::{Extension, State};
use axum::Json;
use hmac::{Hmac, Mac};
use rand::RngCore;
use serde_json::{json, Value};
use sha1::Sha1;
use sqlx::Row;
use std::sync::Arc;
use subtle::ConstantTimeEq;

const BASE32_ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

fn encode_base32(bytes: &[u8]) -> String {
    let mut out = String::new();
    let mut acc: u32 = 0;
    let mut bits = 0u8;
    for &b in bytes {
        acc = (acc << 8) | (b as u32);
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(BASE32_ALPHABET[((acc >> bits) & 31) as usize] as char);
        }
    }
    if bits > 0 {
        out.push(BASE32_ALPHABET[((acc << (5 - bits)) & 31) as usize] as char);
    }
    out
}

fn decode_base32(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut acc: u32 = 0;
    let mut bits = 0u8;
    for ch in input.bytes().filter(|b| *b != b'=' && *b != b' ') {
        let idx = BASE32_ALPHABET
            .iter()
            .position(|&x| x == ch.to_ascii_uppercase())?;
        acc = (acc << 5) | (idx as u32);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

fn compute_totp(secret: &str, counter: u64) -> Option<String> {
    let key = decode_base32(secret)?;
    let mut mac = <Hmac<Sha1> as Mac>::new_from_slice(&key).ok()?;
    mac.update(&counter.to_be_bytes());
    let hash = mac.finalize().into_bytes();
    let offset = (hash[19] & 0x0f) as usize;
    let bin = ((u32::from(hash[offset]) & 0x7f) << 24)
        | (u32::from(hash[offset + 1]) << 16)
        | (u32::from(hash[offset + 2]) << 8)
        | u32::from(hash[offset + 3]);
    Some(format!("{:06}", bin % 1_000_000))
}

/// Verify a 6-digit TOTP code or single-use recovery code for `user_id`.
pub async fn verify_totp_or_recovery(
    state: &StoreState,
    user_id: &str,
    code: &str,
    pending: bool,
) -> ApiResult<bool> {
    let cfg = state.config.read().await.clone();
    let normalized = code.trim();
    if normalized.is_empty() || normalized.len() > 64 {
        return Ok(false);
    }
    let row = sqlx::query(
        "SELECT secret, enabled, pending_expires, last_counter FROM mfa WHERE user_id = ?",
    )
    .bind(user_id)
    .fetch_optional(&state.auth_db)
    .await?;

    let Some(r) = row else {
        return Ok(false);
    };
    let enabled = r.get::<i64, _>("enabled") == 1;
    let ts = now_unix();
    if pending {
        if enabled || r.get::<i64, _>("pending_expires") <= ts {
            return Ok(false);
        }
    } else if !enabled {
        return Ok(false);
    }

    let sealed: String = r.get("secret");
    let Some(secret) = open_text(&cfg.secret_key, &sealed) else {
        return Ok(false);
    };
    let last_counter = r.get::<i64, _>("last_counter");
    let current_step = (ts / 30) as i64;

    if normalized.len() == 6 && normalized.bytes().all(|b| b.is_ascii_digit()) {
        for offset in -1i64..=1 {
            let step = current_step + offset;
            if step <= last_counter || step < 0 {
                continue;
            }
            if let Some(expected) = compute_totp(&secret, step as u64) {
                if bool::from(expected.as_bytes().ct_eq(normalized.as_bytes())) {
                    let updated = sqlx::query(
                        "UPDATE mfa SET last_counter = ? WHERE user_id = ? AND last_counter < ? AND secret=? AND enabled=?",
                    )
                    .bind(step)
                    .bind(user_id)
                    .bind(step)
                    .bind(&sealed)
                    .bind(if pending {0} else {1})
                    .execute(&state.auth_db)
                    .await?
                    .rows_affected();
                    return Ok(updated == 1);
                }
            }
        }
    } else if !pending {
        let recovery_hash = keyed_digest(&cfg.secret_key, &format!("{user_id}:{normalized}"));
        let deleted = sqlx::query("DELETE FROM recovery WHERE user_id = ? AND hash = ?")
            .bind(user_id)
            .bind(recovery_hash)
            .execute(&state.auth_db)
            .await?
            .rows_affected();
        return Ok(deleted == 1);
    }
    Ok(false)
}

/// `GET /birdesk/v1/mfa/status`
pub async fn mfa_status(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
) -> ApiResult<Json<Value>> {
    let cfg = state.config.read().await.clone();
    let enabled: Option<i64> = sqlx::query_scalar("SELECT enabled FROM mfa WHERE user_id = ?")
        .bind(&sess.user.id)
        .fetch_optional(&state.auth_db)
        .await?;
    let remaining: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM recovery WHERE user_id = ?")
        .bind(&sess.user.id)
        .fetch_one(&state.auth_db)
        .await?;
    Ok(Json(json!({
        "enabled": enabled == Some(1),
        "recovery_codes_remaining": remaining,
        "required_for_remote": cfg.require_mfa,
        "methods": ["totp"],
        "applies_to": ["store"]
    })))
}

/// `POST /birdesk/v1/mfa/enroll/start`
pub async fn mfa_enroll_start(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
) -> ApiResult<Json<Value>> {
    let cfg = state.config.read().await.clone();
    check_limit(
        &state.auth_db,
        &format!("mfa-enroll:{}", sess.user.id),
        5,
        300,
    )
    .await?;
    let mut bytes = [0u8; 20];
    rand::thread_rng().fill_bytes(&mut bytes);
    let secret = encode_base32(&bytes);

    let rows = sqlx::query(
        "INSERT INTO mfa(user_id, secret, enabled, pending_expires, last_counter)
         VALUES(?, ?, 0, ?, -1)
         ON CONFLICT(user_id) DO UPDATE
         SET secret = excluded.secret, pending_expires = excluded.pending_expires, last_counter = -1
         WHERE enabled = 0",
    )
    .bind(&sess.user.id)
    .bind(seal_text(&cfg.secret_key, &secret))
    .bind(now_unix() + 600)
    .execute(&state.auth_db)
    .await?
    .rows_affected();
    if rows != 1 {
        return Err(bad("mfa_already_enabled"));
    }
    let label: String =
        url::form_urlencoded::byte_serialize(format!("birdesk:{}", sess.user.name).as_bytes())
            .collect();
    Ok(Json(json!({
        "secret": secret,
        "otpauth_uri": format!("otpauth://totp/{label}?secret={secret}&issuer=birdesk&algorithm=SHA1&digits=6&period=30"),
        "expires_in": 600
    })))
}

/// `POST /birdesk/v1/mfa/enroll/confirm`
pub async fn mfa_enroll_confirm(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let cfg = state.config.read().await.clone();
    check_limit(
        &state.auth_db,
        &format!("mfa-confirm:{}", sess.user.id),
        8,
        300,
    )
    .await?;
    let code = body["code"].as_str().unwrap_or_default();
    if !verify_totp_or_recovery(&state, &sess.user.id, code, true).await? {
        return Err(denied());
    }

    let mut tx = state.auth_db.begin().await?;
    let enabled = sqlx::query("UPDATE mfa SET enabled=1,pending_expires=0 WHERE user_id=? AND enabled=0 AND pending_expires>? AND last_counter>=?")
        .bind(&sess.user.id).bind(now_unix()).bind(now_unix()/30-1)
        .execute(&mut *tx).await?.rows_affected();
    if enabled != 1 {
        return Err(bad("mfa_enrollment_changed"));
    }
    sqlx::query("DELETE FROM recovery WHERE user_id = ?")
        .bind(&sess.user.id)
        .execute(&mut *tx)
        .await?;

    let mut codes = Vec::with_capacity(8);
    for _ in 0..8 {
        let mut raw = [0u8; 10];
        rand::thread_rng().fill_bytes(&mut raw);
        let code_str = hex::encode(raw);
        let hash = keyed_digest(&cfg.secret_key, &format!("{}:{code_str}", sess.user.id));
        sqlx::query("INSERT INTO recovery(user_id, hash) VALUES(?, ?)")
            .bind(&sess.user.id)
            .bind(hash)
            .execute(&mut *tx)
            .await?;
        codes.push(code_str);
    }
    sqlx::query("DELETE FROM sessions WHERE user_id = ?")
        .bind(&sess.user.id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    let _ = audit_event(&state.auth_db, &sess.user.id, "mfa.enabled", &sess.user.id).await;

    Ok(Json(json!({
        "enabled": true,
        "recovery_codes": codes,
        "reauthenticate": true
    })))
}

/// `POST /birdesk/v1/mfa/disable`
pub async fn mfa_disable(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    if state.config.read().await.require_mfa {
        return Err(bad("mfa_required_by_policy"));
    }
    check_limit(
        &state.auth_db,
        &format!("mfa-disable:{}", sess.user.id),
        5,
        300,
    )
    .await?;
    let code = body["code"].as_str().unwrap_or_default();
    if !verify_totp_or_recovery(&state, &sess.user.id, code, false).await? {
        return Err(denied());
    }
    let mut tx = state.auth_db.begin().await?;
    for q in [
        "DELETE FROM mfa WHERE user_id = ?",
        "DELETE FROM recovery WHERE user_id = ?",
        "DELETE FROM sessions WHERE user_id = ?",
    ] {
        sqlx::query(q).bind(&sess.user.id).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    let _ = audit_event(&state.auth_db, &sess.user.id, "mfa.disabled", &sess.user.id).await;
    Ok(Json(json!({ "enabled": false, "reauthenticate": true })))
}

/// Rotate recovery codes after proving the current second factor; remains available
/// when mandatory-MFA policy forbids disabling/re-enrolling the authenticator.
pub async fn mfa_regenerate_recovery(
    State(state): State<Arc<StoreState>>,
    Extension(sess): Extension<StoreSession>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    check_limit(
        &state.auth_db,
        &format!("mfa-recovery:{}", sess.user.id),
        5,
        300,
    )
    .await?;
    if !verify_totp_or_recovery(
        &state,
        &sess.user.id,
        body["code"].as_str().unwrap_or_default(),
        false,
    )
    .await?
    {
        return Err(denied());
    }
    let cfg = state.config.read().await.clone();
    let mut tx = state.auth_db.begin().await?;
    sqlx::query("DELETE FROM recovery WHERE user_id=?")
        .bind(&sess.user.id)
        .execute(&mut *tx)
        .await?;
    let enabled: i64 = sqlx::query_scalar("SELECT enabled FROM mfa WHERE user_id=?")
        .bind(&sess.user.id)
        .fetch_one(&mut *tx)
        .await?;
    if enabled != 1 {
        return Err(bad("mfa_not_enabled"));
    }
    let mut codes = Vec::with_capacity(8);
    for _ in 0..8 {
        let mut bytes = [0u8; 10];
        rand::thread_rng().fill_bytes(&mut bytes);
        let code = hex::encode(bytes);
        let digest = keyed_digest(&cfg.secret_key, &format!("{}:{code}", sess.user.id));
        sqlx::query("INSERT INTO recovery(user_id,hash) VALUES(?,?)")
            .bind(&sess.user.id)
            .bind(digest)
            .execute(&mut *tx)
            .await?;
        codes.push(code);
    }
    tx.commit().await?;
    let _ = audit_event(
        &state.auth_db,
        &sess.user.id,
        "mfa.recovery_rotated",
        &sess.user.id,
    )
    .await;
    Ok(Json(json!({"enabled":true,"recovery_codes":codes})))
}
