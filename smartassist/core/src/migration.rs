//! Lossless migration: copy a consistent SQLite snapshot, migrate only the copy, verify
//! all original columns (including NULLs and merged_ids) with a logical SHA-256 digest.
use crate::{
    repairs::{n, s},
    *,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
    Column, Row, TypeInfo, ValueRef,
};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TableProof {
    pub rows: i64,
    pub sha256: String,
    pub columns: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ImportReport {
    pub source_sha256: String,
    pub tables: BTreeMap<String, TableProof>,
    pub verified: bool,
    pub original_unchanged: bool,
    pub destination: String,
    pub encrypted_pin_rows: i64,
}
impl SmartAssist {
    pub(crate) async fn migrate(&self, path: &Path, existing: bool) -> Result<()> {
        let has_legacy: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='repairs'",
        )
        .fetch_one(&self.pool)
        .await?;
        let has_version: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='birdesk_schema'",
        )
        .fetch_one(&self.pool)
        .await?;
        if existing && has_legacy > 0 && has_version == 0 {
            let backup = path.with_file_name(format!(
                "{}.pre-birdesk-{}.db",
                path.file_name().unwrap_or_default().to_string_lossy(),
                uuid::Uuid::new_v4().simple()
            ));
            sqlx::query("VACUUM INTO ?")
                .bind(backup.to_string_lossy().to_string())
                .execute(&self.pool)
                .await?;
            private_file(&backup)?;
        }
        // Add legacy columns before creating indexes that depend on them. A new database
        // has no legacy tables yet and is created from schema.sql below.
        for (table, column, definition) in [
            ("customers", "customer_type", "TEXT DEFAULT 'Privato'"),
            ("customers", "email", "TEXT"),
            ("customers", "merged_ids", "TEXT"),
            ("repairs", "customer_type", "TEXT DEFAULT 'Privato'"),
            ("repairs", "email", "TEXT"),
            ("repairs", "device_category", "TEXT DEFAULT 'Computer'"),
            // RC23 stored only one department. An unset mapping
            // prevents RT sales until an administrator confirms both mappings.
            (
                "checkout_settings",
                "parts_department",
                "INTEGER NOT NULL DEFAULT 0",
            ),
            // Epson's fixed cash totaliser is 0. Only NULL means unconfigured.
            ("checkout_settings", "cash_index", "INTEGER"),
            (
                "checkout_settings",
                "card_index",
                "INTEGER NOT NULL DEFAULT 0",
            ),
            (
                "checkout_settings",
                "enforce_department_kind",
                "INTEGER NOT NULL DEFAULT 1 CHECK(enforce_department_kind IN (0,1))",
            ),
            ("checkout_attempts", "allocation", "TEXT"),
        ] {
            let rows = sqlx::query(sqlx::AssertSqlSafe(format!("PRAGMA table_info({table})")))
                .fetch_all(&self.pool)
                .await?;
            if !rows.is_empty() && !rows.iter().any(|r| s(r, "name") == column) {
                sqlx::query(sqlx::AssertSqlSafe(format!(
                    "ALTER TABLE {table} ADD COLUMN {column} {definition}"
                )))
                .execute(&self.pool)
                .await?;
            }
        }
        sqlx::raw_sql(include_str!("../schema/schema.sql"))
            .execute(&self.pool)
            .await?;
        let mut tx = self.pool.begin().await?;
        // Older versions did not record the exact transition. The last edit
        // provides a conservative lower bound on time in the current state.
        // Freeze it once. Old JSONL imports copied created_at to updated_at;
        // trust identical dates only for a locally audited creation. With no
        // trustworthy timestamp, count from migration.
        let migrated_at = local_now();
        sqlx::query(
            "INSERT OR IGNORE INTO repair_state_clock(repair_id,entered_at,estimated)
             SELECT id,CASE WHEN date(substr(updated_at,1,10),'+0 days')=substr(updated_at,1,10)
                                    AND substr(updated_at,1,10)<=substr(?,1,10)
                                    AND (updated_at>created_at OR
                                         (updated_at=created_at AND id IN (
                                            SELECT entity_id FROM birdesk_audit
                                            WHERE entity_type='repair' AND action='create')))
                            THEN updated_at ELSE ? END,1
             FROM repairs WHERE NOT EXISTS
               (SELECT 1 FROM repair_state_clock c WHERE c.repair_id=repairs.id)",
        )
        .bind(&migrated_at)
        .bind(&migrated_at)
        .execute(&mut *tx)
        .await?;
        workflow::migrate_parts(&mut tx).await?;
        let rows = sqlx::query("SELECT id,pin FROM repairs WHERE COALESCE(pin,'')<>''")
            .fetch_all(&mut *tx)
            .await?;
        let mut encrypted_any = false;
        for row in rows {
            let id = s(&row, "id");
            let pin = s(&row, "pin");
            if pin.starts_with("birdesk:aes256gcm:v1:") {
                self.secrets.open(&id, &pin)?;
            } else {
                encrypted_any = true;
                sqlx::query("UPDATE repairs SET pin=? WHERE id=?")
                    .bind(self.secrets.seal(&id, &pin)?)
                    .bind(id)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        verify_raw_secrets(&mut tx, &self.secrets).await?;
        // Backfill only native BTR tickets. Reopening the archive must never
        // change a printed short code or overwrite an imported receipt.
        let ids: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM repairs r
             WHERE length(tracking_code)=47 AND tracking_code GLOB 'BTR-*'
             AND NOT EXISTS(SELECT 1 FROM repair_tracking_aliases t WHERE t.repair_id=r.id)",
        )
        .fetch_all(&mut *tx)
        .await?;
        for id in ids {
            repairs::assign_tracking_alias(&mut tx, &id).await?;
        }
        sqlx::query("INSERT OR IGNORE INTO birdesk_schema(version,migrated_at) VALUES(1,?)")
            .bind(now())
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        if encrypted_any {
            // Remove pre-encryption cell/free-page/WAL residues from the migrated working copy.
            // The deliberately retained original backup remains private and unmodified.
            sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
                .execute(&self.pool)
                .await?;
            sqlx::query("VACUUM").execute(&self.pool).await?;
            sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }
    /// A complete operational snapshot retains encrypted secrets. The key stays outside it.
    pub async fn export_snapshot(&self, directory: impl AsRef<Path>) -> Result<PathBuf> {
        let dir = directory.as_ref();
        tokio::fs::create_dir_all(dir).await?;
        let dest = dir.join(format!("smartassist-{}.db", uuid::Uuid::new_v4().simple()));
        sqlx::query("VACUUM INTO ?")
            .bind(dest.to_string_lossy().to_string())
            .execute(&self.pool)
            .await?;
        private_file(&dest)?;
        Ok(dest)
    }
    /// Re-encrypt every repair PIN stored with `old_key` under this instance's active secret.
    pub async fn rekey_encrypted_pins(&self, old_key: [u8; 32]) -> Result<i64> {
        let old_secrets = Secrets::new(&old_key);
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let rows = sqlx::query("SELECT id,pin FROM repairs WHERE COALESCE(pin,'')<>''")
            .fetch_all(&mut *tx)
            .await?;
        let mut count = 0i64;
        for row in rows {
            let id = s(&row, "id");
            let pin = s(&row, "pin");
            let plain = match self.secrets.open(&id, &pin) {
                Ok(already) => already,
                Err(_) => old_secrets.open(&id, &pin)?,
            };
            let re_sealed = self.secrets.seal(&id, &plain)?;
            sqlx::query("UPDATE repairs SET pin=? WHERE id=?")
                .bind(re_sealed)
                .bind(id)
                .execute(&mut *tx)
                .await?;
            count += 1;
        }
        let raw_count = rekey_raw_records(&mut tx, &old_secrets, &self.secrets).await?;
        tx.commit().await?;
        if count > 0 || raw_count > 0 {
            sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
                .execute(&self.pool)
                .await?;
            sqlx::query("VACUUM").execute(&self.pool).await?;
            sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
                .execute(&self.pool)
                .await?;
        }
        Ok(count)
    }
    /// Legacy-compatible CSV columns, with PIN blank by default. Local CLI must explicitly
    /// opt in to a plaintext secret export; this function is never exposed as a web route.
    pub async fn export_legacy_csv(
        &self,
        directory: impl AsRef<Path>,
        include_secrets: bool,
    ) -> Result<()> {
        let dir = directory.as_ref();
        tokio::fs::create_dir_all(dir).await?;
        let mut cw = csv::Writer::from_writer(Vec::new());
        cw.write_record([
            "ID",
            "Nominativo",
            "Tipo_Cliente",
            "Cellulare",
            "Telefono",
            "Email",
            "Citta",
            "Indirizzo",
            "Codice_Fiscale",
            "Partita_IVA",
            "Totale_Interventi",
            "ID_Originali_Fusi",
        ])?;
        let customers=sqlx::query("SELECT c.*,(SELECT COUNT(*) FROM repairs r WHERE r.customer_id=c.id) total_repairs FROM customers c ORDER BY c.name").fetch_all(&self.pool).await?;
        for r in customers {
            cw.write_record(
                [
                    s(&r, "id"),
                    s(&r, "name"),
                    s(&r, "customer_type"),
                    s(&r, "mobile"),
                    s(&r, "phone"),
                    s(&r, "email"),
                    s(&r, "city"),
                    s(&r, "address"),
                    s(&r, "fiscal_code"),
                    s(&r, "vat_no"),
                    n(&r, "total_repairs").to_string(),
                    s(&r, "merged_ids"),
                ]
                .map(csv_safe),
            )?;
        }
        let customer_bytes = cw.into_inner().map_err(|e| Error::Io(e.into_error()))?;
        write_private(
            &dir.join("clienti_disambiguati.csv"),
            &with_bom(customer_bytes),
        )
        .await?;
        let mut rw = csv::Writer::from_writer(Vec::new());
        rw.write_record([
            "ID_Scheda",
            "Anno",
            "Numero",
            "Data_Creazione",
            "Stato_ID",
            "Stato",
            "ID_Cliente",
            "Cliente",
            "Tipo_Cliente",
            "Cellulare",
            "Email",
            "Macrocategoria",
            "Marca",
            "Modello",
            "Seriale",
            "Accessori",
            "PIN_Password",
            "Difetto",
            "Dati_Da_Salvare",
            "Intervento_Eseguito",
            "Preventivo_EUR",
            "Acconto_EUR",
            "Totale_EUR",
            "Codice_Tracking",
            "Telefono",
            "Note_Restituzione",
            "Data_Aggiornamento",
        ])?;
        let rows = sqlx::query("SELECT * FROM repairs ORDER BY year DESC,number DESC")
            .fetch_all(&self.pool)
            .await?;
        for row in rows {
            let r = self.repair(&row, include_secrets)?;
            rw.write_record(
                [
                    r.id,
                    r.year.to_string(),
                    r.number.to_string(),
                    r.created_at,
                    r.state_id.to_string(),
                    r.state_name,
                    r.customer_id,
                    r.customer_name,
                    r.customer_type,
                    r.mobile,
                    r.email,
                    r.device_category,
                    r.brand,
                    r.model,
                    r.serial,
                    r.accessories,
                    r.pin,
                    r.defect,
                    r.backup_data,
                    r.resolution,
                    format!("{:.2}", r.quote_amount),
                    format!("{:.2}", r.advance_amount),
                    format!("{:.2}", r.total_amount),
                    r.tracking_code,
                    r.phone,
                    r.return_notes,
                    r.updated_at,
                ]
                .map(csv_safe),
            )?;
        }
        write_private(
            &dir.join("interventi_completi.csv"),
            &with_bom(rw.into_inner().map_err(|e| Error::Io(e.into_error()))?),
        )
        .await?;
        Ok(())
    }
    pub async fn data_proof(&self) -> Result<BTreeMap<String, TableProof>> {
        proof(&self.pool, Some(&self.secrets)).await
    }
}

/// Refuses to overwrite any existing destination. The source is opened read-only;
/// migration/secret encryption occurs in a staging file that is published only on success.
pub async fn import_legacy(
    source: impl AsRef<Path>,
    destination: impl AsRef<Path>,
    key: [u8; 32],
) -> Result<ImportReport> {
    let source = source.as_ref();
    let destination = destination.as_ref();
    if destination.exists() {
        return Err(Error::Conflict(
            "La destinazione esiste già; scegliere un nuovo percorso".into(),
        ));
    }
    if !source.is_file() {
        return Err(Error::Validation("Database sorgente non trovato".into()));
    }
    if let Some(dir) = destination.parent() {
        if !dir.as_os_str().is_empty() {
            tokio::fs::create_dir_all(dir).await?;
        }
    }
    let before = hash_file(source).await?;
    let input = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(source)
                .read_only(true)
                .foreign_keys(true),
        )
        .await?;
    verify_integrity(&input).await?;
    let original = proof(&input, Some(&crate::crypto::Secrets::new(&key))).await?;
    let temp = destination.with_file_name(format!(
        ".birdesk-import-{}.db",
        uuid::Uuid::new_v4().simple()
    ));
    sqlx::query("VACUUM INTO ?")
        .bind(temp.to_string_lossy().to_string())
        .execute(&input)
        .await?;
    input.close().await;
    private_file(&temp)?;
    let app = SmartAssist::open(&temp, key).await?;
    verify_integrity(&app.pool).await?;
    // Compare the exact original column set. Legacy schema completion may add fields;
    // those additions must not make an otherwise lossless migration fail verification.
    let copied = proof_with_columns(&app.pool, Some(&app.secrets), Some(&original)).await?;
    let same = original.iter().all(|(name, old)| {
        copied.get(name).is_some_and(|new| {
            old.rows == new.rows && old.sha256 == new.sha256 && old.columns == new.columns
        })
    });
    let unchanged = before == hash_file(source).await?;
    if !same || !unchanged {
        app.close().await;
        return Err(Error::Conflict(
            "Verifica di conservazione fallita: la destinazione non è stata pubblicata".into(),
        ));
    }
    let encrypted: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM repairs WHERE pin LIKE 'birdesk:aes256gcm:v1:%'")
            .fetch_one(&app.pool)
            .await?;
    sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
        .execute(&app.pool)
        .await?;
    app.close().await;
    // Recheck destination: exclusive publication by hard link never overwrites a concurrent creator.
    tokio::fs::hard_link(&temp, destination).await?;
    tokio::fs::remove_file(&temp).await?;
    private_file(destination)?;
    let report = ImportReport {
        source_sha256: before,
        tables: copied,
        verified: same,
        original_unchanged: unchanged,
        destination: destination.to_string_lossy().into(),
        encrypted_pin_rows: encrypted,
    };
    write_private(
        &destination.with_extension("migration.json"),
        &serde_json::to_vec_pretty(&report)?,
    )
    .await?;
    Ok(report)
}
async fn proof(
    pool: &SqlitePool,
    secrets: Option<&crate::crypto::Secrets>,
) -> Result<BTreeMap<String, TableProof>> {
    proof_with_columns(pool, secrets, None).await
}
async fn proof_with_columns(
    pool: &SqlitePool,
    secrets: Option<&crate::crypto::Secrets>,
    original: Option<&BTreeMap<String, TableProof>>,
) -> Result<BTreeMap<String, TableProof>> {
    let mut out = BTreeMap::new();
    for table in ["customers", "repairs", "shop_config"] {
        let fields = sqlx::query(sqlx::AssertSqlSafe(format!("PRAGMA table_info({table})")))
            .fetch_all(pool)
            .await?;
        if fields.is_empty() {
            return Err(Error::Validation(format!(
                "Tabella obbligatoria assente: {table}"
            )));
        }
        let columns: Vec<String> = original
            .and_then(|tables| tables.get(table))
            .map(|table| table.columns.clone())
            .unwrap_or_else(|| fields.iter().map(|r| s(r, "name")).collect());
        let projection = columns
            .iter()
            .map(|name| format!("\"{}\"", name.replace('"', "\"\"")))
            .collect::<Vec<_>>()
            .join(",");
        let mut h = Sha256::new();
        h.update(serde_json::to_vec(&columns)?);
        let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
            "SELECT {projection} FROM {table} ORDER BY id"
        )))
        .fetch_all(pool)
        .await?;
        for row in &rows {
            for col in row.columns() {
                let raw = row.try_get_raw(col.ordinal())?;
                if raw.is_null() {
                    h.update(b"N");
                    continue;
                }
                let kind = raw.type_info().name().to_owned();
                let value = match kind.as_str() {
                    "INTEGER" => format!("I{}", row.try_get::<i64, _>(col.ordinal())?),
                    "REAL" => format!("R{:016x}", row.try_get::<f64, _>(col.ordinal())?.to_bits()),
                    "BLOB" => {
                        let b: Vec<u8> = row.try_get(col.ordinal())?;
                        format!("B{}", hex(&b))
                    }
                    _ => {
                        let mut text: String = row.try_get(col.ordinal())?;
                        if table == "repairs" && col.name() == "pin" {
                            if let Some(sec) = secrets {
                                text = sec.open(&s(row, "id"), &text)?;
                            }
                        }
                        format!("T{text}")
                    }
                };
                h.update((value.len() as u64).to_le_bytes());
                h.update(value.as_bytes());
            }
        }
        out.insert(
            table.into(),
            TableProof {
                rows: rows.len() as i64,
                sha256: hex(&h.finalize()),
                columns,
            },
        );
    }
    Ok(out)
}
pub async fn verify_integrity(pool: &SqlitePool) -> Result<()> {
    let result: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(pool)
        .await?;
    if result != "ok" {
        return Err(Error::Validation(
            "SQLite integrity_check non superato".into(),
        ));
    }
    if !sqlx::query("PRAGMA foreign_key_check")
        .fetch_all(pool)
        .await?
        .is_empty()
    {
        return Err(Error::Validation(
            "Riferimenti anagrafici non integri; nessun record è stato eliminato".into(),
        ));
    }
    Ok(())
}
async fn hash_file(path: &Path) -> Result<String> {
    Ok(hex(&Sha256::digest(tokio::fs::read(path).await?)))
}
pub(crate) fn hex(b: &[u8]) -> String {
    b.iter().map(|v| format!("{v:02x}")).collect()
}
pub(crate) fn csv_safe(value: String) -> String {
    let trimmed = value.trim_start_matches([' ', '\t', '\r', '\n']);
    if trimmed.starts_with(['=', '+', '-', '@']) || value.starts_with(['\t', '\r', '\n']) {
        format!("'{value}")
    } else {
        value
    }
}
fn with_bom(bytes: Vec<u8>) -> Vec<u8> {
    let mut b = vec![0xef, 0xbb, 0xbf];
    b.extend(bytes);
    b
}
#[cfg_attr(not(unix), allow(unused_variables))]
pub(crate) fn private_file(path: &Path) -> Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}
pub(crate) async fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    let parent = path
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let temporary = parent.join(format!(".birdesk-write-{}", uuid::Uuid::new_v4().simple()));
    let result = (|| -> Result<()> {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temporary, path)?;
        #[cfg(unix)]
        std::fs::File::open(parent)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    result
}

