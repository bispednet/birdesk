//! Local counter only. Never hold a SQLite transaction while the RT is busy.
//! A committed pending row outlives disconnects, cancellations and process restarts.
use crate::{
    epson::{self, Failure, Receipt},
    handover::{HandoverInput, Settings},
    local_now,
    repairs::record_closure,
    workshop::{self, WorkUpdate},
    Error, Principal, Result, SmartAssist, WorkItem, WorkKind,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};

pub(crate) mod departments;

#[cfg(test)]
#[path = "checkout_tests.rs"]
mod tests;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Printer {
    enabled: bool,
    host: String,
    serial: String,
    pub(crate) operator: u8,
    pub(crate) department: u8,
    #[serde(default)]
    pub(crate) parts_department: u8,
    #[serde(default = "enforce_kind_by_default")]
    pub(crate) enforce_department_kind: bool,
    #[serde(default)]
    pub(crate) cash_index: Option<u8>,
    #[serde(default)]
    pub(crate) card_index: u8,
}

// Omission by older clients must never opt a till out of type checking.
fn enforce_kind_by_default() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Check {
    pub host: String,
    pub department_start: Option<u8>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Resolution {
    attempt_id: String,
    issued: bool,
    number: String,
    z_number: String,
    date: String,
    note: String,
}

struct Config {
    printer: Printer,
    revision: i64,
    restore_review: bool,
    easyfatt_open: bool,
}

impl Config {
    async fn read(db: &mut SqliteConnection) -> Result<Self> {
        let row = sqlx::query("SELECT * FROM checkout_settings WHERE id=1")
            .fetch_one(db)
            .await?;
        Ok(Self {
            printer: Printer {
                enabled: row.try_get("enabled")?,
                host: row.try_get("host")?,
                serial: row.try_get("serial")?,
                operator: row.try_get("operator")?,
                department: row.try_get("department")?,
                parts_department: row.try_get("parts_department")?,
                enforce_department_kind: row.try_get("enforce_department_kind")?,
                cash_index: row.try_get("cash_index")?,
                card_index: row.try_get("card_index")?,
            },
            revision: row.try_get("revision")?,
            restore_review: row.try_get("restore_review")?,
            easyfatt_open: row.try_get("easyfatt_open")?,
        })
    }
}

impl Printer {
    fn validate(&self) -> Result<()> {
        if self.enabled || !self.host.is_empty() {
            epson::validate_ip(&self.host).map_err(Error::Validation)?;
        }
        if self.enabled
            && (self.department == self.parts_department
                || self.parts_department == 0
                || self.department == 0
                || self.operator == 0
                || self.cash_index.is_none()
                || self.card_index == 0)
        {
            return Err(Error::Validation("Configura operatore, reparti distinti per assistenza e ricambi e tasti di pagamento Epson.".into()));
        }
        if self.operator > 12
            || self.department > 99
            || self.parts_department > 99
            || self.cash_index.is_some_and(|index| index > 5)
            || self.card_index > 10
            || !(self.serial.is_empty()
                || (self.serial.len() == 11
                    && self
                        .serial
                        .bytes()
                        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())))
        {
            return Err(Error::Validation(
                "Verifica operatore, reparto e matricola della Epson.".into(),
            ));
        }
        Ok(())
    }
}

pub(crate) async fn preferences(
    db: &mut SqliteConnection,
    p: &Principal,
    local: bool,
) -> Result<Value> {
    let settings = Settings::read(db).await?;
    let mut result = serde_json::to_value(settings)?;
    if !local {
        return Ok(result);
    }
    let mut conf = Config::read(db).await?;
    if conf.printer.enabled {
        result["private_document"] = json!("E");
    }
    if !p.is_admin {
        conf.printer.host.clear();
        conf.printer.serial.clear();
    }
    result["epson"] = json!(conf.printer);
    result["revision"] = json!(conf.revision);
    result["easyfatt_open"] = json!(conf.easyfatt_open);
    result["restore_review"] = json!(conf.restore_review);
    let pending = sqlx::query(
        "SELECT a.attempt_id,r.id,r.number,r.year,a.total_cents,a.payment,a.at
        FROM checkout_attempts a JOIN repairs r ON r.id=a.repair_id WHERE a.status='pending'",
    )
    .fetch_optional(db)
    .await?;
    result["pending"] = if let Some(row) = pending {
        json!({
            "attempt_id":row.try_get::<&str,_>("attempt_id")?,
            "id":row.try_get::<&str,_>("id")?,
            "number":row.try_get::<i64,_>("number")?,
            "year":row.try_get::<i64,_>("year")?,
            "total_cents":row.try_get::<i64,_>("total_cents")?,
            "payment":row.try_get::<&str,_>("payment")?,
            "at":row.try_get::<&str,_>("at")?
        })
    } else {
        Value::Null
    };
    Ok(result)
}

