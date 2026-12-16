use serde::{Deserialize, Serialize};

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
    pub handover_document: String,
    #[serde(skip_deserializing)]
    pub epson_receipt: String,
    #[serde(skip_deserializing)]
    pub epson_pending: bool,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub history: Option<Vec<RepairEvent>>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub work_items: Option<Vec<WorkItem>>,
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
    pub limit: Option<i64>,
    pub offset: i64,
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Stats {
    pub total_repairs: i64,
    pub open_repairs: i64,
    pub waiting_parts: i64,
    pub ready_to_pickup: i64,
    pub closed_month: i64,
    pub month_revenue: f64,
    pub total_custs: i64,
    #[serde(default)]
    pub alerts: std::collections::BTreeMap<String, i64>,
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
        300 => ("INVIATA A LAB".to_owned(), "#8b5cf6"),
        400 => ("ATTESA RICAMBI".to_owned(), "#ec4899"),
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
    [100, 200, 300, 400, 500, 600, 700, 900]
        .into_iter()
        .map(repair_state)
        .collect()
}
pub fn valid_state(id: i64) -> bool {
    [100, 200, 300, 400, 500, 600, 700, 900].contains(&id)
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