/// Re-encrypt all stored repair PINs inside an unmounted SQLite file from `old_key` to `new_key`.
pub async fn rekey_database_file(
    path: impl AsRef<Path>,
    old_key: [u8; 32],
    new_key: [u8; 32],
) -> Result<i64> {
    if old_key.iter().all(|v| *v == 0) || new_key.iter().all(|v| *v == 0) {
        return Err(Error::Crypto);
    }
    if old_key == new_key {
        return Ok(0);
    }
    let db_path = path.as_ref();
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(db_path)
                .foreign_keys(true),
        )
        .await?;

    let old_secrets = Secrets::new(&old_key);
    let new_secrets = Secrets::new(&new_key);
    let mut tx = pool.begin().await?;
    let rows = sqlx::query("SELECT id, pin FROM repairs WHERE COALESCE(pin, '') <> ''")
        .fetch_all(&mut *tx)
        .await?;
    let mut count = 0i64;
    for row in rows {
        let id = s(&row, "id");
        let pin = s(&row, "pin");
        let plain = if pin.starts_with("birdesk:aes256gcm:v1:") {
            match new_secrets.open(&id, &pin) {
                Ok(already) => already,
                Err(_) => old_secrets.open(&id, &pin)?,
            }
        } else {
            pin
        };
        let re_sealed = new_secrets.seal(&id, &plain)?;
        sqlx::query("UPDATE repairs SET pin = ? WHERE id = ?")
            .bind(re_sealed)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        count += 1;
    }
    let raw_count = rekey_raw_records(&mut tx, &old_secrets, &new_secrets).await?;
    tx.commit().await?;
    if count > 0 || raw_count > 0 {
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
            .execute(&pool)
            .await?;
    }
    pool.close().await;
    Ok(count)
}

