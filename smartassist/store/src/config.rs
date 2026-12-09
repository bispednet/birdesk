//! Configuration loading and mode persistence (`standalone` vs `network`) for SmartAssist Store.

use anyhow::{anyhow, bail, Context, Result};
use rand::RngCore;
use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

/// Operating mode for the autonomous shop SmartAssist server.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StoreMode {
    /// Local single-station installation bound strictly to loopback (`127.0.0.1`).
    Standalone,
    /// Multi-platform LAN installation serving Windows, Linux, macOS, and web stations.
    Network,
}

impl StoreMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Standalone => "standalone",
            Self::Network => "network",
        }
    }

    pub fn parse(value: &str) -> Result<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "standalone" | "locale" | "local" => Ok(Self::Standalone),
            "network" | "rete" | "lan" => Ok(Self::Network),
            other => bail!("Invalid store mode '{other}': expected 'standalone' or 'network'"),
        }
    }

    pub fn default_bind(self) -> &'static str {
        match self {
            Self::Standalone => "127.0.0.1:8095",
            Self::Network => "0.0.0.0:8095",
        }
    }
}

/// Runtime configuration for an instance of `smartassist-store`.
#[derive(Clone, Debug)]
pub struct StoreConfig {
    pub data_dir: PathBuf,
    pub mode: StoreMode,
    pub http_bind: String,
    pub public_url: String,
    pub secret_key: [u8; 32],
    pub cookie_secure: bool,
    pub require_mfa: bool,
    pub vps_relay_server: String,
    pub vps_public_key: String,
}

impl StoreConfig {
    /// Path to `smartassist.sqlite3` inside `data_dir`.
    pub fn smartassist_db_path(&self) -> PathBuf {
        self.data_dir.join("smartassist.sqlite3")
    }

    /// Path to `store-auth.sqlite3` inside `data_dir`.
    pub fn auth_db_path(&self) -> PathBuf {
        self.data_dir.join("store-auth.sqlite3")
    }

    /// Path to `store.env` inside `data_dir`.
    pub fn env_path(&self) -> PathBuf {
        self.data_dir.join("store.env")
    }

    /// Build from explicit fields (principally for integration tests and programmatic embedding).
    pub fn for_dir(
        data_dir: PathBuf,
        mode: StoreMode,
        http_bind: String,
        public_url: String,
        secret_key: [u8; 32],
    ) -> Self {
        let cookie_secure = public_url.starts_with("https://");
        Self {
            data_dir,
            mode,
            http_bind,
            public_url,
            secret_key,
            cookie_secure,
            require_mfa: false,
            vps_relay_server: String::new(),
            vps_public_key: String::new(),
        }
    }

    /// Load configuration from `data_dir/store.env` overlaid with process environment variables.
    pub fn load(data_dir: &Path) -> Result<Self> {
        let env_path = data_dir.join("store.env");
        let file_map = if env_path.exists() {
            parse_env_file(&env_path)?
        } else {
            BTreeMap::new()
        };

        let get = |key: &str| -> Option<String> {
            std::env::var(key)
                .ok()
                .filter(|v| !v.is_empty())
                .or_else(|| file_map.get(key).cloned().filter(|v| !v.is_empty()))
        };

        let mode = match get("BIRDESK_STORE_MODE") {
            Some(v) => StoreMode::parse(&v)?,
            None => StoreMode::Standalone,
        };
        let http_bind = get("BIRDESK_HTTP_BIND").unwrap_or_else(|| mode.default_bind().to_owned());
        validate_bind(&http_bind, mode)?;

        let public_url =
            get("BIRDESK_PUBLIC_URL").unwrap_or_else(|| default_public_url(mode, &http_bind));
        validate_public_url(&public_url)?;

        let secret_hex = get("BIRDESK_SECRET_KEY")
            .ok_or_else(|| anyhow!("Missing BIRDESK_SECRET_KEY in {}", env_path.display()))?;
        let secret_key = decode_secret_key(&secret_hex)?;

        let cookie_secure = get("BIRDESK_COOKIE_SECURE")
            .map(|v| parse_bool(&v))
            .transpose()?
            .unwrap_or_else(|| public_url.starts_with("https://"));

        if cookie_secure != public_url.starts_with("https://") {
            bail!("BIRDESK_COOKIE_SECURE must match the public URL scheme (true for HTTPS, false for explicit HTTP)");
        }
        let require_mfa = get("BIRDESK_REQUIRE_MFA")
            .map(|v| parse_bool(&v))
            .transpose()?
            .unwrap_or(false);

        Ok(Self {
            data_dir: data_dir.to_path_buf(),
            mode,
            http_bind,
            public_url,
            secret_key,
            cookie_secure,
            require_mfa,
            vps_relay_server: get("BIRDESK_VPS_RELAY_SERVER").unwrap_or_default(),
            vps_public_key: get("BIRDESK_VPS_PUBLIC_KEY").unwrap_or_default(),
        })
    }
}

