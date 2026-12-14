//! A single ready-to-returned transition, optionally with one Easyfatt draft.
//! Printing, payment and actual invoice issuance belong to the cash desk.
use crate::{
    billing::{escape, money, tag},
    legacy::{clean_fiscal_code, clean_vat},
    local_now,
    repairs::{record_closure, s},
    Error, Principal, Result, SmartAssist,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{sqlite::SqliteRow, Row, SqliteConnection};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct HandoverInput {
    updated_at: String,
    document_type: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Settings {
    private_document: String,
    business_document: String,
    vat_code: String,
    vat_percent: f64,
}

fn validate_type(kind: &str) -> Result<()> {
    match kind {
        "none" | "B" | "I" => Ok(()),
        _ => Err(Error::Validation("Seleziona un documento valido.".into())),
    }
}

impl Settings {
    async fn read(db: &mut SqliteConnection) -> Result<Self> {
        let row = sqlx::query("SELECT * FROM handover_settings WHERE id=1")
            .fetch_one(db)
            .await?;
        Ok(Self {
            private_document: row.try_get("private_document")?,
            business_document: row.try_get("business_document")?,
            vat_code: row.try_get("vat_code")?,
            vat_percent: row.try_get("vat_percent")?,
        })
    }

    fn enabled(&self) -> bool {
        self.private_document != "none" || self.business_document != "none"
    }

    fn validate(&self) -> Result<()> {
        validate_type(&self.private_document)?;
        validate_type(&self.business_document)?;
        if (self.enabled() && self.vat_code.trim().is_empty())
            || self.vat_code.chars().count() > 32
            || self.vat_code.chars().any(char::is_control)
            || !(0.0..=100.0).contains(&self.vat_percent)
            || (self.vat_percent * 100.0 - (self.vat_percent * 100.0).round()).abs() > 1e-8
        {
            return Err(Error::Validation(
                "Verifica il codice IVA di Easyfatt e l’aliquota.".into(),
            ));
        }
        Ok(())
    }
}

impl SmartAssist {
    pub(crate) async fn handover_settings(&self) -> Result<Settings> {
        let mut db = self.pool.acquire().await?;
        Settings::read(&mut db).await
    }

    pub(crate) async fn save_handover_settings(
        &self,
        p: &Principal,
        mut settings: Settings,
    ) -> Result<Settings> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        settings.vat_code = settings.vat_code.trim().to_owned();
        settings.validate()?;
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE handover_settings SET private_document=?,business_document=?,
             vat_code=?,vat_percent=? WHERE id=1",
        )
        .bind(&settings.private_document)
        .bind(&settings.business_document)
        .bind(&settings.vat_code)
        .bind(settings.vat_percent)
        .execute(&mut *tx)
        .await?;
        self.audit(&mut tx, &p.id, "update", "handover_settings", "1")
            .await?;
        tx.commit().await?;
        Ok(settings)
    }

    pub(crate) async fn handover(
        &self,
        p: &Principal,
        id: &str,
        input: HandoverInput,
    ) -> Result<Value> {
        let kind = input.document_type.as_str();
        validate_type(kind)?;
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let stamp = local_now();
        // Take the writer lock before reading any amounts or settings. If any
        // check fails, the transaction also restores the pending pickup notice.
        let row = sqlx::query(
            "UPDATE repairs SET state_id=700,updated_at=?
             WHERE id=? AND state_id=600 AND updated_at=?
             RETURNING number,year,customer_id,customer_name,total_amount,advance_amount",
        )
        .bind(&stamp)
        .bind(id)
        .bind(&input.updated_at)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| {
            Error::Conflict(
                "La scheda è cambiata o è già stata riconsegnata. Aggiorna l’elenco.".into(),
            )
        })?;

        let result = if kind == "none" {
            json!({"document_type":"none"})
        } else {
            let existing: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM repair_handover_documents WHERE repair_id=?)",
            )
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;
            if existing {
                return Err(Error::Conflict(
                    "Documento già preparato. Recupera il file esistente.".into(),
                ));
            }
            let settings = Settings::read(&mut tx).await?;
            if !settings.enabled() {
                return Err(Error::Conflict(
                    "Easyfatt non è attivo. Aggiorna le impostazioni.".into(),
                ));
            }
            settings.validate()?;
            let xml = draft_xml(&mut tx, &row, kind, &stamp[..10], &settings).await?;
            sqlx::query(
                "INSERT INTO repair_handover_documents(repair_id,document_type,content)
                 VALUES(?,?,?)",
            )
            .bind(id)
            .bind(kind)
            .bind(&xml)
            .execute(&mut *tx)
            .await?;
            self.audit(&mut tx, &p.id, "prepare_easyfatt", "repair", id)
                .await?;
            document_response(&row, kind, &xml)?
        };
        record_closure(&mut tx, id, Some(&stamp)).await?;
        self.audit(&mut tx, &p.id, "handover", "repair", id).await?;
        tx.commit().await?;
        Ok(result)
    }

    pub(crate) async fn handover_document(&self, id: &str) -> Result<Value> {
        let row = sqlx::query(
            "SELECT r.year,r.number,d.document_type,d.content
             FROM repair_handover_documents d JOIN repairs r ON r.id=d.repair_id
             WHERE d.repair_id=?",
        )
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(Error::NotFound)?;
        document_response(&row, row.try_get("document_type")?, row.try_get("content")?)
    }
}

