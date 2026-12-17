//! Port of sync_all.go's normalization, Union-Find matching, enrichment and device
//! inference. Inputs remain untouched; invalid JSON/duplicate repair IDs abort atomically.
//! Unlike the historical scripts this utility never swaps over a live database.
use crate::*;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::Path,
    sync::LazyLock,
};
static EMAIL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$").unwrap());
static EMAIL_FIND: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}").unwrap());
static PIN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:pin|pass(?:word)?|pwd|pasw|pas|segno|psw)[: \t]+([a-zA-Z0-9@#._!* \t-]{2,30})",
    )
    .unwrap()
});
static BACKUP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(salva(?:re)?\s+[^,\r\n.]+|backup\s+[^,\r\n.]+|passaggio\s+dati[^,\r\n.]+|recuper(?:o)?\s+foto[^,\r\n.]+|foto\s+e\s+dati[^,\r\n.]+|tenere\s+i\s+dati[^,\r\n.]+|trasferire\s+[^,\r\n.]+)").unwrap()
});
static IPHONE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)iphone\s*(\d+(\s*(pro\s*max|pro|plus|mini))?|[xsr]+)").unwrap()
});
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NormalizedProfile {
    pub source: String,
    pub customer: Customer,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct SyncReport {
    pub source_customers: usize,
    pub canonical_customers: usize,
    pub duplicates_merged: usize,
    pub repairs: usize,
    pub linked_existing: usize,
    pub extracted_pins: usize,
    pub extracted_backups: usize,
    pub extracted_emails: usize,
    pub destination: String,
    pub verified: bool,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct SemanticReport {
    pub repair_count: usize,
    pub potential_pin_fields: usize,
    pub potential_backup_fields: usize,
    pub potential_email_fields: usize,
    pub categories: BTreeMap<String, usize>,
    pub states: BTreeMap<i64, usize>,
}

pub fn clean_phone(raw: &str) -> (String, String) {
    let raw = raw.trim();
    if ["", "non ha", "nessuno", "no", "0", "000"].contains(&raw.to_lowercase().as_str()) {
        return Default::default();
    }
    let mut digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    if digits.starts_with("0039") && digits.len() > 12 {
        digits = digits[4..].into()
    } else if digits.starts_with("39") && digits.len() >= 12 {
        digits = digits[2..].into()
    }
    if !(6..=13).contains(&digits.len()) || digits.chars().all(|c| Some(c) == digits.chars().next())
    {
        return Default::default();
    }
    if digits.starts_with('3') && digits.len() >= 9 {
        if digits.len() > 10 {
            digits.truncate(10)
        }
        (digits, String::new())
    } else {
        (String::new(), digits)
    }
}
pub fn clean_email(raw: &str) -> String {
    let s = raw.trim().to_lowercase();
    if !EMAIL.is_match(&s)
        || ["nonha", "nessun", "example.com"]
            .iter()
            .any(|v| s.contains(v))
        || s.starts_with("no@")
        || s.starts_with("aaa@")
    {
        String::new()
    } else {
        s
    }
}
pub fn clean_fiscal_code(raw: &str) -> String {
    let s = raw.trim().to_uppercase().replace([' ', '-', '.'], "");
    if (s.len() == 16 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        || (s.len() == 11 && s.chars().all(|c| c.is_ascii_digit()) && s != "00000000000")
    {
        s
    } else {
        String::new()
    }
}
pub fn clean_vat(raw: &str) -> String {
    let s: String = raw.chars().filter(char::is_ascii_digit).collect();
    if s.len() == 11 && s != "00000000000" {
        s
    } else {
        String::new()
    }
}
pub fn title(raw: &str) -> String {
    let upper = [
        "SRL", "S.R.L.", "SRLS", "SNC", "S.N.C.", "SPA", "S.P.A.", "SAS", "S.A.S.", "ARCI",
        "ONLUS", "PC", "II", "III", "UIL", "CISL", "CGIL", "APS", "ASD", "SDH", "SOECOS",
    ];
    raw.split_whitespace()
        .map(|word| {
            let u = word.to_uppercase();
            if upper.contains(&u.as_str()) {
                u
            } else {
                let lower = word.to_lowercase();
                let mut chars = lower.chars();
                match chars.next() {
                    Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                    None => String::new(),
                }
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}
pub fn clean_name(first: &str, second: &str) -> String {
    let first = first.trim();
    let second = second.trim();
    let joined = if !second.is_empty() && !first.to_lowercase().contains(&second.to_lowercase()) {
        format!("{first} {second}")
    } else {
        first.into()
    };
    let cleaned = joined.trim_matches(['\"', '\'', '-', ',', '.', ' ']);
    if cleaned.is_empty() {
        "Cliente Anonimo".into()
    } else {
        title(cleaned)
    }
}
pub fn clean_city(raw: &str) -> String {
    let raw = raw.trim().trim_matches(['\"', '\'', '-', ',', '.', ' ']);
    let lower = raw.to_lowercase();
    if lower.contains("ventutr") || lower == "venturina" {
        return "Venturina Terme".into();
    }
    match lower.as_str() {
        "piombino" | "piombno" | "piomibno" => "Piombino".into(),
        "campiglia" => "Campiglia Marittima".into(),
        "s.vincenzo" | "san vincenzo" => "San Vincenzo".into(),
        _ => title(raw),
    }
}
fn clean_address(raw: &str, civic: &str) -> String {
    if !civic.trim().is_empty() && !raw.contains(civic.trim()) {
        title(&format!("{}, {}", raw.trim(), civic.trim()))
    } else {
        title(raw)
    }
}
pub fn classify_customer(name: &str, vat: &str, cf: &str, pec: &str) -> String {
    if !vat.is_empty()
        || !pec.is_empty()
        || (cf.len() == 11 && cf.chars().all(|c| c.is_ascii_digit()))
    {
        return "Azienda".into();
    }
    let tokens = [
        " srl",
        " s.r.l",
        " srls",
        " snc",
        " s.n.c",
        " sas",
        " s.a.s",
        " spa",
        " s.p.a",
        " studio ",
        " ditta ",
        " impresa ",
        " societa",
        " società",
        " cooperativa",
        " coop ",
        " circolo ",
        " arci ",
        " associazione",
        " comune ",
        " istituto ",
        " parrocchia",
        " fondazione",
        " consorzio",
        " hotel ",
        " ristorante",
        " pizzeria",
        " bar ",
        " pescheria",
        " perscheria",
        " farmacia",
        " autoscuola",
        " carrozzeria",
        " officina",
        " agenzia ",
        " immobiliare",
        " cisl",
        " uil ",
        " cgil",
        " onlus",
        " aps ",
        " asd ",
        " soecos",
        " bisped",
        " bisp&d",
        " tabaccheria",
        " macelleria",
        " panificio",
        " elettrotecnica",
        " edil",
        " trasporti",
        " condominio",
        " pro loco",
    ];
    let name = format!(" {} ", name.to_lowercase());
    if tokens.iter().any(|t| name.contains(t)) {
        "Azienda".into()
    } else {
        "Privato".into()
    }
}
pub fn names_share_word(a: &str, b: &str) -> bool {
    if a.is_empty() || b.is_empty() || a == "Cliente Anonimo" || b == "Cliente Anonimo" {
        return false;
    }
    let a = a.to_lowercase();
    let b = b.to_lowercase();
    a.split_whitespace()
        .filter(|w| w.len() >= 3)
        .any(|x| b.split_whitespace().any(|y| y.len() >= 3 && x == y))
}
/// Extraction is additive: the original defect is retained, so it remains private.
pub fn extract_semantics(defect: &str) -> (String, String, String) {
    let pin = PIN
        .captures(defect)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim())
        .filter(|p| {
            !p.to_lowercase().starts_with("aggio")
                && !p.to_lowercase().contains("dati")
                && p.len() <= 30
        })
        .unwrap_or_default()
        .into();
    let backup = BACKUP
        .find(defect)
        .map(|m| m.as_str().trim())
        .unwrap_or_default()
        .into();
    let email = EMAIL_FIND
        .find(defect)
        .map(|m| clean_email(m.as_str()))
        .unwrap_or_default();
    (pin, backup, email)
}
pub fn infer_device(
    category_id: &str,
    brand_id: &str,
    model: &str,
    defect: &str,
    notes: &str,
) -> (String, String, String) {
    let mut brand = match brand_id.trim().to_uppercase().as_str() {
        "APL" => "Apple",
        "SAM" => "Samsung",
        "HP" => "HP",
        "LEN" => "Lenovo",
        "ASU" => "Asus",
        "ACE" => "Acer",
        "XIA" => "Xiaomi",
        "HUAWEI" => "Huawei",
        "SON" => "Sony",
        "TOS" => "Toshiba",
        "NIN" => "Nintendo",
        "MS" => "Microsoft",
        "ASS" => "Assemblato",
        _ => brand_id.trim(),
    }
    .to_owned();
    let text = format!("{defect} {notes} {model} {brand}").to_lowercase();
    let contains = |words: &[&str]| words.iter().any(|word| text.contains(word));
    if brand.is_empty() {
        for (label, words) in [
            ("Apple", vec!["iphone", "ipad", "macbook", "imac", "apple"]),
            ("Samsung", vec!["samsung", "galaxy"]),
            ("Huawei", vec!["huawei", "honor"]),
            ("Xiaomi", vec!["xiaomi", "redmi", "poco"]),
            ("Lenovo", vec!["thinkpad", "ideapad", "lenovo"]),
            ("Asus", vec!["asus", "zenbook", "vivobook"]),
            ("HP", vec!["hp ", "pavilion", "probook"]),
            ("Acer", vec!["acer", "aspire", "swift"]),
            ("Sony", vec!["playstation", "ps4", "ps5", "sony"]),
            ("Nintendo", vec!["nintendo", "switch"]),
            ("Microsoft", vec!["xbox"]),
            ("Toshiba", vec!["toshiba"]),
            ("Dell", vec!["dell"]),
        ] {
            if contains(&words) {
                brand = label.into();
                break;
            }
        }
    }
    let mut category = match category_id.trim().to_uppercase().as_str() {
        "CEL" => "Smartphone",
        "TAB" => "Tablet",
        "NOB" | "COM" => "Computer",
        _ => "",
    }
    .to_owned();
    if contains(&["playstation", "ps4", "ps5", "nintendo", "switch", "xbox"]) {
        category = "Console".into()
    } else if category.is_empty() {
        category = if contains(&[
            "iphone",
            "smartphone",
            "cellulare",
            "galaxy s",
            "galaxy a",
            "redmi",
        ]) {
            "Smartphone"
        } else if contains(&["ipad", "tablet"]) {
            "Tablet"
        } else {
            "Computer"
        }
        .into()
    }
    let model = if ["", "VAR", "NOB", "CEL", "COM", "TAB"].contains(&model.trim()) {
        if text.contains("chromebook") {
            "Chromebook".into()
        } else if text.contains("iphone") {
            IPHONE
                .find(defect)
                .map(|m| title(m.as_str()))
                .unwrap_or_else(|| "iPhone".into())
        } else if text.contains("ipad") {
            "iPad".into()
        } else if text.contains("macbook") {
            "MacBook".into()
        } else if text.contains("switch") {
            "Nintendo Switch".into()
        } else if contains(&["ps5", "playstation 5"]) {
            "PlayStation 5".into()
        } else if contains(&["ps4", "playstation 4"]) {
            "PlayStation 4".into()
        } else {
            match category_id.trim().to_uppercase().as_str() {
                "NOB" => "PC Portatile",
                "CEL" => "Smartphone",
                "COM" => "PC Fisso",
                "TAB" => "Tablet",
                _ => "Dispositivo",
            }
            .into()
        }
    } else {
        model.trim().into()
    };
    (category, brand, model)
}
fn text(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}
fn first(values: impl IntoIterator<Item = String>) -> String {
    values
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or_default()
}
fn normalize_profile(v: &Value, danea: bool) -> NormalizedProfile {
    let source = if danea { "DANEA" } else { "SA" };
    let phone_fields = if danea {
        vec!["cell", "tel"]
    } else {
        vec!["mobile1", "mobile2", "phone1", "phone2"]
    };
    let phones: Vec<_> = phone_fields
        .iter()
        .map(|k| clean_phone(&text(v, k)))
        .collect();
    let mobile = first(phones.iter().map(|p| p.0.clone()));
    let phone = first(phones.iter().map(|p| p.1.clone()));
    let pec = if danea {
        clean_email(&text(v, "pec"))
    } else {
        String::new()
    };
    let email = if danea {
        first([clean_email(&text(v, "email")), pec.clone()])
    } else {
        first([
            clean_email(&text(v, "email1")),
            clean_email(&text(v, "email2")),
        ])
    };
    let cf = clean_fiscal_code(&text(v, "fiscal_code"));
    let mut vat = clean_vat(&text(v, "vat_no"));
    if vat.is_empty() && cf.len() == 11 {
        vat = cf.clone()
    }
    let name = if danea {
        clean_name(&text(v, "name"), "")
    } else {
        clean_name(&text(v, "name1"), &text(v, "name2"))
    };
    let id = if danea {
        format!("DAN-{}", text(v, "id"))
    } else {
        text(v, "id")
    };
    let customer_type = classify_customer(&name, &vat, &cf, &pec);
    NormalizedProfile {
        source: source.into(),
        customer: Customer {
            id,
            name,
            customer_type,
            mobile,
            phone,
            email,
            city: clean_city(&text(v, "city")),
            address: clean_address(
                &text(v, "address"),
                if danea {
                    ""
                } else {
                    v["civic"].as_str().unwrap_or_default()
                },
            ),
            fiscal_code: cf,
            vat_no: vat,
            notes: text(v, "notes").trim().into(),
            created_at: local_now(),
            ..Default::default()
        },
    }
}
struct UnionFind(Vec<usize>);
impl UnionFind {
    fn new(n: usize) -> Self {
        Self((0..n).collect())
    }
    fn find(&mut self, i: usize) -> usize {
        if self.0[i] != i {
            self.0[i] = self.find(self.0[i]);
        }
        self.0[i]
    }
    fn union(&mut self, a: usize, b: usize) {
        let a = self.find(a);
        let b = self.find(b);
        self.0[a.max(b)] = a.min(b);
    }
}
/// Deterministic canonical IDs retain the first SmartAssist ID in input order.
pub fn disambiguate(profiles: &[NormalizedProfile]) -> (Vec<Customer>, HashMap<String, String>) {
    let mut uf = UnionFind::new(profiles.len());
    let mut email_freq = HashMap::<String, usize>::new();
    for p in profiles {
        if !p.customer.email.is_empty() {
            *email_freq.entry(p.customer.email.clone()).or_default() += 1
        }
    }
    let mut exact = HashMap::<String, usize>::new();
    let mut mobiles = HashMap::<String, Vec<usize>>::new();
    let mut emails = HashMap::<String, Vec<usize>>::new();
    for (i, p) in profiles.iter().enumerate() {
        let c = &p.customer;
        let mut keys = vec![];
        if !c.fiscal_code.is_empty() {
            keys.push(format!("CF:{}", c.fiscal_code))
        }
        if !c.vat_no.is_empty() {
            keys.push(format!("VAT:{}", c.vat_no))
        }
        if !c.phone.is_empty() && !c.name.is_empty() && !c.city.is_empty() {
            keys.push(format!(
                "TEL:{}|{}|{}",
                c.name.to_lowercase(),
                c.phone,
                c.city.to_lowercase()
            ))
        }
        if !c.name.is_empty() && c.address.len() > 5 && !c.city.is_empty() {
            keys.push(format!(
                "ADR:{}|{}|{}",
                c.name.to_lowercase(),
                c.address.to_lowercase(),
                c.city.to_lowercase()
            ))
        }
        for key in keys {
            if let Some(prev) = exact.get(&key) {
                uf.union(*prev, i)
            } else {
                exact.insert(key, i);
            }
        }
        if !c.mobile.is_empty() {
            mobiles.entry(c.mobile.clone()).or_default().push(i)
        }
        if !c.email.is_empty() && email_freq.get(&c.email).copied().unwrap_or(0) <= 4 {
            emails.entry(c.email.clone()).or_default().push(i)
        }
    }
    for indices in mobiles.values().chain(emails.values()) {
        for a in 0..indices.len() {
            for b in a + 1..indices.len() {
                if names_share_word(
                    &profiles[indices[a]].customer.name,
                    &profiles[indices[b]].customer.name,
                ) {
                    uf.union(indices[a], indices[b]);
                }
            }
        }
    }
    let mut groups = BTreeMap::<usize, Vec<usize>>::new();
    for i in 0..profiles.len() {
        groups.entry(uf.find(i)).or_default().push(i);
    }
    let mut customers = Vec::new();
    let mut mapping = HashMap::new();
    for indices in groups.values() {
        let first_sa = indices
            .iter()
            .copied()
            .find(|i| profiles[*i].source == "SA")
            .unwrap_or(indices[0]);
        let id = profiles[first_sa].customer.id.clone();
        let mut out = Customer {
            id: id.clone(),
            customer_type: "Privato".into(),
            created_at: local_now(),
            ..Default::default()
        };
        let mut notes = Vec::new();
        let mut merged = Vec::new();
        for i in indices {
            let p = &profiles[*i];
            merged.push(p.customer.id.clone());
            mapping.insert(p.customer.id.clone(), id.clone());
            if p.customer.customer_type == "Azienda" {
                out.customer_type = "Azienda".into()
            }
        }
        for p in indices
            .iter()
            .map(|i| &profiles[*i])
            .filter(|p| p.source == "DANEA")
            .chain(indices.iter().map(|i| &profiles[*i]))
        {
            let c = &p.customer;
            if c.name != "Cliente Anonimo" && c.name.len() > out.name.len() {
                out.name = c.name.clone()
            }
            for (to, from) in [
                (&mut out.mobile, &c.mobile),
                (&mut out.phone, &c.phone),
                (&mut out.email, &c.email),
                (&mut out.city, &c.city),
                (&mut out.fiscal_code, &c.fiscal_code),
                (&mut out.vat_no, &c.vat_no),
            ] {
                if to.is_empty() {
                    *to = from.clone()
                }
            }
            if c.address.len() > out.address.len() {
                out.address = c.address.clone()
            }
            if !c.notes.is_empty() && !notes.contains(&c.notes) {
                notes.push(c.notes.clone());
            }
        }
        if out.name.is_empty() {
            out.name = "Cliente Anonimo".into()
        }
        out.notes = notes.join(" | ");
        out.merged_ids = merged.join(",");
        customers.push(out);
    }
    (customers, mapping)
}

/// Aggregate-only semantic analysis: never prints sample PINs, emails or free text.
pub fn analyze_repairs(raw: &[Value]) -> SemanticReport {
    let mut report = SemanticReport {
        repair_count: raw.len(),
        ..Default::default()
    };
    for r in raw {
        let defect = text(r, "defect");
        let (pin, backup, email) = extract_semantics(&defect);
        report.potential_pin_fields += usize::from(!pin.is_empty());
        report.potential_backup_fields += usize::from(!backup.is_empty());
        report.potential_email_fields += usize::from(!email.is_empty());
        let (cat, _, _) = infer_device(
            &text(r, "category_id"),
            &text(r, "brand_id"),
            &text(r, "model"),
            &defect,
            &text(r, "internal_notes"),
        );
        *report.categories.entry(cat).or_default() += 1;
        *report
            .states
            .entry(r["state_id"].as_i64().unwrap_or(100))
            .or_default() += 1;
    }
    report
}
pub fn read_jsonl(path: impl AsRef<Path>) -> Result<Vec<Value>> {
    let content = std::fs::read_to_string(path)?;
    let mut rows = Vec::new();
    for (index, line) in content.lines().enumerate() {
        let line = line.trim_start_matches('\u{feff}').trim();
        if line.is_empty() {
            continue;
        }
        let value: Value = serde_json::from_str(line).map_err(|_| {
            Error::Validation(format!(
                "JSONL non valido alla riga {}; importazione annullata",
                index + 1
            ))
        })?;
        if !value.is_object() {
            return Err(Error::Validation(format!(
                "Record JSONL non oggetto alla riga {}",
                index + 1
            )));
        }
        rows.push(value);
    }
    Ok(rows)
}
/// Expected files are exactly those consumed by historical sync_all.go. Direct Access
/// and proprietary Danea database connectors were never provided; export to JSONL first.
pub async fn sync_jsonl(
    directory: impl AsRef<Path>,
    destination: impl AsRef<Path>,
    key: [u8; 32],
) -> Result<SyncReport> {
    let directory = directory.as_ref();
    let destination = destination.as_ref();
    if destination.exists() {
        return Err(Error::Conflict("La destinazione esiste già".into()));
    }
    let sa = read_jsonl(directory.join("raw_customers.jsonl"))?;
    let danea = read_jsonl(directory.join("danea_customers.jsonl"))?;
    let raw_repairs = read_jsonl(directory.join("raw_repairs.jsonl"))?;
    let profiles: Vec<_> = sa
        .iter()
        .map(|v| normalize_profile(v, false))
        .chain(danea.iter().map(|v| normalize_profile(v, true)))
        .collect();
    if profiles
        .iter()
        .any(|p| p.customer.id.is_empty() || p.customer.id == "DAN-")
    {
        return Err(Error::Validation("ID anagrafica sorgente mancante".into()));
    }
    let (mut customers, mapping) = disambiguate(&profiles);
    let mut by_id: HashMap<_, _> = customers
        .iter()
        .enumerate()
        .map(|(i, c)| (c.id.clone(), i))
        .collect();
    let mut by_mobile = HashMap::new();
    let mut by_cf = HashMap::new();
    let mut by_email = HashMap::new();
    let mut by_name = HashMap::new();
    let mut email_freq = HashMap::<String, usize>::new();
    for p in &profiles {
        if !p.customer.email.is_empty() {
            *email_freq.entry(p.customer.email.clone()).or_default() += 1
        }
    }
    for c in &customers {
        if !c.mobile.is_empty() {
            by_mobile.insert(c.mobile.clone(), c.id.clone());
        }
        if !c.fiscal_code.is_empty() {
            by_cf.insert(c.fiscal_code.clone(), c.id.clone());
        }
        if !c.email.is_empty() && email_freq.get(&c.email).copied().unwrap_or(0) <= 4 {
            by_email.insert(c.email.clone(), c.id.clone());
        }
        if c.name != "Cliente Anonimo" {
            by_name.insert(c.name.to_lowercase(), c.id.clone());
        }
    }
    let mut report = SyncReport {
        source_customers: profiles.len(),
        canonical_customers: customers.len(),
        duplicates_merged: profiles.len() - customers.len(),
        repairs: raw_repairs.len(),
        destination: destination.to_string_lossy().into(),
        ..Default::default()
    };
    let mut repairs = Vec::new();
    let mut used_tracking = BTreeSet::new();
    let mut used_ids = BTreeSet::new();
    for raw in &raw_repairs {
        let year = raw["year"].as_i64().unwrap_or(0);
        let number = raw["number"].as_i64().unwrap_or(0);
        if year <= 0 || number <= 0 {
            return Err(Error::Validation(
                "Anno/numero scheda sorgente non valido".into(),
            ));
        }
        let id = first([text(raw, "id_rpr"), format!("{year}-{number:05}")]);
        if !used_ids.insert(id.clone()) {
            return Err(Error::Conflict(
                "ID riparazione duplicato nei dati sorgente: nessun dato pubblicato".into(),
            ));
        }
        let mut name = clean_name(&text(raw, "customer_name1"), &text(raw, "customer_name2"));
        let m1 = clean_phone(&text(raw, "mobile"));
        let m2 = clean_phone(&text(raw, "phone"));
        let mut mobile = first([m1.0, m2.0]);
        let mut phone = first([m1.1, m2.1]);
        let mut email = clean_email(&text(raw, "email"));
        let cf = clean_fiscal_code(&text(raw, "fiscal_code"));
        let vat = clean_vat(&text(raw, "vat_no"));
        let city = clean_city(&text(raw, "city"));
        let address = clean_address(&text(raw, "address"), "");
        let defect = text(raw, "defect").trim().to_owned();
        let (pin_ex, backup, email_ex) = extract_semantics(&defect);
        let mut pin = text(raw, "pin").trim().to_owned();
        if pin.is_empty() && !pin_ex.is_empty() {
            pin = pin_ex;
            report.extracted_pins += 1;
        }
        if !backup.is_empty() {
            report.extracted_backups += 1;
        }
        if email.is_empty() && !email_ex.is_empty() {
            email = email_ex;
            report.extracted_emails += 1;
        }
        let found = mapping
            .get(&text(raw, "id_cust"))
            .or_else(|| by_mobile.get(&mobile))
            .or_else(|| by_cf.get(&cf))
            .or_else(|| by_email.get(&email))
            .or_else(|| by_name.get(&name.to_lowercase()))
            .cloned();
        let mut customer_type = classify_customer(&name, &vat, &cf, "");
        let customer_id;
        if let Some(id) = found {
            report.linked_existing += 1;
            let c = &mut customers[*by_id
                .get(&id)
                .ok_or_else(|| Error::Validation("Mappatura anagrafica incompleta".into()))?];
            if name == "Cliente Anonimo"
                || (c.name.len() > name.len()
                    && c.name
                        .to_lowercase()
                        .contains(&name.split_whitespace().next().unwrap_or("").to_lowercase()))
            {
                name = c.name.clone()
            }
            if mobile.is_empty() {
                mobile = c.mobile.clone()
            }
            if phone.is_empty() {
                phone = c.phone.clone()
            }
            if email.is_empty() {
                email = c.email.clone()
            }
            customer_type = c.customer_type.clone();
            for (to, from) in [
                (&mut c.mobile, &mobile),
                (&mut c.phone, &phone),
                (&mut c.email, &email),
                (&mut c.city, &city),
                (&mut c.address, &address),
            ] {
                if to.is_empty() {
                    *to = from.clone()
                }
            }
            if !c.mobile.is_empty() {
                by_mobile.insert(c.mobile.clone(), id.clone());
            }
            customer_id = id;
        } else {
            customer_id = format!("CUST-{year}-{number:04}");
            if by_id.contains_key(&customer_id) {
                return Err(Error::Conflict("Collisione ID nuovo cliente".into()));
            }
            let c = Customer {
                id: customer_id.clone(),
                name: name.clone(),
                customer_type: customer_type.clone(),
                mobile: mobile.clone(),
                phone: phone.clone(),
                email: email.clone(),
                city,
                address,
                fiscal_code: cf,
                vat_no: vat,
                created_at: local_now(),
                ..Default::default()
            };
            by_id.insert(customer_id.clone(), customers.len());
            customers.push(c);
            if !mobile.is_empty() {
                by_mobile.insert(mobile.clone(), customer_id.clone());
            }
            if name != "Cliente Anonimo" {
                by_name.insert(name.to_lowercase(), customer_id.clone());
            }
        }
        let (category, brand, model) = infer_device(
            &text(raw, "category_id"),
            &text(raw, "brand_id"),
            &text(raw, "model"),
            &defect,
            &text(raw, "internal_notes"),
        );
        let mut tracking = text(raw, "tracking_code").trim().to_owned();
        if tracking.is_empty() || used_tracking.contains(&tracking) {
            tracking = format!("TRK-{year}-{number:04}");
            if used_tracking.contains(&tracking) {
                tracking = format!("{tracking}-{}", repairs.len());
            }
        }
        used_tracking.insert(tracking.clone());
        let created = first([text(raw, "created_at"), format!("{year}-01-01")]);
        let state = raw["state_id"]
            .as_i64()
            .filter(|id| *id != 0)
            .unwrap_or(100);
        repairs.push(Repair {
            id,
            year,
            number,
            created_at: created.clone(),
            updated_at: created,
            state_id: state,
            customer_id,
            customer_name: name,
            customer_type,
            mobile,
            phone,
            email,
            device_category: category,
            brand,
            model,
            serial: text(raw, "serial").trim().into(),
            accessories: text(raw, "accessories").trim().into(),
            pin,
            defect,
            backup_data: backup,
            resolution: text(raw, "resolution").trim().into(),
            return_notes: text(raw, "return_notes").trim().into(),
            quote_amount: raw["quote_amount"].as_f64().unwrap_or(0.0),
            advance_amount: raw["advance_amount"].as_f64().unwrap_or(0.0),
            total_amount: raw["total_amount"].as_f64().unwrap_or(0.0),
            tracking_code: tracking,
            ..Default::default()
        });
    }
    if let Some(dir) = destination.parent() {
        if !dir.as_os_str().is_empty() {
            tokio::fs::create_dir_all(dir).await?;
        }
    }
    let staging = destination.with_file_name(format!(
        ".birdesk-sync-{}.db",
        uuid::Uuid::new_v4().simple()
    ));
    let app = SmartAssist::open(&staging, key).await?;
    let mut tx = app.pool.begin().await?;
    sqlx::query("CREATE TABLE IF NOT EXISTS legacy_raw_records(source TEXT NOT NULL,position INTEGER NOT NULL,encrypted_json TEXT NOT NULL,PRIMARY KEY(source,position))").execute(&mut *tx).await?;
    // Every original raw field is retained encrypted, including fields not represented by the old UI.
    for (source, values) in [
        ("smartassist_customers", &sa),
        ("danea_customers", &danea),
        ("repairs", &raw_repairs),
    ] {
        for (i, v) in values.iter().enumerate() {
            let aad = format!("legacy:{source}:{i}");
            let enc = app.secrets.seal(&aad, &serde_json::to_string(v)?)?;
            sqlx::query(
                "INSERT INTO legacy_raw_records(source,position,encrypted_json) VALUES(?,?,?)",
            )
            .bind(source)
            .bind(i as i64)
            .bind(enc)
            .execute(&mut *tx)
            .await?;
        }
    }
    for c in &customers {
        sqlx::query("INSERT INTO customers(id,name,customer_type,mobile,phone,email,city,address,fiscal_code,vat_no,notes,merged_ids,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(&c.id).bind(&c.name).bind(&c.customer_type).bind(&c.mobile).bind(&c.phone).bind(&c.email).bind(&c.city).bind(&c.address).bind(&c.fiscal_code).bind(&c.vat_no).bind(&c.notes).bind(&c.merged_ids).bind(&c.created_at).execute(&mut *tx).await?;
    }
    for r in &repairs {
        sqlx::query("INSERT INTO repairs(id,year,number,created_at,updated_at,state_id,customer_id,customer_name,customer_type,mobile,phone,email,device_category,brand,model,serial,accessories,pin,defect,backup_data,resolution,return_notes,quote_amount,advance_amount,total_amount,tracking_code) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(&r.id).bind(r.year).bind(r.number).bind(&r.created_at).bind(&r.updated_at).bind(r.state_id).bind(&r.customer_id).bind(&r.customer_name).bind(&r.customer_type).bind(&r.mobile).bind(&r.phone).bind(&r.email).bind(&r.device_category).bind(&r.brand).bind(&r.model).bind(&r.serial).bind(&r.accessories).bind(app.secrets.seal(&r.id,&r.pin)?).bind(&r.defect).bind(&r.backup_data).bind(&r.resolution).bind(&r.return_notes).bind(r.quote_amount).bind(r.advance_amount).bind(r.total_amount).bind(&r.tracking_code).execute(&mut *tx).await?;
    }
    // This fresh staging archive has only legacy tickets. Their updated_at
    // was synthesized from created_at, not a confirmed status change.
    sqlx::query("UPDATE repair_state_clock SET entered_at=?,estimated=1")
        .bind(local_now())
        .execute(&mut *tx)
        .await?;
    let metadata = directory.join("initial_data.json");
    if metadata.exists() {
        let value: Value = serde_json::from_slice(&tokio::fs::read(metadata).await?)?;
        if let Some(shop) = value.get("shop") {
            let c: ShopConfig = serde_json::from_value(shop.clone())?;
            c.save_branding(&mut tx).await?;
            sqlx::query("UPDATE shop_config SET name=?,tagline=?,address=?,vat=?,phone=?,email=?,sms_text=? WHERE id=1").bind(c.name).bind(c.tagline).bind(c.address).bind(c.vat).bind(c.phone).bind(c.email).bind(c.sms_text).execute(&mut *tx).await?;
        }
    }
    tx.commit().await?;
    migration::verify_integrity(&app.pool).await?;
    let counts = app.data_proof().await?;
    if counts["customers"].rows != customers.len() as i64
        || counts["repairs"].rows != repairs.len() as i64
    {
        return Err(Error::Conflict(
            "Verifica conteggi importazione fallita".into(),
        ));
    }
    sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
        .execute(&app.pool)
        .await?;
    app.close().await;
    tokio::fs::hard_link(&staging, destination).await?;
    tokio::fs::remove_file(staging).await?;
    migration::private_file(destination)?;
    report.canonical_customers = customers.len();
    report.verified = true;
    migration::write_private(
        &destination.with_extension("sync.json"),
        &serde_json::to_vec_pretty(&report)?,
    )
    .await?;
    Ok(report)
}
