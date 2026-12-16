//! Read-only Epson ePOS Rev U §5.3.2 and FP 000 008 Rev 8.10 pp.258–261,274.
//! No operator records or arbitrary commands. The separate programming module
//! is the only path for a confirmed change to an individual department.
pub(super) mod programming;
use super::{Printer, Register, Status, WorkItem, WorkKind, INVALID};
use serde::Serialize;
use std::time::Duration;

#[derive(Debug, Serialize)]
pub(crate) struct Configuration {
    #[serde(flatten)]
    status: Status,
    departments: Vec<Department>,
    cash_methods: Vec<Method>,
    card_methods: Vec<Method>,
    next_department: Option<u8>,
    read_warning: String,
}

#[derive(Debug, Serialize)]
struct Department {
    id: u8,
    name: String,
    kind: WorkKind,
    vat_group: u8,
    vat_basis_points: Option<u16>,
}

#[derive(Debug, Serialize)]
struct Method {
    id: u8,
    name: String,
}

#[derive(Clone, Copy)]
enum Read {
    Department,
    Rate,
    Card,
    Cash,
}

impl Read {
    fn command(self, id: u8) -> Result<&'static str, String> {
        match self {
            Self::Department if (1..=99).contains(&id) => Ok("4202"),
            Self::Rate if (1..=9).contains(&id) => Ok("4205"),
            Self::Card if (1..=10).contains(&id) => Ok("4207"),
            Self::Cash if (1..=5).contains(&id) => Ok("4253"),
            _ => Err(INVALID.into()),
        }
    }
}

fn department(id: u8, data: &str) -> Result<Department, String> {
    // responseData contains the PDU without the command prefix. One character
    // represents one CP437 byte, even when UTF-8 needs more than one byte.
    let chars: Vec<_> = data.chars().collect();
    if !matches!(chars.len(), 68 | 70 | 72)
        || data.chars().any(char::is_control)
        || !data.starts_with(&format!("{id:02}"))
        || !chars[22..65]
            .iter()
            .chain(&chars[67..])
            .all(char::is_ascii_digit)
        || !matches!(chars[49], '0' | '1')
    {
        return Err(INVALID.into());
    }
    let vat_group = chars[50..52]
        .iter()
        .collect::<String>()
        .parse::<u8>()
        .map_err(|_| INVALID)?;
    let kind = match chars[67] {
        '0' => WorkKind::Part,
        '1' => WorkKind::Service,
        _ => return Err(INVALID.into()),
    };
    Ok(Department {
        id,
        name: chars[2..22].iter().collect::<String>().trim().into(),
        kind,
        vat_group,
        vat_basis_points: None,
    })
}

impl Printer {
    async fn parameter(&self, read: Read, id: u8) -> Result<String, String> {
        let cmd = read.command(id)?;
        let result=self.post(&format!(
            r#"<printerCommand><directIO command="{cmd}" data="{id:02}" /></printerCommand>"#
        ),2).await?;
        let data = result.field("responseData")?;
        if result.field("responseCommand")? != cmd
            || !data.starts_with(&format!("{id:02}"))
            || data.chars().any(char::is_control)
            || data.chars().count() > 80
        {
            return Err(INVALID.into());
        }
        Ok(data.to_string())
    }

    async fn read_department(&self, id: u8) -> Result<Department, String> {
        department(id, &self.parameter(Read::Department, id).await?)
    }

    async fn rate(&self, id: u8) -> Result<u16, String> {
        let data = self.parameter(Read::Rate, id).await?;
        if data.len() != 6 || !data.bytes().all(|n| n.is_ascii_digit()) {
            return Err(INVALID.into());
        }
        data[2..].parse().map_err(|_| INVALID.into())
    }

    async fn method(&self, read: Read, id: u8) -> Result<Method, String> {
        let data = self.parameter(read, id).await?;
        if data.chars().count() > 22 {
            return Err(INVALID.into());
        }
        Ok(Method {
            id,
            name: data[2..].trim().into(),
        })
    }

    pub(super) async fn verify_departments(
        &self,
        rt: &Register,
        items: &[WorkItem],
    ) -> Result<(), String> {
        for (kind, id) in [
            (WorkKind::Service, rt.department),
            (WorkKind::Part, rt.parts_department),
        ] {
            if !items.iter().any(|i| i.kind == Some(kind)) {
                continue;
            }
            let actual = self.read_department(id).await.map_err(|_| {
                format!(
                    "Reparto Epson {id} non verificabile. Controlla la programmazione in cassa."
                )
            })?;
            // printRecItem uses the type programmed on the RT. Manual mapping
            // only relaxes equality, never the read or the VAT group check.
            if actual.vat_group > 18 || (rt.enforce_department_kind && actual.kind != kind) {
                let name = if kind == WorkKind::Service {
                    "servizi"
                } else {
                    "beni"
                };
                return Err(format!(
                    "Il reparto {id} non risulta valido per {name}. Verifica le opzioni di cassa."
                ));
            }
        }
        Ok(())
    }

    async fn load_configuration(&self, c: &mut Configuration, start: u8) {
        let mut rates = [None; 10];
        let end = (start + 9).min(99);
        for id in start..=end {
            let Ok(mut entry) = self.read_department(id).await else {
                c.read_warning =
                    "Lettura reparti incompleta. Verifica la programmazione della cassa.".into();
                break;
            };
            let group = entry.vat_group;
            if (1..=9).contains(&group) {
                let rate = &mut rates[group as usize];
                if rate.is_none() {
                    *rate = Some(self.rate(group).await.ok());
                }
                entry.vat_basis_points = rate.flatten();
            }
            if group <= 18 {
                c.departments.push(entry);
            }
            if id == end && end < 99 {
                c.next_department = Some(end + 1);
            }
        }
        if start != 1 {
            return;
        }
        for (read, max, out) in [
            (Read::Cash, 5, &mut c.cash_methods),
            (Read::Card, 10, &mut c.card_methods),
        ] {
            for id in 1..=max {
                match self.method(read, id).await {
                    Ok(m) => out.push(m),
                    Err(_) => {
                        c.read_warning = "Lettura parziale. Controlla i codici sulla cassa.".into();
                        break;
                    }
                }
            }
        }
    }

    pub(super) async fn configuration(&self, start: u8) -> Result<Configuration, String> {
        if !(1..=91).contains(&start) || (start - 1) % 10 != 0 {
            return Err("Pagina reparti Epson non valida.".into());
        }
        let status = self.status(1).await?;
        let mut c = Configuration {
            status,
            departments: vec![],
            cash_methods: vec![],
            card_methods: vec![],
            next_department: None,
            read_warning: String::new(),
        };
        if c.status.ready
            && tokio::time::timeout(
                Duration::from_secs(8),
                self.load_configuration(&mut c, start),
            )
            .await
            .is_err()
        {
            c.read_warning = "Tempo di lettura esaurito. Controlla i codici sulla cassa.".into();
        }
        Ok(c)
    }
}

pub(crate) async fn check(ip: &str, start: u8) -> Result<Configuration, String> {
    Printer::new(ip)?.configuration(start).await
}
