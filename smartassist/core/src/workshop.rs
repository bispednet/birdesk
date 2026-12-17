//! Workshop records are private to operators. Only the data the operator
//! confirms is snapshotted. A price list edit cannot reprice an old ticket.
use crate::{
    Error, OperatorDirectory, Principal, Repair, RepairEvent, Result, SmartAssist, WorkItem,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{Row, SqliteConnection};
use std::collections::HashSet;

const MAX_CENTS: i64 = 100_000_000_000;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Options {
    pub multi_technician: bool,
}

// The Store supplies its current active roster. Hosts without a directory
// retain the existing self-assignment behaviour unless explicitly disabled.
pub(crate) async fn multi_technician(
    db: &mut SqliteConnection,
    directory: Option<&OperatorDirectory>,
) -> Result<bool> {
    let saved: Option<bool> =
        match sqlx::query_scalar("SELECT multi_technician FROM workshop_options WHERE id=1")
            .fetch_optional(&mut *db)
            .await
        {
            Ok(value) => value,
            Err(error) => {
                // A pre-upgrade read-only snapshot has not run the additive migration.
                let exists: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='workshop_options')",
                )
                .fetch_one(db)
                .await?;
                if exists {
                    return Err(error.into());
                }
                None
            }
        };
    Ok(saved.unwrap_or_else(|| directory.is_none_or(|rows| rows.0.len() > 1)))
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PriceList {
    revision: i64,
    items: Vec<WorkItem>,
}

#[derive(Serialize)]
pub(crate) struct WorkSummary {
    updated_at: String,
    pub(crate) work_items: Vec<WorkItem>,
}

fn label(raw: &str) -> Result<String> {
    let name = raw.trim();
    if name.is_empty() || name.chars().count() > 128 || raw.chars().any(char::is_control) {
        return Err(Error::Validation(
            "Inserisci una descrizione su una sola riga, da 1 a 128 caratteri.".into(),
        ));
    }
    Ok(name.to_owned())
}

fn validate_items(items: &mut [WorkItem], maximum: usize) -> Result<()> {
    if !(1..=maximum).contains(&items.len()) {
        return Err(Error::Validation(format!(
            "Inserisci da 1 a {maximum} voci."
        )));
    }
    for item in items {
        item.name = label(&item.name)?;
        if !(0..=MAX_CENTS).contains(&item.amount_cents) {
            return Err(Error::Validation("Importo non valido.".into()));
        }
    }
    Ok(())
}

impl SmartAssist {
    pub(crate) async fn save_workshop_options(
        &self,
        p: &Principal,
        directory: Option<&OperatorDirectory>,
        input: Options,
    ) -> Result<Options> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let previous = multi_technician(&mut tx, directory).await?;
        // Even a choice matching today's automatic value must survive roster changes.
        sqlx::query(
            "INSERT INTO workshop_options(id,multi_technician) VALUES(1,?)
             ON CONFLICT(id) DO UPDATE SET multi_technician=excluded.multi_technician
             WHERE multi_technician<>excluded.multi_technician",
        )
        .bind(input.multi_technician)
        .execute(&mut *tx)
        .await?;
        if previous != input.multi_technician {
            let action = if input.multi_technician {
                "enable"
            } else {
                "disable"
            };
            self.audit(
                &mut tx,
                &p.id,
                action,
                "workshop_options",
                "multi_technician",
            )
            .await?;
        }
        tx.commit().await?;
        Ok(input)
    }

    pub(crate) async fn repair_prices(&self) -> Result<PriceList> {
        let row = sqlx::query("SELECT revision,items FROM repair_prices WHERE id=1")
            .fetch_one(&self.pool)
            .await?;
        let revision = row.try_get("revision")?;
        let mut items: Vec<WorkItem> = serde_json::from_str(row.try_get("items")?)?;
        // The built-in, never edited list contains labour only (including
        // fitting a part). Never guess from a description or change old tickets.
        if revision == 1 {
            for item in &mut items {
                item.kind.get_or_insert(crate::WorkKind::Service);
            }
        }
        Ok(PriceList { revision, items })
    }

    pub(crate) async fn save_repair_prices(
        &self,
        p: &Principal,
        input: Value,
    ) -> Result<PriceList> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        let mut list: PriceList = serde_json::from_value(input)
            .map_err(|_| Error::Validation("Formato del listino non valido.".into()))?;
        validate_items(&mut list.items, 64)?;
        let mut names = HashSet::new();
        if list
            .items
            .iter()
            .any(|item| !names.insert(item.name.to_lowercase()))
        {
            return Err(Error::Validation(
                "Usa nomi diversi per le voci del listino.".into(),
            ));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        list.revision = sqlx::query_scalar(
            "UPDATE repair_prices SET items=?,revision=revision+1
             WHERE id=1 AND revision=? RETURNING revision",
        )
        .bind(serde_json::to_string(&list.items)?)
        .bind(list.revision)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| {
            Error::Conflict("Il listino è stato modificato. Ricaricalo prima di salvare.".into())
        })?;
        self.audit(&mut tx, &p.id, "update", "repair_prices", "1")
            .await?;
        tx.commit().await?;
        Ok(list)
    }
}

/// Read the ticket revision and its last applicable bill of work from one
/// snapshot. No PIN, notes or customer data is needed in the quick editor.
pub(crate) async fn summary(db: &mut SqliteConnection, id: &str) -> Result<WorkSummary> {
    let row = sqlx::query(
        "SELECT r.updated_at,
           (SELECT CASE WHEN e.total_cents=round(COALESCE(r.total_amount,0)*100)
                    THEN e.work_items END FROM repair_work_events e
            WHERE e.repair_id=r.id AND e.work_items IS NOT NULL
            ORDER BY e.seq DESC LIMIT 1) AS items
         FROM repairs r WHERE r.id=?",
    )
    .bind(id)
    .fetch_optional(db)
    .await?
    .ok_or(Error::NotFound)?;
    Ok(WorkSummary {
        updated_at: row.try_get("updated_at")?,
        work_items: serde_json::from_str(row.try_get::<Option<&str>, _>("items")?.unwrap_or("[]"))?,
    })
}

