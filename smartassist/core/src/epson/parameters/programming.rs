//! FP 000 008 Rev. 8.10 pp. 211–213 and 258, ePOS Rev. U §§5.3.2 and 8.
//! Only the SALES TYPE field can change. No raw PDU comes from the caller.
use super::{department, Department, Printer, Read, WorkKind, INVALID};
use crate::epson::{escape_text, Failure};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::time::Duration;

#[cfg(test)]
mod tests;

const CHANGED: &str = "I dati della cassa sono cambiati. Rileggi i reparti e verifica la modifica.";
const WRONG_PRINTER: &str = "Matricola diversa da quella salvata. Verifica la cassa.";
const CLOSED_ONLY: &str =
    "Giornata aperta. Modifica i reparti dopo la chiusura giornaliera, prima del primo documento.";
const NO_STATUS: &str = "Chiusura giornaliera non verificata. Reparti in sola lettura.";
const UNVERIFIED: &str = "Modifica non verificata. Rileggi il reparto prima di procedere.";

#[derive(Serialize)]
pub(crate) struct DepartmentPage {
    serial: String,
    ready: bool,
    message: String,
    departments: Vec<Entry>,
    next_department: Option<u8>,
    read_warning: String,
}

#[derive(Serialize)]
struct Entry {
    #[serde(flatten)]
    department: Department,
    issue: String,
    fingerprint: String,
}

struct Snapshot {
    data: String,
    entry: Entry,
}

fn validate_data(raw: &str, group: u8, rate: Option<u16>) -> Result<(), &'static str> {
    // department() has already checked the fixed numeric fields, layout and type.
    // 70 characters include sales attributes. 72 also carry the ATECO index.
    // The short legacy record can be read but does not identify those settings.
    let chars: Vec<char> = raw.chars().collect();
    if !matches!(chars.len(), 70 | 72) {
        return Err("Formato reparto precedente. Modifica non disponibile.");
    }
    let pair = |i: usize| (chars[i] as u8 - b'0') * 10 + (chars[i + 1] as u8 - b'0');
    if pair(61) > 10 || pair(63) > 10 || pair(68) > 1 || (chars.len() == 72 && pair(70) > 3) {
        return Err("Parametri del reparto non riconosciuti.");
    }
    if group > 18 {
        return Err("Gruppo IVA storico o non supportato.");
    }
    if (1..=9).contains(&group) && !matches!(rate, Some(1..=9999)) {
        return Err("Aliquota IVA non verificata.");
    }
    // A reversible conversion is mandatory, including spaces in the unit of
    // measure. In particular CP437 cannot reliably distinguish £ from €.
    escape_text(raw, true).map_err(|_| "Caratteri del reparto non riproducibili.")?;
    Ok(())
}

impl Snapshot {
    fn new(serial: &str, data: String, mut row: Department, rate: Option<u16>) -> Self {
        row.vat_basis_points = rate;
        let mut entry = Entry {
            department: row,
            issue: String::new(),
            fingerprint: String::new(),
        };
        match validate_data(&data, entry.department.vat_group, rate) {
            Ok(()) => {
                let mut digest = Sha256::new();
                digest.update(b"epson/4202/v1\0");
                digest.update(serial.as_bytes());
                digest.update([entry.department.id]);
                digest.update(rate.unwrap_or_default().to_be_bytes());
                digest.update(data.as_bytes());
                entry.fingerprint = format!("{:x}", digest.finalize());
            }
            Err(message) => entry.issue = message.into(),
        }
        Self { data, entry }
    }

    fn replacement(&self, kind: WorkKind, fingerprint: &str) -> Result<String, String> {
        if !self.entry.issue.is_empty() {
            return Err(self.entry.issue.clone());
        }
        if fingerprint.is_empty() || self.entry.fingerprint != fingerprint {
            return Err(CHANGED.into());
        }
        if self.entry.department.kind == kind {
            return Err("Il reparto è già del tipo richiesto.".into());
        }
        // One Unicode scalar per CP437 byte. Never use UTF-8 byte offsets.
        let mut chars: Vec<char> = self.data.chars().collect();
        chars[67] = match kind {
            WorkKind::Service => '1',
            WorkKind::Part => '0',
        };
        Ok(chars.into_iter().collect())
    }
}