fn changed() -> Error {
    Error::Conflict("Impostazioni di cassa aggiornate. Ricarica la pagina.".into())
}
fn uncertain() -> Error {
    Error::Conflict(
        "Esito da verificare nel giornale Epson. Non ripetere l’emissione. Apri Opzioni → Cassa."
            .into(),
    )
}
fn busy() -> Error {
    Error::Conflict("Cassa occupata. Attendi il termine dell’operazione.".into())
}

pub(crate) async fn check_revision(db: &mut SqliteConnection, expected: Option<i64>) -> Result<()> {
    let conf = Config::read(db).await?;
    if (expected.is_some() || conf.printer.enabled) && expected != Some(conf.revision) {
        return Err(changed());
    }
    Ok(())
}

pub(crate) async fn configure(
    db: &mut SqliteConnection,
    settings: &Settings,
    local: bool,
) -> Result<()> {
    let conf = Config::read(db).await?;
    let use_rt = settings.private_document == "E";
    let extended = settings.epson.is_some()
        || use_rt
        || settings.easyfatt_open.is_some()
        || settings.restore_confirmed
        || settings.revision.is_some();
    if extended && !local {
        return Err(Error::Forbidden);
    }
    if (extended || conf.printer.enabled) && settings.revision != Some(conf.revision) {
        return Err(changed());
    }
    let printer = settings.epson.as_ref().unwrap_or(&conf.printer);
    printer.validate()?;
    if printer.enabled != use_rt {
        return Err(Error::Validation(
            "Seleziona Epson per i privati per attivare la stampante.".into(),
        ));
    }
    if use_rt && conf.restore_review && !settings.restore_confirmed {
        return Err(Error::Validation("Archivio ripristinato. Confronta le riconsegne con il giornale Epson prima di riattivare la stampa.".into()));
    }
    no_pending(db).await?;
    sqlx::query(
        "UPDATE checkout_settings SET revision=revision+1,enabled=?,host=?,serial=?,operator=?,
        department=?,parts_department=?,enforce_department_kind=?,cash_index=?,card_index=?,
        easyfatt_open=?,restore_review=? WHERE id=1",
    )
    .bind(use_rt)
    .bind(&printer.host)
    .bind(&printer.serial)
    .bind(printer.operator)
    .bind(printer.department)
    .bind(printer.parts_department)
    .bind(printer.enforce_department_kind)
    .bind(printer.cash_index)
    .bind(printer.card_index)
    .bind(settings.easyfatt_open.unwrap_or(conf.easyfatt_open))
    .bind(conf.restore_review && !use_rt)
    .execute(db)
    .await?;
    Ok(())
}

async fn no_pending(db: &mut SqliteConnection) -> Result<()> {
    if departments::pending(db).await?.is_some() {
        return Err(departments::unverified());
    }
    no_pending_sale(db).await
}

async fn no_pending_sale(db: &mut SqliteConnection) -> Result<()> {
    if sqlx::query_scalar::<_, bool>(
        "SELECT EXISTS(SELECT 1 FROM checkout_attempts WHERE status='pending')",
    )
    .fetch_one(db)
    .await?
    {
        return Err(uncertain());
    }
    Ok(())
}

pub(crate) async fn ensure_editable(db: &mut SqliteConnection, id: &str) -> Result<()> {
    let state: Option<String> = sqlx::query_scalar(
        "SELECT status FROM checkout_attempts
        WHERE repair_id=? AND status IN ('pending','issued') LIMIT 1",
    )
    .bind(id)
    .fetch_optional(db)
    .await?;
    match state.as_deref() {
        Some("pending") => Err(uncertain()),
        Some(_) => Err(Error::Conflict(
            "Documento Epson già emesso. Per rettifiche rivolgiti alla cassa.".into(),
        )),
        None => Ok(()),
    }
}

/// Only explicitly priced descriptions go to the counter, never technical notes,
/// personal details, serial numbers, passwords or repair history.
pub(crate) async fn lines(
    db: &mut SqliteConnection,
    id: &str,
    total: i64,
    reference: &str,
) -> Result<Vec<WorkItem>> {
    let items = workshop::summary(db, id).await?.work_items;
    if items.is_empty() {
        return Ok(vec![WorkItem {
            name: format!("Assistenza - {reference}"),
            amount_cents: total,
            kind: None,
        }]);
    }
    paid_lines(items, total)
}

