//! Manual return and Easyfatt drafts. Direct RT sales are handled in checkout.
use crate::{
    billing::{escape, money, tag},
    checkout,
    legacy::{clean_fiscal_code, clean_vat},
    local_now,
    repairs::{record_closure, s},
    workshop::WorkUpdate,
    Error, Principal, Result, SmartAssist,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{sqlite::SqliteRow, Row, SqliteConnection};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct HandoverInput {
    pub updated_at: String,
    pub document_type: String,
    #[serde(default)]
    pub payment: String,
    pub revision: Option<i64>,
    pub total_cents: Option<i64>,
    pub line_kinds: Option<Vec<crate::WorkKind>>,
    pub parts_cents: Option<i64>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Settings {
    pub private_document: String,
    business_document: String,
    vat_code: String,
    vat_percent: f64,
    #[serde(skip_serializing)]
    pub epson: Option<checkout::Printer>,
    #[serde(skip_serializing)]
    pub easyfatt_open: Option<bool>,
    #[serde(skip_serializing)]
    pub revision: Option<i64>,
    #[serde(default, skip_serializing)]
    pub restore_confirmed: bool,
}

fn validate_type(kind: &str) -> Result<()> {
    match kind {
        "none" | "B" | "I" => Ok(()),
        _ => Err(Error::Validation("Seleziona un documento valido.".into())),
    }
}

impl Settings {
    pub(crate) async fn read(db: &mut SqliteConnection) -> Result<Self> {
        let row = sqlx::query("SELECT * FROM handover_settings WHERE id=1")
            .fetch_one(db)
            .await?;
        Ok(Self {
            private_document: row.try_get("private_document")?,
            business_document: row.try_get("business_document")?,
            vat_code: row.try_get("vat_code")?,
            vat_percent: row.try_get("vat_percent")?,
            epson: None,
            easyfatt_open: None,
            revision: None,
            restore_confirmed: false,
        })
    }

    fn enabled(&self) -> bool {
        matches!(self.private_document.as_str(), "I" | "B") || self.business_document != "none"
    }

    fn validate(&self) -> Result<()> {
        if self.private_document != "E" {
            validate_type(&self.private_document)?;
        }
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
    pub(crate) async fn handover_settings(&self, p: &Principal, local: bool) -> Result<Value> {
        let mut db = self.pool.begin().await?;
        let result = checkout::preferences(&mut db, p, local).await?;
        db.commit().await?;
        Ok(result)
    }

    pub(crate) async fn save_handover_settings(
        &self,
        p: &Principal,
        mut settings: Settings,
        local: bool,
    ) -> Result<Value> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        settings.vat_code = settings.vat_code.trim().to_owned();
        settings.validate()?;
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        checkout::configure(&mut tx, &settings, local).await?;
        sqlx::query(
            "UPDATE handover_settings SET private_document=?,business_document=?,
             vat_code=?,vat_percent=? WHERE id=1",
        )
        .bind(if settings.private_document == "E" {
            "none"
        } else {
            &settings.private_document
        })
        .bind(&settings.business_document)
        .bind(&settings.vat_code)
        .bind(settings.vat_percent)
        .execute(&mut *tx)
        .await?;
        self.audit(&mut tx, &p.id, "update", "handover_settings", "1")
            .await?;
        let result = checkout::preferences(&mut tx, p, local).await?;
        tx.commit().await?;
        Ok(result)
    }

    pub(crate) async fn handover(
        &self,
        p: &Principal,
        id: &str,
        input: HandoverInput,
    ) -> Result<Value> {
        let kind = input.document_type.as_str();
        validate_type(kind)?;
        if !input.payment.is_empty() || input.line_kinds.is_some() || input.parts_cents.is_some() {
            return Err(Error::Validation(
                "Pagamento non valido per il documento selezionato.".into(),
            ));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        checkout::ensure_editable(&mut tx, id).await?;
        checkout::check_revision(&mut tx, input.revision).await?;
        let stamp = local_now();
        // Take the writer lock before reading any amounts or settings. If any
        // check fails, the transaction also restores the pending pickup notice.
        let row = sqlx::query(
            "UPDATE repairs SET state_id=700,updated_at=?
             WHERE id=? AND state_id=600 AND updated_at=?
             RETURNING id,number,year,customer_id,customer_name,total_amount,advance_amount",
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
        WorkUpdate::default()
            .record(&mut tx, p, id, Some(600))
            .await?;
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
        .fetch_one(&mut *db)
        .await?;
        add_customer(&mut xml, &customer, &s(row, "customer_name"))?;
    }
    tag(&mut xml, "PricesIncludeVat", "true");
    tag(&mut xml, "Total", &amount);
    tag(&mut xml, "DocReference", &reference);
    let items = checkout::lines(db, row.try_get("id")?, cents as i64, &reference).await?;
    xml.push_str("<Rows>");
    for item in items {
        xml.push_str("<Row>");
        tag(&mut xml, "Description", &item.name);
        tag(&mut xml, "Qty", "1");
        tag(&mut xml, "Price", &money(item.amount_cents));
        xml.push_str(&format!(
            "<VatCode Perc=\"{:.2}\">{}</VatCode>",
            settings.vat_percent,
            escape(&settings.vat_code)
        ));
        tag(&mut xml, "Stock", "false");
        xml.push_str("</Row>");
    }
    xml.push_str("</Rows></Document></Documents></EasyfattDocuments>\n");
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
