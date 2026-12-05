//! Offline administration only. No command starts a second production server.
use base64::Engine;
use smartassist_core::{legacy, migration, Error, Result, SmartAssist};
use std::path::Path;
fn key() -> Result<[u8; 32]> {
    let path = std::env::var("BIRDESK_DATA_KEY_FILE").map_err(|_| {
        Error::Validation(
            "Impostare BIRDESK_DATA_KEY_FILE con il percorso della chiave dati".into(),
        )
    })?;
    let bytes = std::fs::read(path)?;
    if bytes.len() == 32 {
        let mut key = [0u8; 32];
        key.copy_from_slice(&bytes);
        return Ok(key);
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| Error::Crypto)?
        .trim();
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(text)
        .map_err(|_| Error::Crypto)?;
    decoded.try_into().map_err(|_| Error::Crypto)
}
#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("{error}");
        std::process::exit(1)
    }
}
async fn run() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("import-sqlite") if args.len() == 3 => {
            let report = migration::import_legacy(&args[1], &args[2], key()?).await?;
            println!("{}", serde_json::to_string_pretty(&report)?);
        }
        Some("snapshot") if args.len() == 3 => {
            let app = SmartAssist::open_read_only(&args[1], key()?).await?;
            let path = app.export_snapshot(&args[2]).await?;
            println!("Snapshot verificato: {}", path.display());
            app.close().await;
        }
        Some("export-csv") if args.len() == 3 || args.len() == 4 => {
            let secrets = args.get(3).is_some_and(|s| s == "--include-secrets");
            if args.len() == 4 && !secrets {
                return Err(Error::Validation("Opzione non riconosciuta".into()));
            }
            let app = SmartAssist::open_read_only(&args[1], key()?).await?;
            app.export_legacy_csv(&args[2], secrets).await?;
            println!("CSV esportati; PIN inclusi: {}", secrets);
            app.close().await;
        }
        Some("proof") if args.len() == 2 => {
            let app = SmartAssist::open_read_only(&args[1], key()?).await?;
            println!(
                "{}",
                serde_json::to_string_pretty(&app.data_proof().await?)?
            );
            app.close().await;
        }
        Some("sync-jsonl") if args.len() == 3 => {
            let report = legacy::sync_jsonl(&args[1], &args[2], key()?).await?;
            println!("{}", serde_json::to_string_pretty(&report)?);
        }
        Some("analyze-jsonl") if args.len() == 2 => {
            let raw = legacy::read_jsonl(Path::new(&args[1]))?;
            println!(
                "{}",
                serde_json::to_string_pretty(&legacy::analyze_repairs(&raw))?
            );
        }
        _ => {
            println!("birdesk SmartAssist offline tool\n\nBIRDESK_DATA_KEY_FILE=/percorso/chiave\n\n  import-sqlite SOURCE.db NEW_DESTINATION.db\n  snapshot DB DIRECTORY\n  export-csv DB DIRECTORY [--include-secrets]\n  proof DB\n  sync-jsonl SOURCE_DIRECTORY NEW_DESTINATION.db\n  analyze-jsonl RAW_REPAIRS.jsonl\n\nLe destinazioni di import/sync non devono esistere. Nessun comando elimina il database sorgente.");
        }
    }
    Ok(())
}
