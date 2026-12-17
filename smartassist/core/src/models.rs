use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Principal {
    pub id: String,
    pub name: String,
    pub is_admin: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ShopConfig {
    pub name: String,
    pub tagline: String,
    pub address: String,
    pub vat: String,
    pub phone: String,
    pub email: String,
    pub sms_text: String,
    // Omitted fields and null leave each setting untouched. An empty string
    // explicitly clears it, even on a shop with historical branding.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub logo_data_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub website_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub support_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terms_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pickup_notice: Option<String>,
    // Omission means a legacy client did not edit the event templates.
    // An explicitly empty map restores all built-in messages.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub whatsapp_templates: Option<BTreeMap<String, String>>,
}

impl ShopConfig {
    pub(crate) fn take_whatsapp_templates(
        &mut self,
    ) -> crate::Result<Option<BTreeMap<String, String>>> {
        let Some(mut templates) = self.whatsapp_templates.take() else {
            return Ok(None);
        };
        for (event, text) in &templates {
            validate_template(event, text)?;
        }
        templates.retain(|_, text| !text.trim().is_empty());
        Ok(Some(templates))
    }
}

fn validate_template(event: &str, body: &str) -> crate::Result<()> {
    use crate::Error;
    let required = match event {
        "estimate" => Some("[QUOTE]"),
        "appointment" => Some("[DATE]"),
        "parts" | "update" | "followup" | "second" | "final_reminder" | "unrepaired"
        | "reminder" => None,
        _ => return Err(Error::Validation("Evento WhatsApp sconosciuto.".into())),
    };
    if body.chars().count() > 480 || body.contains('\0') {
        return Err(Error::Validation(
            "Controlla il testo WhatsApp. Sono ammessi fino a 480 caratteri.".into(),
        ));
    }
    if body.trim().is_empty() {
        return Ok(());
    }
    let invalid = || Error::Validation("Segnaposto WhatsApp non valido per questo evento.".into());
    let mut rest = body;
    while let Some((prefix, placeholder)) = rest.split_once('[') {
        let (token, tail) = placeholder.split_once(']').ok_or_else(invalid)?;
        let allowed = match token {
            "NOME" | "SHOP" | "MODEL" | "ID_RPR_NO" | "PHONE" | "EMAIL" | "WEBSITE" | "SUPPORT"
            | "TERMS" => true,
            "QUOTE" => event == "estimate",
            "DATE" => event == "appointment",
            "DUE" => !matches!(event, "estimate" | "parts" | "update"),
            _ => false,
        };
        if prefix.contains(']') || !allowed {
            return Err(invalid());
        }
        rest = tail;
    }
    if rest.contains(']') {
        return Err(invalid());
    }
    if let Some(token) = required.filter(|token| !body.contains(token)) {
        return Err(Error::Validation(format!(
            "Inserisci {token} nel messaggio WhatsApp."
        )));
    }
    Ok(())
}

#[cfg(test)]
mod shop_template_tests {
    use super::*;

    #[test]
    fn placeholders_are_event_specific_and_required_values_cannot_be_omitted() {
        for event in [
            "estimate",
            "parts",
            "update",
            "followup",
            "second",
            "final_reminder",
            "unrepaired",
            "reminder",
            "appointment",
        ] {
            let required = match event {
                "estimate" => "[QUOTE]",
                "appointment" => "[DATE]",
                _ => "",
            };
            let base = format!(
                "[NOME] [SHOP] [MODEL] [ID_RPR_NO] [PHONE] [EMAIL] [WEBSITE] [SUPPORT] [TERMS] {required}"
            );
            assert!(validate_template(event, &base).is_ok());
            assert!(validate_template(event, "  \n").is_ok());
            for (token, allowed) in [
                ("[QUOTE]", event == "estimate"),
                ("[DATE]", event == "appointment"),
                ("[DUE]", !matches!(event, "estimate" | "parts" | "update")),
            ] {
                assert_eq!(
                    validate_template(event, &format!("{base} {token}")).is_ok(),
                    allowed
                );
            }
        }
        for (event, message) in [
            ("other", ""),
            ("estimate", "Preventivo"),
            ("appointment", "Ritiro"),
            ("followup", "[UNKNOWN]"),
            ("parts", "[nome]"),
            ("update", "[NOME"),
            ("second", "NOME]"),
            ("reminder", "[[MODEL]]"),
            ("unrepaired", "[SHOP]]"),
            ("final_reminder", "[ID_RPR_NO][PIN]"),
            ("parts", "x\0y"),
        ] {
            assert!(validate_template(event, message).is_err());
        }
        assert!(validate_template("parts", &"📱".repeat(480)).is_ok());
        assert!(validate_template("parts", &"à".repeat(481)).is_err());
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Customer {
    pub id: String,
    pub name: String,
    pub customer_type: String,
    pub mobile: String,
    pub phone: String,
    pub email: String,
    pub city: String,
    pub address: String,
    pub fiscal_code: String,
    pub vat_no: String,
    pub notes: String,
    pub merged_ids: String,
    pub created_at: String,
    pub total_repairs: i64,
    #[serde(skip_deserializing)]
    pub has_remote: bool,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub duplicate_group: Option<String>,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum WorkKind {
    Service,
    Part,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WorkItem {
    pub name: String,
    pub amount_cents: i64,
    // Older tickets have no classification. Never infer one from free text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<WorkKind>,
}

#[derive(Clone, Debug, Serialize)]
pub struct RepairEvent {
    pub at: String,
    pub actor_name: String,
    pub from_state_id: Option<i64>,
    pub state_id: i64,
    pub part_name: String,
    pub work_items: Vec<WorkItem>,
    pub total_cents: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Repair {
    pub id: String,
    pub year: i64,
    pub number: i64,
    pub created_at: String,
    pub updated_at: String,
    pub state_id: i64,
    pub state_name: String,
    pub state_color: String,
    #[serde(skip_deserializing)]
    pub state_since: String,
    #[serde(skip_deserializing)]
    pub state_since_approximate: bool,
    #[serde(skip_deserializing)]
    pub state_days: i64,
    #[serde(skip_deserializing)]
    pub alert: String,
    #[serde(skip_deserializing)]
    pub pickup_days: i64,
    #[serde(skip_deserializing)]
    pub pickup_notified_at: String,
    #[serde(skip_deserializing)]
    pub pickup_last_notified_at: String,
    #[serde(skip_deserializing)]
    pub pickup_overdue: bool,
    #[serde(skip_deserializing)]
    pub pickup_token: String,
    #[serde(skip_deserializing)]
    pub pickup_agreed_on: String,
    #[serde(skip_deserializing, skip_serializing_if = "Vec::is_empty")]
    pub pickup_history: Vec<serde_json::Value>,
    #[serde(skip_deserializing)]
    pub handover_document: String,
    #[serde(skip_deserializing)]
    pub epson_receipt: String,
    #[serde(skip_deserializing)]
    pub epson_pending: bool,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub history: Option<Vec<RepairEvent>>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub work_items: Option<Vec<WorkItem>>,
    pub workflow: crate::Workflow,
    pub customer_id: String,
    pub customer_name: String,
    pub customer_type: String,
    pub mobile: String,
    pub phone: String,
    pub email: String,
    pub device_category: String,
    pub brand: String,
    pub model: String,
    pub serial: String,
    pub accessories: String,
    pub pin: String,
    pub pin_present: bool,
    #[serde(skip_deserializing)]
    pub has_remote: bool,
    pub defect: String,
    pub backup_data: String,
    pub resolution: String,
    pub return_notes: String,
    pub quote_amount: f64,
    pub advance_amount: f64,
    pub total_amount: f64,
    pub due_amount: f64,
    pub tracking_code: String,
    // These are accepted on creation, fixing the old wizard's discarded address fields.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub city: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub address: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub fiscal_code: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub vat_no: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct CustomerFilter {
    pub q: String,
    pub customer_type: String,
    pub city: String,
    pub phone: String,
    pub email: String,
    pub has_repairs: Option<bool>,
    pub has_remote: Option<bool>,
    pub duplicate_group: String,
    pub sort: String,
    pub limit: Option<i64>,
    pub offset: i64,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct RepairFilter {
    pub q: String,
    pub name: String,
    pub phone: String,
    pub category: String,
    pub from: String,
    pub to: String,
    pub state: Option<String>,
    pub pickup: String,
    pub alert: String,
    pub mine: bool,
    #[serde(skip)]
    pub operator_id: String,
    pub limit: Option<i64>,
    pub offset: i64,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Stats {
    pub multi_technician: bool,
    pub total_repairs: i64,
    pub open_repairs: i64,
    pub waiting_parts: i64,
    pub ready_to_pickup: i64,
    pub closed_month: i64,
    pub month_revenue: f64,
    pub total_custs: i64,
    #[serde(default)]
    pub alerts: std::collections::BTreeMap<String, i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_alert_in_ms: Option<i64>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RepairState {
    pub id: i64,
    pub name: String,
    pub color: String,
}
pub fn repair_state(id: i64) -> RepairState {
    let (name, color) = match id {
        100 => ("APERTA".to_owned(), "#3b82f6"),
        200 => ("ATTESA PREVENTIVO".to_owned(), "#f59e0b"),
        300 => ("IN LAVORAZIONE".to_owned(), "#8b5cf6"),
        400 => ("ATTESA RICAMBI".to_owned(), "#ec4899"),
        450 => ("LABORATORIO ESTERNO".to_owned(), "#0f766e"),
        500 => ("RIENTRATA DA LAB".to_owned(), "#06b6d4"),
        600 => ("PRONTA PER IL RITIRO".to_owned(), "#10b981"),
        700 => ("CHIUSA / RICONSEGNATA".to_owned(), "#64748b"),
        900 => ("ANNULLATA".to_owned(), "#ef4444"),
        _ => (format!("STATO {id}"), "#64748b"),
    };
    RepairState {
        id,
        name,
        color: color.to_owned(),
    }
}
pub fn states() -> Vec<RepairState> {
    [100, 200, 300, 400, 450, 500, 600, 700, 900]
        .into_iter()
        .map(repair_state)
        .collect()
}
pub fn valid_state(id: i64) -> bool {
    [100, 200, 300, 400, 450, 500, 600, 700, 900].contains(&id)
}

/// Only the Store host can opt in to adding a directory entry without native registration.
#[derive(Clone, Copy)]
pub struct LocalDeviceDirectory;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Device {
    pub id: String,
    pub alias: String,
    pub platform: String,
    pub hostname: String,
    pub customer_id: Option<String>,
    pub customer_name: Option<String>,
    pub created_at: String,
    pub last_seen_at: String,
    pub notes: String,
    pub online: bool,
    #[serde(default)]
    pub revision: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RemoteSession {
    pub id: String,
    pub device_id: String,
    pub technician_id: String,
    pub technician_name: String,
    pub customer_id: Option<String>,
    pub customer_name: Option<String>,
    pub repair_id: Option<String>,
    pub state: String,
    pub verification: String,
    pub requested_at: String,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub last_heartbeat_at: Option<String>,
    pub actual_seconds: i64,
    pub billable_minutes: i64,
    pub hourly_rate_cents: i64,
    pub billing_status: String,
    pub billing_note: String,
    pub note: String,
    pub close_reason: String,
    pub billing_confirmed_at: Option<String>,
    pub export_id: Option<String>,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct NewSession {
    pub device_id: String,
    pub customer_id: Option<String>,
    pub repair_id: Option<String>,
    pub note: String,
}
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct SessionFilter {
    pub state: Option<String>,
    pub customer_id: Option<String>,
    pub technician_id: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ReportGroup {
    pub id: String,
    pub name: String,
    pub sessions: i64,
    pub actual_seconds: i64,
    pub billable_minutes: i64,
    pub billable_amount_cents: i64,
    pub technician_clock_seconds: i64,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ReportSummary {
    pub sessions: i64,
    pub actual_seconds: i64,
    pub billable_minutes: i64,
    pub billable_amount_cents: i64,
    pub confirmed_sessions: i64,
    pub unassociated_seconds: i64,
    pub technician_clock_seconds: i64,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Report {
    pub summary: ReportSummary,
    pub by_customer: Vec<ReportGroup>,
    pub by_technician: Vec<ReportGroup>,
    pub entries: Vec<RemoteSession>,
    pub accounting_basis: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct NativeDevice {
    pub id: String,
    pub native_uuid: String,
    pub platform: String,
    pub hostname: String,
    pub public_key_fingerprint: String,
}
