//! Cryptographic primitives for local operator auth, MFA secret sealing, and `.bsa` archives.

use anyhow::{anyhow, bail, Context, Result};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sodiumoxide::crypto::{pwhash::argon2id13, secretbox};
use std::sync::OnceLock;
use subtle::ConstantTimeEq;

const BSA_MAGIC: &[u8; 16] = b"BIRDESK_BSA_V1\0\0";

static SODIUM_READY: OnceLock<()> = OnceLock::new();

/// Ensure libsodium PRNG and memory helpers are initialized before cryptographic calls.
pub fn init_sodium() {
    SODIUM_READY.get_or_init(|| {
        sodiumoxide::init().expect("libsodium initialization failed");
    });
}

/// Derive a dedicated 32-byte encryption key from `master_key` and a domain label.
fn subkey(master_key: &[u8; 32], domain: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(domain);
    hasher.update(master_key);
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

/// Generate a cryptographically random 32-byte URL-safe token encoded as lowercase hex (64 chars).
pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Hash an opaque secret or token with `secret_key` as a keyed SHA-256 hex digest.
pub fn keyed_digest(secret_key: &[u8; 32], value: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(subkey(secret_key, b"birdesk-store-digest-v1"));
    hasher.update(value.as_bytes());
    hex::encode(hasher.finalize())
}

/// Constant-time comparison of two UTF-8 strings.
pub fn constant_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && bool::from(a.as_bytes().ct_eq(b.as_bytes()))
}

/// Hash a technician password using Argon2id.
pub fn hash_password(password: &str) -> Result<String> {
    init_sodium();
    let hashed = argon2id13::pwhash(
        password.as_bytes(),
        argon2id13::OPSLIMIT_INTERACTIVE,
        argon2id13::MEMLIMIT_INTERACTIVE,
    )
    .map_err(|()| anyhow!("Argon2id password hashing failed"))?;
    let end = hashed
        .0
        .iter()
        .position(|&b| b == 0)
        .unwrap_or(hashed.0.len());
    String::from_utf8(hashed.0[..end].to_vec()).context("Invalid UTF-8 in pwhash output")
}

/// Verify a password against an encoded Argon2id pwhash string.
pub fn verify_password(stored_hash: &str, password: &str) -> bool {
    init_sodium();
    let bytes = stored_hash.as_bytes();
    if bytes.len() >= argon2id13::HASHEDPASSWORDBYTES {
        return false;
    }
    let mut buf = [0u8; argon2id13::HASHEDPASSWORDBYTES];
    buf[..bytes.len()].copy_from_slice(bytes);
    let Some(parsed) = argon2id13::HashedPassword::from_slice(&buf) else {
        return false;
    };
    argon2id13::pwhash_verify(&parsed, password.as_bytes())
}

/// Keep memory-hard password work off Tokio's reactor; at most four hashes/verification
/// jobs allocate Argon2 memory concurrently, including unauthenticated requests.
static PASSWORD_JOBS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

pub async fn hash_password_async(password: &str) -> Result<String> {
    let permit = PASSWORD_JOBS.acquire().await?;
    let password = password.to_owned();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        hash_password(&password)
    })
    .await?
}

pub async fn verify_password_async(stored_hash: &str, password: &str) -> Result<bool> {
    let permit = PASSWORD_JOBS.acquire().await?;
    let stored_hash = stored_hash.to_owned();
    let password = password.to_owned();
    Ok(tokio::task::spawn_blocking(move || {
        let _permit = permit;
        verify_password(&stored_hash, &password)
    })
    .await?)
}

/// Seal a confidential UTF-8 string (such as a TOTP secret) using `secretbox`.
pub fn seal_text(master_key: &[u8; 32], plaintext: &str) -> String {
    init_sodium();
    let key = secretbox::Key(subkey(master_key, b"birdesk-store-mfa-v1"));
    let nonce = secretbox::gen_nonce();
    let sealed = secretbox::seal(plaintext.as_bytes(), &nonce, &key);
    let mut combined = nonce.0.to_vec();
    combined.extend_from_slice(&sealed);
    hex::encode(combined)
}

/// Open a sealed UTF-8 string produced by `seal_text`.
pub fn open_text(master_key: &[u8; 32], hex_blob: &str) -> Option<String> {
    init_sodium();
    let raw = hex::decode(hex_blob).ok()?;
    if raw.len() <= secretbox::NONCEBYTES {
        return None;
    }
    let nonce = secretbox::Nonce::from_slice(&raw[..secretbox::NONCEBYTES])?;
    let key = secretbox::Key(subkey(master_key, b"birdesk-store-mfa-v1"));
    let opened = secretbox::open(&raw[secretbox::NONCEBYTES..], &nonce, &key).ok()?;
    String::from_utf8(opened).ok()
}

/// Plaintext header embedded inside an encrypted `.bsa` portable shop archive.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ArchiveHeader {
    pub version: u32,
    pub created_at: String,
    pub source_mode: String,
    pub secret_key_hex: String,
    pub smartassist_sha256: String,
    pub smartassist_len: usize,
    pub auth_sha256: String,
    pub auth_len: usize,
}

/// Opened `.bsa` archive contents ready for verification and database installation.
pub struct OpenedArchive {
    pub header: ArchiveHeader,
    pub source_secret_key: [u8; 32],
    pub smartassist_db: Vec<u8>,
    pub auth_db: Option<Vec<u8>>,
}