async fn raw_records(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
) -> Result<Vec<sqlx::sqlite::SqliteRow>> {
    let exists: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='legacy_raw_records'",
    )
    .fetch_one(&mut **tx)
    .await?;
    if exists == 0 {
        return Ok(Vec::new());
    }
    Ok(
        sqlx::query("SELECT source,position,encrypted_json FROM legacy_raw_records")
            .fetch_all(&mut **tx)
            .await?,
    )
}
async fn verify_raw_secrets(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    secrets: &Secrets,
) -> Result<()> {
    for row in raw_records(tx).await? {
        secrets.open(
            &format!("legacy:{}:{}", s(&row, "source"), n(&row, "position")),
            &s(&row, "encrypted_json"),
        )?;
    }
    Ok(())
}
async fn rekey_raw_records(
    tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
    old: &Secrets,
    new: &Secrets,
) -> Result<usize> {
    let rows = raw_records(tx).await?;
    for row in &rows {
        let source = s(row, "source");
        let position = n(row, "position");
        let aad = format!("legacy:{source}:{position}");
        let encrypted = s(row, "encrypted_json");
        let plain = match new.open(&aad, &encrypted) {
            Ok(value) => value,
            Err(_) => old.open(&aad, &encrypted)?,
        };
        sqlx::query("UPDATE legacy_raw_records SET encrypted_json=? WHERE source=? AND position=?")
            .bind(new.seal(&aad, &plain)?)
            .bind(source)
            .bind(position)
            .execute(&mut **tx)
            .await?;
    }
    Ok(rows.len())
}

