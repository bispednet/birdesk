//! Epson FP-81 II RT, FpMate 1.043+. ePOS Fiscal Print Solution Rev. U
//! §§2.2, 5.4, 5.9, 6, 8, 9. Native status codes per FP 000 008 Rev. 8.10.
//! The caller owns the checkout lock and persists an intent before calling issue.
use crate::{checkout::Printer as Register, WorkItem, WorkKind};
mod parameters;
use chrono::{NaiveDate, NaiveTime, Utc};
pub(crate) use parameters::programming::{departments, inspect_department, prepare_department};
pub(crate) use parameters::{check, Configuration};
use reqwest::{Client, StatusCode};
use roxmltree::{Document, Node, ParsingOptions};
use serde::Serialize;
use std::{collections::HashMap, net::Ipv4Addr, time::Duration};

const SOAP: &str = "http://schemas.xmlsoap.org/soap/envelope/";
const INVALID: &str = "Risposta Epson incompleta o non valida.";
const UNREACHABLE: &str = "Epson non raggiungibile. Verifica rete, indirizzo e alimentazione.";
const MAX_REPLY: usize = 32 * 1024;
const MAX_CENTS: i64 = 999_999_999;

#[derive(Debug, Serialize)]
pub(crate) struct Status {
    pub(crate) ready: bool,
    pub(crate) message: String,
    pub(crate) serial: String,
    #[serde(skip)]
    day_closed: Option<bool>,
}

#[derive(Debug, Serialize)]
pub(crate) struct Receipt {
    pub(crate) number: String,
    pub(crate) z_number: String,
    pub(crate) date: String,
    pub(crate) time: String,
    pub(crate) total_cents: i64,
    pub(crate) serial: String,
}

#[derive(Debug)]
pub(crate) enum Failure {
    BeforeSend(String),
    // Even an error response after dispatch does not prove that nothing printed.
    Unknown(String),
}

pub(crate) fn validate_ip(ip: &str) -> Result<(), String> {
    if ip
        .parse::<Ipv4Addr>()
        .is_ok_and(|v| v.is_private() && v.to_string() == ip)
    {
        Ok(())
    } else {
        Err("Inserisci solo l’indirizzo IPv4 privato della Epson, senza porta o percorso.".into())
    }
}

struct Printer {
    client: Client,
    url: String,
}

impl Printer {
    fn new(ip: &str) -> Result<Self, String> {
        validate_ip(ip)?;
        let client = Client::builder()
            .http1_only()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .pool_max_idle_per_host(0)
            .connect_timeout(Duration::from_secs(2))
            .build()
            .map_err(|_| UNREACHABLE)?;
        Ok(Self {
            client,
            url: format!("http://{ip}/cgi-bin/fpmate.cgi"),
        })
    }

    async fn post(&self, document: &str, seconds: u64) -> Result<Reply, String> {
        let body = format!(
            r#"<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="{SOAP}"><s:Body>{document}</s:Body></s:Envelope>"#
        );
        let mut response = self
            .client
            .post(&self.url)
            .header("Content-Type", "text/xml; charset=utf-8")
            .header("If-Modified-Since", "Thu, 01 Jan 1970 00:00:00 GMT")
            .timeout(Duration::from_secs(seconds))
            .body(body)
            .send()
            .await
            .map_err(|_| UNREACHABLE)?;
        if response.status() != StatusCode::OK
            || response
                .content_length()
                .is_some_and(|len| len > MAX_REPLY as u64)
        {
            return Err(INVALID.into());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| INVALID)? {
            if chunk.len() > MAX_REPLY - bytes.len() {
                return Err(INVALID.into());
            }
            bytes.extend_from_slice(&chunk);
        }
        parse_reply(std::str::from_utf8(&bytes).map_err(|_| INVALID)?)
    }

    async fn identity(&self, operator: u8) -> Result<String, String> {
        let serial = self
            .post(
                &format!(
                    r#"<printerCommand><getSerialNumber operator="{operator}" /></printerCommand>"#
                ),
                3,
            )
            .await?
            .field("serialNumber")?
            .to_owned();
        // 3-217: Epson vendor, RT type, model (native or converted), six digits.
        if !matches!(serial.as_bytes(),
            [b'9', b'9', b'I' | b'M', b'E', b'B' | b'X', tail @ ..]
                if tail.len() == 6 && tail.iter().all(u8::is_ascii_digit))
        {
            return Err("Matricola non riconosciuta. Verifica la Epson FP-81 II RT.".into());
        }
        Ok(serial)
    }