/// Resolve the default OS-specific user data directory for zero-argument startup.
pub fn default_data_dir() -> PathBuf {
    if let Ok(explicit) = std::env::var("BIRDESK_STORE_DATA_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    #[cfg(windows)]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(local_app_data)
                .join("birdesk")
                .join("SmartAssistStore");
        }
    }
    #[cfg(not(windows))]
    {
        if let Ok(xdg) = std::env::var("XDG_DATA_HOME") {
            if !xdg.trim().is_empty() {
                return PathBuf::from(xdg.trim()).join("birdesk-store");
            }
        }
        if let Ok(home) = std::env::var("HOME") {
            if !home.trim().is_empty() {
                return PathBuf::from(home.trim())
                    .join(".local")
                    .join("share")
                    .join("birdesk-store");
            }
        }
    }
    PathBuf::from("smartassist-store-data")
}

/// Generate a fresh 32-byte key hex-encoded (64 lowercase hex chars).
pub fn generate_secret_hex() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Generate an operator password with clear non-ambiguous characters.
pub fn generate_initial_password() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    let mut raw = [0u8; 20];
    rand::thread_rng().fill_bytes(&mut raw);
    raw.iter()
        .map(|b| ALPHABET[(*b as usize) % ALPHABET.len()] as char)
        .collect()
}

/// Decode a 64-char hex string into `[u8; 32]`.
pub fn decode_secret_key(hex_str: &str) -> Result<[u8; 32]> {
    let bytes = hex::decode(hex_str.trim()).context("Invalid BIRDESK_SECRET_KEY hex")?;
    if bytes.len() != 32 || bytes.iter().all(|v| *v == 0) {
        bail!("BIRDESK_SECRET_KEY must be a nonzero 32-byte value (64 hex characters)");
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

/// Validate listen socket address; Standalone rejects non-loopback binds to preserve host isolation.
pub fn validate_bind(bind: &str, mode: StoreMode) -> Result<()> {
    let addr: SocketAddr = bind
        .trim()
        .parse()
        .with_context(|| format!("Invalid BIRDESK_HTTP_BIND socket address '{bind}'"))?;
    if mode == StoreMode::Standalone && !addr.ip().is_loopback() {
        bail!(
            "Standalone mode must bind strictly to a loopback address (got '{}'); use network mode for LAN access",
            addr.ip()
        );
    }
    Ok(())
}

/// Validate public URL scheme and origin formatting.
pub fn validate_public_url(raw: &str) -> Result<()> {
    let parsed = url::Url::parse(raw.trim())
        .with_context(|| format!("Invalid BIRDESK_PUBLIC_URL '{raw}'"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        bail!("BIRDESK_PUBLIC_URL must use http:// or https://");
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        bail!("BIRDESK_PUBLIC_URL cannot embed credentials");
    }
    if parsed.host_str().is_none() {
        bail!("BIRDESK_PUBLIC_URL must include a hostname or IP");
    }
    if parsed.path() != "/"
        || parsed.query().is_some()
        || parsed.fragment().is_some()
        || raw.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        bail!("BIRDESK_PUBLIC_URL must be an origin without path, query, fragment or whitespace");
    }
    Ok(())
}

/// Validate optional VPS relay host/endpoint value before persisting to `store.env`.
pub fn validate_vps_relay_server(raw: &str) -> Result<String> {
    let clean = raw.trim();
    if clean.len() > 255
        || clean
            .chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '=')
    {
        bail!("Invalid BIRDESK_VPS_RELAY_SERVER value");
    }
    Ok(clean.to_owned())
}

/// Validate optional VPS public key value before persisting to `store.env`.
pub fn validate_vps_public_key(raw: &str) -> Result<String> {
    let clean = raw.trim();
    if clean.len() > 255 || clean.chars().any(|c| c.is_control() || c.is_whitespace()) {
        bail!("Invalid BIRDESK_VPS_PUBLIC_KEY value");
    }
    Ok(clean.to_owned())
}

/// Persist full `StoreConfig` into `data_dir/store.env` atomically.
pub fn save_store_config(cfg: &StoreConfig, overwrite: bool) -> Result<()> {
    validate_bind(&cfg.http_bind, cfg.mode)?;
    validate_public_url(&cfg.public_url)?;
    let relay = validate_vps_relay_server(&cfg.vps_relay_server)?;
    let vps_key = validate_vps_public_key(&cfg.vps_public_key)?;
    std::fs::create_dir_all(&cfg.data_dir).with_context(|| {
        format!(
            "Failed to create store directory {}",
            cfg.data_dir.display()
        )
    })?;

    let env_path = cfg.env_path();
    if env_path.exists() && !overwrite {
        return Ok(());
    }

    let secret_hex = hex::encode(cfg.secret_key);
    let cookie_secure = if cfg.public_url.starts_with("https://") {
        "true"
    } else {
        "false"
    };
    let content = format!(
        "# birdesk SmartAssist Store configuration\n\
         # Modes: standalone (single PC loopback) | network (multi-platform LAN server)\n\
         BIRDESK_STORE_MODE={mode}\n\
         BIRDESK_HTTP_BIND={http_bind}\n\
         BIRDESK_PUBLIC_URL={public_url}\n\
         BIRDESK_SECRET_KEY={secret_hex}\n\
         BIRDESK_COOKIE_SECURE={cookie_secure}\n\
         BIRDESK_REQUIRE_MFA={require_mfa}\n\
         BIRDESK_VPS_RELAY_SERVER={relay}\n\
         BIRDESK_VPS_PUBLIC_KEY={vps_key}\n",
        mode = cfg.mode.as_str(),
        http_bind = cfg.http_bind,
        public_url = cfg.public_url,
        require_mfa = if cfg.require_mfa { "true" } else { "false" }
    );
    write_private_file_atomic(&env_path, content.as_bytes())
}

/// Write `data_dir/store.env` atomically if absent or when `overwrite` is true.
pub fn write_store_env(
    data_dir: &Path,
    mode: StoreMode,
    http_bind: &str,
    public_url: &str,
    secret_hex: &str,
    require_mfa: bool,
    overwrite: bool,
) -> Result<()> {
    let secret_key = decode_secret_key(secret_hex)?;
    let mut cfg = StoreConfig::for_dir(
        data_dir.to_path_buf(),
        mode,
        http_bind.to_owned(),
        public_url.to_owned(),
        secret_key,
    );
    cfg.require_mfa = require_mfa;
    save_store_config(&cfg, overwrite)
}

/// Switch operating mode in `data_dir/store.env` while preserving `BIRDESK_SECRET_KEY` and options.
pub fn update_mode_env(
    data_dir: &Path,
    mode: StoreMode,
    bind_override: Option<&str>,
    public_url_override: Option<&str>,
) -> Result<(String, String)> {
    let mut cfg = StoreConfig::load(data_dir)?;
    let next_bind = bind_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| mode.default_bind().to_owned());
    let next_url = public_url_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_end_matches('/').to_owned())
        .unwrap_or_else(|| default_public_url(mode, &next_bind));

    cfg.mode = mode;
    cfg.http_bind = next_bind.clone();
    cfg.public_url = next_url.clone();
    cfg.cookie_secure = next_url.starts_with("https://");
    save_store_config(&cfg, true)?;
    Ok((next_bind, next_url))
}