fn check_target(operator: u8, serial: &str) -> Result<(), String> {
    if serial.is_empty() || !(1..=12).contains(&operator) {
        return Err("Salva la matricola e il numero operatore della Epson.".into());
    }
    Ok(())
}

impl Printer {
    async fn match_serial(&self, operator: u8, expected: &str) -> Result<(), String> {
        check_target(operator, expected)?;
        if self.identity(operator).await? != expected {
            return Err(WRONG_PRINTER.into());
        }
        Ok(())
    }

    async fn department_page(
        &self,
        operator: u8,
        serial: &str,
        start: u8,
    ) -> Result<DepartmentPage, String> {
        check_target(operator, serial)?;
        if !(1..=91).contains(&start) || (start - 1) % 10 != 0 {
            return Err("Pagina reparti Epson non valida.".into());
        }
        let status = self.status(operator).await?;
        if status.serial != serial {
            return Err(WRONG_PRINTER.into());
        }
        let mut page = DepartmentPage {
            serial: status.serial,
            ready: status.ready && status.day_closed == Some(true),
            message: if !status.ready {
                status.message
            } else {
                match status.day_closed {
                    Some(true) => "Giornata chiusa.".into(),
                    Some(false) => CLOSED_ONLY.into(),
                    None => NO_STATUS.into(),
                }
            },
            departments: vec![],
            next_department: None,
            read_warning: String::new(),
        };
        if !status.ready {
            return Ok(page);
        }
        let read = async {
            let mut rates = [None; 10];
            let end = (start + 9).min(99);
            for id in start..=end {
                let data = self.parameter(Read::Department, id).await?;
                let row = department(id, &data)?;
                let group = row.vat_group;
                let rate = if (1..=9).contains(&group) {
                    let slot = &mut rates[group as usize];
                    if slot.is_none() {
                        *slot = Some(self.rate(group).await.ok());
                    }
                    slot.flatten()
                } else {
                    None
                };
                let mut entry = Snapshot::new(serial, data, row, rate).entry;
                if !page.ready {
                    entry.fingerprint.clear();
                }
                page.departments.push(entry);
            }
            if end < 99 {
                page.next_department = Some(end + 1);
            }
            Ok::<_, String>(())
        };
        if !matches!(
            tokio::time::timeout(Duration::from_secs(8), read).await,
            Ok(Ok(()))
        ) {
            page.read_warning = "Lettura reparti incompleta. Riprova la lettura.".into();
        }
        self.match_serial(operator, serial).await?;
        Ok(page)
    }

    async fn snapshot(&self, operator: u8, serial: &str, id: u8) -> Result<Snapshot, String> {
        Read::Department.command(id)?;
        self.match_serial(operator, serial).await?;
        let data = self.parameter(Read::Department, id).await?;
        let row = department(id, &data)?;
        let rate = if (1..=9).contains(&row.vat_group) {
            Some(self.rate(row.vat_group).await?)
        } else {
            None
        };
        Ok(Snapshot::new(serial, data, row, rate))
    }

    async fn can_program(&self, operator: u8, serial: &str) -> Result<(), String> {
        let status = self.status(operator).await?;
        if status.serial != serial {
            return Err(WRONG_PRINTER.into());
        }
        if !status.ready {
            return Err(status.message);
        }
        match status.day_closed {
            Some(true) => Ok(()),
            Some(false) => Err(CLOSED_ONLY.into()),
            None => Err(NO_STATUS.into()),
        }
    }