fn document_response(row: &SqliteRow, kind: &str, xml: &str) -> Result<Value> {
    let year: i64 = row.try_get("year")?;
    let number: i64 = row.try_get("number")?;
    Ok(json!({
        "document_type":kind,
        "filename":format!("Easyfatt-{kind}-{year}-{number}.xml"),
        "xml":xml
    }))
}

async fn draft_xml(
    db: &mut SqliteConnection,
    row: &SqliteRow,
    kind: &str,
    date: &str,
    settings: &Settings,
) -> Result<String> {
    let total = row
        .try_get::<Option<f64>, _>("total_amount")?
        .unwrap_or_default();
    let advance = row
        .try_get::<Option<f64>, _>("advance_amount")?
        .unwrap_or_default();
    let cents = (total * 100.0).round();
    if advance != 0.0
        || !(1.0..=100_000_000_000.0).contains(&cents)
        || (total * 100.0 - cents).abs() > 0.0001
    {
        return Err(Error::Validation(
            "Per questa scheda gestisci l’importo in cassa e seleziona solo la riconsegna.".into(),
        ));
    }
    let amount = money(cents as i64);
    let reference = format!(
        "Scheda {}/{}",
        row.try_get::<i64, _>("number")?,
        row.try_get::<i64, _>("year")?
    );
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<EasyfattDocuments Creator=\"SmartAssist\"><Documents><Document>",
    );
    tag(&mut xml, "DocumentType", kind);
    tag(&mut xml, "Date", date);
    if kind == "B" {
        // Required by the XSD, even for an anonymous counter sale.
        tag(&mut xml, "CustomerName", "");
    } else {
        let customer = sqlx::query(
            "SELECT c.name,c.address,c.city,c.vat_no,c.fiscal_code,e.external_id
             FROM customers c LEFT JOIN customer_external_ids e
             ON e.customer_id=c.id AND e.system='DaneaEasyfatt' WHERE c.id=?",
        )
        .bind(row.try_get::<String, _>("customer_id")?)
        .fetch_one(db)
        .await?;
        add_customer(&mut xml, &customer, &s(row, "customer_name"))?;
    }
    tag(&mut xml, "PricesIncludeVat", "true");
    tag(&mut xml, "Total", &amount);
    tag(&mut xml, "DocReference", &reference);
    xml.push_str("<Rows><Row>");
    tag(
        &mut xml,
        "Description",
        &format!("Assistenza di laboratorio - {reference}"),
    );
    tag(&mut xml, "Qty", "1");
    tag(&mut xml, "Price", &amount);
    xml.push_str(&format!(
        "<VatCode Perc=\"{:.2}\">{}</VatCode>",
        settings.vat_percent,
        escape(&settings.vat_code)
    ));
    tag(&mut xml, "Stock", "false");
    xml.push_str("</Row></Rows></Document></Documents></EasyfattDocuments>\n");
    Ok(xml)
}

fn add_customer(xml: &mut String, customer: &SqliteRow, ticket_name: &str) -> Result<()> {
    let name = customer.try_get::<&str, _>("name")?.trim();
    let code = customer
        .try_get::<Option<&str>, _>("external_id")?
        .unwrap_or_default()
        .trim();
    // Apply the same format checks as customer import. Do not silently drop a
    // foreign VAT prefix to produce an Italian identifier.
    let raw_vat = s(customer, "vat_no").trim().to_ascii_uppercase();
    let digits = raw_vat.strip_prefix("IT").unwrap_or(&raw_vat).trim();
    let vat = if digits.chars().all(|c| c.is_ascii_digit() || c == ' ') {
        clean_vat(digits)
    } else {
        String::new()
    };
    let fiscal = clean_fiscal_code(&s(customer, "fiscal_code"));
    // Imported tickets may have been linked only by phone. Do not silently
    // prepare an invoice for a different account holder.
    if name.is_empty()
        || name.to_lowercase() != ticket_name.trim().to_lowercase()
        || (code.is_empty() && vat.is_empty() && fiscal.is_empty())
    {
        return Err(Error::Validation(
            "Per la fattura verifica il nome e inserisci il codice cliente Easyfatt, la partita IVA o il codice fiscale in anagrafica.".into(),
        ));
    }
    tag(xml, "CustomerName", name);
    if !code.is_empty() {
        tag(xml, "CustomerCode", code);
    } else {
        for (field, value) in [
            ("CustomerVatCode", vat),
            ("CustomerFiscalCode", fiscal),
            ("CustomerAddress", s(customer, "address")),
            ("CustomerCity", s(customer, "city")),
        ] {
            if !value.trim().is_empty() {
                tag(xml, field, value.trim());
            }
        }
    }
    Ok(())
}
