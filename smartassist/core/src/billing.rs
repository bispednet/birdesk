//! Billing is an explicit, audited administrator action. Remote elapsed time is never
//! automatically turned into an invoice. Danea XML follows the official XSD in schema/.
use crate::{
    migration::{csv_safe, hex},
    repairs::s,
    *,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DaneaExportRequest {
    pub session_ids: Vec<String>,
    pub document_date: String,
    pub vat_code: String,
    pub vat_percent: f64,
    #[serde(default)]
    pub prices_include_vat: bool,
    #[serde(default)]
    pub include_billing_notes: bool,
    #[serde(default = "default_document_type")]
    pub document_type: String,
}
fn default_document_type() -> String {
    "G".into()
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DaneaExport {
    pub id: String,
    pub created_at: String,
    pub format: String,
    pub document_count: usize,
    pub session_count: usize,
    pub download_url: String,
    pub xml: String,
}
impl SmartAssist {
    pub async fn update_billing(
        &self,
        p: &Principal,
        id: &str,
        minutes: i64,
        rate_cents: i64,
        note: &str,
    ) -> Result<RemoteSession> {
        if !(0..=43200).contains(&minutes)
            || !(0..=100_000_000).contains(&rate_cents)
            || note.len() > 16384
        {
            return Err(Error::Validation(
                "Valori di consuntivazione non validi".into(),
            ));
        }
        let _guard = self.writes.lock().await;
        let old = self.get_session(p, id).await?;
        if old.state != "closed" {
            return Err(Error::Conflict(
                "Chiudere la sessione prima della consuntivazione".into(),
            ));
        }
        if old.billing_status == "confirmed" {
            return Err(Error::Conflict(
                "Consuntivo confermato e non modificabile".into(),
            ));
        }
        if minutes > (old.actual_seconds + 59) / 60 && note.trim().is_empty() {
            return Err(Error::Validation(
                "Indicare il motivo dell'arrotondamento o del tempo aggiuntivo".into(),
            ));
        }
        let mut tx = self.pool.begin().await?;
        if sqlx::query("UPDATE remote_sessions SET billable_minutes=?,hourly_rate_cents=?,billing_note=?,billing_status='draft',revision=revision+1 WHERE id=? AND state='closed' AND billing_status<>'confirmed'").bind(minutes).bind(rate_cents).bind(note).bind(id).execute(&mut *tx).await?.rows_affected()!=1 {
            return Err(Error::Conflict("Consuntivo confermato e non modificabile".into()));
        }
        self.audit(&mut tx, &p.id, "billing_draft", "remote_session", id)
            .await?;
        tx.commit().await?;
        self.get_session(p, id).await
    }
    pub async fn confirm_billing(&self, p: &Principal, id: &str) -> Result<RemoteSession> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        let _guard = self.writes.lock().await;
        let old = self.get_session(p, id).await?;
        if old.billing_status == "confirmed" {
            return Ok(old);
        }
        if old.billing_status != "draft"
            || old.state != "closed"
            || old.verification != "native"
            || old.actual_seconds <= 0
        {
            return Err(Error::Conflict(
                "Conferma disponibile solo per sessioni native verificate, chiuse e consuntivate"
                    .into(),
            ));
        }
        if old.customer_id.is_none() {
            return Err(Error::Conflict(
                "Associare un'anagrafica prima della conferma".into(),
            ));
        }
        let mut tx = self.pool.begin().await?;
        sqlx::query("UPDATE remote_sessions SET billing_status='confirmed',billing_confirmed_by=?,billing_confirmed_at=?,revision=revision+1 WHERE id=?").bind(&p.id).bind(now()).bind(id).execute(&mut *tx).await?;
        self.audit(&mut tx, &p.id, "billing_confirm", "remote_session", id)
            .await?;
        tx.commit().await?;
        self.get_session(p, id).await
    }
    pub async fn report_csv(&self, p: &Principal, filter: SessionFilter) -> Result<Vec<u8>> {
        let report = self.report(p, filter).await?;
        let mut csv = csv::WriterBuilder::new()
            .delimiter(b';')
            .from_writer(Vec::new());
        csv.write_record([
            "Sessione",
            "ID_Cliente",
            "Cliente",
            "Tecnico_ID",
            "Tecnico",
            "Dispositivo",
            "Inizio_UTC",
            "Fine_UTC",
            "Secondi_Verificati",
            "Minuti_Fatturabili",
            "Tariffa_Oraria_EUR",
            "Imponibile_EUR",
            "Stato",
            "Export_ID",
            "Note_Consuntivo",
        ])?;
        for s in report
            .entries
            .into_iter()
            .filter(|s| s.billing_status == "confirmed")
        {
            let cents = (s.billable_minutes * s.hourly_rate_cents + 30) / 60;
            csv.write_record(
                [
                    s.id,
                    s.customer_id.unwrap_or_default(),
                    s.customer_name.unwrap_or_default(),
                    s.technician_id,
                    s.technician_name,
                    s.device_id,
                    s.started_at.unwrap_or_default(),
                    s.ended_at.unwrap_or_default(),
                    s.actual_seconds.to_string(),
                    s.billable_minutes.to_string(),
                    money(s.hourly_rate_cents),
                    money(cents),
                    s.billing_status,
                    s.export_id.unwrap_or_default(),
                    s.billing_note,
                ]
                .map(csv_safe),
            )?;
        }
        let mut bytes = vec![0xef, 0xbb, 0xbf];
        bytes.extend(csv.into_inner().map_err(|e| Error::Io(e.into_error()))?);
        Ok(bytes)
    }
    pub async fn set_danea_customer_code(
        &self,
        p: &Principal,
        customer_id: &str,
        code: &str,
    ) -> Result<()> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        if code.trim().is_empty() || code.len() > 128 {
            return Err(Error::Validation("Codice Danea non valido".into()));
        }
        self.get_customer(customer_id).await?;
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        sqlx::query("INSERT INTO customer_external_ids(customer_id,system,external_id) VALUES(?,'DaneaEasyfatt',?) ON CONFLICT(customer_id,system) DO UPDATE SET external_id=excluded.external_id").bind(customer_id).bind(code.trim()).execute(&mut *tx).await?;
        self.audit(&mut tx, &p.id, "link_danea", "customer", customer_id)
            .await?;
        tx.commit().await?;
        Ok(())
    }
    /// Creates one document per customer and an immutable ledger. Identical requests return
    /// the same export; a session cannot be included in a second export accidentally.
    pub async fn export_danea(
        &self,
        p: &Principal,
        mut request: DaneaExportRequest,
    ) -> Result<DaneaExport> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        if request.session_ids.is_empty() || request.session_ids.len() > 2000 {
            return Err(Error::Validation("Selezionare da 1 a 2000 sessioni".into()));
        }
        chrono::NaiveDate::parse_from_str(&request.document_date, "%Y-%m-%d")
            .map_err(|_| Error::Validation("Data documento non valida".into()))?;
        if !["G", "L", "I"].contains(&request.document_type.as_str())
            || request.vat_code.trim().is_empty()
            || request.vat_code.len() > 32
            || !request.vat_percent.is_finite()
            || request.vat_percent < 0.0
            || request.vat_percent > 100.0
        {
            return Err(Error::Validation(
                "Tipo documento o codice/aliquota IVA non validi".into(),
            ));
        }
        request.session_ids.sort();
        request.session_ids.dedup();
        let hash = hex(&Sha256::digest(serde_json::to_vec(&request)?));
        let _guard = self.writes.lock().await;
        if let Some(row) =
            sqlx::query("SELECT id,created_at,content FROM billing_exports WHERE request_hash=?")
                .bind(&hash)
                .fetch_optional(&self.pool)
                .await?
        {
            return Ok(DaneaExport {
                id: s(&row, "id"),
                created_at: s(&row, "created_at"),
                format: "easyfatt-xml".into(),
                document_count: s(&row, "content").matches("<Document>").count(),
                session_count: request.session_ids.len(),
                download_url: format!("/birdesk/v2/billing/exports/{}/xml", s(&row, "id")),
                xml: s(&row, "content"),
            });
        }
        let mut grouped: BTreeMap<String, Vec<RemoteSession>> = BTreeMap::new();
        for id in &request.session_ids {
            let session = self.get_session(p, id).await?;
            if session.billing_status != "confirmed"
                || session.state != "closed"
                || session.customer_id.is_none()
            {
                return Err(Error::Conflict(
                    "Selezione contenente sessioni non confermate o senza anagrafica".into(),
                ));
            }
            if session.export_id.is_some() {
                return Err(Error::Conflict(
                    "Una sessione è già inclusa in un export: riscaricare il documento esistente"
                        .into(),
                ));
            }
            grouped
                .entry(session.customer_id.clone().unwrap())
                .or_default()
                .push(session);
        }
        let id = uuid::Uuid::new_v4().to_string();
        let created_at = now();
        let shop = self.shop_config().await?;
        let mut xml=String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<EasyfattDocuments AppVersion=\"2\" Creator=\"birdesk bisped remote desktop\" CreatorUrl=\"https://bisped.net\"><Company>");
        tag(&mut xml, "Name", &shop.name);
        tag(&mut xml, "Address", &shop.address);
        tag(&mut xml, "VatCode", &shop.vat);
        tag(&mut xml, "Tel", &shop.phone);
        tag(&mut xml, "Email", &shop.email);
        xml.push_str("</Company><Documents>");
        for (customer_id, sessions) in &grouped {
            let c = self.get_customer(customer_id).await?;
            xml.push_str("<Document>");
            tag(&mut xml, "DocumentType", &request.document_type);
            tag(&mut xml, "Date", &request.document_date);
            // Internal SmartAssist IDs and merged DAN-primary-keys are not Easyfatt CustomerCode.
            let code:Option<String>=sqlx::query_scalar("SELECT external_id FROM customer_external_ids WHERE customer_id=? AND system='DaneaEasyfatt'").bind(customer_id).fetch_optional(&self.pool).await?;
            if let Some(code) = code {
                tag(&mut xml, "CustomerCode", &code);
            }
            tag(&mut xml, "CustomerName", &c.name);
            tag(&mut xml, "CustomerAddress", &c.address);
            tag(&mut xml, "CustomerCity", &c.city);
            tag(&mut xml, "CustomerCountry", "Italia");
            tag(&mut xml, "CustomerFiscalCode", &c.fiscal_code);
            tag(&mut xml, "CustomerVatCode", &c.vat_no);
            tag(&mut xml, "CustomerCellPhone", &c.mobile);
            tag(&mut xml, "CustomerTel", &c.phone);
            tag(&mut xml, "CustomerEmail", &c.email);
            tag(
                &mut xml,
                "PricesIncludeVat",
                if request.prices_include_vat {
                    "true"
                } else {
                    "false"
                },
            );
            let net: i64 = sessions
                .iter()
                .map(|s| (s.billable_minutes * s.hourly_rate_cents + 30) / 60)
                .sum();
            let total = if request.prices_include_vat {
                net
            } else {
                ((net as f64) * (1.0 + request.vat_percent / 100.0)).round() as i64
            };
            tag(&mut xml, "Total", &money(total));
            tag(&mut xml, "DocReference", &format!("birdesk {id}"));
            tag(&mut xml,"InternalComment",&format!("Export birdesk {id}. Verificare anagrafica, codice IVA e importi prima dell'emissione. Numerazione assegnata da Easyfatt."));
            xml.push_str("<Rows>");
            for s in sessions {
                xml.push_str("<Row>");
                let mut description = format!(
                    "Assistenza remota {} — {} min — sessione {}",
                    s.started_at.as_deref().unwrap_or(&s.requested_at),
                    s.billable_minutes,
                    s.id
                );
                if request.include_billing_notes && !s.billing_note.is_empty() {
                    description.push_str(" — ");
                    description.push_str(&s.billing_note);
                }
                tag(&mut xml, "Description", &description);
                // One service line per session avoids recurring decimal hour rounding differences.
                tag(&mut xml, "Qty", "1");
                tag(&mut xml, "Um", "serv");
                tag(
                    &mut xml,
                    "Price",
                    &money((s.billable_minutes * s.hourly_rate_cents + 30) / 60),
                );
                xml.push_str(&format!(
                    "<VatCode Perc=\"{:.2}\">{}</VatCode>",
                    request.vat_percent,
                    escape(&request.vat_code)
                ));
                tag(&mut xml, "Stock", "false");
                tag(
                    &mut xml,
                    "Notes",
                    &format!(
                        "Dispositivo {}; tecnico {}; verificati {} s; tariffa €/h {}",
                        s.device_id,
                        s.technician_name,
                        s.actual_seconds,
                        money(s.hourly_rate_cents)
                    ),
                );
                xml.push_str("</Row>");
            }
            xml.push_str("</Rows></Document>");
        }
        xml.push_str("</Documents></EasyfattDocuments>\n");
        let mut tx = self.pool.begin().await?;
        sqlx::query("INSERT INTO billing_exports(id,created_at,actor_id,format,document_date,request_hash,content) VALUES(?,?,?,'easyfatt-xml',?,?,?)").bind(&id).bind(&created_at).bind(&p.id).bind(&request.document_date).bind(&hash).bind(&xml).execute(&mut *tx).await?;
        for sid in &request.session_ids {
            sqlx::query("INSERT INTO billing_export_sessions(session_id,export_id) VALUES(?,?)")
                .bind(sid)
                .bind(&id)
                .execute(&mut *tx)
                .await?;
        }
        self.audit(&mut tx, &p.id, "create", "billing_export", &id)
            .await?;
        tx.commit().await?;
        Ok(DaneaExport {
            id: id.clone(),
            created_at,
            format: "easyfatt-xml".into(),
            document_count: grouped.len(),
            session_count: request.session_ids.len(),
            download_url: format!("/birdesk/v2/billing/exports/{id}/xml"),
            xml,
        })
    }
    pub async fn get_danea_export(&self, p: &Principal, id: &str) -> Result<String> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        sqlx::query_scalar("SELECT content FROM billing_exports WHERE id=?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(Error::NotFound)
    }
}
pub(crate) fn money(cents: i64) -> String {
    format!("{}.{:02}", cents / 100, cents.abs() % 100)
}
pub(crate) fn escape(input: &str) -> String {
    input
        .chars()
        .filter(|c| {
            matches!(c, '\t' | '\n' | '\r')
                || (*c as u32 >= 0x20 && *c != '\u{fffe}' && *c != '\u{ffff}')
        })
        .map(|c| match c {
            '&' => "&amp;".into(),
            '<' => "&lt;".into(),
            '>' => "&gt;".into(),
            '\"' => "&quot;".into(),
            '\'' => "&apos;".into(),
            _ => c.to_string(),
        })
        .collect()
}
pub(crate) fn tag(xml: &mut String, name: &str, value: &str) {
    xml.push('<');
    xml.push_str(name);
    xml.push('>');
    xml.push_str(&escape(value));
    xml.push_str("</");
    xml.push_str(name);
    xml.push('>');
}