    async fn status(&self, operator: u8) -> Result<Status, String> {
        let serial = self.identity(operator).await?;
        let query = |kind: u8| {
            format!(
                r#"<printerCommand><queryPrinterStatus operator="{operator}" statusType="{kind}" /></printerCommand>"#
            )
        };
        let rt = self.post(&query(1), 3).await?;
        // Always read 1-074 last. FpMate itself resets open documents on entry
        // to printerFiscalReceipt. A second till must never share the RT mid-sale.
        let basic = self.post(&query(0), 3).await?;
        let problem = readiness(&serial, &rt, &basic)?;
        Ok(Status {
            ready: problem.is_none(),
            message: problem.unwrap_or("Epson pronta per l’emissione.").into(),
            serial,
            // ePOS §5.9.16. An idle register or mode Z is not proof of closure.
            day_closed: match rt.field("rtDailyOpen").ok() {
                Some("0") => Some(true),
                Some("1") => Some(false),
                _ => None,
            },
        })
    }

    async fn sell(
        &self,
        operator: u8,
        xml: &str,
        total: i64,
        expected_serial: &str,
    ) -> Result<Receipt, Failure> {
        let status = self.status(operator).await.map_err(Failure::BeforeSend)?;
        if !expected_serial.is_empty() && expected_serial != status.serial {
            return Err(Failure::BeforeSend(
                "La matricola Epson è diversa da quella configurata. Verifica la cassa.".into(),
            ));
        }
        if !status.ready {
            return Err(Failure::BeforeSend(status.message));
        }
        self.post(xml, 12)
            .await
            .and_then(|r| receipt(&r, total, status.serial))
            .map_err(Failure::Unknown)
    }
}

pub(crate) async fn issue(
    ip: &str,
    rt: &Register,
    payment: &str,
    items: &[WorkItem],
    total_cents: i64,
    expected_serial: &str,
) -> Result<Receipt, Failure> {
    let printer = Printer::new(ip).map_err(Failure::BeforeSend)?;
    printer
        .issue_checked(rt, payment, items, total_cents, expected_serial)
        .await
}

impl Printer {
    async fn issue_checked(
        &self,
        rt: &Register,
        payment: &str,
        items: &[WorkItem],
        total: i64,
        expected_serial: &str,
    ) -> Result<Receipt, Failure> {
        let xml = sale_xml(rt, payment, items, total).map_err(Failure::BeforeSend)?;
        let serial = self
            .identity(rt.operator)
            .await
            .map_err(Failure::BeforeSend)?;
        if !expected_serial.is_empty() && serial != expected_serial {
            return Err(Failure::BeforeSend(
                "Matricola diversa da quella salvata. Verifica la cassa.".into(),
            ));
        }
        self.verify_departments(rt, items)
            .await
            .map_err(Failure::BeforeSend)?;
        // Check identity again and read the document status last, immediately before dispatch.
        self.sell(rt.operator, &xml, total, &serial).await
    }
}

fn readiness(serial: &str, rt: &Reply, basic: &Reply) -> Result<Option<&'static str>, String> {
    if rt.field("lastCommand")? != "138"
        || basic.field("lastCommand")? != "74"
        || rt.field("rtType")? != &serial[2..3]
    {
        return Err(INVALID.into());
    }
    // FP 000 008 pp.135–136. Main 02/sub 09 is end-of-life, even with Main 02.
    let reason = if !matches!(rt.field("rtMainStatus")?, "2" | "02")
        || !matches!(rt.field("rtSubStatus")?, "8" | "08")
    {
        "Registratore telematico non in servizio. Verifica la cassa."
    } else if rt.field("rtTrainingMode")? != "0" {
        "Disattiva la modalità prova o simulazione sulla Epson."
    } else if rt.field("rtNoWorkingPeriod")? != "0" {
        "La Epson richiede una chiusura giornaliera. Verifica il registratore."
    } else if basic.field("mfStatus")? != "0" {
        "Controlla la memoria fiscale della Epson."
    } else {
        // 1-074, p.95: printer, electronic journal, drawer, open document, mode.
        match basic.field("fpStatus")?.as_bytes() {
            [b'0', b'0', b'0' | b'1', b'1', b'0'] => return Ok(None),
            [b'2', ..] => "Carta Epson in esaurimento. Sostituisci il rotolo.",
            [b'3', ..] => "Epson fuori linea. Verifica carta e sportello.",
            [b'0', journal, _, _, _] if *journal != b'0' => {
                "Verifica il giornale elettronico della Epson."
            }
            [_, _, _, doc, _] if *doc != b'1' => {
                "Documento aperto o sospeso sulla Epson. Verifica la cassa."
            }
            [_, _, _, _, mode] if *mode != b'0' => "Riporta la Epson in modalità Registrazione.",
            _ => return Err(INVALID.into()),
        }
    };
    Ok(Some(reason))
}

