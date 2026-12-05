//! CLI & service entrypoint for `smartassist-store` (Standalone single-PC and LAN Network modes).

use anyhow::{bail, Context, Result};
use smartassist_store::archive::{export_bsa_bytes, import_bsa_bytes};
use smartassist_store::config::{
    default_data_dir, generate_initial_password, generate_secret_hex, update_mode_env,
    write_private_file_atomic, write_store_env, StoreConfig, StoreMode,
};
use smartassist_store::store_db::ensure_initial_admin;
use smartassist_store::{build_state, serve};
use std::path::{Path, PathBuf};

#[tokio::main]
async fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        return run_default().await;
    }

    match args[0].as_str() {
        "init-standalone" => cmd_init(&args[1..], StoreMode::Standalone).await,
        "init-network" => cmd_init(&args[1..], StoreMode::Network).await,
        "run" => {
            let dir = positional(&args[1..], 0)
                .map(PathBuf::from)
                .unwrap_or_else(default_data_dir);
            ensure_bootstrapped(&dir).await?;
            let cfg = StoreConfig::load(&dir)?;
            let state = build_state(cfg).await?;
            serve(state).await
        }
        "mode" => cmd_mode(&args[1..]),
        "import-legacy" => cmd_import_legacy(&args[1..]).await,
        "export-archive" => cmd_export_archive(&args[1..]).await,
        "import-archive" => cmd_import_archive(&args[1..]).await,
        "--help" | "-h" | "help" => {
            print_help();
            Ok(())
        }
        other => {
            print_help();
            bail!("Unknown command '{other}'");
        }
    }
}

async fn run_default() -> Result<()> {
    let dir = default_data_dir();
    ensure_bootstrapped(&dir).await?;
    let cfg = StoreConfig::load(&dir)?;
    let state = build_state(cfg).await?;
    serve(state).await
}

async fn ensure_store_env(data_dir: &Path) -> Result<()> {
    if !data_dir.join("store.env").exists() {
        let secret_hex = generate_secret_hex();
        write_store_env(
            data_dir,
            StoreMode::Standalone,
            StoreMode::Standalone.default_bind(),
            "http://127.0.0.1:8095",
            &secret_hex,
            false,
            false,
        )?;
    }
    Ok(())
}

async fn ensure_bootstrapped(data_dir: &Path) -> Result<()> {
    ensure_store_env(data_dir).await?;
    let cfg = StoreConfig::load(data_dir)?;
    if !cfg.auth_db_path().exists() || !cfg.smartassist_db_path().exists() {
        let _ = build_state(cfg).await?;
    }
    Ok(())
}

async fn cmd_init(args: &[String], mode: StoreMode) -> Result<()> {
    let data_dir = positional(args, 0)
        .map(PathBuf::from)
        .unwrap_or_else(default_data_dir);
    let bind = flag_value(args, "--bind")
        .unwrap_or_else(|| mode.default_bind().to_owned());
    let default_url = match mode {
        StoreMode::Standalone => {
            let port = bind
                .split(':')
                .last()
                .and_then(|p| p.parse::<u16>().ok())
                .unwrap_or(8095);
            format!("http://127.0.0.1:{port}")
        }
        StoreMode::Network => {
            let port = bind
                .split(':')
                .last()
                .and_then(|p| p.parse::<u16>().ok())
                .unwrap_or(8095);
            format!("http://localhost:{port}")
        }
    };
    let public_url = flag_value(args, "--public-url").unwrap_or(default_url);
    let force = has_flag(args, "--force");
    let admin_user = flag_value(args, "--admin").unwrap_or_else(|| "admin".to_owned());
    let admin_pass_arg = flag_value(args, "--password");
    let skip_admin = has_flag(args, "--wizard-setup");

    let secret_hex = if !force && data_dir.join("store.env").exists() {
        let existing = StoreConfig::load(&data_dir)?;
        hex::encode(existing.secret_key)
    } else {
        generate_secret_hex()
    };

    write_store_env(
        &data_dir,
        mode,
        &bind,
        &public_url,
        &secret_hex,
        false,
        true,
    )?;

    let cfg = StoreConfig::load(&data_dir)?;
    let state = build_state(cfg.clone()).await?;

    if !skip_admin {
        let password = admin_pass_arg.unwrap_or_else(generate_initial_password);
        if password.len() < 8 {
            bail!("--password must be at least 8 characters long");
        }
        let created = ensure_initial_admin(&state.auth_db, &admin_user, &password).await?;
        if created {
            let cred_path = data_dir.join("initial-admin.txt");
            let cred_body = format!(
                "birdesk SmartAssist Store ({})\n\
                 URL: {}/smartassist/\n\
                 Admin User: {}\n\
                 Initial Password: {}\n\
                 Nota: elimina questo file dopo aver cambiato la password.\n",
                mode.as_str(),
                cfg.public_url.trim_end_matches('/'),
                admin_user,
                password
            );
            write_private_file_atomic(&cred_path, cred_body.as_bytes())?;
            eprintln!("Initial admin user created: {admin_user} (saved in {})", cred_path.display());
        }
    }

    eprintln!(
        "Initialized smartassist-store in {} mode at {} (bind {}, URL {}/smartassist/)",
        mode.as_str(),
        data_dir.display(),
        cfg.http_bind,
        cfg.public_url.trim_end_matches('/')
    );
    Ok(())
}

