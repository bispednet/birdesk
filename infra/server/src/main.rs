//! One process hosts management, identity API, rendezvous and relay.
//! Native components run on dedicated Rust runtimes/threads, never child binaries.
use anyhow::{Context, Result};
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Request, State},
    http::{header, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use birdesk_control::{Config, Control};
use include_dir::{include_dir, Dir};
use smartassist_core::SmartAssist;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
static WEB: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../smartassist/portal/dist");
static SMART: Dir<'_> = include_dir!("$OUT_DIR/smartassist-assets");
static NATIVE_STOPPING: AtomicBool = AtomicBool::new(false);

fn instance_lock(directory: &std::path::Path) -> Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let lock = options.open(directory.join("birdesk.instance.lock"))?;
    lock.try_lock().map_err(|_| {
        anyhow::anyhow!(
        "Another birdesk process uses this data directory; stop it before offline administration")
    })?;
    Ok(lock)
}

fn load_env() -> Result<()> {
    if let Ok(path) = std::env::var("BIRDESK_ENV_FILE") {
        let content = std::fs::read_to_string(path)?;
        for line in content
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with('#'))
        {
            let (key, value) = line.split_once('=').context("invalid env line")?;
            anyhow::ensure!(
                !key.is_empty()
                    && key
                        .bytes()
                        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_'),
                "invalid env name"
            );
            if std::env::var_os(key).is_none() {
                std::env::set_var(key, value.trim_matches('"'));
            }
        }
    }
    Ok(())
}
fn init(args: &[String]) -> Result<()> {
    anyhow::ensure!(
        args.len() == 4,
        "Usage: birdesk-server init DATA_DIR https://assistenza.example.it"
    );
    let path = PathBuf::from(&args[2]);
    std::fs::create_dir_all(&path)?;
    let path = path.canonicalize()?;
    let envfile = path.join("birdesk.env");
    anyhow::ensure!(!envfile.exists(), "configuration already exists");
    let url = url_parse(&args[3])?;
    anyhow::ensure!(
        url.starts_with("https://"),
        "production origin requires HTTPS"
    );
    sodiumoxide::init().map_err(|_| anyhow::anyhow!("crypto init"))?;
    let secret = STANDARD.encode(sodiumoxide::randombytes::randombytes(32));
    let bridge = STANDARD.encode(sodiumoxide::randombytes::randombytes(48));
    let password = STANDARD.encode(sodiumoxide::randombytes::randombytes(24));
    let value=format!("BIRDESK_DATA_DIR={}\nBIRDESK_PUBLIC_URL={}\nBIRDESK_ENV=production\nBIRDESK_HTTP_BIND=127.0.0.1:8090\nBIRDESK_NATIVE_API_URL=http://127.0.0.1:21114\nBIRDESK_RENDEZVOUS_PORT=21116\nBIRDESK_RELAY_HOST={}\nBIRDESK_REQUIRE_MFA=true\nBIRDESK_SECRET_KEY={}\nBIRDESK_BRIDGE_KEY={}\nBIRDESK_ADMIN_USERNAME=birdesk-admin\nBIRDESK_ADMIN_PASSWORD={}\n",path.display(),url,url::Url::parse(&url)?.host_str().context("relay host")?,secret,bridge,password);
    let mut options = std::fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&envfile)?;
    use std::io::Write;
    file.write_all(value.as_bytes())?;
    println!("Created protected configuration: {}. Read it locally to obtain the initial password. Set BIRDESK_ENV_FILE to this path.",envfile.display());
    Ok(())
}
fn url_parse(s: &str) -> Result<String> {
    let parsed = url::Url::parse(s)?;
    anyhow::ensure!(
        parsed.scheme() == "https"
            && parsed.host_str().is_some()
            && parsed.username().is_empty()
            && parsed.password().is_none()
            && parsed.path() == "/"
            && parsed.query().is_none()
            && parsed.fragment().is_none(),
        "invalid HTTPS public origin"
    );
    Ok(parsed.origin().ascii_serialization())
}
fn relay_init(args: &[String]) -> Result<()> {
    anyhow::ensure!(
        args.len() == 3 || args.len() == 4,
        "Usage: birdesk-server relay-init DATA_DIR [RELAY_HOST]"
    );
    let path = PathBuf::from(&args[2]);
    std::fs::create_dir_all(&path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))?;
    }
    let path = path.canonicalize()?;
    let envfile = path.join("vps.env");
    anyhow::ensure!(!envfile.exists(), "relay configuration already exists");
    let host = args
        .get(3)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("YOUR_VPS_HOST_OR_IP");
    sodiumoxide::init().map_err(|_| anyhow::anyhow!("crypto init"))?;
    std::env::set_current_dir(&path)?;
    let (pk, sk) = birdesk_relay_engine::common::gen_sk(0);
    anyhow::ensure!(!pk.is_empty() && sk.is_some(), "native key unavailable");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions("id_ed25519", std::fs::Permissions::from_mode(0o600))?;
    }
    let pub_b64 = pk;
    let value = format!(
        "BIRDESK_DATA_DIR={}\nBIRDESK_ENV=relay-only\nBIRDESK_RENDEZVOUS_PORT=21116\nBIRDESK_RELAY_HOST={}\nBIRDESK_RELAY_ONLY=1\n",
        path.display(),
        host
    );
    let mut options = std::fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&envfile)?;
    use std::io::Write;
    file.write_all(value.as_bytes())?;
    println!(
        "Created minimal VPS relay config: {}\nBIRDESK_PUBLIC_KEY={}\nRun with: BIRDESK_ENV_FILE={} birdesk-server relay",
        envfile.display(),
        pub_b64,
        envfile.display()
    );
    Ok(())
}
fn run_relay_only() -> Result<()> {
    let data_dir =
        PathBuf::from(std::env::var("BIRDESK_DATA_DIR").unwrap_or_else(|_| "./vps-data".into()));
    std::fs::create_dir_all(&data_dir)?;
    let data_dir = data_dir.canonicalize()?;
    let _instance_lock = instance_lock(&data_dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&data_dir, std::fs::Permissions::from_mode(0o700))?;
    }
    let _logger = flexi_logger::Logger::try_with_env_or_str("warn")?
        .filter(Box::new(birdesk_relay_engine::json_log::BirdeskSecretSafe))
        .format(birdesk_relay_engine::json_log::format)
        .start()?;
    sodiumoxide::init().map_err(|_| anyhow::anyhow!("crypto init"))?;
    std::env::set_current_dir(&data_dir)?;
    let port: u16 = std::env::var("BIRDESK_RENDEZVOUS_PORT")
        .unwrap_or_else(|_| "21116".into())
        .parse()?;
    anyhow::ensure!((1026..=65530).contains(&port), "invalid port");
    let relay_port = port + 1;
    let relay_host = std::env::var("BIRDESK_RELAY_HOST").unwrap_or_default();
    std::env::remove_var("BIRDESK_AUTHZ_URL");
    std::env::set_var("LOGGED_IN_ONLY", "N");
    std::env::set_var("REQUIRE_KX_V1", "Y");
    std::env::set_var("BIRDESK_RELAY_ONLY", "1");
    std::env::set_var(
        "BIRDESK_GRANT_DB",
        data_dir
            .join("relay-grants.sqlite3")
            .to_string_lossy()
            .as_ref(),
    );
    if !relay_host.trim().is_empty() && relay_host.trim() != "YOUR_VPS_HOST_OR_IP" {
        std::env::set_var(
            "RELAY-SERVERS",
            format!("{}:{relay_port}", relay_host.trim()),
        );
    }
    let (pk, sk) = birdesk_relay_engine::common::gen_sk(0);
    anyhow::ensure!(!pk.is_empty() && sk.is_some(), "native key unavailable");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions("id_ed25519", std::fs::Permissions::from_mode(0o600))?;
    }
    let pub_b64 = pk;
    let rendezvous = spawn_native("rendezvous", move || {
        birdesk_relay_engine::RendezvousServer::start(port as i32, 0, "_", 0)?;
        Ok(())
    });
    let relay = spawn_native("relay", move || {
        birdesk_relay_engine::relay_server::start(&relay_port.to_string(), "_")?;
        Ok(())
    });
    println!(
        "birdesk {} VPS relay-only started: rendezvous {}, relay {}. No SmartAssist DB, no user accounts. Public key: {}",
        env!("CARGO_PKG_VERSION"),
        port,
        relay_port,
        pub_b64
    );
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    rt.block_on(shutdown_signal());
    stop_native([rendezvous, relay]);
    Ok(())
}
fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(|s| s.as_str()) == Some("init") {
        return init(&args);
    }
    if args.get(1).map(|s| s.as_str()) == Some("relay-init") {
        return relay_init(&args);
    }
    if args.get(1).is_some_and(|s| s == "--help" || s == "help") {
        println!(
            "Birdesk 2 • Remote Desktop + SmartAssist

  Full monolith
    birdesk-server init DATA_DIR https://support.example.com
    BIRDESK_ENV_FILE=/path/birdesk.env birdesk-server
    ... birdesk-server import-smartassist SOURCE_DB
    ... birdesk-server snapshot OUTPUT_DIRECTORY
    ... birdesk-server proof

  Minimal VPS P2P/Relay only (no accounts, no shop DB)
    birdesk-server relay-init VPS_DATA_DIR [PUBLIC_HOST_OR_IP]
    BIRDESK_ENV_FILE=/path/vps.env birdesk-server relay"
        );
        return Ok(());
    }
    load_env()?;
    if args.get(1).map(|s| s.as_str()) == Some("relay")
        || std::env::var("BIRDESK_ENV").as_deref() == Ok("relay-only")
    {
        return run_relay_only();
    }
    let mut config = Config::from_env()?;
    std::fs::create_dir_all(&config.data_dir)?;
    config.data_dir = config.data_dir.canonicalize()?;
    let _instance_lock = instance_lock(&config.data_dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&config.data_dir, std::fs::Permissions::from_mode(0o700))?;
    }
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()?;
    if args.get(1).is_some_and(|s| s == "import-smartassist") {
        let source = args.get(2).context("source database required")?;
        let report = rt.block_on(smartassist_core::migration::import_legacy(
            source,
            config.data_dir.join("smartassist.sqlite3"),
            config.secret,
        ))?;
        println!("{}", serde_json::to_string_pretty(&report)?);
        return Ok(());
    }
    let offline_read = args.get(1).is_some_and(|s| s == "snapshot" || s == "proof");
    let smart = Arc::new(if offline_read {
        rt.block_on(SmartAssist::open_read_only(
            config.data_dir.join("smartassist.sqlite3"),
            config.secret,
        ))?
    } else {
        rt.block_on(SmartAssist::open(
            config.data_dir.join("smartassist.sqlite3"),
            config.secret,
        ))?
    });
    if args.get(1).is_some_and(|s| s == "snapshot") {
        let out = args.get(2).context("output directory required")?;
        let file = rt.block_on(smart.export_snapshot(out))?;
        println!("Snapshot: {}", file.display());
        return Ok(());
    }
    if args.get(1).is_some_and(|s| s == "proof") {
        println!(
            "{}",
            serde_json::to_string_pretty(&rt.block_on(smart.data_proof())?)?
        );
        return Ok(());
    }
    anyhow::ensure!(args.len() == 1, "unknown command");
    let _logger = flexi_logger::Logger::try_with_env_or_str("warn")?
        .filter(Box::new(birdesk_relay_engine::json_log::BirdeskSecretSafe))
        .format(birdesk_relay_engine::json_log::format)
        .start()?;
    sodiumoxide::init().map_err(|_| anyhow::anyhow!("crypto init"))?;
    std::env::set_current_dir(&config.data_dir)?;
    let port: u16 = std::env::var("BIRDESK_RENDEZVOUS_PORT")
        .unwrap_or_else(|_| "21116".into())
        .parse()?;
    anyhow::ensure!((1026..=65530).contains(&port), "invalid port");
    let relay_port = port + 1;
    let native_port = url::Url::parse(&config.native_url)?
        .port_or_known_default()
        .context("native port")?;
    let bind = std::env::var("BIRDESK_HTTP_BIND").unwrap_or_else(|_| "127.0.0.1:8090".into());
    let http_port: u16 = bind.rsplit(':').next().context("HTTP bind port")?.parse()?;
    anyhow::ensure!(
        ![port - 1, port, port + 1, port + 2, port + 3, native_port].contains(&http_port),
        "HTTP and native ports overlap"
    );
    let relay_host = std::env::var("BIRDESK_RELAY_HOST").context("BIRDESK_RELAY_HOST required")?;
    // Security policy is fixed in the monolith, not a command-line opt-out.
    for (k, v) in [
        ("LOGGED_IN_ONLY", "Y".to_owned()),
        ("REQUIRE_KX_V1", "Y".to_owned()),
        ("API_SERVER", config.native_url.clone()),
        ("MAIN_PKG_VERSION", env!("CARGO_PKG_VERSION").into()),
        ("RELAY-SERVERS", format!("{relay_host}:{relay_port}")),
        (
            "BIRDESK_AUTHZ_URL",
            format!("http://127.0.0.1:{http_port}/birdesk/v1/internal/authorize"),
        ),
        (
            "BIRDESK_GRANT_DB",
            config
                .data_dir
                .join("relay-grants.sqlite3")
                .to_string_lossy()
                .into(),
        ),
    ] {
        std::env::set_var(k, v);
    }
    let (pk, sk) = birdesk_relay_engine::common::gen_sk(0);
    anyhow::ensure!(!pk.is_empty() && sk.is_some(), "native key unavailable");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions("id_ed25519", std::fs::Permissions::from_mode(0o600))?;
    }
    // Native DB bootstrap is awaited before the shared listeners start.
    rt.block_on(async {
        let _ = birdesk_identity_api::ApiState::new_with_db("db_v2.sqlite3").await;
    });
    let control = rt.block_on(Control::open(config.clone(), smart.clone()))?;
    let listener = rt.block_on(tokio::net::TcpListener::bind(&bind))?;
    let app = Router::new()
        .nest(
            "/smartassist/api",
            birdesk_control::protected(
                smartassist_core::private_router(smart.clone()),
                control.clone(),
            )
            .merge(smartassist_core::public_router(smart.clone()).layer(
                middleware::from_fn_with_state(control.clone(), tracking_limit),
            )),
        )
        .nest(
            "/birdesk/v2",
            birdesk_control::protected(
                smartassist_core::remote_router(smart.clone()),
                control.clone(),
            ),
        )
        .merge(birdesk_control::router(control.clone()))
        .fallback(assets)
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .layer(middleware::from_fn(birdesk_control::security_headers));
    let secret = STANDARD.encode(sodiumoxide::randombytes::randombytes(64));
    let identity = spawn_native("identity", move || {
        let rt = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()?;
        rt.block_on(async {
            let shutdown = rocket::config::Shutdown {
                ctrlc: false,
                #[cfg(unix)]
                signals: Default::default(),
                ..Default::default()
            };
            let figment = rocket::Config::figment()
                .merge(("address", "127.0.0.1"))
                .merge(("port", native_port))
                .merge(("log_level", rocket::config::LogLevel::Critical))
                .merge(("secret_key", secret))
                .merge(("shutdown", shutdown))
                .merge((
                    "limits",
                    rocket::data::Limits::new()
                        .limit("json", rocket::data::ToByteUnit::mebibytes(2u64)),
                ));
            let rocket = birdesk_identity_api::build_rocket(figment)
                .await
                .ignite()
                .await?;
            let shutdown = rocket.shutdown();
            tokio::spawn(async move {
                let _ = birdesk_relay_engine::common::listen_signal().await;
                shutdown.notify();
            });
            rocket.launch().await?;
            Ok(())
        })
    });
    let rendezvous = spawn_native("rendezvous", move || {
        birdesk_relay_engine::RendezvousServer::start(port as i32, 0, "_", 0)?;
        Ok(())
    });
    let relay = spawn_native("relay", move || {
        birdesk_relay_engine::relay_server::start(&relay_port.to_string(), "_")?;
        Ok(())
    });
    let result = rt.block_on(async move {
  let c=control.clone();let a=smart.clone();tokio::spawn(async move{let mut ticker=tokio::time::interval(Duration::from_secs(15));loop{ticker.tick().await;let _=birdesk_control::events::sync_devices(c.clone()).await;let _=a.expire_stale_sessions().await;}});
  let c=control.clone();tokio::spawn(async move{let mut ticker=tokio::time::interval(Duration::from_secs(60));loop{ticker.tick().await;if c.maintenance().await.is_err(){eprintln!("birdesk expired-state maintenance failed");}}});
  println!("birdesk {} started: one process, HTTP {}, rendezvous {}, relay {}. Native identity API is loopback-only.",env!("CARGO_PKG_VERSION"),bind,port,relay_port);
  axum::serve(listener,app.into_make_service_with_connect_info::<std::net::SocketAddr>()).with_graceful_shutdown(shutdown_signal()).await?;
  smart.close().await;Ok(())
 });
    stop_native([identity, rendezvous, relay]);
    result
}
fn spawn_native(
    name: &str,
    run: impl FnOnce() -> Result<()> + Send + 'static,
) -> std::thread::JoinHandle<()> {
    birdesk_relay_engine::common::use_managed_shutdown();
    let name = name.to_owned();
    std::thread::Builder::new()
        .name(format!("birdesk-{name}"))
        .spawn(move || {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(run));
            if !NATIVE_STOPPING.load(Ordering::Acquire) {
                eprintln!("birdesk native component {name} stopped unexpectedly; terminating complete monolith");
                std::process::exit(1);
            }
            if !matches!(result, Ok(Ok(()))) {
                eprintln!("birdesk native component {name} reported an error during shutdown");
            }
        })
        .expect("native thread")
}
fn stop_native<const N: usize>(threads: [std::thread::JoinHandle<()>; N]) {
    NATIVE_STOPPING.store(true, Ordering::Release);
    birdesk_relay_engine::common::request_managed_shutdown();
    for thread in threads {
        let _ = thread.join();
    }
}
async fn tracking_limit(State(c): State<Arc<Control>>, r: Request, next: Next) -> Response {
    let ip = r
        .extensions()
        .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
        .map(|p| p.0.ip().to_string())
        .unwrap_or_else(|| "unknown".into());
    if let Err(e) = c.rate_limit_tracking(ip).await {
        return e.into_response();
    }
    next.run(r).await
}
async fn assets(r: Request) -> Response {
    let path = r.uri().path();
    if path.starts_with("/console") || path == "/smartassist" {
        return (StatusCode::SEE_OTHER, [("location", "/smartassist/")]).into_response();
    }
    if path.starts_with("/birdesk/")
        || path.starts_with("/api/")
        || path.starts_with("/smartassist/api/")
    {
        return (
            StatusCode::NOT_FOUND,
            axum::Json(serde_json::json!({"error":"not_found"})),
        )
            .into_response();
    }
    if !["GET", "HEAD"].contains(&r.method().as_str()) {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let (dir, relative) = if let Some(p) = path.strip_prefix("/smartassist/") {
        (
            &SMART,
            if p.is_empty() {
                "index.html"
            } else if p == "track" {
                "track.html"
            } else {
                p
            },
        )
    } else {
        (&WEB, path.trim_start_matches('/'))
    };
    if relative.contains("..")
        || relative.contains('\\')
        || relative
            .split('/')
            .any(|part| part.starts_with('.') || ["tests", "node_modules"].contains(&part))
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let file = dir.get_file(relative).or_else(|| {
        if std::ptr::eq(dir, &WEB)
            && !relative
                .rsplit('/')
                .next()
                .unwrap_or_default()
                .contains('.')
        {
            dir.get_file("index.html")
        } else {
            None
        }
    });
    let Some(file) = file else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let name = file.path().to_string_lossy();
    let mime = if name.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if name.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if name.ends_with(".js") {
        "application/javascript; charset=utf-8"
    } else if name.ends_with(".svg") {
        "image/svg+xml"
    } else if name.ends_with(".woff2") {
        "font/woff2"
    } else if name.ends_with(".png") {
        "image/png"
    } else if name.ends_with(".ico") {
        "image/x-icon"
    } else {
        // The workspace is embedded from a source directory. Never publish its
        // package metadata, test fixtures or any accidentally included data file.
        return StatusCode::NOT_FOUND.into_response();
    };
    let tag = format!(
        "\"{}\"",
        STANDARD.encode(sodiumoxide::crypto::hash::sha256::hash(file.contents()).as_ref())
    );
    let cache = if name.starts_with("assets/") && (name.ends_with(".js") || name.ends_with(".css"))
    {
        "public, max-age=31536000, immutable"
    } else {
        "public, no-cache"
    };
    if r.headers()
        .get(header::IF_NONE_MATCH)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| {
            v.split(',')
                .map(str::trim)
                .any(|candidate| candidate == tag || candidate == "*")
        })
    {
        return (
            StatusCode::NOT_MODIFIED,
            [(header::ETAG, tag.as_str()), (header::CACHE_CONTROL, cache)],
        )
            .into_response();
    }
    let bytes = if r.method() == "HEAD" {
        Vec::new()
    } else {
        file.contents().to_vec()
    };
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, cache),
            (header::ETAG, tag.as_str()),
            (
                header::CONTENT_LENGTH,
                file.contents().len().to_string().as_str(),
            ),
        ],
        Body::from(bytes),
    )
        .into_response()
}

