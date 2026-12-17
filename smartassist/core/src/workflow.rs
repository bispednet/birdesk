//! Ticket workflow is separate from billing. Store only current values in
//! the projection. Every change and its operator are recorded in the same
//! transaction as the ticket revision. Never trust actor names from a client.
use crate::{Error, Principal, Repair, Result};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::SqliteConnection;

#[derive(Clone, Default)]
pub struct OperatorDirectory(pub Vec<(String, String)>);
impl OperatorDirectory {
    pub(crate) fn list(directory: Option<&Self>, actor: &Principal) -> Vec<Value> {
        match directory {
            Some(directory) => directory
                .0
                .iter()
                .map(|(id, name)| json!({"id":id,"name":name}))
                .collect(),
            None => vec![json!({"id":actor.id,"name":actor.name})],
        }
    }

    fn name(directory: Option<&Self>, actor: &Principal, id: &str) -> Result<String> {
        if id.is_empty() {
            return Ok(String::new());
        }
        if id == actor.id {
            return Ok(actor.name.clone());
        }
        directory
            .and_then(|rows| rows.0.iter().find(|row| row.0 == id))
            .map(|row| row.1.clone())
            .ok_or_else(|| invalid("Tecnico non disponibile. Ricarica l’elenco."))
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct WorkflowEvent {
    pub at: String,
    pub actor_name: String,
    pub action: String,
    pub detail: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct PartOrder {
    pub id: String,
    pub name: String,
    pub supplier: String,
    pub status: String,
    pub ordered_at: String,
    pub expected_on: String,
    pub received_at: String,
    // Legacy tickets recorded a requirement but no evidence of an order.
    pub legacy: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ExternalLab {
    pub name: String,
    pub reference: String,
    pub due_on: String,
    pub cost_cents: Option<i64>,
    pub sent_at: String,
    pub returned_at: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Workflow {
    pub assignee_id: String,
    pub assignee_name: String,
    pub last_activity_at: String,
    pub warranty: String,
    pub parent_id: String,
    pub parent_number: i64,
    pub parent_year: i64,
    pub outcome: String,
    pub quote_decision: String,
    pub opportunity: String,
    pub parts: Vec<PartOrder>,
    pub external: Option<ExternalLab>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub events: Vec<WorkflowEvent>,
}

impl Default for Workflow {
    fn default() -> Self {
        Self {
            assignee_id: String::new(),
            assignee_name: String::new(),
            last_activity_at: String::new(),
            warranty: "none".into(),
            parent_id: String::new(),
            parent_number: 0,
            parent_year: 0,
            outcome: String::new(),
            quote_decision: String::new(),
            opportunity: "none".into(),
            parts: vec![],
            external: None,
            events: vec![],
        }
    }
}

impl Workflow {
    pub(crate) fn parse(data: Option<&str>) -> Result<Self> {
        Ok(data
            .map(serde_json::from_str)
            .transpose()?
            .unwrap_or_default())
    }

    pub(crate) async fn attach_events(
        &mut self,
        db: &mut SqliteConnection,
        id: &str,
    ) -> Result<()> {
        self.events = sqlx::query_as::<_, (String, String, String, String)>(
            "SELECT at, actor_name, action, detail FROM repair_workflow_events
             WHERE repair_id=? ORDER BY seq DESC",
        )
        .bind(id)
        .fetch_all(db)
        .await?
        .into_iter()
        .map(|(at, actor_name, action, detail)| WorkflowEvent {
            at,
            actor_name,
            action,
            detail,
        })
        .collect();
        Ok(())
    }
}

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct PartInput {
    id: String,
    name: Option<String>,
    supplier: Option<String>,
    status: String,
    expected_on: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Changes {
    assignee_id: Option<String>,
    activity: Option<String>,
    outcome: Option<String>,
    quote_decision: Option<String>,
    opportunity: Option<String>,
    warranty: Option<String>,
    part: Option<PartInput>,
    external: Option<ExternalLab>,
}

fn invalid(message: &str) -> Error {
    Error::Validation(message.into())
}

fn text(value: &str, limit: usize, required: bool) -> Result<String> {
    let v = value.trim();
    if (required && v.is_empty())
        || v.chars().count() > limit
        || v.chars()
            .any(|c| c.is_control() && !(limit > 256 && matches!(c, '\n' | '\r')))
    {
        return Err(invalid(
            "Controlla i campi obbligatori e la lunghezza del testo.",
        ));
    }
    Ok(v.to_owned())
}

fn date(value: &str) -> Result<String> {
    if !matches!(NaiveDate::parse_from_str(value,"%Y-%m-%d"), Ok(d) if d.to_string()==value && value.len()==10)
    {
        return Err(invalid("Controlla la data prevista."));
    }
    Ok(value.to_owned())
}

fn allowed(value: &str, choices: &[&str]) -> Result<()> {
    if !choices.contains(&value) {
        return Err(invalid("Scelta non valida per la scheda."));
    }
    Ok(())
}

#[derive(Default)]
struct Log(Vec<(&'static str, String)>);
impl Log {
    fn push(&mut self, action: &'static str, detail: impl Into<String>) {
        self.0.push((action, detail.into()));
    }
}

fn update_part(flow: &mut Workflow, change: PartInput, stamp: &str, log: &mut Log) -> Result<()> {
    let new = change.id.is_empty();
    let mut part = if new {
        if flow.parts.len() >= 64 {
            return Err(invalid("Troppi ricambi per una singola scheda."));
        }
        PartOrder {
            id: uuid::Uuid::new_v4().simple().to_string(),
            ..Default::default()
        }
    } else {
        flow.parts
            .iter()
            .find(|part| part.id == change.id)
            .cloned()
            .ok_or_else(|| invalid("Ricambio non trovato."))?
    };
    if part.status == "received" {
        return Err(invalid("Ricambio già ricevuto."));
    }
    let original = part.clone();
    if let Some(name) = change.name {
        part.name = text(&name, 128, true)?;
    }
    if part.name.is_empty() {
        return Err(invalid("Inserisci il nome del ricambio."));
    }
    if let Some(supplier) = change.supplier {
        part.supplier = text(&supplier, 128, false)?;
    }
    if let Some(due) = change.expected_on {
        part.expected_on = if due.is_empty() {
            String::new()
        } else {
            date(&due)?
        };
    }
    let status = if change.status.is_empty() {
        if new {
            "needed"
        } else {
            original.status.as_str()
        }
    } else {
        change.status.as_str()
    };
    let action = match status {
        "needed" if original.status != "ordered" => "part_needed",
        "ordered" => {
            if part.ordered_at.is_empty() {
                part.ordered_at = stamp.into();
            }
            "part_ordered"
        }
        // A part may already be available in the shop.
        "received" if !new => {
            part.received_at = stamp.into();
            "part_received"
        }
        _ => return Err(invalid("Passaggio del ricambio non valido.")),
    };
    part.status = status.to_owned();
    part.legacy = false;
    if original == part {
        return Ok(());
    }
    let detail = [&part.name, &part.supplier, &part.expected_on]
        .into_iter()
        .filter(|s| !s.is_empty())
        .map(String::as_str)
        .collect::<Vec<_>>()
        .join(" · ");
    log.push(action, detail);
    if let Some(slot) = flow.parts.iter_mut().find(|p| p.id == part.id) {
        *slot = part;
    } else {
        flow.parts.push(part);
    }
    Ok(())
}

fn lab(
    flow: &mut Workflow,
    before: i64,
    next: i64,
    input: Option<ExternalLab>,
    stamp: &str,
    log: &mut Log,
) -> Result<()> {
    if before == 450 && next != 450 {
        if next != 300 {
            return Err(invalid(
                "Registra prima il rientro dal laboratorio esterno in lavorazione.",
            ));
        }
        if let Some(lab) = flow.external.as_mut() {
            lab.returned_at = stamp.into();
            log.push("external_returned", lab.name.clone());
        }
    }
    if let Some(mut item) = input {
        if next != 450 {
            return Err(invalid("Seleziona Laboratorio esterno."));
        }
        item.name = text(&item.name, 128, true)?;
        item.reference = text(&item.reference, 128, false)?;
        item.due_on = date(&item.due_on)?;
        if item
            .cost_cents
            .is_some_and(|c| !(0..=100_000_000_000).contains(&c))
        {
            return Err(invalid("Costo del laboratorio non valido."));
        }
        item.sent_at = match (&flow.external, before) {
            (Some(old), 450) => old.sent_at.clone(),
            _ => stamp.into(),
        };
        item.returned_at.clear();
        if flow.external.as_ref() != Some(&item) {
            let mut detail = [
                item.name.clone(),
                item.reference.clone(),
                item.due_on.clone(),
            ]
            .into_iter()
            .filter(|v| !v.is_empty())
            .collect::<Vec<_>>();
            if let Some(cost) = item.cost_cents {
                detail.push(format!("{},{:02} €", cost / 100, cost % 100));
            }
            log.push(
                if before == 450 {
                    "external_updated"
                } else {
                    "external_sent"
                },
                detail.join(" · "),
            );
            flow.external = Some(item);
        }
    } else if next == 450 && before != 450 {
        return Err(invalid(
            "Indica il laboratorio esterno e la data di rientro prevista.",
        ));
    }
    Ok(())
}

pub(crate) struct Transition<'a> {
    pub id: &'a str,
    pub before: i64,
    pub next: i64,
    pub stamp: &'a str,
    pub patch: Option<&'a Value>,
    pub directory: Option<&'a OperatorDirectory>,
    pub activity: bool,
    pub creation: Option<&'a Repair>,
}

// The revision was already checked by the writer in this transaction.
// Status shortcuts use this same routine, even with no workflow payload.
pub(crate) async fn apply(
    db: &mut SqliteConnection,
    actor: &Principal,
    change: Transition<'_>,
) -> Result<()> {
    let Transition {
        id,
        before,
        next,
        stamp,
        patch,
        directory,
        activity,
        creation,
    } = change;
    let stored: Option<String> =
        sqlx::query_scalar("SELECT data FROM repair_workflow WHERE repair_id=?")
            .bind(id)
            .fetch_optional(&mut *db)
            .await?;
    let old = Workflow::parse(stored.as_deref())?;
    let mut flow = old.clone();
    let mut log = Log::default();
    let mut edits = Changes::default();
    if let Some(ticket) = creation {
        // Discard any purported event history, operator names, timestamps or
        // parent numbers supplied on a new ticket. Load the parent in this DB.
        let input = &ticket.workflow;
        edits.warranty = Some(input.warranty.clone());
        if !input.assignee_id.is_empty() {
            edits.assignee_id = Some(input.assignee_id.clone());
        }
        if !input.outcome.is_empty() {
            edits.outcome = Some(input.outcome.clone());
        }
        if !input.quote_decision.is_empty() {
            edits.quote_decision = Some(input.quote_decision.clone());
        }
        if input.opportunity != "none" {
            edits.opportunity = Some(input.opportunity.clone());
        }
        edits.external = input.external.clone();
        if !input.parent_id.is_empty() {
            let parent: Option<(i64, i64)> = sqlx::query_as(
                "SELECT number,year FROM repairs
                 WHERE id=? AND customer_id=? AND state_id=700 AND id<>?",
            )
            .bind(&input.parent_id)
            .bind(&ticket.customer_id)
            .bind(id)
            .fetch_optional(&mut *db)
            .await?;
            let (number, year) = parent
                .ok_or_else(|| invalid("Scegli una scheda riconsegnata dello stesso cliente."))?;
            flow.parent_number = number;
            flow.parent_year = year;
            flow.parent_id = input.parent_id.clone();
        }
    }
    if let Some(patch) = patch {
        if let Some(raw) = patch.get("workflow") {
            // Previous clients sometimes echo the GET document. Accept a
            // verbatim snapshot without storing read-only fields back.
            let mut input = raw.clone();
            if let Some(obj) = input.as_object_mut() {
                obj.remove("events");
            }
            if input != serde_json::to_value(&old)? {
                if patch.get("updated_at").is_none() {
                    return Err(invalid("Ricarica la scheda prima di salvare."));
                }
                edits = serde_json::from_value(input)
                    .map_err(|_| invalid("Controlla i dati di lavorazione."))?;
            }
        }
        if let Some(name) = patch.get("part_name").and_then(Value::as_str) {
            match &edits.part {
                Some(part) if part.name.as_deref().map(str::trim) != Some(name.trim()) => {
                    return Err(invalid("Nomi del ricambio non coerenti."))
                }
                None => {
                    edits.part = Some(PartInput {
                        name: Some(name.into()),
                        ..Default::default()
                    })
                }
                _ => {}
            }
        }
    }
    if let Some(warranty) = edits.warranty {
        allowed(&warranty, &["none", "shop", "manufacturer", "product"])?;
        if !flow.parent_id.is_empty() && warranty == "none" {
            return Err(invalid(
                "Indica il tipo di garanzia della scheda collegata.",
            ));
        }
        if flow.warranty != warranty {
            flow.warranty = warranty;
            log.push("warranty", flow.warranty.clone());
        }
    }
    let explicit_assignment = edits.assignee_id.is_some();
    let assignment = edits.assignee_id.or_else(|| {
        (next == 300 && before != 300 && flow.assignee_id.is_empty()).then(|| actor.id.clone())
    });
    if let Some(id) = assignment {
        if id != flow.assignee_id {
            if crate::workshop::multi_technician(db, directory).await? {
                flow.assignee_name = OperatorDirectory::name(directory, actor, &id)?;
                flow.assignee_id = id;
                log.push("assigned", flow.assignee_name.clone());
            } else if explicit_assignment {
                return Err(Error::Conflict(
                    "Gestione multi-tecnico disattivata. Aggiorna la scheda.".into(),
                ));
            }
        }
    }
    if let Some(note) = edits.activity {
        if !matches!(next, 300 | 500) {
            return Err(invalid("Registra l’attività durante la lavorazione."));
        }
        log.push("activity", text(&note, 1200, true)?);
        flow.last_activity_at = stamp.into();
    }
    if matches!(next, 300 | 500) && (before != next || activity) {
        flow.last_activity_at = stamp.into();
    }
    if let Some(part) = edits.part {
        let resume = before == 400 && next == 300 && part.status == "received";
        if next != 400 && !resume {
            return Err(invalid("Seleziona Attesa ricambi per gestire l’ordine."));
        }
        update_part(&mut flow, part, stamp, &mut log)?;
        if resume && flow.parts.iter().any(|p| p.status != "received") {
            return Err(invalid(
                "Ci sono altri ricambi da ricevere. Registra la ricezione prima di riprendere.",
            ));
        }
    }
    lab(&mut flow, before, next, edits.external, stamp, &mut log)?;
    if matches!(next, 600 | 700) {
        let outcome = edits
            .outcome
            .or_else(|| (!matches!(before, 600 | 700)).then(|| "repaired".to_string()));
        if let Some(outcome) = outcome {
            allowed(
                &outcome,
                &[
                    "repaired",
                    "unrepaired",
                    "irreparable",
                    "declined",
                    "uneconomical",
                    "no_fault",
                    "replaced",
                ],
            )?;
            if flow.outcome != outcome {
                flow.outcome = outcome;
                log.push("outcome", flow.outcome.clone());
            }
        }
        if let Some(opportunity) = edits.opportunity {
            allowed(&opportunity, &["none", "open", "done"])?;
            if flow.opportunity != opportunity {
                flow.opportunity = opportunity;
                log.push("opportunity", flow.opportunity.clone());
            }
        }
    } else {
        if edits.outcome.is_some() || edits.opportunity.is_some() {
            return Err(invalid(
                "Registra l’esito quando l’apparato è pronto per il ritiro.",
            ));
        }
        if matches!(before, 600 | 700) {
            flow.outcome.clear();
            flow.opportunity = "none".into();
        }
    }
    // A return to the quote stage starts a new decision. An ordinary state
    // change, even to paid work, is not proof of the customer's consent.
    if let Some(decision) = edits.quote_decision {
        allowed(&decision, &["accepted", "declined"])?;
        if (flow.outcome == "declined" && decision == "accepted")
            || (decision == "declined" && flow.outcome != "declined")
        {
            return Err(invalid("Controlla l’esito del preventivo."));
        }
        flow.quote_decision = decision;
    } else if flow.outcome == "declined" {
        flow.quote_decision = "declined".into();
    } else if (next == 200 && before != 200) || old.quote_decision == "declined" {
        flow.quote_decision.clear();
    }
    if old.quote_decision != flow.quote_decision {
        log.push("quote_decision", flow.quote_decision.clone());
    }
    if flow != old {
        sqlx::query(
            "INSERT INTO repair_workflow(repair_id,data,parent_id) VALUES(?,?,NULLIF(?,''))
             ON CONFLICT(repair_id) DO UPDATE SET data=excluded.data,parent_id=excluded.parent_id",
        )
        .bind(id)
        .bind(serde_json::to_string(&flow)?)
        .bind(&flow.parent_id)
        .execute(&mut *db)
        .await?;
    }
    for (action, detail) in log.0 {
        sqlx::query(
            "INSERT INTO repair_workflow_events(repair_id,at,actor_id,actor_name,action,detail)
                     VALUES(?,?,?,?,?,?)",
        )
        .bind(id)
        .bind(stamp)
        .bind(&actor.id)
        .bind(&actor.name)
        .bind(action)
        .bind(detail)
        .execute(&mut *db)
        .await?;
    }
    Ok(())
}

// The one post-issue exception is a sales follow-up. It cannot change a
// fiscal field, state or work item. A pending fiscal request stays locked.
pub(crate) fn followup_only(old: &Repair, patch: &Value) -> bool {
    old.state_id == 700
        && !old.epson_pending
        && old.workflow.opportunity == "open"
        && patch.get("workflow") == Some(&json!({"opportunity":"done"}))
        && patch.get("updated_at").and_then(Value::as_str) == Some(&old.updated_at)
        && patch
            .as_object()
            .is_some_and(|obj| obj.keys().all(|k| k == "workflow" || k == "updated_at"))
}

// RC23–27 only recorded free-form part names. Rehydrate the current waiting
// cycle once. Do not invent order or delivery dates or duplicate past cycles.
pub(crate) async fn migrate_parts(db: &mut SqliteConnection) -> Result<()> {
    let rows = sqlx::query_as::<_, (String, i64, String)>(
        "SELECT r.id,e.seq,e.part_name FROM repairs r
         JOIN repair_work_events e ON e.repair_id=r.id
         WHERE r.state_id=400 AND e.state_id=400 AND trim(e.part_name)<>''
           AND NOT EXISTS(SELECT 1 FROM repair_workflow w WHERE w.repair_id=r.id)
           AND e.seq>COALESCE((SELECT max(p.seq) FROM repair_work_events p
                              WHERE p.repair_id=r.id AND p.state_id<>400),0)
         ORDER BY r.id,e.seq",
    )
    .fetch_all(&mut *db)
    .await?;
    let mut flows = std::collections::BTreeMap::<String, Workflow>::new();
    for (id, seq, name) in rows {
        flows.entry(id).or_default().parts.push(PartOrder {
            id: format!("legacy-{seq}"),
            name,
            status: "needed".into(),
            legacy: true,
            ..Default::default()
        });
    }
    for (id, flow) in flows {
        sqlx::query("INSERT OR IGNORE INTO repair_workflow(repair_id,data) VALUES(?,?)")
            .bind(id)
            .bind(serde_json::to_string(&flow)?)
            .execute(&mut *db)
            .await?;
    }
    Ok(())
}