fn cmd_mode(args: &[String]) -> Result<()> {
    let data_dir = positional(args, 0)
        .map(PathBuf::from)
        .context("Usage: smartassist-store mode <DATA_DIR> <standalone|network> [--bind ADDR] [--public-url URL]")?;
    let mode_raw = positional(args, 1)
        .context("Missing target mode: 'standalone' or 'network'")?;
    let mode = StoreMode::parse(&mode_raw)?;
    let bind = flag_value(args, "--bind");
    let public_url = flag_value(args, "--public-url");
    let (next_bind, next_url) = update_mode_env(
        &data_dir,
        mode,
        bind.as_deref(),
        public_url.as_deref(),
    )?;
    eprintln!(
        "Updated {} to {} mode (bind={}, public_url={}). Restart service to rebind sockets.",
        data_dir.display(),
        mode.as_str(),
        next_bind,
        next_url
    );
    Ok(())
}

async fn cmd_import_legacy(args: &[String]) -> Result<()> {
    let data_dir = positional(args, 0)
        .map(PathBuf::from)
        .context("Usage: smartassist-store import-legacy <DATA_DIR> <SOURCE_DB>")?;
    let source_db = positional(args, 1)
        .map(PathBuf::from)
        .context("Usage: smartassist-store import-legacy <DATA_DIR> <SOURCE_DB>")?;
    ensure_store_env(&data_dir).await?;
    let cfg = StoreConfig::load(&data_dir)?;
    let dest = cfg.smartassist_db_path();
    let report = smartassist_core::migration::import_legacy(&source_db, &dest, cfg.secret_key).await?;
    eprintln!(
        "Legacy SmartAssist imported cleanly into {} (sha256={}, verified={}, encrypted_pin_rows={})",
        report.destination,
        report.source_sha256,
        report.verified,
        report.encrypted_pin_rows
    );
    Ok(())
}

async fn cmd_export_archive(args: &[String]) -> Result<()> {
    let data_dir = positional(args, 0)
        .map(PathBuf::from)
        .context("Usage: smartassist-store export-archive <DATA_DIR> <OUTPUT_BSA> --passphrase <PASS>")?;
    let output_path = positional(args, 1)
        .map(PathBuf::from)
        .context("Missing output .bsa file path")?;
    let passphrase = flag_value(args, "--passphrase")
        .context("--passphrase <MIN_8_CHARS> is required")?;

    let cfg = StoreConfig::load(&data_dir)?;
    let state = build_state(cfg).await?;
    let bytes = export_bsa_bytes(&state, &passphrase).await?;
    if let Some(parent) = output_path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    write_private_file_atomic(&output_path, &bytes)?;
    eprintln!(
        "Exported encrypted .bsa archive ({} bytes) to {}",
        bytes.len(),
        output_path.display()
    );
    Ok(())
}

async fn cmd_import_archive(args: &[String]) -> Result<()> {
    let data_dir = positional(args, 0)
        .map(PathBuf::from)
        .context("Usage: smartassist-store import-archive <DATA_DIR> <INPUT_BSA> --passphrase <PASS> [--replace-users]")?;
    let input_path = positional(args, 1)
        .map(PathBuf::from)
        .context("Missing input .bsa file path")?;
    let passphrase = flag_value(args, "--passphrase")
        .context("--passphrase is required")?;
    let replace_users = has_flag(args, "--replace-users");

    ensure_bootstrapped(&data_dir).await?;
    let cfg = StoreConfig::load(&data_dir)?;
    let state = build_state(cfg).await?;
    let bytes = std::fs::read(&input_path)
        .with_context(|| format!("Failed to read archive {}", input_path.display()))?;
    let report = import_bsa_bytes(&state, &passphrase, &bytes, replace_users, "cli-import").await?;
    eprintln!(
        "Imported archive into {} (mode={}, customers={}, repairs={}, rekeyed_pins={}, users_replaced={})",
        data_dir.display(),
        report.source_mode,
        report.customers_count,
        report.repairs_count,
        report.rekeyed_pins,
        report.users_replaced
    );
    Ok(())
}

fn positional(args: &[String], index: usize) -> Option<String> {
    let mut seen = 0usize;
    let mut i = 0usize;
    while i < args.len() {
        let a = &args[i];
        if a.starts_with("--") {
            if matches!(a.as_str(), "--bind" | "--public-url" | "--admin" | "--password" | "--passphrase") {
                i += 2;
                continue;
            }
            i += 1;
            continue;
        }
        if seen == index {
            return Some(a.clone());
        }
        seen += 1;
        i += 1;
    }
    None
}

fn flag_value(args: &[String], flag: &str) -> Option<String> {
    args.windows(2)
        .find(|w| w[0] == flag)
        .map(|w| w[1].clone())
}

fn has_flag(args: &[String], flag: &str) -> bool {
    args.iter().any(|a| a == flag)
}

fn print_help() {
    eprintln!(
        "smartassist-store — Autonomous Shop SmartAssist Server (Standalone & LAN Network)\n\n\
         COMMANDS:\n\
           (no args)                                          Auto-bootstrap & run Standalone in default user dir\n\
           init-standalone [DIR] [--admin U --password P]     Initialize single-PC Standalone loopback server\n\
           init-network DIR [--bind 0.0.0.0:8095 --public-url URL]  Initialize LAN multi-platform server\n\
           run [DIR]                                          Start HTTP server\n\
           mode DIR <standalone|network> [--bind ..]          Switch mode while preserving encryption keys\n\
           import-legacy DIR SOURCE_DB                        Import original SmartAssist SQLite with PIN sealing\n\
           export-archive DIR OUT.bsa --passphrase P          Export encrypted archive + key bundle\n\
           import-archive DIR IN.bsa --passphrase P [--replace-users]  Import & re-key archive safely\n"
    );
}
