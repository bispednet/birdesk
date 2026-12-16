//! A change is one confirmed operation on the configured register. Only the
//! device adapter sees the raw protocol. Never keep SQLite locked during I/O.
use super::{busy, changed, no_pending, no_pending_sale, Config, Printer};
use crate::{epson, now, Error, Principal, Result, SmartAssist, WorkKind};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{Row, SqliteConnection};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Read {
    revision: i64,
    department_start: u8,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Change {
    revision: i64,
    department: u8,
    kind: WorkKind,
    fingerprint: String,
    confirmed: bool,
}

const MAPPED: &str = "Reparto già assegnato. Prima modifica l’abbinamento nelle opzioni di cassa.";
pub(super) fn unverified() -> Error {
    Error::Conflict("Modifica del reparto da verificare. Riapri Configura reparti per rileggere la Epson senza ripetere l’invio.".into())
}

pub(super) struct Pending {
    id: String,
    started: i64,
    serial: String,
    department: u8,
    revision: i64,
    original: String,
    proposed: String,
    vat_basis_points: Option<u16>,
}

pub(super) async fn pending(db: &mut SqliteConnection) -> Result<Option<Pending>> {
    sqlx::query(
        "SELECT id,started,serial,department,revision,original,proposed,vat_basis_points
        FROM checkout_department_log WHERE outcome='pending'",
    )
    .fetch_optional(db)
    .await?
    .map(|row| {
        Ok(Pending {
            id: row.try_get("id")?,
            started: row.try_get("started")?,
            serial: row.try_get("serial")?,
            department: row.try_get("department")?,
            revision: row.try_get("revision")?,
            original: row.try_get("original")?,
            proposed: row.try_get("proposed")?,
            vat_basis_points: row.try_get("vat_basis_points")?,
        })
    })
    .transpose()
}

fn operator(p: &Principal) -> Result<()> {
    if !p.is_admin {
        return Err(Error::Forbidden);
    }
    Ok(())
}

async fn register(db: &mut SqliteConnection, revision: i64) -> Result<Printer> {
    let conf = Config::read(db).await?;
    if conf.revision != revision {
        return Err(changed());
    }
    let rt = conf.printer;
    if !rt.enabled || conf.restore_review || rt.serial.is_empty() {
        return Err(Error::Validation(
            "Leggi la cassa e salva la matricola nelle opzioni prima di configurare i reparti."
                .into(),
        ));
    }
    rt.validate()?;
    no_pending_sale(db).await?;
    Ok(rt)
}

fn incompatible(rt: &Printer, department: u8, target: WorkKind) -> bool {
    match target {
        WorkKind::Service => department == rt.parts_department,
        WorkKind::Part => department == rt.department,
    }
}

impl Change {
    fn check(&self, rt: &Printer) -> Result<()> {
        if !self.confirmed
            || !(1..=99).contains(&self.department)
            || self.fingerprint.len() != 64
            || !self.fingerprint.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err(Error::Validation(
                "Rileggi il reparto e conferma la modifica.".into(),
            ));
        }
        if incompatible(rt, self.department, self.kind) {
            return Err(Error::Conflict(MAPPED.into()));
        }
        Ok(())
    }
}

fn describe_page(mut page: Value, rt: &Printer, notice: Option<String>) -> Result<Value> {
    if page["serial"] != rt.serial {
        return Err(changed());
    }
    let entries = page["departments"].as_array_mut().ok_or_else(unverified)?;
    for item in entries {
        let id = item["id"]
            .as_u64()
            .and_then(|n| u8::try_from(n).ok())
            .ok_or_else(unverified)?;
        let current: WorkKind = serde_json::from_value(item["kind"].clone())?;
        let target = if current == WorkKind::Part {
            WorkKind::Service
        } else {
            WorkKind::Part
        };
        if incompatible(rt, id, target) {
            item["issue"] = json!(MAPPED);
            item["fingerprint"] = json!("");
        }
    }
    if let Some(notice) = notice {
        page["read_warning"] =
            json!(format!("{} {}", notice, page["read_warning"].as_str().unwrap_or("")).trim());
    }
    Ok(page)
}

impl SmartAssist {
    pub(crate) async fn epson_departments(&self, p: &Principal, input: Read) -> Result<Value> {
        operator(p)?;
        let _counter = self.cashier.try_lock().map_err(|_| busy())?;
        if !(1..=91).contains(&input.department_start) || input.department_start % 10 != 1 {
            return Err(Error::Validation("Pagina reparti Epson non valida.".into()));
        }
        let (rt, pending) = {
            let mut tx = self.pool.begin().await?;
            let rt = register(&mut tx, input.revision).await?;
            let pending = pending(&mut tx).await?;
            tx.commit().await?;
            (rt, pending)
        };
        // An interrupted operation is only ever reconciled by reading the RT.
        let notice = if let Some(row) = pending {
            if row.serial != rt.serial || row.revision != input.revision {
                return Err(unverified());
            }
            let (actual, rate) =
                epson::inspect_department(&rt.host, rt.operator, &rt.serial, row.department)
                    .await
                    .map_err(|_| unverified())?;
            Some(self.reconcile_department(p, &row, &actual, rate).await?)
        } else {
            None
        };
        let page = epson::departments(&rt.host, rt.operator, &rt.serial, input.department_start)
            .await
            .map_err(Error::Validation)?;
        describe_page(serde_json::to_value(page)?, &rt, notice)
    }