/// Update runtime Store options in `data_dir/store.env` while preserving keys and bind settings.
pub fn update_options_env(
    data_dir: &Path,
    require_mfa: Option<bool>,
    vps_relay_server: Option<&str>,
    vps_public_key: Option<&str>,
) -> Result<StoreConfig> {
    let mut cfg = StoreConfig::load(data_dir)?;
    if let Some(mfa) = require_mfa {
        cfg.require_mfa = mfa;
    }
    if let Some(relay) = vps_relay_server {
        cfg.vps_relay_server = validate_vps_relay_server(relay)?;
    }
    if let Some(key) = vps_public_key {
        cfg.vps_public_key = validate_vps_public_key(key)?;
    }
    save_store_config(&cfg, true)?;
    Ok(cfg)
}

fn default_public_url(mode: StoreMode, http_bind: &str) -> String {
    let port = http_bind
        .parse::<SocketAddr>()
        .map(|a| a.port())
        .unwrap_or(8095);
    match mode {
        StoreMode::Standalone => format!("http://127.0.0.1:{port}"),
        StoreMode::Network => format!("http://localhost:{port}"),
    }
}

fn parse_env_file(path: &Path) -> Result<BTreeMap<String, String>> {
    let text = std::fs::read_to_string(path)
        .with_context(|| format!("Failed to read {}", path.display()))?;
    let mut map = BTreeMap::new();
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim().to_owned();
        let val = v.trim().trim_matches('"').to_owned();
        map.insert(key, val);
    }
    Ok(map)
}

fn parse_bool(value: &str) -> Result<bool> {
    match value.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => Ok(true),
        "0" | "false" | "no" | "off" => Ok(false),
        other => bail!("Invalid boolean value '{other}'"),
    }
}

/// Write sensitive config or credential file atomically, setting restricted permissions on Unix.
pub fn write_private_file_atomic(target: &Path, bytes: &[u8]) -> Result<()> {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent)?;
    use std::io::Write;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    // NamedTempFile is created private (0600 on Unix), before any secret is written.
    tmp.persist(target).map_err(|error| error.error)?;
    #[cfg(unix)]
    std::fs::File::open(parent)?.sync_all()?;
    Ok(())
}
