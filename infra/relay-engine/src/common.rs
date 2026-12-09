use clap::App;
use hbb_common::{
    allow_err,
    anyhow::{Context, Result},
    get_version_number, log, tokio, ResultType,
};
use ini::Ini;
use sodiumoxide::crypto::sign;
use std::{
    io::prelude::*,
    net::{IpAddr, SocketAddr},
    time::{Instant, SystemTime},
};

/// Bind explicitly when the relay is behind a local HTTPS/WebSocket proxy.
/// An invalid configured address must never fall back to a public listener.
pub(crate) fn native_bind_ip() -> ResultType<Option<IpAddr>> {
    std::env::var("BIRDESK_NATIVE_BIND_IP")
        .ok()
        .map(|value| value.parse().context("invalid BIRDESK_NATIVE_BIND_IP"))
        .transpose()
}

pub(crate) async fn listen_native(port: u16) -> ResultType<tokio::net::TcpListener> {
    match native_bind_ip()? {
        Some(ip) => hbb_common::tcp::new_listener(SocketAddr::new(ip, port), true).await,
        None => hbb_common::tcp::listen_any(port).await,
    }
}

/// Moves to the data directory named by `BIRDESK_DATA_DIR` (created if needed), before anything reads or writes a file.
///
/// The servers keep their key pair, database, secrets and `.env` in the working directory. A service manager that
/// starts them elsewhere sets this variable instead of wrapping the program in a shell: the Windows service manager
/// starts in `C:\Windows\System32`, and the procd of OpenWrt has no setting for the working directory (a wrapper shell
/// would also make the system log call the program `sh`). Nothing happens when the variable is unset or empty, so a
/// `cd` or `WorkingDirectory=` keeps working as before. Use an absolute path.
#[allow(dead_code)]
pub fn enter_data_dir() -> ResultType<()> {
    if let Some(dir) = std::env::var_os("BIRDESK_DATA_DIR").filter(|d| !d.is_empty()) {
        std::fs::create_dir_all(&dir).with_context(|| format!("cannot create {dir:?}"))?;
        std::env::set_current_dir(&dir).with_context(|| format!("cannot enter {dir:?}"))?;
    }
    Ok(())
}

#[allow(dead_code)]
pub(crate) fn get_expired_time() -> Instant {
    let now = Instant::now();
    now.checked_sub(std::time::Duration::from_secs(3600))
        .unwrap_or(now)
}

#[allow(dead_code)]
pub(crate) fn test_if_valid_server(host: &str, name: &str) -> ResultType<SocketAddr> {
    use std::net::ToSocketAddrs;
    let res = if host.contains(':') {
        host.to_socket_addrs()?.next().context("")
    } else {
        format!("{}:{}", host, 0)
            .to_socket_addrs()?
            .next()
            .context("")
    };
    if res.is_err() {
        log::error!("Invalid {} {}: {:?}", name, host, res);
    }
    res
}

#[allow(dead_code)]
pub(crate) fn get_servers(s: &str, tag: &str) -> Vec<String> {
    let servers: Vec<String> = s
        .split(',')
        .filter(|x| !x.is_empty() && test_if_valid_server(x, tag).is_ok())
        .map(|x| x.to_owned())
        .collect();
    log::info!("{}={:?}", tag, servers);
    servers
}

#[allow(dead_code)]
#[inline]
fn arg_name(name: &str) -> String {
    name.to_uppercase().replace('_', "-")
}

#[allow(dead_code)]
pub fn init_args(args: &str, name: &str, about: &str) {
    let matches = App::new(name)
        .version(crate::version::VERSION)
        .author("bisped")
        .about(about)
        .args_from_usage(args)
        .get_matches();
    if let Ok(v) = Ini::load_from_file(".env") {
        if let Some(section) = v.section(None::<String>) {
            section
                .iter()
                .for_each(|(k, v)| std::env::set_var(arg_name(k), v));
        }
    }
    if let Some(config) = matches.value_of("config") {
        if let Ok(v) = Ini::load_from_file(config) {
            if let Some(section) = v.section(None::<String>) {
                section
                    .iter()
                    .for_each(|(k, v)| std::env::set_var(arg_name(k), v));
            }
        }
    }
    if matches.is_present("logged-in-only") {
        std::env::set_var("LOGGED_IN_ONLY", "Y");
    }
    if matches.is_present("allow-remote-backup") {
        std::env::set_var("ALLOW_REMOTE_BACKUP", "Y");
    }
    if matches.is_present("require-kx-v1") {
        std::env::set_var("REQUIRE_KX_V1", "Y");
    }
    for (k, v) in matches.args {
        if let Some(v) = v.vals.first() {
            std::env::set_var(arg_name(k), v.to_string_lossy().to_string());
        }
    }
}

#[allow(dead_code)]
#[inline]
pub fn get_arg(name: &str) -> String {
    get_arg_or(name, "".to_owned())
}

#[allow(dead_code)]
#[inline]
pub fn get_arg_or(name: &str, default: String) -> String {
    std::env::var(arg_name(name)).unwrap_or(default)
}

#[allow(dead_code)]
#[inline]
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|x| x.as_secs())
        .unwrap_or_default()
}