fn paid_lines(mut items: Vec<WorkItem>, total: i64) -> Result<Vec<WorkItem>> {
    if items.len() > 40
        || items.iter().any(|line| {
            !(0..=total).contains(&line.amount_cents)
                || line.name.trim().is_empty()
                || line.name.chars().count() > 128
                || line.name.chars().any(char::is_control)
        })
        || items.iter().map(|line| line.amount_cents).sum::<i64>() != total
    {
        return Err(Error::Validation(
            "Verifica le voci di lavoro e il totale della scheda.".into(),
        ));
    }
    items.retain(|item| item.amount_cents != 0);
    Ok(items)
}

// Prices always come from the locked ticket. The till supplies only a
// classification for each positive line, or a split for a manual total.
fn fiscal_lines(
    items: Vec<WorkItem>,
    total: i64,
    reference: &str,
    input: &HandoverInput,
) -> Result<Vec<WorkItem>> {
    let invalid = || {
        Error::Validation("Ripartisci il totale tra assistenza e ricambi prima di emettere.".into())
    };
    if items.is_empty() {
        let parts = input
            .parts_cents
            .filter(|v| (0..=total).contains(v))
            .filter(|_| input.line_kinds.is_none())
            .ok_or_else(invalid)?;
        return Ok([
            (WorkKind::Service, "Assistenza", total - parts),
            (WorkKind::Part, "Ricambi", parts),
        ]
        .into_iter()
        .filter(|(_, _, c)| *c > 0)
        .map(|(kind, label, amount_cents)| WorkItem {
            name: format!("{label} - {reference}"),
            amount_cents,
            kind: Some(kind),
        })
        .collect());
    }
    let mut lines = paid_lines(items, total)?;
    let kinds = input
        .line_kinds
        .as_ref()
        .filter(|v| v.len() == lines.len() && input.parts_cents.is_none())
        .ok_or_else(invalid)?;
    for (line, kind) in lines.iter_mut().zip(kinds) {
        line.kind = Some(*kind);
    }
    Ok(lines)
}

struct Order {
    attempt_id: String,
    printer: Printer,
    payment: String,
    items: Vec<WorkItem>,
    total: i64,
}

impl SmartAssist {
    pub(crate) async fn epson_check(&self, input: Check) -> Result<epson::Configuration> {
        let _counter = self.cashier.try_lock().map_err(|_| busy())?;
        epson::check(&input.host, input.department_start.unwrap_or(1))
            .await
            .map_err(Error::Validation)
    }