#[cfg(test)]
mod rekey_tests {
    use super::*;
    #[tokio::test]
    async fn cross_store_rekey_preserves_encrypted_legacy_source_records() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fixture.db");
        let app = SmartAssist::open(&path, [21; 32]).await.unwrap();
        sqlx::query("CREATE TABLE legacy_raw_records(source TEXT,position INTEGER,encrypted_json TEXT,PRIMARY KEY(source,position))").execute(app.pool()).await.unwrap();
        let plain = r#"{"fixture":"source field preserved"}"#;
        let encrypted = app.secrets.seal("legacy:repairs:0", plain).unwrap();
        sqlx::query("INSERT INTO legacy_raw_records VALUES('repairs',0,?)")
            .bind(encrypted)
            .execute(app.pool())
            .await
            .unwrap();
        app.close().await;
        assert_eq!(
            rekey_database_file(&path, [21; 32], [88; 32])
                .await
                .unwrap(),
            0
        );
        let migrated = SmartAssist::open(&path, [88; 32]).await.unwrap();
        let raw: String = sqlx::query_scalar("SELECT encrypted_json FROM legacy_raw_records")
            .fetch_one(migrated.pool())
            .await
            .unwrap();
        assert_eq!(
            migrated.secrets.open("legacy:repairs:0", &raw).unwrap(),
            plain
        );
        assert!(Secrets::new(&[21; 32])
            .open("legacy:repairs:0", &raw)
            .is_err());
    }
}
