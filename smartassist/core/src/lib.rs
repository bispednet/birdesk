//! SmartAssist domain for the birdesk monolith. This crate never trusts identity headers.
//! Every private handler requires a `Principal` extension installed by the host's session middleware.
mod alerts;
mod api;
mod billing;
mod branding;
mod checkout;
mod crypto;
mod epson;
pub mod error;
mod handover;
mod lab;
pub mod legacy;
mod local_time;
pub mod migration;
pub mod models;
mod remote;
mod repairs;
mod workflow;
mod workshop;
pub use api::{private_router, public_router, remote_router};
pub use billing::{DaneaExport, DaneaExportRequest};
use crypto::Secrets;
pub use error::{Error, Result};
pub use local_time::{LocalKind, LocalObservation};
pub use models::*;
pub use remote::{NativeEventKind, NativeSessionEvent};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous},
    SqlitePool,
};
use std::{path::Path, time::Duration};
use tokio::sync::Mutex;
pub use workflow::{ExternalLab, OperatorDirectory, PartOrder, Workflow, WorkflowEvent};

/// Installed only by BirdeskStore, never by the hosted SmartAssist router.
#[derive(Clone, Copy)]
pub struct LocalCheckout;

pub struct SmartAssist {
    pub(crate) pool: SqlitePool,
    pub(crate) secrets: Secrets,
    pub(crate) writes: Mutex<()>,
    cashier: Mutex<()>,
}
impl SmartAssist {
    pub async fn open(path: impl AsRef<Path>, key: [u8; 32]) -> Result<Self> {
        let path = path.as_ref();
        if key.iter().all(|v| *v == 0) {
            return Err(Error::Validation(
                "La chiave dati non può essere vuota".into(),
            ));
        }
        if let Some(dir) = path.parent() {
            if !dir.as_os_str().is_empty() {
                tokio::fs::create_dir_all(dir).await?;
            }
        }
        let existing = path.exists();
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .foreign_keys(true)
            .pragma("secure_delete", "ON")
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Full)
            .busy_timeout(Duration::from_secs(15));
        let pool = SqlitePoolOptions::new()
            .max_connections(8)
            .connect_with(options)
            .await?;
        let app = Self {
            pool,
            secrets: Secrets::new(&key),
            writes: Mutex::new(()),
            cashier: Mutex::new(()),
        };
        app.migrate(path, existing).await?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(app)
    }
    /// Read-only maintenance view: no schema creation, migrations, PIN rewrites or source changes.
    /// Use for proof/export/snapshot of a historical file; production uses `open`.
    pub async fn open_read_only(path: impl AsRef<Path>, key: [u8; 32]) -> Result<Self> {
        let path = path.as_ref();
        if !path.is_file() {
            return Err(Error::Validation("Database sorgente non trovato".into()));
        }
        if key.iter().all(|v| *v == 0) {
            return Err(Error::Validation(
                "La chiave dati non può essere vuota".into(),
            ));
        }
        let options = SqliteConnectOptions::new()
            .filename(path)
            .read_only(true)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(15));
        let pool = SqlitePoolOptions::new()
            .max_connections(2)
            .connect_with(options)
            .await?;
        Ok(Self {
            pool,
            secrets: Secrets::new(&key),
            writes: Mutex::new(()),
            cashier: Mutex::new(()),
        })
    }
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }
    pub async fn close(&self) {
        self.pool.close().await;
    }
    pub(crate) async fn audit(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        actor: &str,
        action: &str,
        kind: &str,
        id: &str,
    ) -> Result<()> {
        sqlx::query("INSERT INTO birdesk_audit(id,at,actor_id,action,entity_type,entity_id) VALUES(?,?,?,?,?,?)")
   .bind(uuid::Uuid::new_v4().to_string()).bind(now()).bind(actor).bind(action).bind(kind).bind(id).execute(&mut **tx).await?;
        Ok(())
    }
}
pub(crate) fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
pub(crate) fn local_now() -> String {
    chrono::Utc::now()
        .with_timezone(&chrono_tz::Europe::Rome)
        .format("%Y-%m-%d %H:%M:%S%.9f")
        .to_string()
}
pub(crate) fn clean_optional(v: Option<String>) -> Option<String> {
    v.filter(|s| !s.trim().is_empty())
}