/// Encrypt SmartAssist and Store Auth snapshots together with `source_secret_key` into `.bsa`.
pub fn seal_archive(
    passphrase: &str,
    source_mode: &str,
    source_secret_key: &[u8; 32],
    smartassist_db: &[u8],
    auth_db: Option<&[u8]>,
) -> Result<Vec<u8>> {
    if passphrase.chars().count() < 8 {
        bail!("Archive passphrase must be at least 8 characters long");
    }
    init_sodium();

    let auth_bytes = auth_db.unwrap_or(&[]);
    let header = ArchiveHeader {
        version: 1,
        created_at: chrono::Utc::now().to_rfc3339(),
        source_mode: source_mode.to_owned(),
        secret_key_hex: hex::encode(source_secret_key),
        smartassist_sha256: hex::encode(Sha256::digest(smartassist_db)),
        smartassist_len: smartassist_db.len(),
        auth_sha256: hex::encode(Sha256::digest(auth_bytes)),
        auth_len: auth_bytes.len(),
    };
    let header_json = serde_json::to_vec(&header)?;
    let header_len: u32 = header_json
        .len()
        .try_into()
        .context("Archive header unexpectedly large")?;

    let mut payload =
        Vec::with_capacity(4 + header_json.len() + smartassist_db.len() + auth_bytes.len());
    payload.extend_from_slice(&header_len.to_be_bytes());
    payload.extend_from_slice(&header_json);
    payload.extend_from_slice(smartassist_db);
    payload.extend_from_slice(auth_bytes);

    let salt = argon2id13::gen_salt();
    let mut key_bytes = [0u8; secretbox::KEYBYTES];
    argon2id13::derive_key(
        &mut key_bytes,
        passphrase.as_bytes(),
        &salt,
        argon2id13::OPSLIMIT_INTERACTIVE,
        argon2id13::MEMLIMIT_INTERACTIVE,
    )
    .map_err(|()| anyhow!("Argon2id archive key derivation failed"))?;
    let key = secretbox::Key(key_bytes);
    let nonce = secretbox::gen_nonce();
    let ciphertext = secretbox::seal(&payload, &nonce, &key);

    let mut bundle = Vec::with_capacity(
        BSA_MAGIC.len() + argon2id13::SALTBYTES + secretbox::NONCEBYTES + ciphertext.len(),
    );
    bundle.extend_from_slice(BSA_MAGIC);
    bundle.extend_from_slice(&salt.0);
    bundle.extend_from_slice(&nonce.0);
    bundle.extend_from_slice(&ciphertext);
    Ok(bundle)
}

/// Decrypt and integrity-verify a `.bsa` portable archive bundle.
pub fn open_archive(passphrase: &str, bundle: &[u8]) -> Result<OpenedArchive> {
    init_sodium();
    let header_offset = BSA_MAGIC.len() + argon2id13::SALTBYTES + secretbox::NONCEBYTES;
    if bundle.len() <= header_offset {
        bail!("Archive file is truncated or invalid");
    }
    if &bundle[..BSA_MAGIC.len()] != BSA_MAGIC {
        bail!("Unsupported archive format (missing BIRDESK_BSA_V1 header)");
    }
    let salt_end = BSA_MAGIC.len() + argon2id13::SALTBYTES;
    let salt = argon2id13::Salt::from_slice(&bundle[BSA_MAGIC.len()..salt_end])
        .ok_or_else(|| anyhow!("Invalid archive salt"))?;
    let nonce = secretbox::Nonce::from_slice(&bundle[salt_end..header_offset])
        .ok_or_else(|| anyhow!("Invalid archive nonce"))?;

    let mut key_bytes = [0u8; secretbox::KEYBYTES];
    argon2id13::derive_key(
        &mut key_bytes,
        passphrase.as_bytes(),
        &salt,
        argon2id13::OPSLIMIT_INTERACTIVE,
        argon2id13::MEMLIMIT_INTERACTIVE,
    )
    .map_err(|()| anyhow!("Argon2id archive key derivation failed"))?;
    let key = secretbox::Key(key_bytes);
    let plaintext = secretbox::open(&bundle[header_offset..], &nonce, &key)
        .map_err(|()| anyhow!("Passphrase non valida oppure archivio danneggiato"))?;

    if plaintext.len() < 4 {
        bail!("Corrupted archive payload");
    }
    let hdr_len = u32::from_be_bytes(plaintext[..4].try_into().unwrap()) as usize;
    if 4 + hdr_len > plaintext.len() {
        bail!("Corrupted archive header length");
    }
    let header: ArchiveHeader = serde_json::from_slice(&plaintext[4..4 + hdr_len])
        .context("Invalid archive JSON header")?;
    if header.version != 1 {
        bail!("Unsupported archive schema version {}", header.version);
    }
    let smart_start = 4 + hdr_len;
    let smart_end = smart_start
        .checked_add(header.smartassist_len)
        .filter(|&e| e <= plaintext.len())
        .ok_or_else(|| anyhow!("Corrupted archive SmartAssist slice"))?;
    let smartassist_db = plaintext[smart_start..smart_end].to_vec();
    if hex::encode(Sha256::digest(&smartassist_db)) != header.smartassist_sha256 {
        bail!("SmartAssist database checksum mismatch inside archive");
    }

    let auth_end = smart_end
        .checked_add(header.auth_len)
        .filter(|&e| e <= plaintext.len())
        .ok_or_else(|| anyhow!("Corrupted archive auth slice"))?;
    let auth_slice = &plaintext[smart_end..auth_end];
    if hex::encode(Sha256::digest(auth_slice)) != header.auth_sha256 {
        bail!("Auth database checksum mismatch inside archive");
    }
    if auth_end != plaintext.len() {
        bail!("Unexpected trailing bytes in archive payload");
    }

    let source_secret_key = crate::config::decode_secret_key(&header.secret_key_hex)?;
    Ok(OpenedArchive {
        header,
        source_secret_key,
        smartassist_db,
        auth_db: if auth_slice.is_empty() {
            None
        } else {
            Some(auth_slice.to_vec())
        },
    })
}
