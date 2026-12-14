use crate::error::{Error, Result};
use aes_gcm::{
    aead::{Aead, Payload},
    Aes256Gcm, KeyInit, Nonce,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rand::{rngs::OsRng, RngCore};
pub(crate) struct Secrets(Aes256Gcm);
impl Secrets {
    pub fn new(key: &[u8; 32]) -> Self {
        Self(Aes256Gcm::new(key.into()))
    }
    pub fn seal(&self, repair_id: &str, value: &str) -> Result<String> {
        if value.is_empty() {
            return Ok(String::new());
        }
        let mut nonce = [0u8; 12];
        OsRng.fill_bytes(&mut nonce);
        let encrypted = self
            .0
            .encrypt(
                Nonce::from_slice(&nonce),
                Payload {
                    msg: value.as_bytes(),
                    aad: repair_id.as_bytes(),
                },
            )
            .map_err(|_| Error::Crypto)?;
        let mut blob = nonce.to_vec();
        blob.extend(encrypted);
        Ok(format!("birdesk:aes256gcm:v1:{}", STANDARD.encode(blob)))
    }
    pub fn open(&self, repair_id: &str, value: &str) -> Result<String> {
        if !value.starts_with("birdesk:aes256gcm:v1:") {
            return Ok(value.to_owned());
        }
        let blob = STANDARD.decode(&value[21..]).map_err(|_| Error::Crypto)?;
        if blob.len() < 28 {
            return Err(Error::Crypto);
        }
        let plain = self
            .0
            .decrypt(
                Nonce::from_slice(&blob[..12]),
                Payload {
                    msg: &blob[12..],
                    aad: repair_id.as_bytes(),
                },
            )
            .map_err(|_| Error::Crypto)?;
        String::from_utf8(plain).map_err(|_| Error::Crypto)
    }
}
pub(crate) fn random_tracking() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    format!(
        "BTR-{}",
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
    )
}
/// Independent of the secret token and ticket number. Each of the 15 symbols
/// carries five random bits. Avoid the ambiguous pairs 0/O and 1/I on paper.
pub(crate) fn random_tracking_alias() -> String {
    const SYMBOLS: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let mut bytes = [0u8; 15];
    OsRng.fill_bytes(&mut bytes);
    bytes
        .iter()
        .map(|b| SYMBOLS[(b & 31) as usize] as char)
        .collect()
}