async fn shutdown_signal() {
    #[cfg(unix)]
    {
        if let Ok(mut term) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            tokio::select! { _=term.recv()=>{}, _=tokio::signal::ctrl_c()=>{} }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn assets_have_validators_and_do_not_serve_project_metadata() {
        let response = assets(
            Request::builder()
                .uri("/smartassist/core.js")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()[header::CACHE_CONTROL],
            "public, no-cache"
        );
        let etag = response.headers()[header::ETAG].clone();
        let length = response.headers()[header::CONTENT_LENGTH].clone();
        let response = assets(
            Request::builder()
                .uri("/smartassist/core.js")
                .header(header::IF_NONE_MATCH, etag)
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(response.status(), StatusCode::NOT_MODIFIED);
        let response = assets(
            Request::builder()
                .method("HEAD")
                .uri("/smartassist/core.js")
                .body(Body::empty())
                .unwrap(),
        )
        .await;
        assert_eq!(response.headers()[header::CONTENT_LENGTH], length);
        assert!(axum::body::to_bytes(response.into_body(), 1024)
            .await
            .unwrap()
            .is_empty());
        for path in [
            "/smartassist/package.json",
            "/smartassist/README.md",
            "/smartassist/tests/workspace.test.cjs",
            "/smartassist/.env",
        ] {
            assert_eq!(
                assets(Request::builder().uri(path).body(Body::empty()).unwrap())
                    .await
                    .status(),
                StatusCode::NOT_FOUND,
                "{path}"
            );
        }
    }

    #[test]
    fn offline_administration_cannot_share_a_live_data_directory() {
        sodiumoxide::init().unwrap();
        let directory = std::env::temp_dir().join(format!(
            "birdesk-lock-{}",
            STANDARD
                .encode(sodiumoxide::randombytes::randombytes(12))
                .replace('/', "_")
        ));
        std::fs::create_dir(&directory).unwrap();
        let lock = instance_lock(&directory).unwrap();
        assert!(instance_lock(&directory).is_err());
        drop(lock);
        drop(instance_lock(&directory).unwrap());
        std::fs::remove_dir_all(directory).unwrap();
    }
}