/// Load an existing identity or create it once. A failed read must never rotate
/// a server identity, and two simultaneous initializations cannot overwrite keys.
fn load_or_create_keypair(directory: &std::path::Path) -> Result<(String, sign::SecretKey)> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let private = directory.join("id_ed25519");
    let public = directory.join("id_ed25519.pub");
    let secret = match std::fs::symlink_metadata(&private) {
        Ok(metadata) => {
            hbb_common::anyhow::ensure!(
                metadata.is_file() && !metadata.is_symlink() && metadata.len() <= 256,
                "invalid private key file"
            );
            let text = std::fs::read_to_string(&private)?;
            let bytes = STANDARD.decode(text.trim())?;
            let secret = sign::SecretKey::from_slice(&bytes).context("malformed private key")?;
            let seed =
                sign::Seed::from_slice(&bytes[..sign::SEEDBYTES]).context("malformed key seed")?;
            let (_, expected) = sign::keypair_from_seed(&seed);
            hbb_common::anyhow::ensure!(
                secret == expected,
                "private/public key material does not match"
            );
            secret
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let mut selected = sign::gen_keypair();
            for _ in 0..300 {
                if !STANDARD.encode(selected.0).contains('/') {
                    break;
                }
                selected = sign::gen_keypair();
            }
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&private)?;
            file.write_all(STANDARD.encode(&selected.1).as_bytes())?;
            file.sync_all()?;
            selected.1
        }
        Err(error) => return Err(error.into()),
    };
    let encoded = STANDARD.encode(&secret.0[sign::SECRETKEYBYTES / 2..]);
    match std::fs::symlink_metadata(&public) {
        Ok(metadata) => {
            hbb_common::anyhow::ensure!(
                metadata.is_file() && !metadata.is_symlink() && metadata.len() <= 256,
                "invalid public key file"
            );
            hbb_common::anyhow::ensure!(
                std::fs::read_to_string(&public)?.trim() == encoded,
                "public key does not match the saved private key"
            );
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let mut file = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&public)?;
            file.write_all(encoded.as_bytes())?;
            file.sync_all()?;
        }
        Err(error) => return Err(error.into()),
    }
    Ok((encoded, secret))
}

pub fn gen_sk(wait: u64) -> (String, Option<sign::SecretKey>) {
    if wait > 0 && !std::path::Path::new("id_ed25519").exists() {
        std::thread::sleep(std::time::Duration::from_millis(wait));
    }
    match load_or_create_keypair(std::path::Path::new(".")) {
        Ok((public, secret)) => (public, Some(secret)),
        Err(_) => {
            log::error!("birdesk server identity is missing, unreadable or inconsistent; refusing to rotate it");
            (String::new(), None)
        }
    }
}

#[cfg(test)]
mod identity_tests {
    use super::*;

    #[test]
    fn identity_is_persistent_and_corruption_never_rotates_it() {
        sodiumoxide::init().unwrap();
        let directory = std::env::temp_dir().join(format!("birdesk-key-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&directory).unwrap();
        let (first, _) = load_or_create_keypair(&directory).unwrap();
        let original = std::fs::read(directory.join("id_ed25519")).unwrap();
        assert_eq!(load_or_create_keypair(&directory).unwrap().0, first);
        assert_eq!(
            std::fs::read(directory.join("id_ed25519")).unwrap(),
            original
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(directory.join("id_ed25519"))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        std::fs::write(directory.join("id_ed25519.pub"), "wrong-key").unwrap();
        assert!(load_or_create_keypair(&directory).is_err());
        assert_eq!(
            std::fs::read(directory.join("id_ed25519")).unwrap(),
            original
        );
        std::fs::write(directory.join("id_ed25519"), "broken-key").unwrap();
        assert!(load_or_create_keypair(&directory).is_err());
        assert_eq!(
            std::fs::read(directory.join("id_ed25519")).unwrap(),
            b"broken-key"
        );
        std::fs::remove_dir_all(directory).unwrap();
    }
}

// When hosted by the monolith, only its HTTP supervisor owns OS signals.
// Native listeners stay available while in-flight management requests drain,
// then all runtimes receive the same explicit shutdown notification.
static MANAGED_SHUTDOWN: std::sync::OnceLock<tokio::sync::watch::Sender<bool>> =
    std::sync::OnceLock::new();

pub fn use_managed_shutdown() {
    MANAGED_SHUTDOWN.get_or_init(|| tokio::sync::watch::channel(false).0);
}

pub fn request_managed_shutdown() {
    if let Some(sender) = MANAGED_SHUTDOWN.get() {
        sender.send_replace(true);
    }
}

async fn wait_for_managed_shutdown() -> bool {
    let Some(sender) = MANAGED_SHUTDOWN.get() else {
        return false;
    };
    let mut receiver = sender.subscribe();
    let _ = receiver.wait_for(|stopping| *stopping).await;
    true
}

#[cfg(unix)]
pub async fn listen_signal() -> Result<()> {
    use hbb_common::tokio;
    use hbb_common::tokio::signal::unix::{signal, SignalKind};

    if wait_for_managed_shutdown().await {
        return Ok(());
    }
    tokio::spawn(async {
        let mut s = signal(SignalKind::terminate())?;
        let terminate = s.recv();
        let mut s = signal(SignalKind::interrupt())?;
        let interrupt = s.recv();
        let mut s = signal(SignalKind::quit())?;
        let quit = s.recv();

        tokio::select! {
            _ = terminate => {
                log::info!("signal terminate");
            }
            _ = interrupt => {
                log::info!("signal interrupt");
            }
            _ = quit => {
                log::info!("signal quit");
            }
        }
        Ok(())
    })
    .await?
}

#[cfg(not(unix))]
pub async fn listen_signal() -> Result<()> {
    if wait_for_managed_shutdown().await {
        return Ok(());
    }
    let () = std::future::pending().await;
    unreachable!();
}

// Updates are installed by the system administrator from BISPED packages.