pub(crate) async fn attach_history(db: &mut SqliteConnection, ticket: &mut Repair) -> Result<()> {
    let rows = sqlx::query(
        "SELECT at, actor_name, from_state_id, state_id, part_name, COALESCE(work_items,'[]') AS items,
                total_cents FROM repair_work_events WHERE repair_id=? ORDER BY seq DESC",
    )
    .bind(&ticket.id)
    .fetch_all(db)
    .await?;
    let mut history = Vec::with_capacity(rows.len());
    for row in rows {
        history.push(RepairEvent {
            at: row.try_get("at")?,
            actor_name: row.try_get("actor_name")?,
            from_state_id: row.try_get("from_state_id")?,
            state_id: row.try_get("state_id")?,
            part_name: row.try_get("part_name")?,
            work_items: serde_json::from_str(row.try_get("items")?)?,
            total_cents: row.try_get("total_cents")?,
        });
    }
    ticket.history = Some(history);
    Ok(())
}

#[derive(Default)]
pub(crate) struct WorkUpdate {
    part_name: String,
    items: Option<Vec<WorkItem>>,
}

impl WorkUpdate {
    pub(crate) fn from_checkout(snapshot: Option<&str>) -> Result<Self> {
        Ok(Self {
            items: snapshot.map(serde_json::from_str).transpose()?,
            part_name: String::new(),
        })
    }

    pub(crate) fn prepare(old: &Repair, patch: &mut Value, next: &mut Repair) -> Result<Self> {
        let mut update = Self::default();
        if (patch.get("part_name").is_some() || patch.get("work_items").is_some())
            && patch.get("updated_at").is_none()
        {
            return Err(Error::Validation(
                "Ricarica la scheda prima di salvare la lavorazione.".into(),
            ));
        }
        if let Some(part) = patch.get("part_name") {
            if next.state_id != 400 {
                return Err(Error::Validation(
                    "Seleziona Attesa ricambi per aggiungere un ricambio.".into(),
                ));
            }
            update.part_name = label(part.as_str().unwrap_or_default())?;
        }
        if let Some(raw) = patch.get("work_items") {
            let mut items: Vec<WorkItem> = serde_json::from_value(raw.clone()).map_err(|_| {
                Error::Validation("Controlla descrizioni e importi delle lavorazioni.".into())
            })?;
            // RC22 echoes the entire GET including unknown read-only fields.
            let echo = patch.get("history").is_some() && old.work_items.as_ref() == Some(&items);
            if !echo {
                Self::apply_items(&mut items, old, patch, next)?;
                if next.state_id != old.state_id || old.work_items.as_ref() != Some(&items) {
                    update.items = Some(items);
                }
            }
        }
        if update.items.is_none() && next.total_amount != old.total_amount {
            // A manual amount replaces the current lines but keeps them in history.
            update.items = Some(Vec::new());
        }
        Ok(update)
    }

    fn apply_items(
        items: &mut [WorkItem],
        old: &Repair,
        patch: &mut Value,
        next: &mut Repair,
    ) -> Result<()> {
        if !matches!(next.state_id, 600 | 700) {
            return Err(Error::Validation(
                "Le lavorazioni si confermano alla chiusura.".into(),
            ));
        }
        if items.is_empty() {
            // Clearing existing lines is distinct from closing a new
            // ticket without an amount. Free work is an explicit 0 line.
            if patch.get("total_amount").is_none()
                || old.work_items.as_deref().unwrap_or_default().is_empty()
            {
                return Err(Error::Validation(
                    "Per sostituire le voci del lavoro indica un totale manuale.".into(),
                ));
            }
            return Ok(());
        }
        validate_items(items, 40)?;
        let cents: i64 = items.iter().map(|item| item.amount_cents).sum();
        if cents > MAX_CENTS
            || (patch.get("total_amount").is_some()
                && (next.total_amount * 100.0 - cents as f64).abs() > 0.0001)
        {
            return Err(Error::Validation(
                "Il totale non corrisponde alla somma delle lavorazioni.".into(),
            ));
        }
        next.total_amount = cents as f64 / 100.0;
        patch["total_amount"] = Value::from(next.total_amount);
        Ok(())
    }

    pub(crate) fn changed(&self) -> bool {
        !self.part_name.is_empty() || self.items.is_some()
    }

    /// The transaction must already have written the ticket. Take the effective
    /// state, timestamp and total from that exact row, never from the browser.
    pub(crate) async fn record(
        &self,
        db: &mut SqliteConnection,
        p: &Principal,
        id: &str,
        previous: Option<i64>,
    ) -> Result<()> {
        sqlx::query(
            "INSERT INTO repair_work_events(repair_id,at,actor_id,actor_name,from_state_id,
              state_id,part_name,work_items,total_cents)
             SELECT id,updated_at,?,?,?,state_id,?,?,CAST(round(COALESCE(total_amount,0)*100) AS INTEGER)
             FROM repairs WHERE id=?",
        )
        .bind(&p.id)
        .bind(&p.name)
        .bind(previous)
        .bind(&self.part_name)
        .bind(self.items.as_ref().map(serde_json::to_string).transpose()?)
        .bind(id)
        .execute(db)
        .await?;
        Ok(())
    }
}