    async fn plan(
        self,
        operator: u8,
        serial: &str,
        id: u8,
        kind: WorkKind,
        fingerprint: &str,
    ) -> Result<DepartmentPlan, String> {
        let snapshot = self.snapshot(operator, serial, id).await?;
        let after = snapshot.replacement(kind, fingerprint)?;
        self.can_program(operator, serial).await?;
        Ok(DepartmentPlan {
            printer: self,
            operator,
            serial: serial.to_owned(),
            id,
            kind,
            fingerprint: fingerprint.to_owned(),
            before: snapshot.data,
            after,
            vat_basis_points: snapshot.entry.department.vat_basis_points,
        })
    }

    async fn inspect(
        &self,
        operator: u8,
        serial: &str,
        id: u8,
    ) -> Result<(String, Option<u16>), String> {
        let actual = self.snapshot(operator, serial, id).await?;
        self.match_serial(operator, serial).await?;
        Ok((actual.data, actual.entry.department.vat_basis_points))
    }
}

pub(crate) struct DepartmentPlan {
    printer: Printer,
    operator: u8,
    serial: String,
    id: u8,
    kind: WorkKind,
    fingerprint: String,
    pub(crate) before: String,
    pub(crate) after: String,
    pub(crate) vat_basis_points: Option<u16>,
}

impl DepartmentPlan {
    async fn recheck(&self) -> Result<(String, Option<u16>), String> {
        let fresh = self
            .printer
            .snapshot(self.operator, &self.serial, self.id)
            .await?;
        let updated = fresh.replacement(self.kind, &self.fingerprint)?;
        if fresh.data != self.before
            || updated != self.after
            || fresh.entry.department.vat_basis_points != self.vat_basis_points
        {
            return Err(CHANGED.into());
        }
        let data = escape_text(&updated, true)?;
        self.printer
            .can_program(self.operator, &self.serial)
            .await?;
        Ok((data, fresh.entry.department.vat_basis_points))
    }

    /// The caller must persist the before/after pair before consuming this plan.
    /// No retry, rollback, fiscal closure or receipt command is sent here.
    pub(crate) async fn apply(self) -> Result<(), Failure> {
        let (data, rate) = self.recheck().await.map_err(Failure::BeforeSend)?;
        let xml = format!(
            r#"<printerCommand><directIO command="4002" data="{data}" /></printerCommand>"#
        );
        let ack = self.printer.post(&xml, 8).await.and_then(|reply| {
            let op = reply.field("responseData")?;
            if reply.field("responseCommand")? != "4002"
                || op.len() != 2
                || !op.bytes().all(|c| c.is_ascii_digit())
                || !matches!(op.parse::<u8>(), Ok(1..=12))
            {
                return Err(INVALID.into());
            }
            Ok(())
        });
        // Even a transport error can follow a completed write. Always read
        // again, never replay the write, and keep uncertain results pending.
        let readback = self
            .printer
            .inspect(self.operator, &self.serial, self.id)
            .await;
        if let Ok((actual, actual_rate)) = readback {
            if ack.is_ok() && actual == self.after && actual_rate == rate {
                return Ok(());
            }
        }
        Err(Failure::Unknown(UNVERIFIED.into()))
    }
}

pub(crate) async fn departments(
    ip: &str,
    operator: u8,
    serial: &str,
    start: u8,
) -> Result<DepartmentPage, String> {
    Printer::new(ip)?
        .department_page(operator, serial, start)
        .await
}

pub(crate) async fn prepare_department(
    ip: &str,
    operator: u8,
    serial: &str,
    id: u8,
    kind: WorkKind,
    fingerprint: &str,
) -> Result<DepartmentPlan, String> {
    Printer::new(ip)?
        .plan(operator, serial, id, kind, fingerprint)
        .await
}

pub(crate) async fn inspect_department(
    ip: &str,
    operator: u8,
    serial: &str,
    id: u8,
) -> Result<(String, Option<u16>), String> {
    Printer::new(ip)?.inspect(operator, serial, id).await
}