    pub(crate) async fn change_epson_department(
        &self,
        p: &Principal,
        input: Change,
    ) -> Result<Value> {
        operator(p)?;
        let _counter = self.cashier.try_lock().map_err(|_| busy())?;
        let rt = {
            let mut tx = self.pool.begin().await?;
            let rt = register(&mut tx, input.revision).await?;
            input.check(&rt)?;
            no_pending(&mut tx).await?;
            tx.commit().await?;
            rt
        };
        let plan = epson::prepare_department(
            &rt.host,
            rt.operator,
            &rt.serial,
            input.department,
            input.kind,
            &input.fingerprint,
        )
        .await
        .map_err(Error::Validation)?;
        let id = self
            .reserve_department(
                p,
                &input,
                &rt.serial,
                &plan.before,
                &plan.after,
                plan.vat_basis_points,
            )
            .await?;
        let outcome = plan.apply().await;
        self.finish_department(p, &id, input.department, outcome)
            .await?;
        Ok(
            json!({"verified":true,"serial":rt.serial,"department":input.department,"kind":input.kind}),
        )
    }

    async fn reserve_department(
        &self,
        p: &Principal,
        input: &Change,
        serial: &str,
        original: &str,
        proposed: &str,
        rate: Option<u16>,
    ) -> Result<String> {
        operator(p)?;
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let rt = register(&mut tx, input.revision).await?;
        if rt.serial != serial {
            return Err(changed());
        }
        input.check(&rt)?;
        no_pending(&mut tx).await?;
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO checkout_department_log(id,started,actor_id,serial,department,revision,original,proposed,vat_basis_points,outcome)
            VALUES(?,?,?,?,?,?,?,?,?,'pending')")
            .bind(&id).bind(chrono::Utc::now().timestamp()).bind(&p.id).bind(serial)
            .bind(input.department).bind(input.revision).bind(original).bind(proposed).bind(rate)
            .execute(&mut *tx).await?;
        self.audit(
            &mut tx,
            &p.id,
            "epson_department_pending",
            "epson_department",
            &input.department.to_string(),
        )
        .await?;
        tx.commit().await?;
        Ok(id)
    }

    async fn finish_department(
        &self,
        p: &Principal,
        id: &str,
        department: u8,
        result: std::result::Result<(), epson::Failure>,
    ) -> Result<()> {
        let (outcome, error) = match result {
            Ok(()) => ("verified", None),
            Err(epson::Failure::BeforeSend(msg)) => ("not_sent", Some(Error::Validation(msg))),
            Err(epson::Failure::Unknown(_)) => return Err(unverified()),
        };
        self.record_department(p, id, department, outcome)
            .await
            .map_err(|_| unverified())?;
        match error {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    async fn reconcile_department(
        &self,
        p: &Principal,
        row: &Pending,
        actual: &str,
        rate: Option<u16>,
    ) -> Result<String> {
        if rate != row.vat_basis_points {
            return Err(Error::Conflict(
                "L’aliquota del reparto è cambiata. Verifica le impostazioni della cassa.".into(),
            ));
        }
        let (outcome, description) = if actual == row.proposed {
            ("verified", "modifica precedente verificata")
        } else if actual == row.original {
            // Do not assume failure while a previous command may still complete.
            if chrono::Utc::now().timestamp().saturating_sub(row.started) < 30 {
                return Err(Error::Conflict(
                    "Attendi 30 secondi e riapri Configura reparti per controllare l’esito.".into(),
                ));
            }
            ("unchanged", "la configurazione originale è ancora presente")
        } else {
            return Err(Error::Conflict(format!("Reparto {} diverso sia dalla configurazione originale sia da quella richiesta. Verifica la programmazione sulla Epson prima di proseguire.",row.department)));
        };
        self.record_department(p, &row.id, row.department, outcome)
            .await?;
        Ok(format!("Reparto {} · {description}.", row.department))
    }

    async fn record_department(
        &self,
        p: &Principal,
        id: &str,
        department: u8,
        outcome: &str,
    ) -> Result<()> {
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let result=sqlx::query("UPDATE checkout_department_log SET outcome=?,resolved_by=?,resolved_at=? WHERE id=? AND department=? AND outcome='pending'")
            .bind(outcome).bind(&p.id).bind(now()).bind(id).bind(department).execute(&mut *tx).await?;
        if result.rows_affected() != 1 {
            return Err(unverified());
        }
        self.audit(
            &mut tx,
            &p.id,
            &format!("epson_department_{outcome}"),
            "epson_department",
            &department.to_string(),
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

#[cfg(test)]
#[path = "department_tests.rs"]
mod tests;