fn description(name: &str) -> Result<String, String> {
    // FpMate converts UTF-8 to a subset of CP437 (Rev. U §8).
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 38 {
        return Err("Ogni descrizione per la Epson deve avere da 1 a 38 caratteri.".into());
    }
    escape_text(name, false)
}

fn escape_text(name: &str, exact: bool) -> Result<String, String> {
    let mut out = String::new();
    for c in name.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '’' | '‘' if !exact => out.push_str("&apos;"),
            '–' | '—' if !exact => out.push('-'),
            ' '..='~' => out.push(c),
            '£' | '€' if !exact => out.push(c),
            _ if "ÄäàâáÇçÉèéêëìïîíÖòôöóÜùüûúÿñÑ°½¼«»Φφ≥≤÷≈".contains(c) => {
                out.push(c)
            }
            _ => return Err("Descrizione con caratteri non stampabili dalla Epson.".into()),
        }
    }
    Ok(out)
}

fn money(cents: i64) -> String {
    format!("{},{:02}", cents / 100, cents % 100)
}

fn sale_xml(
    rt: &Register,
    payment: &str,
    items: &[WorkItem],
    total: i64,
) -> Result<String, String> {
    let operator = rt.operator;
    if !(1..=12).contains(&operator)
        || !(1..=99).contains(&rt.department)
        || !(1..=99).contains(&rt.parts_department)
        || rt.parts_department == rt.department
    {
        return Err("Controlla operatore e reparto Epson.".into());
    }
    // Type 2, indexes 1..10 are electronic payments already received. Zero means unpaid.
    let (method, index, label) = match payment {
        "cash" => (
            0,
            rt.cash_index
                .filter(|v| *v <= 5)
                .ok_or("Verifica il codice contanti.")?,
            "Contanti",
        ),
        "card" if (1..=10).contains(&rt.card_index) => (2, rt.card_index, "Pagamento elettronico"),
        _ => return Err("Scegli contanti o pagamento elettronico già incassato.".into()),
    };
    if !(1..=40).contains(&items.len())
        || !(1..=MAX_CENTS).contains(&total)
        || items
            .iter()
            .any(|i| !(1..=MAX_CENTS).contains(&i.amount_cents))
        || items.iter().map(|i| i.amount_cents).sum::<i64>() != total
    {
        return Err(
            "Controlla le voci e il totale. Servono importi positivi e corrispondenti.".into(),
        );
    }
    // FP 000 008 appendix I: the local 4-015/27 setting can round cash up
    // (leaving an open document) or down. Never guess the amount collected.
    if payment == "cash" && total % 5 != 0 {
        return Err(
            "Il totale in contanti richiede un arrotondamento. Gestisci l’incasso in cassa.".into(),
        );
    }
    let mut xml = format!(r#"<printerFiscalReceipt><beginFiscalReceipt operator="{operator}" />"#);
    for item in items {
        let department = match item.kind {
            Some(WorkKind::Service) => rt.department,
            Some(WorkKind::Part) => rt.parts_department,
            None => return Err("Indica assistenza o ricambio per ogni voce.".into()),
        };
        let text = description(&item.name)?;
        let price = money(item.amount_cents);
        xml.push_str(&format!(r#"<printRecItem operator="{operator}" description="{text}" quantity="1" unitPrice="{price}" department="{department}" justification="1" />"#));
    }
    let amount = money(total);
    xml.push_str(&format!(r#"<printRecTotal operator="{operator}" description="{label}" payment="{amount}" paymentType="{method}" index="{index}" justification="1" /><endFiscalReceipt operator="{operator}" /></printerFiscalReceipt>"#));
    Ok(xml)
}

struct Reply(HashMap<String, String>);

impl Reply {
    fn field(&self, name: &str) -> Result<&str, String> {
        self.0
            .get(name)
            .map(String::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| INVALID.into())
    }
}

fn only_child<'a>(parent: Node<'a, 'a>) -> Result<Node<'a, 'a>, String> {
    let mut children = parent.children().filter(Node::is_element);
    let child = children.next().ok_or(INVALID)?;
    if children.next().is_some() {
        return Err(INVALID.into());
    }
    Ok(child)
}

fn parse_reply(xml: &str) -> Result<Reply, String> {
    let doc = Document::parse_with_options(
        xml,
        ParsingOptions {
            allow_dtd: false,
            nodes_limit: 256,
        },
    )
    .map_err(|_| INVALID)?;
    let root = doc.root_element();
    let body = only_child(root)?;
    let reply = only_child(body)?;
    if !root.has_tag_name((SOAP, "Envelope"))
        || !body.has_tag_name((SOAP, "Body"))
        || !reply.has_tag_name("response")
        || reply.tag_name().namespace().is_some()
    {
        return Err(INVALID.into());
    }
    // Rev. U §6.2: an RT success always reports status 2. Other values
    // identify errors or a different device family (TM/ASB).
    if reply.attribute("success") != Some("true")
        || reply.attribute("code") != Some("")
        || reply.attribute("status") != Some("2")
    {
        return Err("La Epson ha segnalato un errore. Verifica il registratore.".into());
    }
    let info = only_child(reply)?;
    if !info.has_tag_name("addInfo") || info.tag_name().namespace().is_some() {
        return Err(INVALID.into());
    }
    let mut data = HashMap::new();
    for node in info.children().filter(Node::is_element) {
        if node.tag_name().namespace().is_some()
            || !node.children().all(|n| n.is_text())
            || node.children().count() > 1
        {
            return Err(INVALID.into());
        }
        let name = node.tag_name().name();
        let raw = node.text().unwrap_or("");
        let value = match name {
            // Never trim a fixed-width PDU or turn malformed status into a positive check.
            "responseCommand" | "responseData" | "rtDailyOpen" => raw,
            _ => raw.trim(),
        };
        if data.insert(name.into(), value.into()).is_some() {
            return Err(INVALID.into());
        }
    }
    Ok(Reply(data))
}

fn receipt(reply: &Reply, total: i64, serial: String) -> Result<Receipt, String> {
    let sequence = |field| -> Result<String, String> {
        let value = reply.field(field)?;
        if value.len() > 4
            || !value.bytes().all(|d| d.is_ascii_digit())
            || value.trim_matches('0').is_empty()
        {
            return Err(INVALID.into());
        }
        Ok(value.to_owned())
    };
    // Paper or journal can reach their warning level during a successful print.
    if reply.field("lastCommand")? != "74"
        || reply.field("serialNumber")? != serial
        || !matches!(
            reply.field("printerStatus")?.as_bytes(),
            [b'0' | b'2', b'0' | b'1', b'0' | b'1', b'1', b'0']
        )
    {
        return Err(INVALID.into());
    }
    let (euros, cents) = reply
        .field("fiscalReceiptAmount")?
        .split_once([',', '.'])
        .ok_or(INVALID)?;
    if !(1..=7).contains(&euros.len())
        || cents.len() != 2
        || !euros
            .bytes()
            .chain(cents.bytes())
            .all(|b| b.is_ascii_digit())
        || euros.parse::<i64>().map_err(|_| INVALID)? * 100
            + cents.parse::<i64>().map_err(|_| INVALID)?
            != total
    {
        return Err("Il totale restituito dalla Epson non corrisponde alla scheda.".into());
    }
    let date = NaiveDate::parse_from_str(reply.field("fiscalReceiptDate")?, "%d/%m/%Y")
        .map_err(|_| INVALID)?;
    let time = NaiveTime::parse_from_str(reply.field("fiscalReceiptTime")?, "%H:%M")
        .map_err(|_| INVALID)?;
    if date
        != Utc::now()
            .with_timezone(&chrono_tz::Europe::Rome)
            .date_naive()
        || reply
            .0
            .get("receiptISODateTime")
            .is_some_and(|v| *v != date.and_time(time).format("%Y%m%dT%H%M%S").to_string())
    {
        return Err("Verifica data e ora del documento sulla Epson.".into());
    }
    Ok(Receipt {
        number: sequence("fiscalReceiptNumber")?,
        z_number: sequence("zRepNumber")?,
        date: date.to_string(),
        time: time.format("%H:%M").to_string(),
        total_cents: total,
        serial,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    pub(super) const SERIAL: &str = "99IEB000123";
    pub(super) const RT: &str = "<lastCommand>138</lastCommand><rtType>I</rtType><rtMainStatus>02</rtMainStatus><rtSubStatus>08</rtSubStatus><rtNoWorkingPeriod>0</rtNoWorkingPeriod><rtTrainingMode>0</rtTrainingMode>";
    pub(super) const BASIC: &str =
        "<lastCommand>74</lastCommand><mfStatus>0</mfStatus><fpStatus>00110</fpStatus>";
    pub(super) fn response(fields: &str) -> String {
        format!(
            r#"<s:Envelope xmlns:s="{SOAP}"><s:Body><response success="true" code="" status="2"><addInfo>{fields}</addInfo></response></s:Body></s:Envelope>"#
        )
    }

    fn sale_response() -> String {
        let day = Utc::now()
            .with_timezone(&chrono_tz::Europe::Rome)
            .date_naive();
        response(&format!(
            "<lastCommand>74</lastCommand><printerStatus>00010</printerStatus>
             <fiscalReceiptNumber>3</fiscalReceiptNumber><zRepNumber>42</zRepNumber>
             <fiscalReceiptDate>{}</fiscalReceiptDate><fiscalReceiptTime>10:23</fiscalReceiptTime>
             <receiptISODateTime>{}T102300</receiptISODateTime>
             <fiscalReceiptAmount>70,25</fiscalReceiptAmount><serialNumber>{SERIAL}</serialNumber>",
            day.format("%d/%m/%Y"),
            day.format("%Y%m%d")
        ))
    }

    fn item(name: &str, amount_cents: i64) -> WorkItem {
        WorkItem {
            name: name.into(),
            amount_cents,
            kind: Some(WorkKind::Service),
        }
    }

    fn register(operator: u8, department: u8) -> Register {
        serde_json::from_value(serde_json::json!({"enabled":true,"serial":SERIAL,"host":"10.2.3.4",
        "operator":operator,"department":department,"parts_department":4,"card_index":3,"cash_index":2})).unwrap()
    }

    #[test]
    fn only_canonical_private_ipv4() {
        for value in ["192.168.10.65", "10.2.3.4", "172.16.0.2", "172.31.0.3"] {
            assert!(validate_ip(value).is_ok());
        }
        for value in [
            "",
            "localhost",
            "127.0.0.1",
            "::1",
            "172.32.0.2",
            "169.254.1.2",
            "192.168.01.2",
            "10.1",
            "http://10.2.3.4",
            "10.2.3.4:80",
            "10.2.3.4/",
            "10.2.3.4?x=1",
        ] {
            assert!(validate_ip(value).is_err());
        }
    }

    #[test]
    fn fiscal_items_use_exact_cents_and_already_collected_tender() {
        let items = [
            item("Ripristino & test <PC> \"A\" d'ètà", 7000),
            WorkItem {
                kind: Some(WorkKind::Part),
                ..item("Cavo", 25)
            },
        ];
        let mut fixed = register(1, 3);
        fixed.cash_index = None;
        assert!(sale_xml(&fixed, "cash", &items, 7025).is_err());
        fixed.cash_index = Some(0);
        let xml = sale_xml(&fixed, "cash", &items, 7025).unwrap();
        let doc = Document::parse(&xml).unwrap();
        assert_eq!(
            doc.descendants()
                .find(|node| node.has_tag_name("printRecTotal"))
                .unwrap()
                .attribute("index"),
            Some("0")
        );
        for (method, kind) in [("cash", "0"), ("card", "2")] {
            let xml = sale_xml(&register(12, 99), method, &items, 7025).unwrap();
            let doc = Document::parse(&xml).unwrap();
            let parts: Vec<_> = doc
                .root_element()
                .children()
                .filter(Node::is_element)
                .collect();
            assert_eq!(
                parts
                    .iter()
                    .map(|n| n.tag_name().name())
                    .collect::<Vec<_>>(),
                [
                    "beginFiscalReceipt",
                    "printRecItem",
                    "printRecItem",
                    "printRecTotal",
                    "endFiscalReceipt"
                ]
            );
            assert!(parts.iter().all(|n| n.attribute("operator") == Some("12")));
            assert_eq!(
                parts[1].attribute("description"),
                Some(items[0].name.as_str())
            );
            assert_eq!(parts[1].attribute("department"), Some("99"));
            assert_eq!(parts[1].attribute("unitPrice"), Some("70,00"));
            assert_eq!(parts[2].attribute("unitPrice"), Some("0,25"));
            assert_eq!(parts[2].attribute("department"), Some("4"));
            assert_eq!(parts[3].attribute("payment"), Some("70,25"));
            assert_eq!(parts[3].attribute("paymentType"), Some(kind));
            assert_eq!(
                parts[3].attribute("index"),
                Some(if method == "card" { "3" } else { "2" })
            );
        }
    }

    #[test]
    fn cash_rounding_is_never_assumed_for_an_electronic_payment() {
        for amount in 100..=109 {
            let items = [item("Test", amount)];
            assert_eq!(
                sale_xml(&register(1, 1), "cash", &items, amount).is_ok(),
                amount % 5 == 0
            );
            assert!(sale_xml(&register(1, 1), "card", &items, amount).is_ok());
        }
    }

    #[test]
    fn invalid_sales_are_rejected_before_io() {
        for (op, dept, pay, amount, total) in [
            (0, 1, "cash", 1, 1),
            (13, 1, "cash", 1, 1),
            (1, 0, "cash", 1, 1),
            (1, 100, "cash", 1, 1),
            (1, 1, "credit", 1, 1),
            (1, 1, "card", 1, 2),
            (1, 1, "card", 0, 0),
            (1, 1, "cash", MAX_CENTS + 1, MAX_CENTS + 1),
        ] {
            assert!(sale_xml(&register(op, dept), pay, &[item("Test", amount)], total).is_err());
        }
        assert!(description(&"à".repeat(38)).is_ok());
        for name in [" ", "Nome\nSpezzato", "💻", &"a".repeat(39)] {
            assert!(description(name).is_err());
        }
    }

    #[test]
    fn rt_requires_fiscal_service_and_no_open_documents() {
        let decode = |s: &str| parse_reply(&response(s)).unwrap();
        assert_eq!(
            readiness(SERIAL, &decode(RT), &decode(BASIC)).unwrap(),
            None
        );
        for status in [
            "00100", "00112", "00130", "00170", "00180", "20110", "30110", "01110",
        ] {
            assert!(readiness(
                SERIAL,
                &decode(RT),
                &decode(&BASIC.replace("00110", status))
            )
            .unwrap()
            .is_some());
        }
        for (from, to) in [
            (">02<", ">01<"),
            (">08<", ">09<"),
            ("rtTrainingMode>0", "rtTrainingMode>1"),
            ("rtNoWorkingPeriod>0", "rtNoWorkingPeriod>1"),
        ] {
            assert!(
                readiness(SERIAL, &decode(&RT.replace(from, to)), &decode(BASIC))
                    .unwrap()
                    .is_some()
            );
        }
        assert!(readiness(
            SERIAL,
            &decode(RT),
            &decode(&BASIC.replace("mfStatus>0", "mfStatus>1"))
        )
        .unwrap()
        .is_some());
    }

    #[test]
    fn reject_invalid_or_ambiguous_sale_confirmations() {
        let good = sale_response();
        let read = |s: &str| receipt(&parse_reply(s)?, 7025, SERIAL.into());
        assert_eq!(read(&good).unwrap().z_number, "42");
        assert_eq!(read(&good.replace("70,25", "0070.25")).unwrap().number, "3");
        for (src, replacement) in [
            (SERIAL, "99IEB000321"),
            (">3<", ">0<"),
            (">42<", ">-1<"),
            ("70,25", "70,24"),
            ("70,25", "0,00"),
            ("70,25", "070,250"),
            ("10:23", "25:90"),
            ("T102300", "T102400"),
            ("00010", "00000"),
            ("true", "false"),
            ("status=\"2\"", "status=\"0\""),
            ("code=\"\"", "code=\"ERROR\""),
            ("<addInfo>", "<addInfo><lastCommand>74</lastCommand>"),
            ("<addInfo>", "<addInfo><fake><child/></fake>"),
            ("s:Body", "s:Fault"),
            (
                "<s:Envelope",
                "<!DOCTYPE test [<!ENTITY z 'x'>]><s:Envelope",
            ),
        ] {
            assert!(read(&good.replace(src, replacement)).is_err(), "{src}");
        }
    }

    // Test-only loopback transport. A None entry closes the connection after
    // reading the entire request, as when a sale printed but its reply was lost.
    pub(super) async fn mock(replies: Vec<Option<String>>) -> (Printer, Arc<Mutex<Vec<String>>>) {
        let socket = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut printer = Printer::new("10.2.3.4").unwrap();
        printer.url = format!("http://{}/cgi-bin/fpmate.cgi", socket.local_addr().unwrap());
        let observed = Arc::new(Mutex::new(Vec::new()));
        let history = Arc::clone(&observed);
        tokio::spawn(async move {
            let mut replies = replies.into_iter();
            loop {
                let (mut stream, _) = socket.accept().await.unwrap();
                let mut request = Vec::new();
                let mut buf = [0u8; 1024];
                loop {
                    let size = stream.read(&mut buf).await.unwrap();
                    assert_ne!(size, 0);
                    request.extend_from_slice(&buf[..size]);
                    let Some(end) = request.windows(4).position(|w| w == b"\r\n\r\n") else {
                        continue;
                    };
                    let headers = std::str::from_utf8(&request[..end])
                        .unwrap()
                        .to_ascii_lowercase();
                    assert!(headers.starts_with("post /cgi-bin/fpmate.cgi http/1.1"));
                    assert!(headers.contains("content-type: text/xml; charset=utf-8"));
                    let len: usize = headers
                        .lines()
                        .find_map(|s| s.strip_prefix("content-length: "))
                        .unwrap()
                        .parse()
                        .unwrap();
                    if request.len() >= end + 4 + len {
                        history
                            .lock()
                            .unwrap()
                            .push(String::from_utf8(request[end + 4..].to_vec()).unwrap());
                        break;
                    }
                }
                if let Some(Some(reply)) = replies.next() {
                    let _ = stream.write_all(reply.as_bytes()).await;
                }
            }
        });
        (printer, observed)
    }

    pub(super) fn ok(body: String) -> Option<String> {
        Some(format!("HTTP/1.1 200 OK\r\nContent-Type: text/xml; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()))
    }

    fn replies(last: Option<String>) -> Vec<Option<String>> {
        vec![
            ok(response(&format!("<serialNumber>{SERIAL}</serialNumber>"))),
            ok(response(RT)),
            ok(response(BASIC)),
            last,
        ]
    }

    fn order() -> String {
        sale_xml(&register(2, 1), "cash", &[item("Riparazione", 7025)], 7025).unwrap()
    }

    pub(super) fn parameter_reply(command: &str, data: &str) -> Option<String> {
        ok(response(&format!("<lastCommand>74</lastCommand><printerStatus>00110</printerStatus><responseCommand>{command}</responseCommand><responseData>{data}</responseData>")))
    }

    fn department_reply(id: u8, goods: bool) -> Option<String> {
        // Two-character department, 20 characters, three prices, single-sale
        // flag, VAT group, ceiling, print/product group, unit, type and flags.
        let name = if goods {
            "Ricambi"
        } else {
            "Attività tecnica"
        };
        let k = if goods { 0 } else { 1 };
        let data = format!(
            "{id:02}{name:<20}{}0010000000000000PZ{k}0000",
            "0".repeat(27)
        );
        assert_eq!(data.chars().count(), 72);
        parameter_reply("4202", &data)
    }

    #[tokio::test]
    async fn settings_loads_only_named_read_commands_and_reuses_vat_group() {
        let mut script = replies(department_reply(1, false));
        script.push(parameter_reply("4205", "012200"));
        for id in 2..=10 {
            script.push(department_reply(id, true));
        }
        for i in 1..=5 {
            script.push(parameter_reply("4253", &format!("{i:02}Contanti")));
        }
        for i in 1..=10 {
            script.push(parameter_reply("4207", &format!("{i:02}Bancomat")));
        }
        let (printer, history) = mock(script).await;
        let result = serde_json::to_value(printer.configuration(1).await.unwrap()).unwrap();
        assert_eq!(result["departments"][0]["kind"], "service");
        assert_eq!(result["departments"][0]["name"], "Attività tecnica");
        assert_eq!(result["departments"][9]["kind"], "part");
        assert_eq!(result["departments"][9]["vat_basis_points"], 2200);
        assert_eq!(result["cash_methods"][4]["name"], "Contanti");
        assert_eq!(result["card_methods"][9]["name"], "Bancomat");
        assert_eq!(result["next_department"], 11);
        let calls = history.lock().unwrap();
        assert_eq!(calls.len(), 29);
        assert!(calls.iter().all(|c| c.contains("<printerCommand>")));
        assert!(calls
            .iter()
            .skip(3)
            .all(|c| ["4202", "4205", "4253", "4207"]
                .iter()
                .any(|id| c.contains(&format!("command=\"{id}\"")))));
    }

    #[tokio::test]
    async fn sale_reads_categories_once_and_stops_before_sale_if_swapped_or_unavailable() {
        for mode in ["ok", "reversed", "missing", "invalid"] {
            let mut script = vec![
                ok(response(&format!("<serialNumber>{SERIAL}</serialNumber>"))),
                department_reply(1, mode == "reversed"),
                match mode {
                    "missing" => None,
                    "invalid" => parameter_reply("4202", "04Short"),
                    _ => department_reply(4, true),
                },
            ];
            script.extend(replies(ok(sale_response())));
            let (printer, history) = mock(script).await;
            let items = [
                item("Assistenza", 5000),
                WorkItem {
                    kind: Some(WorkKind::Part),
                    ..item("Cavo", 2000)
                },
                item("Diagnosi", 25),
            ];
            let result = printer
                .issue_checked(&register(2, 1), "card", &items, 7025, SERIAL)
                .await;
            let calls = history.lock().unwrap();
            if mode == "ok" {
                assert!(result.is_ok(), "{result:?}");
                assert_eq!(calls.len(), 7);
                assert!(calls[6].contains("department=\"4\""));
                assert!(calls[6].contains("paymentType=\"2\" index=\"3\""));
            } else {
                assert!(matches!(result, Err(Failure::BeforeSend(_))));
                assert!(!calls.iter().any(|s| s.contains("printerFiscalReceipt")));
            }
        }
    }

    #[tokio::test]
    async fn manual_mapping_only_relaxes_kind_and_never_programs_the_printer() {
        for mode in [
            "strict",
            "manual",
            "bad_vat",
            "missing",
            "unknown",
            "bad_id",
            "wrong_serial",
        ] {
            let mut rt = register(2, 2);
            rt.parts_department = 1;
            if mode != "strict" {
                rt.enforce_department_kind = false;
            }
            let data = format!(
                "02{:<20}{}0{}0000000000000PZ{}0000",
                "ASSISTENZA",
                "0".repeat(27),
                if mode == "bad_vat" { "19" } else { "01" },
                if mode == "unknown" { '9' } else { '0' }
            );
            assert_eq!(data.chars().count(), 72);
            let mut script = vec![
                ok(response(&format!("<serialNumber>{SERIAL}</serialNumber>"))),
                match mode {
                    "missing" => None,
                    "bad_id" => department_reply(3, false),
                    _ => parameter_reply("4202", &data),
                },
                department_reply(1, true),
            ];
            script.extend(replies(ok(sale_response())));
            let (printer, history) = mock(script).await;
            let items = [
                item("Assistenza", 5000),
                WorkItem {
                    kind: Some(WorkKind::Part),
                    ..item("Cavo", 2025)
                },
            ];
            let serial = if mode == "wrong_serial" {
                "99IEB000456"
            } else {
                SERIAL
            };
            let result = printer
                .issue_checked(&rt, "card", &items, 7025, serial)
                .await;
            let calls = history.lock().unwrap();
            assert!(!calls.iter().any(|c| c.contains("command=\"4002\"")));
            let sales = calls
                .iter()
                .filter(|s| s.contains("<printerFiscalReceipt>"))
                .collect::<Vec<_>>();
            if mode == "manual" {
                assert!(result.is_ok(), "{result:?}");
                assert_eq!(sales.len(), 1);
                assert!(calls[1].contains("command=\"4202\" data=\"02\""));
                assert!(calls[2].contains("command=\"4202\" data=\"01\""));
                assert!(sales[0].contains("department=\"2\""));
                assert!(sales[0].contains("department=\"1\""));
                assert!(sales[0].contains("paymentType=\"2\" index=\"3\""));
            } else {
                assert!(matches!(result, Err(Failure::BeforeSend(_))), "{mode}");
                assert!(sales.is_empty(), "{mode}");
            }
        }
    }

    #[tokio::test]
    async fn loopback_confirms_one_sale_after_identity_and_status() {
        let (printer, history) = mock(replies(ok(sale_response()))).await;
        let receipt = printer.sell(2, &order(), 7025, SERIAL).await.unwrap();
        assert_eq!(receipt.serial, SERIAL);
        let calls = history.lock().unwrap();
        assert_eq!(calls.len(), 4);
        assert!(calls[0].contains("getSerialNumber"));
        assert!(calls[1].contains("statusType=\"1\""));
        assert!(calls[2].contains("statusType=\"0\""));
        assert!(calls[3].contains(&order()));
    }

    #[tokio::test]
    async fn lost_reply_redirect_or_incomplete_confirmation_never_replay() {
        let redirect="HTTP/1.1 307 Temporary Redirect\r\nLocation: /cgi-bin/fpmate.cgi\r\nContent-Length: 0\r\n\r\n".to_string();
        for reply in [
            None,
            Some(redirect),
            ok(response(BASIC)),
            ok("x".repeat(MAX_REPLY + 1)),
        ] {
            let (printer, history) = mock(replies(reply)).await;
            assert!(matches!(
                printer.sell(2, &order(), 7025, "").await,
                Err(Failure::Unknown(_))
            ));
            let calls = history.lock().unwrap();
            assert_eq!(calls.len(), 4);
            assert_eq!(
                calls
                    .iter()
                    .filter(|s| s.contains("<printerFiscalReceipt>"))
                    .count(),
                1
            );
        }
    }

    #[tokio::test]
    async fn wrong_printer_or_open_receipt_never_sells() {
        for (expected, status) in [("99IEB000456", "00110"), ("", "00130")] {
            let mut script = replies(None);
            script[2] = ok(response(&BASIC.replace("00110", status)));
            let (printer, history) = mock(script).await;
            assert!(matches!(
                printer.sell(2, &order(), 7025, expected).await,
                Err(Failure::BeforeSend(_))
            ));
            assert_eq!(history.lock().unwrap().len(), 3);
        }
    }
}