    async fn reserve(&self, p: &Principal, id: &str, input: HandoverInput) -> Result<Order> {
        if !matches!(input.payment.as_str(), "cash" | "card") {
            return Err(Error::Validation(
                "Seleziona contanti o carta già incassata.".into(),
            ));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let conf = Config::read(&mut tx).await?;
        if !conf.printer.enabled || conf.restore_review || input.revision != Some(conf.revision) {
            return Err(changed());
        }
        conf.printer.validate()?;
        no_pending(&mut tx).await?;
        ensure_editable(&mut tx, id).await?;
        let row=sqlx::query("SELECT r.number,r.year,r.total_amount,r.advance_amount,r.customer_type,c.customer_type AS linked_type,
            EXISTS(SELECT 1 FROM repair_handover_documents d WHERE d.repair_id=r.id) AS draft
            FROM repairs r LEFT JOIN customers c ON c.id=r.customer_id
            WHERE r.id=? AND r.state_id=600 AND r.updated_at=?")
            .bind(id).bind(&input.updated_at).fetch_optional(&mut *tx).await?
            .ok_or_else(|| Error::Conflict("Scheda già riconsegnata o modificata. Aggiorna l’elenco.".into()))?;
        if row.try_get::<bool, _>("draft")? {
            return Err(Error::Conflict(
                "Documento Easyfatt già preparato per questa scheda.".into(),
            ));
        }
        if row.try_get::<&str, _>("customer_type")? != "Privato"
            || row
                .try_get::<Option<&str>, _>("linked_type")?
                .is_some_and(|kind| kind != "Privato")
        {
            return Err(Error::Validation(
                "La Epson è abilitata solo per clienti privati. Verifica anche l’anagrafica."
                    .into(),
            ));
        }
        let raw = row
            .try_get::<Option<f64>, _>("total_amount")?
            .unwrap_or_default()
            * 100.;
        let total = raw.round() as i64;
        if !(1..=999_999_999).contains(&total)
            || !raw.is_finite()
            || (raw - total as f64).abs() > 0.0001
            || row
                .try_get::<Option<f64>, _>("advance_amount")?
                .unwrap_or_default()
                != 0.
        {
            return Err(Error::Validation(
                "Acconto o importo non gestibile con la Epson. Verifica in cassa.".into(),
            ));
        }
        if input.total_cents != Some(total) {
            return Err(Error::Conflict(
                "Importo cambiato. Riapri la riconsegna e controlla il totale.".into(),
            ));
        }
        let reference = format!(
            "Scheda {}/{}",
            row.try_get::<i64, _>("number")?,
            row.try_get::<i64, _>("year")?
        );
        let work = workshop::summary(&mut tx, id).await?;
        let items = fiscal_lines(work.work_items.clone(), total, &reference, &input)?;
        // The printer gets only charged lines. Preserve free work in the ticket
        // in its original position, including after a delayed confirmation.
        let mut recorded = work.work_items;
        if recorded.is_empty() {
            recorded = items.clone();
        } else {
            for (original, charged) in recorded
                .iter_mut()
                .filter(|i| i.amount_cents > 0)
                .zip(&items)
            {
                original.kind = charged.kind;
            }
        }
        let rt = &conf.printer;
        // The snapshot also survives a later change of register settings.
        let allocation = json!({
            "items":recorded, "department":rt.department, "parts_department":rt.parts_department,
            "enforce_department_kind":rt.enforce_department_kind,
            "operator":rt.operator, "index":if input.payment=="cash" {rt.cash_index} else {Some(rt.card_index)}
        });
        let attempt_id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO checkout_attempts(attempt_id,repair_id,at,actor_id,payment,total_cents,serial,allocation,status)
            VALUES(?,?,?,?,?,?,?,?,'pending')")
            .bind(&attempt_id).bind(id).bind(local_now()).bind(&p.id).bind(&input.payment).bind(total)
            .bind(&conf.printer.serial).bind(allocation.to_string()).execute(&mut *tx).await?;
        self.audit(&mut tx, &p.id, "epson_pending", "checkout", &attempt_id)
            .await?;
        tx.commit().await?;
        Ok(Order {
            attempt_id,
            printer: conf.printer,
            payment: input.payment,
            items,
            total,
        })
    }

    pub(crate) async fn epson_sale(
        &self,
        p: &Principal,
        id: &str,
        input: HandoverInput,
    ) -> Result<Value> {
        self.sell_with(p, id, input, |order| async move {
            let rt = &order.printer;
            epson::issue(
                &rt.host,
                rt,
                &order.payment,
                &order.items,
                order.total,
                &rt.serial,
            )
            .await
        })
        .await
    }

    async fn sell_with<F, Fut>(
        &self,
        p: &Principal,
        id: &str,
        input: HandoverInput,
        send: F,
    ) -> Result<Value>
    where
        F: FnOnce(Order) -> Fut,
        Fut: std::future::Future<Output = std::result::Result<Receipt, Failure>>,
    {
        let _counter = self.cashier.try_lock().map_err(|_| busy())?;
        let order = self.reserve(p, id, input).await?;
        let attempt = order.attempt_id.clone();
        match send(order).await {
            Err(Failure::BeforeSend(message)) => {
                self.complete(p, &attempt, None, None)
                    .await
                    .map_err(|_| uncertain())?;
                Err(Error::Validation(message))
            }
            Err(Failure::Unknown(message)) => {
                Err(Error::Conflict(format!("{message} {}", uncertain())))
            }
            Ok(receipt) => {
                self.complete(p, &attempt, Some(&receipt), None)
                    .await
                    .map_err(|_| uncertain())?;
                Ok(json!({"document_type":"E","receipt":receipt}))
            }
        }
    }

    pub(crate) async fn resolve_epson(&self, p: &Principal, r: Resolution) -> Result<()> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        let _counter = self.cashier.try_lock().map_err(|_| busy())?;
        let note = r.note.trim();
        if note.is_empty() || note.chars().count() > 200 || note.chars().any(char::is_control) {
            return Err(Error::Validation(
                "Indica la verifica eseguita, massimo 200 caratteri.".into(),
            ));
        }
        let receipt = if r.issued {
            let digits = |s: &str| {
                (1..=8).contains(&s.len())
                    && s.bytes().all(|b| b.is_ascii_digit())
                    && !s.trim_matches('0').is_empty()
            };
            if !digits(&r.number)
                || !digits(&r.z_number)
                || r.date.len() != 10
                || chrono::NaiveDate::parse_from_str(&r.date, "%Y-%m-%d").is_err()
                || r.date.as_str() > &local_now()[..10]
            {
                return Err(Error::Validation(
                    "Verifica data, numero documento e numero Z.".into(),
                ));
            }
            let (total_cents, serial): (i64, String) = sqlx::query_as(
                "SELECT total_cents,serial FROM checkout_attempts
                WHERE attempt_id=? AND status='pending'",
            )
            .bind(&r.attempt_id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or_else(|| Error::Conflict("Verifica già conclusa.".into()))?;
            Some(Receipt {
                number: r.number,
                z_number: r.z_number,
                date: r.date,
                time: String::new(),
                total_cents,
                serial,
            })
        } else {
            if !r.number.is_empty() || !r.z_number.is_empty() || !r.date.is_empty() {
                return Err(Error::Validation(
                    "Verifica l’esito prima di annullare la richiesta.".into(),
                ));
            }
            None
        };
        self.complete(p, &r.attempt_id, receipt.as_ref(), Some(note))
            .await
    }

    async fn complete(
        &self,
        p: &Principal,
        attempt: &str,
        receipt: Option<&Receipt>,
        note: Option<&str>,
    ) -> Result<()> {
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let (id, amount, serial, allocation): (String, i64, String, Option<String>) = sqlx::query_as(
            "SELECT repair_id,total_cents,serial,json_extract(allocation,'$.items') FROM checkout_attempts
             WHERE attempt_id=? AND status='pending'",
        )
        .bind(attempt)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| Error::Conflict("Operazione già conclusa. Aggiorna l’elenco.".into()))?;
        let stamp = local_now();
        let action = if let Some(doc) = receipt {
            if amount != doc.total_cents || (!serial.is_empty() && serial != doc.serial) {
                return Err(uncertain());
            }
            // An operator may type references without the leading zeroes.
            // A second ticket must never share the same journal entry.
            let duplicate: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM checkout_attempts
                 WHERE status='issued' AND json_extract(receipt,'$.date')=?
                 AND CAST(json_extract(receipt,'$.number') AS INTEGER)=CAST(? AS INTEGER)
                 AND CAST(json_extract(receipt,'$.z_number') AS INTEGER)=CAST(? AS INTEGER)
                 AND (?='' OR json_extract(receipt,'$.serial') IN ('',?)))",
            )
            .bind(&doc.date)
            .bind(&doc.number)
            .bind(&doc.z_number)
            .bind(&doc.serial)
            .bind(&doc.serial)
            .fetch_one(&mut *tx)
            .await?;
            if duplicate {
                return Err(Error::Conflict("Documento già collegato a un’altra scheda. Verifica gli estremi nel giornale Epson.".into()));
            }
            let result = sqlx::query(
                "UPDATE repairs SET state_id=700,updated_at=? WHERE id=? AND state_id=600
                AND abs(total_amount*100-?)<0.0001 AND COALESCE(advance_amount,0)=0",
            )
            .bind(&stamp)
            .bind(&id)
            .bind(amount)
            .execute(&mut *tx)
            .await?;
            if result.rows_affected() != 1 {
                return Err(uncertain());
            }
            record_closure(&mut tx, &id, Some(&stamp)).await?;
            WorkUpdate::from_checkout(allocation.as_deref())?
                .record(&mut tx, p, &id, Some(600))
                .await?;
            self.audit(&mut tx, &p.id, "handover", "repair", &id)
                .await?;
            if note.is_some() {
                "epson_confirmed"
            } else {
                "epson_issued"
            }
        } else if note.is_some() {
            // Invalidate stale browser submissions even when no sale was found.
            sqlx::query("UPDATE repairs SET updated_at=? WHERE id=?")
                .bind(&stamp)
                .bind(&id)
                .execute(&mut *tx)
                .await?;
            "epson_not_issued"
        } else {
            "epson_not_sent"
        };
        let label = receipt.map(|r| format!("Epson {}-{} · {}", r.z_number, r.number, r.date));
        let result=sqlx::query("UPDATE checkout_attempts SET status=?,receipt=?,label=?,resolved_by=?,resolved_at=?,note=?
            WHERE attempt_id=? AND status='pending'")
            .bind(if receipt.is_some() {"issued"} else {"void"})
            .bind(receipt.map(serde_json::to_string).transpose()?).bind(label)
            .bind(&p.id).bind(&stamp).bind(note).bind(attempt).execute(&mut *tx).await?;
        if result.rows_affected() != 1 {
            return Err(uncertain());
        }
        self.audit(&mut tx, &p.id, action, "checkout", attempt)
            .await?;
        tx.commit().await?;
        Ok(())
    }
}
