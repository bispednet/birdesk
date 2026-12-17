use crate::workshop::WorkUpdate;
use crate::{error::*, models::*, *};
use serde_json::{json, Value};
use sqlx::{sqlite::SqliteRow, QueryBuilder, Row, Sqlite};

pub(crate) fn s(row: &SqliteRow, name: &str) -> String {
    row.try_get::<Option<String>, _>(name)
        .ok()
        .flatten()
        .unwrap_or_default()
}
pub(crate) fn n(row: &SqliteRow, name: &str) -> i64 {
    row.try_get::<i64, _>(name).unwrap_or_default()
}
pub(crate) fn f(row: &SqliteRow, name: &str) -> f64 {
    row.try_get::<f64, _>(name).unwrap_or_default()
}
pub(crate) fn opt(row: &SqliteRow, name: &str) -> Option<String> {
    row.try_get::<Option<String>, _>(name).ok().flatten()
}
fn customer(row: &SqliteRow) -> Customer {
    Customer {
        id: s(row, "id"),
        name: s(row, "name"),
        customer_type: s(row, "customer_type"),
        mobile: s(row, "mobile"),
        phone: s(row, "phone"),
        email: s(row, "email"),
        city: s(row, "city"),
        address: s(row, "address"),
        fiscal_code: s(row, "fiscal_code"),
        vat_no: s(row, "vat_no"),
        notes: s(row, "notes"),
        merged_ids: s(row, "merged_ids"),
        created_at: s(row, "created_at"),
        total_repairs: n(row, "total_repairs"),
        has_remote: n(row, "has_remote") != 0,
        duplicate_group: opt(row, "duplicate_group"),
    }
}
const CUSTOMER_SELECT: &str = "SELECT c.*,
    (SELECT COUNT(*) FROM repairs r WHERE r.customer_id=c.id) total_repairs,
    EXISTS(SELECT 1 FROM remote_devices d WHERE d.customer_id=c.id) has_remote,
    (SELECT group_code FROM customer_duplicate_review WHERE customer_id=c.id) duplicate_group
    FROM customers c";
const REPAIR_FROM: &str = " FROM repairs
    LEFT JOIN repair_tracking_aliases t ON t.repair_id=repairs.id
    LEFT JOIN repair_workflow w ON w.repair_id=repairs.id
    LEFT JOIN repair_state_clock c ON c.repair_id=repairs.id
    LEFT JOIN repair_pickup p ON p.repair_id=repairs.id AND repairs.state_id=600";

pub(crate) async fn assign_tracking_alias(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    id: &str,
) -> Result<()> {
    for _ in 0..8 {
        let alias = crypto::random_tracking_alias();
        let inserted = sqlx::query(
            "INSERT INTO repair_tracking_aliases(repair_id,short_code)
             SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM repairs WHERE tracking_code=? COLLATE NOCASE)
             ON CONFLICT(short_code) DO NOTHING",
        )
        .bind(id)
        .bind(&alias)
        .bind(&alias)
        .execute(&mut **tx)
        .await?;
        if inserted.rows_affected() == 1 {
            return Ok(());
        }
    }
    Err(Error::Conflict(
        "Impossibile assegnare un codice di tracciamento univoco".into(),
    ))
}

fn repair_select() -> QueryBuilder<Sqlite> {
    let mut q = QueryBuilder::new(
        "SELECT repairs.*, t.short_code, c.entered_at, c.estimated, w.data AS workflow_data,
         p.pickup_token, p.pickup_notified_at, p.pickup_last_notified_at,
         (SELECT agreed_on FROM repair_pickup_plan WHERE repair_id=p.repair_id) pickup_agreed_on,
         (SELECT document_type FROM repair_handover_documents
          WHERE repair_id=repairs.id) handover_document,
         (SELECT label FROM checkout_attempts WHERE repair_id=repairs.id AND status='issued') epson_receipt,
         EXISTS(SELECT 1 FROM checkout_attempts WHERE repair_id=repairs.id AND status='pending') epson_pending,
         EXISTS(SELECT 1 FROM remote_devices d WHERE d.customer_id=repairs.customer_id) has_remote",
    );
    q.push(REPAIR_FROM);
    q
}
impl SmartAssist {
    pub(crate) fn repair(&self, row: &SqliteRow, with_secret: bool) -> Result<Repair> {
        let id = s(row, "id");
        let state = repair_state(n(row, "state_id"));
        let pin = if with_secret {
            self.secrets.open(&id, &s(row, "pin"))?
        } else {
            String::new()
        };
        Ok(Repair {
            id,
            year: n(row, "year"),
            number: n(row, "number"),
            created_at: s(row, "created_at"),
            updated_at: s(row, "updated_at"),
            state_id: state.id,
            state_name: state.name,
            state_color: state.color,
            state_since: s(row, "entered_at"),
            state_since_approximate: n(row, "estimated") != 0,
            workflow: Workflow::parse(opt(row, "workflow_data").as_deref())?,
            pickup_token: s(row, "pickup_token"),
            pickup_agreed_on: s(row, "pickup_agreed_on"),
            handover_document: s(row, "handover_document"),
            epson_receipt: s(row, "epson_receipt"),
            epson_pending: n(row, "epson_pending") != 0,
            pickup_notified_at: s(row, "pickup_notified_at"),
            pickup_last_notified_at: s(row, "pickup_last_notified_at"),
            customer_id: s(row, "customer_id"),
            has_remote: n(row, "has_remote") != 0,
            customer_name: s(row, "customer_name"),
            customer_type: s(row, "customer_type"),
            mobile: s(row, "mobile"),
            phone: s(row, "phone"),
            email: s(row, "email"),
            device_category: s(row, "device_category"),
            brand: s(row, "brand"),
            model: s(row, "model"),
            serial: s(row, "serial"),
            accessories: s(row, "accessories"),
            pin,
            pin_present: !s(row, "pin").is_empty(),
            defect: s(row, "defect"),
            backup_data: s(row, "backup_data"),
            resolution: s(row, "resolution"),
            return_notes: s(row, "return_notes"),
            quote_amount: f(row, "quote_amount"),
            advance_amount: f(row, "advance_amount"),
            total_amount: f(row, "total_amount"),
            due_amount: (f(row, "total_amount") - f(row, "advance_amount")).max(0.0),
            tracking_code: opt(row, "short_code").unwrap_or_else(|| s(row, "tracking_code")),
            ..Repair::default()
        })
    }
    pub async fn stats(&self) -> Result<Stats> {
        self.stats_at(chrono::Utc::now()).await
    }
    async fn stats_at(&self, at: chrono::DateTime<chrono::Utc>) -> Result<Stats> {
        self.stats_with_directory(at, None).await
    }
    pub(crate) async fn stats_with_directory(
        &self,
        at: chrono::DateTime<chrono::Utc>,
        directory: Option<&OperatorDirectory>,
    ) -> Result<Stats> {
        let month = at
            .with_timezone(&chrono_tz::Europe::Rome)
            .format("%Y-%m")
            .to_string();
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query(
            "WITH work AS (
              SELECT r.state_id, r.total_amount,
                     r.state_id=700 AND (b.repair_id IS NULL OR h.repair_id IS NOT NULL)
                     AND substr(COALESCE(l.closed_at,r.updated_at,r.created_at),1,7)=? AS delivered
              FROM repairs r LEFT JOIN repair_lifecycle l ON l.repair_id=r.id
              LEFT JOIN repair_history_baseline b ON b.repair_id=r.id
              LEFT JOIN repair_history_reopens h ON h.repair_id=r.id
             )
             SELECT COUNT(*) total_repairs,
                    COALESCE(SUM(state_id IN (100,200,300,450,500)),0) open_repairs,
                    COALESCE(SUM(state_id=400),0) waiting_parts,
                    COALESCE(SUM(state_id=600),0) ready_to_pickup,
                    COALESCE(SUM(delivered),0) closed_month,
                    COALESCE(SUM(CASE WHEN delivered THEN total_amount ELSE 0.0 END),0.0) month_revenue,
                    (SELECT COUNT(*) FROM customers) total_custs FROM work",
        )
        .bind(&month)
        .fetch_one(&mut *tx)
        .await?;
        let (alerts, next_alert_in_ms) = alerts::Clock::new(at).counts(&mut tx).await?;
        let multi_technician = workshop::multi_technician(&mut tx, directory).await?;
        tx.commit().await?;
        Ok(Stats {
            multi_technician,
            alerts,
            next_alert_in_ms,
            total_repairs: n(&row, "total_repairs"),
            open_repairs: n(&row, "open_repairs"),
            waiting_parts: n(&row, "waiting_parts"),
            ready_to_pickup: n(&row, "ready_to_pickup"),
            closed_month: n(&row, "closed_month"),
            month_revenue: f(&row, "month_revenue"),
            total_custs: n(&row, "total_custs"),
        })
    }
    pub async fn list_repairs(
        &self,
        query: &str,
        state: Option<i64>,
        limit: i64,
    ) -> Result<Vec<Repair>> {
        let filter = RepairFilter {
            q: query.to_owned(),
            state: state.map(|s| s.to_string()),
            limit: Some(if (1..=500).contains(&limit) {
                limit
            } else {
                150
            }),
            ..Default::default()
        };
        Ok(self.list_repairs_page(&filter).await?.0)
    }
    pub async fn list_repairs_page(&self, filter: &RepairFilter) -> Result<(Vec<Repair>, i64)> {
        self.list_repairs_at(filter, chrono::Utc::now()).await
    }
    async fn list_repairs_at(
        &self,
        filter: &RepairFilter,
        at: chrono::DateTime<chrono::Utc>,
    ) -> Result<(Vec<Repair>, i64)> {
        self.list_repairs_with_directory(filter, at, None).await
    }
    pub(crate) async fn list_repairs_with_directory(
        &self,
        filter: &RepairFilter,
        at: chrono::DateTime<chrono::Utc>,
        directory: Option<&OperatorDirectory>,
    ) -> Result<(Vec<Repair>, i64)> {
        let limit = match filter.limit {
            Some(n) if (1..=500).contains(&n) => n,
            _ => 25,
        };
        let offset = filter.offset.max(0);
        let clock = alerts::Clock::new(at);
        let mut tx = self.pool.begin().await?;
        // A stale "mine" filter from another workstation must not hide jobs
        // when assignment is disabled. Preserve all other search filters.
        let mine = filter.mine && workshop::multi_technician(&mut tx, directory).await?;
        let ids = clock
            .matching_ids(&mut tx, &filter.alert, filter.pickup == "overdue")
            .await?;
        let mut count_q = QueryBuilder::<Sqlite>::new("SELECT COUNT(*)");
        count_q.push(REPAIR_FROM).push(" WHERE 1=1");
        push_repair_filters(&mut count_q, filter, mine, ids.as_deref())?;
        let mut q = repair_select();
        q.push(" WHERE 1=1");
        push_repair_filters(&mut q, filter, mine, ids.as_deref())?;
        q.push(" ORDER BY ");
        if filter.pickup == "overdue"
            || matches!(
                filter.alert.as_str(),
                "reminder" | "review" | "followup" | "second"
            )
        {
            q.push("p.pickup_notified_at, ");
        } else if !filter.alert.is_empty() {
            q.push("c.entered_at, ");
        }
        q.push("substr(COALESCE(created_at,''),1,10) DESC,COALESCE(created_at,'') DESC,year DESC,number DESC,id LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(offset);
        // A simultaneous confirmation must not change the result between the count and page.
        let total: i64 = count_q.build_query_scalar().fetch_one(&mut *tx).await?;
        let items = q
            .build()
            .fetch_all(&mut *tx)
            .await?
            .iter()
            .map(|r| self.repair(r, false).map(|row| clock.annotate(row)))
            .collect::<Result<Vec<_>>>()?;
        tx.commit().await?;
        Ok((items, total))
    }
    pub async fn get_repair(&self, id: &str) -> Result<Repair> {
        self.read_repair(id, true).await
    }
    async fn read_repair(&self, id: &str, include_history: bool) -> Result<Repair> {
        let mut tx = self.pool.begin().await?;
        let row = repair_select()
            .push(" WHERE repairs.id=")
            .push_bind(id.to_owned())
            .build()
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(Error::NotFound)?;
        let mut ticket = self.repair(&row, true)?;
        ticket.work_items = Some(workshop::summary(&mut tx, id).await?.work_items);
        if include_history {
            workshop::attach_history(&mut tx, &mut ticket).await?;
            ticket.workflow.attach_events(&mut tx, id).await?;
            ticket.pickup_history = sqlx::query(
                "SELECT at, actor, channel, step, agreed_on FROM repair_contacts WHERE repair_id=? ORDER BY seq DESC"
            ).bind(id).fetch_all(&mut *tx).await?.iter().map(|row| json!({
                "at": s(row, "at"), "actor": s(row, "actor"), "channel": s(row, "channel"),
                "step": s(row, "step"), "agreed_on": s(row, "agreed_on")
            })).collect();
        }
        tx.commit().await?;
        Ok(alerts::Clock::new(chrono::Utc::now()).annotate(ticket))
    }
    /// Record the operator's explicit confirmation, not the opening of a chat.
    /// The one-use token binds the form to one ticket, cycle and notice.
    pub async fn confirm_pickup_notice(
        &self,
        p: &Principal,
        id: &str,
        token: &str,
    ) -> Result<Value> {
        self.record_pickup(p, id, token, "whatsapp", None).await
    }

    pub(crate) async fn record_pickup(
        &self,
        p: &Principal,
        id: &str,
        token: &str,
        channel: &str,
        agreed_on: Option<&str>,
    ) -> Result<Value> {
        let audit = match channel {
            "whatsapp" if agreed_on.is_none() => "pickup_whatsapp",
            "phone" => "pickup_phone",
            "plan" if agreed_on.is_some() => "pickup_plan",
            _ => return Err(Error::Validation("Contatto non valido".into())),
        };
        if token.len() != 32 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Error::Validation("Conferma di ritiro non valida".into()));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let at = chrono::Utc::now();
        let stamp = at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
        let today = at.with_timezone(&chrono_tz::Europe::Rome).date_naive();
        if let Some(date) = agreed_on.filter(|d| !d.is_empty()) {
            if !chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
                .is_ok_and(|d| d >= today && d.to_string() == date)
            {
                return Err(Error::Validation(
                    "Scegli una data di ritiro da oggi in poi.".into(),
                ));
            }
        }
        let previous = sqlx::query(
            "SELECT pickup_notified_at, pickup_last_notified_at FROM repair_pickup WHERE repair_id=? AND pickup_token=?"
        ).bind(id).bind(token).fetch_optional(&mut *tx).await?;
        let clock = alerts::Clock::new(at);
        let mut step = "initial";
        let mut notify = channel != "plan";
        if let Some(old) = previous.as_ref() {
            let first = s(old, "pickup_notified_at");
            let due = clock.pickup(&first, &s(old, "pickup_last_notified_at"));
            if !notify {
                if first.is_empty() {
                    return Err(Error::Validation(
                        "Registra prima il contatto con il cliente.".into(),
                    ));
                }
                step = if agreed_on == Some("") {
                    "cancel"
                } else {
                    "appointment"
                };
            } else if !first.is_empty() {
                // A phone call is useful context, but never replaces the final written reminder.
                if due.overdue() && channel == "phone" {
                    notify = false;
                }
                step = match due.group {
                    "followup" | "second" => due.group,
                    "reminder" if notify => "final",
                    _ => "contact",
                };
            }
        }
        let row = sqlx::query(
            "UPDATE repair_pickup SET pickup_notified_at=COALESCE(pickup_notified_at,?),
               pickup_last_notified_at=COALESCE(?,pickup_last_notified_at), pickup_token=lower(hex(randomblob(16)))
             WHERE repair_id=? AND pickup_token=?
               AND EXISTS(SELECT 1 FROM repairs WHERE id=repair_id AND state_id=600)
             RETURNING pickup_notified_at,pickup_last_notified_at,pickup_token",
        )
        .bind(notify.then_some(&stamp))
        .bind(notify.then_some(&stamp))
        .bind(id)
        .bind(token)
        .fetch_optional(&mut *tx)
        .await?;
        let Some(row) = row else {
            let exists: bool =
                sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM repairs WHERE id=?)")
                    .bind(id)
                    .fetch_one(&mut *tx)
                    .await?;
            return Err(if exists {
                Error::Conflict(
                    "Lo stato o l’avviso di ritiro è cambiato. Ricarica la scheda.".into(),
                )
            } else {
                Error::NotFound
            });
        };
        if let Some(date) = agreed_on {
            sqlx::query("DELETE FROM repair_pickup_plan WHERE repair_id=?")
                .bind(id)
                .execute(&mut *tx)
                .await?;
            if !date.is_empty() {
                sqlx::query("INSERT INTO repair_pickup_plan(repair_id, agreed_on) VALUES(?,?)")
                    .bind(id)
                    .bind(date)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        let plan: Option<String> =
            sqlx::query_scalar("SELECT agreed_on FROM repair_pickup_plan WHERE repair_id=?")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?;
        sqlx::query("INSERT INTO repair_contacts(repair_id,at,actor,channel,step,agreed_on) VALUES(?,?,?,?,?,?)")
            .bind(id).bind(&stamp).bind(&p.name).bind(channel).bind(step).bind(agreed_on.unwrap_or_default())
            .execute(&mut *tx).await?;
        // Use the same timestamp as the notice. Neither recipient nor message is logged.
        sqlx::query(
            "INSERT INTO birdesk_audit(id,at,actor_id,action,entity_type,entity_id)
             VALUES(?,?,?,?,'repair',?)",
        )
        .bind(uuid::Uuid::new_v4().to_string())
        .bind(&stamp)
        .bind(&p.id)
        .bind(audit)
        .bind(id)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        let first = s(&row, "pickup_notified_at");
        let last = s(&row, "pickup_last_notified_at");
        let plan = plan.unwrap_or_default();
        let alert = clock.scheduled(&first, &last, &plan);
        Ok(json!({
            "pickup_agreed_on": plan,
            "pickup_notified_at": first,
            "pickup_last_notified_at": last,
            "pickup_overdue": alert.overdue(),
            "pickup_days": alert.pickup_days,
            "alert": alert.group,
            "pickup_token": s(&row, "pickup_token")
        }))
    }
    pub async fn list_customers(
        &self,
        query: &str,
        limit: Option<i64>,
        offset: i64,
    ) -> Result<Vec<Customer>> {
        let filter = CustomerFilter {
            q: query.to_owned(),
            limit,
            offset,
            ..Default::default()
        };
        Ok(self.list_customers_page(&filter).await?.0)
    }
    pub async fn list_customers_page(&self, f: &CustomerFilter) -> Result<(Vec<Customer>, i64)> {
        let limit = f
            .limit
            .unwrap_or(if f.q.trim().is_empty() { 100 } else { 25 })
            .clamp(1, 500);
        let mut count = QueryBuilder::<Sqlite>::new("SELECT COUNT(*) FROM customers c");
        push_customer_filters(&mut count, f)?;
        let mut q = QueryBuilder::<Sqlite>::new(CUSTOMER_SELECT);
        push_customer_filters(&mut q, f)?;
        q.push(" ORDER BY ");
        if f.duplicate_group.trim() == "*" {
            q.push("duplicate_group, ");
        }
        match f.sort.as_str() {
            "" if !f.q.trim().is_empty() => {
                q.push("CASE WHEN c.name LIKE ")
                    .push_bind(format!("{}%", literal_like(&f.q)))
                    .push(" ESCAPE '!' THEN 0 ELSE 1 END, ");
            }
            "" | "name" => {}
            "recent" => {
                q.push("c.created_at DESC, ");
            }
            "repairs" => {
                q.push("total_repairs DESC, ");
            }
            _ => return Err(Error::Validation("Ordinamento non valido".into())),
        }
        // Always break ties by ID so homonyms cannot drift between pages.
        q.push("c.name COLLATE NOCASE, c.id LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(f.offset.max(0));
        let mut tx = self.pool.begin().await?;
        let total = count.build_query_scalar().fetch_one(&mut *tx).await?;
        let rows = q
            .build()
            .fetch_all(&mut *tx)
            .await?
            .iter()
            .map(customer)
            .collect();
        tx.commit().await?;
        Ok((rows, total))
    }
    pub async fn get_customer(&self, id: &str) -> Result<Customer> {
        let row = sqlx::query(sqlx::AssertSqlSafe(format!(
            "{CUSTOMER_SELECT} WHERE c.id=?"
        )))
        .bind(id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(Error::NotFound)?;
        Ok(customer(&row))
    }
    pub async fn find_duplicate(&self, mobile: &str, name: &str) -> Result<Option<Customer>> {
        if !mobile.trim().is_empty() {
            if let Some(row) = sqlx::query(sqlx::AssertSqlSafe(format!(
                "{CUSTOMER_SELECT} WHERE c.mobile=? ORDER BY c.id LIMIT 1"
            )))
            .bind(mobile.trim())
            .fetch_optional(&self.pool)
            .await?
            {
                return Ok(Some(customer(&row)));
            }
        }
        if !name.trim().is_empty() {
            if let Some(row) = sqlx::query(sqlx::AssertSqlSafe(format!(
                "{CUSTOMER_SELECT} WHERE lower(c.name)=lower(?) ORDER BY c.id LIMIT 1"
            )))
            .bind(name.trim())
            .fetch_optional(&self.pool)
            .await?
            {
                return Ok(Some(customer(&row)));
            }
        }
        Ok(None)
    }
    pub async fn customer_history(&self, id: &str) -> Result<Vec<Value>> {
        let rows=sqlx::query("SELECT id,number,year,created_at,device_category,brand,model,defect,state_id,total_amount FROM repairs WHERE customer_id=? ORDER BY year DESC,number DESC").bind(id).fetch_all(&self.pool).await?;
        Ok(rows.iter().map(|r|json!({"id":s(r,"id"),"number":n(r,"number"),"year":n(r,"year"),"date":s(r,"created_at"),"device_category":s(r,"device_category"),"brand":s(r,"brand"),"model":s(r,"model"),"defect":s(r,"defect"),"state_id":n(r,"state_id"),"state_name":repair_state(n(r,"state_id")).name,"total_amount":f(r,"total_amount")})).collect())
    }
    pub async fn create_customer(&self, p: &Principal, mut c: Customer) -> Result<Customer> {
        validate_customer(&c)?;
        let _guard = self.writes.lock().await;
        c.id = format!(
            "CUST-{}-{}",
            chrono::Utc::now()
                .with_timezone(&chrono_tz::Europe::Rome)
                .format("%Y"),
            uuid::Uuid::new_v4().simple()
        );
        c.name = c.name.trim().to_owned();
        c.mobile = c.mobile.trim().to_owned();
        c.email = c.email.trim().to_lowercase();
        if c.customer_type.is_empty() {
            c.customer_type = "Privato".into();
        }
        c.created_at = local_now();
        let mut tx = self.pool.begin().await?;
        insert_customer(&mut tx, &c).await?;
        self.audit(&mut tx, &p.id, "create", "customer", &c.id)
            .await?;
        tx.commit().await?;
        self.get_customer(&c.id).await
    }
    pub async fn update_customer(&self, p: &Principal, id: &str, patch: Value) -> Result<Customer> {
        let _guard = self.writes.lock().await;
        let old = self.get_customer(id).await?;
        let c: Customer = merge_fields(
            &old,
            patch.clone(),
            &[
                "name",
                "customer_type",
                "mobile",
                "phone",
                "email",
                "city",
                "address",
                "fiscal_code",
                "vat_no",
                "notes",
            ],
        )?;
        validate_customer(&c)?;
        let mut tx = self.pool.begin().await?;
        let values = serde_json::to_value(&c)?;
        let fields = [
            "name",
            "customer_type",
            "mobile",
            "phone",
            "email",
            "city",
            "address",
            "fiscal_code",
            "vat_no",
            "notes",
        ];
        let mut q = QueryBuilder::<Sqlite>::new("UPDATE customers SET ");
        let mut changed = false;
        for field in fields {
            if patch.get(field).is_some() {
                if changed {
                    q.push(", ");
                }
                changed = true;
                q.push(field).push("=");
                let value = values[field].as_str().unwrap_or_default();
                q.push_bind(if field == "email" {
                    value.trim().to_lowercase()
                } else {
                    value.to_owned()
                });
            }
        }
        if changed {
            q.push(" WHERE id=").push_bind(id.to_owned());
            q.build().execute(&mut *tx).await?;
        }
        // Historical receipts deliberately keep the original denormalized customer details.
        self.audit(&mut tx, &p.id, "update", "customer", id).await?;
        tx.commit().await?;
        self.get_customer(id).await
    }
    pub async fn create_repair(&self, p: &Principal, r: Repair) -> Result<Repair> {
        self.create_repair_with_directory(p, r, None).await
    }
    pub(crate) async fn create_repair_with_directory(
        &self,
        p: &Principal,
        mut r: Repair,
        directory: Option<&OperatorDirectory>,
    ) -> Result<Repair> {
        r.customer_name = r.customer_name.trim().to_owned();
        r.mobile = r.mobile.trim().to_owned();
        r.email = r.email.trim().to_lowercase();
        if r.customer_type.is_empty() {
            r.customer_type = "Privato".into();
        }
        r.device_category = r.device_category.trim().to_owned();
        if r.device_category.is_empty() {
            r.device_category = "Computer".into();
        }
        r.model = r.model.trim().to_owned();
        if r.state_id == 0 {
            r.state_id = 100;
        }
        validate_repair(&r, None)?;
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        // Counter write first obtains SQLite's writer lock before duplicate lookup / allocation.
        let year = chrono::Utc::now()
            .with_timezone(&chrono_tz::Europe::Rome)
            .format("%Y")
            .to_string()
            .parse::<i64>()
            .unwrap_or(2026);
        sqlx::query("INSERT OR IGNORE INTO repair_counters(year,last_number) SELECT ?,COALESCE(MAX(number),0) FROM repairs WHERE year=?").bind(year).bind(year).execute(&mut *tx).await?;
        let number:i64=sqlx::query_scalar("UPDATE repair_counters SET last_number=MAX(last_number,(SELECT COALESCE(MAX(number),0) FROM repairs WHERE year=?))+1 WHERE year=? RETURNING last_number").bind(year).bind(year).fetch_one(&mut *tx).await?;
        let existing = if !r.customer_id.is_empty() {
            Some(
                sqlx::query("SELECT * FROM customers WHERE id=?")
                    .bind(&r.customer_id)
                    .fetch_optional(&mut *tx)
                    .await?
                    .ok_or(Error::NotFound)?,
            )
        } else {
            let mobile = sqlx::query(
                "SELECT * FROM customers WHERE mobile=? AND mobile<>'' ORDER BY id LIMIT 1",
            )
            .bind(&r.mobile)
            .fetch_optional(&mut *tx)
            .await?;
            if mobile.is_some() {
                mobile
            } else {
                sqlx::query("SELECT * FROM customers WHERE lower(name)=lower(?) AND name<>'' ORDER BY id LIMIT 1").bind(&r.customer_name).fetch_optional(&mut *tx).await?
            }
        };
        if let Some(existing) = existing {
            r.customer_id = s(&existing, "id");
            sqlx::query("UPDATE customers SET email=CASE WHEN COALESCE(email,'')='' THEN ? ELSE email END,phone=CASE WHEN COALESCE(phone,'')='' THEN ? ELSE phone END,city=CASE WHEN COALESCE(city,'')='' THEN ? ELSE city END,vat_no=CASE WHEN COALESCE(vat_no,'')='' THEN ? ELSE vat_no END,customer_type=? WHERE id=?")
    .bind(&r.email).bind(&r.phone).bind(&r.city).bind(&r.vat_no).bind(&r.customer_type).bind(&r.customer_id).execute(&mut *tx).await?;
        } else {
            r.customer_id = format!("CUST-{year}-{}", uuid::Uuid::new_v4().simple());
            insert_customer(
                &mut tx,
                &Customer {
                    id: r.customer_id.clone(),
                    name: r.customer_name.clone(),
                    customer_type: r.customer_type.clone(),
                    mobile: r.mobile.clone(),
                    phone: r.phone.clone(),
                    email: r.email.clone(),
                    city: if r.city.is_empty() {
                        "Piombino".into()
                    } else {
                        r.city.clone()
                    },
                    address: r.address.clone(),
                    fiscal_code: r.fiscal_code.clone(),
                    vat_no: r.vat_no.clone(),
                    created_at: local_now(),
                    ..Default::default()
                },
            )
            .await?;
        }
        r.year = year;
        r.number = number;
        r.id = format!("{year}-{number:05}");
        r.created_at = local_now();
        r.updated_at = r.created_at.clone();
        r.tracking_code = crypto::random_tracking();
        let pin = self.secrets.seal(&r.id, &r.pin)?;
        sqlx::query("INSERT INTO repairs(id,year,number,created_at,updated_at,state_id,customer_id,customer_name,customer_type,mobile,phone,email,device_category,brand,model,serial,accessories,pin,defect,backup_data,resolution,return_notes,quote_amount,advance_amount,total_amount,tracking_code) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
   .bind(&r.id).bind(r.year).bind(r.number).bind(&r.created_at).bind(&r.updated_at).bind(r.state_id).bind(&r.customer_id).bind(&r.customer_name).bind(&r.customer_type).bind(&r.mobile).bind(&r.phone).bind(&r.email).bind(&r.device_category).bind(&r.brand).bind(&r.model).bind(&r.serial).bind(&r.accessories).bind(pin).bind(&r.defect).bind(&r.backup_data).bind(&r.resolution).bind(&r.return_notes).bind(r.quote_amount).bind(r.advance_amount).bind(r.total_amount).bind(&r.tracking_code).execute(&mut *tx).await?;
        assign_tracking_alias(&mut tx, &r.id).await?;
        workflow::apply(
            &mut tx,
            p,
            workflow::Transition {
                id: &r.id,
                before: 0,
                next: r.state_id,
                stamp: &r.updated_at,
                patch: None,
                directory,
                activity: false,
                creation: Some(&r),
            },
        )
        .await?;
        if r.state_id == 700 {
            record_closure(&mut tx, &r.id, Some(&r.updated_at)).await?;
        }
        WorkUpdate::default()
            .record(&mut tx, p, &r.id, None)
            .await?;
        self.audit(&mut tx, &p.id, "create", "repair", &r.id)
            .await?;
        tx.commit().await?;
        self.get_repair(&r.id).await
    }
    pub async fn update_repair(&self, p: &Principal, id: &str, patch: Value) -> Result<Repair> {
        self.update_repair_with_directory(p, id, patch, None).await
    }
    pub(crate) async fn update_repair_with_directory(
        &self,
        p: &Principal,
        id: &str,
        mut patch: Value,
        directory: Option<&OperatorDirectory>,
    ) -> Result<Repair> {
        let _guard = self.writes.lock().await;
        // Never feed an unbounded timeline into the editor's size validation.
        // The current lines alone suffice for compatibility and change detection.
        let old = self.read_repair(id, false).await?;
        if let Some(expected) = patch.get("updated_at") {
            if expected.as_str() != Some(old.updated_at.as_str()) {
                return Err(Error::Conflict(
                    "La scheda è stata modificata da un altro operatore. Ricaricare prima di salvare.".into(),
                ));
            }
        }
        let mut r: Repair = merge_fields(
            &old,
            patch.clone(),
            &[
                "state_id",
                "customer_name",
                "customer_type",
                "mobile",
                "phone",
                "email",
                "device_category",
                "brand",
                "model",
                "serial",
                "accessories",
                "pin",
                "defect",
                "backup_data",
                "resolution",
                "return_notes",
                "quote_amount",
                "advance_amount",
                "total_amount",
            ],
        )?;
        let work = WorkUpdate::prepare(&old, &mut patch, &mut r)?;
        validate_repair(&r, Some(old.state_id))?;
        let mut tx = self.pool.begin().await?;
        if !workflow::followup_only(&old, &patch) {
            crate::checkout::ensure_editable(&mut tx, id).await?;
        }
        let values = serde_json::to_value(&r)?;
        let fields = [
            "state_id",
            "customer_name",
            "customer_type",
            "mobile",
            "phone",
            "email",
            "device_category",
            "brand",
            "model",
            "serial",
            "accessories",
            "pin",
            "defect",
            "backup_data",
            "resolution",
            "return_notes",
            "quote_amount",
            "advance_amount",
            "total_amount",
        ];
        let mut q = QueryBuilder::<Sqlite>::new("UPDATE repairs SET updated_at=");
        let updated_at = local_now();
        q.push_bind(updated_at.clone());
        for field in fields {
            if patch.get(field).is_none() {
                continue;
            }
            q.push(", ").push(field).push("=");
            match field {
                "state_id" => {
                    q.push_bind(r.state_id);
                }
                "quote_amount" | "advance_amount" | "total_amount" => {
                    q.push_bind(values[field].as_f64().unwrap_or_default());
                }
                "pin" => {
                    q.push_bind(self.secrets.seal(id, &r.pin)?);
                }
                "email" => {
                    q.push_bind(r.email.trim().to_lowercase());
                }
                "model" => {
                    q.push_bind(r.model.trim().to_owned());
                }
                _ => {
                    q.push_bind(values[field].as_str().unwrap_or_default().to_owned());
                }
            }
        }
        q.push(" WHERE id=").push_bind(id.to_owned());
        q.push(" AND updated_at=").push_bind(old.updated_at.clone());
        if q.build().execute(&mut *tx).await?.rows_affected() != 1 {
            return Err(Error::Conflict(
                "La scheda è stata modificata da un altro operatore. Ricaricare prima di salvare."
                    .into(),
            ));
        }
        workflow::apply(
            &mut tx,
            p,
            workflow::Transition {
                id,
                before: old.state_id,
                next: r.state_id,
                stamp: &updated_at,
                patch: Some(&patch),
                directory,
                activity: !r.resolution.trim().is_empty()
                    && r.resolution.trim() != old.resolution.trim(),
                creation: None,
            },
        )
        .await?;
        if r.state_id != old.state_id {
            record_closure(
                &mut tx,
                id,
                if r.state_id == 700 {
                    Some(&updated_at)
                } else {
                    None
                },
            )
            .await?;
        }
        if r.state_id != old.state_id || work.changed() {
            work.record(&mut tx, p, id, Some(old.state_id)).await?;
        }
        self.audit(&mut tx, &p.id, "update", "repair", id).await?;
        tx.commit().await?;
        self.get_repair(id).await
    }
    pub async fn set_repair_status(&self, p: &Principal, id: &str, state: i64) -> Result<()> {
        self.set_repair_status_if(p, id, state, None, None).await
    }
    pub(crate) async fn set_repair_status_if(
        &self,
        p: &Principal,
        id: &str,
        state: i64,
        expected: Option<&str>,
        directory: Option<&OperatorDirectory>,
    ) -> Result<()> {
        if !valid_state(state) {
            return Err(Error::Validation("Stato non valido".into()));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        crate::checkout::ensure_editable(&mut tx, id).await?;
        let stamp = local_now();
        // Read the previous state within the same write transaction. Repeating a closed
        // status must not move historical revenue into the current month.
        let (previous, updated_at): (i64, String) =
            sqlx::query_as("SELECT state_id,updated_at FROM repairs WHERE id=?")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await?
                .ok_or(Error::NotFound)?;
        if expected.is_some_and(|value| value != updated_at) {
            return Err(Error::Conflict(
                "Lo stato della scheda è cambiato. Aggiorna l’elenco.".into(),
            ));
        }
        let result = sqlx::query("UPDATE repairs SET state_id=?,updated_at=? WHERE id=?")
            .bind(state)
            .bind(&stamp)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        if result.rows_affected() == 0 {
            return Err(Error::NotFound);
        }
        if previous != state {
            workflow::apply(
                &mut tx,
                p,
                workflow::Transition {
                    id,
                    before: previous,
                    next: state,
                    stamp: &stamp,
                    patch: None,
                    directory,
                    activity: false,
                    creation: None,
                },
            )
            .await?;
            record_closure(&mut tx, id, if state == 700 { Some(&stamp) } else { None }).await?;
            WorkUpdate::default()
                .record(&mut tx, p, id, Some(previous))
                .await?;
        }
        self.audit(&mut tx, &p.id, "status", "repair", id).await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn delete_repair(&self, p: &Principal, id: &str) -> Result<()> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        crate::checkout::ensure_editable(&mut tx, id).await?;
        let linked: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM repair_workflow WHERE parent_id=?)")
                .bind(id)
                .fetch_one(&mut *tx)
                .await?;
        if linked {
            return Err(Error::Conflict(
                "La scheda ha un rientro in garanzia collegato.".into(),
            ));
        }
        let result = sqlx::query("DELETE FROM repairs WHERE id=?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        if result.rows_affected() == 0 {
            return Err(Error::NotFound);
        }
        self.audit(&mut tx, &p.id, "delete", "repair", id).await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn shop_config(&self) -> Result<ShopConfig> {
        // Historical read-only archives must stay readable without running
        // migrations. Read the header and its overrides in a single snapshot.
        let mut tx = self.pool.begin().await?;
        let r = sqlx::query(
            "SELECT shop_config.*, EXISTS(SELECT 1 FROM sqlite_master
             WHERE type='table' AND name='shop_whatsapp_templates') AS has_templates,
             EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='shop_branding') AS has_branding
             FROM shop_config WHERE id=1",
        )
        .fetch_one(&mut *tx)
        .await?;
        let templates = if n(&r, "has_templates") != 0 {
            sqlx::query_as::<_, (String, String)>("SELECT event,body FROM shop_whatsapp_templates")
                .fetch_all(&mut *tx)
                .await?
                .into_iter()
                .collect()
        } else {
            Default::default()
        };
        let mut config = ShopConfig {
            name: s(&r, "name"),
            tagline: s(&r, "tagline"),
            address: s(&r, "address"),
            vat: s(&r, "vat"),
            phone: s(&r, "phone"),
            email: s(&r, "email"),
            sms_text: s(&r, "sms_text"),
            whatsapp_templates: Some(templates),
            ..Default::default()
        };
        if n(&r, "has_branding") != 0 {
            config.load_branding(&mut tx).await?;
        }
        tx.commit().await?;
        Ok(config)
    }
    pub async fn save_shop_config(&self, p: &Principal, mut config: ShopConfig) -> Result<()> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        // Each override has its own Unicode character budget. Keep the
        // previous byte limit on the original shop fields independently.
        let templates = config.take_whatsapp_templates()?;
        let branding = config.take_branding();
        if serde_json::to_vec(&config)?.len() > 16384 {
            return Err(Error::Validation("Configurazione troppo lunga".into()));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "INSERT INTO shop_config(id,name,tagline,address,vat,phone,email,sms_text)
             VALUES(1,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
             name=excluded.name,tagline=excluded.tagline,address=excluded.address,
             vat=excluded.vat,phone=excluded.phone,email=excluded.email,sms_text=excluded.sms_text",
        )
        .bind(config.name)
        .bind(config.tagline)
        .bind(config.address)
        .bind(config.vat)
        .bind(config.phone)
        .bind(config.email)
        .bind(config.sms_text)
        .execute(&mut *tx)
        .await?;
        if let Some(items) = templates {
            sqlx::query("DELETE FROM shop_whatsapp_templates")
                .execute(&mut *tx)
                .await?;
            for (event, body) in items {
                sqlx::query("INSERT INTO shop_whatsapp_templates(event,body) VALUES(?,?)")
                    .bind(event)
                    .bind(body)
                    .execute(&mut *tx)
                    .await?;
            }
        }
        branding.save_branding(&mut tx).await?;
        self.audit(&mut tx, &p.id, "update", "shop_config", "1")
            .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn public_tracking(&self, code: &str, phone: Option<&str>) -> Result<Value> {
        let code = code.trim();
        if code.len() > 100 || code.len() < 6 {
            return Err(Error::NotFound);
        }
        let full_token = code.starts_with("BTR-") && code.len() == 47;
        let phone = phone.map(normalize_phone).unwrap_or_default();
        // Only a stored alias can bypass the phone check for a short code.
        // Legacy codes may have exactly the same shape. Never return the full
        // token when someone uses an alias, or vice versa.
        let row = sqlx::query(
            "SELECT r.*,t.short_code,json_extract(w.data,'$.outcome') AS outcome
             FROM repair_tracking_aliases t JOIN repairs r ON r.id=t.repair_id
             LEFT JOIN repair_workflow w ON w.repair_id=r.id WHERE t.short_code=?
             UNION ALL SELECT r.*,NULL,json_extract(w.data,'$.outcome') FROM repairs r
             LEFT JOIN repair_workflow w ON w.repair_id=r.id WHERE r.tracking_code=? AND ?",
        )
        .bind(code)
        .bind(code)
        .bind(full_token || phone.len() >= 8)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(Error::NotFound)?;
        if !full_token
            && opt(&row, "short_code").is_none()
            && normalize_phone(&s(&row, "mobile")) != phone
        {
            return Err(Error::NotFound);
        }
        let r = self.repair(&row, false)?;
        let outcome = if matches!(r.state_id, 600 | 700) {
            s(&row, "outcome")
        } else {
            String::new()
        };
        Ok(
            json!({"number":r.number,"year":r.year,"created_at":r.created_at,"updated_at":r.updated_at,"state_id":r.state_id,"state_name":r.state_name,"state_color":r.state_color,"outcome":outcome,"device_category":r.device_category,"brand":r.brand,"model":r.model,"defect":"","backup_data":"","resolution":"","total_amount":r.total_amount,"advance_amount":r.advance_amount,"due_amount":r.due_amount,"tracking_code":r.tracking_code}),
        )
    }
}
pub(crate) async fn record_closure(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    id: &str,
    closed_at: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO repair_lifecycle(repair_id,closed_at) VALUES(?,?) ON CONFLICT(repair_id) DO UPDATE SET closed_at=excluded.closed_at")
        .bind(id).bind(closed_at).execute(&mut **tx).await?;
    if closed_at.is_none() {
        sqlx::query(
            "INSERT OR IGNORE INTO repair_history_reopens(repair_id,reopened_at)
             SELECT r.id,r.updated_at FROM repairs r
             JOIN repair_history_baseline b ON b.repair_id=r.id
             WHERE r.id=? AND r.state_id IN (100,200,300,400,450,500,600)",
        )
        .bind(id)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}
async fn insert_customer(tx: &mut sqlx::Transaction<'_, Sqlite>, c: &Customer) -> Result<()> {
    sqlx::query("INSERT INTO customers(id,name,customer_type,mobile,phone,email,city,address,fiscal_code,vat_no,notes,merged_ids,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)")
 .bind(&c.id).bind(&c.name).bind(&c.customer_type).bind(&c.mobile).bind(&c.phone).bind(&c.email).bind(&c.city).bind(&c.address).bind(&c.fiscal_code).bind(&c.vat_no).bind(&c.notes).bind(&c.merged_ids).bind(&c.created_at).execute(&mut **tx).await?;
    Ok(())
}
fn validate_customer(c: &Customer) -> Result<()> {
    if c.name.trim().is_empty() {
        return Err(Error::Validation("Nome cliente obbligatorio".into()));
    }
    if !c.customer_type.is_empty() && c.customer_type != "Privato" && c.customer_type != "Azienda" {
        return Err(Error::Validation("Tipo cliente non valido".into()));
    }
    if serde_json::to_vec(c)?.len() > 65536 {
        return Err(Error::Validation("Anagrafica troppo lunga".into()));
    }
    Ok(())
}
fn validate_repair(r: &Repair, existing_state: Option<i64>) -> Result<()> {
    if existing_state.is_none() && (r.customer_name.trim().is_empty() || r.mobile.trim().is_empty())
    {
        return Err(Error::Validation(
            "Cliente e cellulare sono obbligatori".into(),
        ));
    }
    if !valid_state(r.state_id) && existing_state != Some(r.state_id) {
        return Err(Error::Validation("Stato non valido".into()));
    }
    for amount in [r.quote_amount, r.advance_amount, r.total_amount] {
        if !amount.is_finite() || amount < 0.0 || amount > 1_000_000_000.0 {
            return Err(Error::Validation("Importi non validi".into()));
        }
    }
    if serde_json::to_vec(r)?.len() > 262144 {
        return Err(Error::Validation("Scheda troppo lunga".into()));
    }
    Ok(())
}
pub(crate) fn merge_fields<T: serde::Serialize + serde::de::DeserializeOwned>(
    current: &T,
    patch: Value,
    allowed: &[&str],
) -> Result<T> {
    let mut all = serde_json::to_value(current)?;
    let incoming = patch
        .as_object()
        .ok_or_else(|| Error::Validation("Oggetto JSON richiesto".into()))?;
    for key in allowed {
        if let Some(value) = incoming.get(*key) {
            all[*key] = value.clone();
        }
    }
    serde_json::from_value(all)
        .map_err(|_| Error::Validation("Tipo o formato dei campi non valido".into()))
}
fn normalize_phone(raw: &str) -> String {
    let mut digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    if digits.starts_with("0039") {
        digits = digits[4..].into()
    } else if digits.starts_with("39") && digits.len() >= 12 {
        digits = digits[2..].into()
    }
    digits
}
fn literal_like(value: &str) -> String {
    value
        .trim()
        .replace('!', "!!")
        .replace('%', "!%")
        .replace('_', "!_")
}

fn push_customer_phone(q: &mut QueryBuilder<Sqlite>, digits: &str) {
    q.push("(");
    for (i, col) in ["c.mobile", "c.phone"].into_iter().enumerate() {
        if i > 0 {
            q.push(" OR ");
        }
        q.push("REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(")
            .push(col)
            .push(",' ',''),'-',''),'.',''),'(',''),')',''),'+','') LIKE ")
            .push_bind(format!("%{digits}%"));
    }
    q.push(")");
}

fn push_customer_filters(q: &mut QueryBuilder<Sqlite>, f: &CustomerFilter) -> Result<()> {
    if [&f.q, &f.city, &f.phone, &f.email]
        .iter()
        .any(|s| s.chars().count() > 250 || s.contains('\0'))
    {
        return Err(Error::Validation("Filtro clienti non valido".into()));
    }
    q.push(" WHERE 1=1");
    let term = f.q.trim();
    if !term.is_empty() {
        let pattern = format!("%{}%", literal_like(term));
        q.push(" AND (");
        for (i, col) in [
            "c.name",
            "c.id",
            "c.mobile",
            "c.phone",
            "c.email",
            "c.city",
            "c.address",
            "c.fiscal_code",
            "c.vat_no",
        ]
        .into_iter()
        .enumerate()
        {
            if i > 0 {
                q.push(" OR ");
            }
            q.push(col)
                .push(" LIKE ")
                .push_bind(pattern.clone())
                .push(" ESCAPE '!'");
        }
        if term
            .chars()
            .all(|c| c.is_ascii_digit() || "+ ()-.".contains(c))
        {
            let digits = normalize_phone(term);
            if !digits.is_empty() {
                q.push(" OR ");
                push_customer_phone(q, &digits);
            }
        }
        q.push(")");
    }
    if !f.phone.trim().is_empty() {
        let digits = normalize_phone(f.phone.trim());
        if digits.is_empty() {
            return Err(Error::Validation("Numero di telefono non valido".into()));
        }
        q.push(" AND ");
        push_customer_phone(q, &digits);
    }
    for (col, value) in [("c.city", &f.city), ("c.email", &f.email)] {
        if !value.trim().is_empty() {
            q.push(" AND ")
                .push(col)
                .push(" LIKE ")
                .push_bind(format!("%{}%", literal_like(value)))
                .push(" ESCAPE '!'");
        }
    }
    if !f.customer_type.is_empty() {
        if !matches!(f.customer_type.as_str(), "Privato" | "Azienda") {
            return Err(Error::Validation("Tipo cliente non valido".into()));
        }
        q.push(" AND c.customer_type=")
            .push_bind(f.customer_type.clone());
    }
    for (table, flag) in [("repairs", f.has_repairs), ("remote_devices", f.has_remote)] {
        if let Some(wanted) = flag {
            q.push(if wanted {
                " AND EXISTS"
            } else {
                " AND NOT EXISTS"
            })
            .push("(SELECT 1 FROM ")
            .push(table)
            .push(" WHERE customer_id=c.id)");
        }
    }
    let group = f.duplicate_group.trim().to_ascii_uppercase();
    if !group.is_empty() {
        q.push(" AND EXISTS(SELECT 1 FROM customer_duplicate_review WHERE customer_id=c.id");
        if group != "*" {
            if group.len() != 4
                || !group.starts_with('D')
                || !group[1..].bytes().all(|b| b.is_ascii_digit())
            {
                return Err(Error::Validation("Gruppo di verifica non valido".into()));
            }
            q.push(" AND group_code=").push_bind(group);
        }
        q.push(")");
    }
    Ok(())
}
fn push_repair_filters(
    q: &mut QueryBuilder<Sqlite>,
    filter: &RepairFilter,
    mine: bool,
    alert_ids: Option<&str>,
) -> Result<()> {
    if mine {
        if filter.operator_id.is_empty() {
            return Err(Error::Forbidden);
        }
        q.push(" AND json_extract(w.data,'$.assignee_id')=")
            .push_bind(filter.operator_id.clone());
    }
    match filter.pickup.as_str() {
        "" | "overdue" => {}
        "pending" => {
            q.push(" AND state_id=600 AND p.pickup_notified_at IS NULL");
        }
        _ => return Err(Error::Validation("Filtro ritiro non valido".into())),
    }
    if let Some(ids) = alert_ids {
        q.push(" AND repairs.id IN (SELECT value FROM json_each(")
            .push_bind(ids.to_owned())
            .push("))");
    }
    if !filter.q.trim().is_empty() {
        let pattern = format!("%{}%", filter.q.trim());
        q.push(" AND (");
        for (i, expr) in [
            "CAST(number AS TEXT)",
            "(CAST(number AS TEXT) || '/' || CAST(year AS TEXT))",
            "customer_name",
            "mobile",
            "phone",
            "email",
            "device_category",
            "brand",
            "model",
            "serial",
            "defect",
            "tracking_code",
            "t.short_code",
        ]
        .iter()
        .enumerate()
        {
            if i > 0 {
                q.push(" OR ");
            }
            q.push(*expr).push(" LIKE ").push_bind(pattern.clone());
        }
        q.push(")");
    }
    if !filter.name.trim().is_empty() {
        let pattern = format!("%{}%", filter.name.trim());
        q.push(" AND customer_name LIKE ").push_bind(pattern);
    }
    if !filter.phone.trim().is_empty() {
        let raw = filter.phone.trim();
        let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
        let norm = normalize_phone(raw);
        let mut patterns = vec![(false, format!("%{raw}%"))];
        if !digits.is_empty() {
            patterns.push((true, format!("%{digits}%")));
        }
        if !norm.is_empty() && norm != digits {
            patterns.push((true, format!("%{norm}%")));
        }
        q.push(" AND (");
        let mut first = true;
        for col in ["mobile", "phone"] {
            for (stripped, pat) in &patterns {
                if !first {
                    q.push(" OR ");
                }
                first = false;
                if *stripped {
                    q.push("REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(")
                        .push(col)
                        .push(",''),' ',''),'-',''),'.',''),'(',''),')',''),'+','') LIKE ")
                        .push_bind(pat.clone());
                } else {
                    q.push("COALESCE(")
                        .push(col)
                        .push(",'') LIKE ")
                        .push_bind(pat.clone());
                }
            }
        }
        q.push(")");
    }
    let category = filter.category.trim();
    if category.eq_ignore_ascii_case("Computer") {
        // Keep the historical filter useful without guessing which old jobs were notebooks.
        q.push(" AND lower(trim(device_category)) IN ('computer','pc fisso','notebook')");
    } else if !category.is_empty() {
        q.push(" AND lower(trim(device_category))=lower(")
            .push_bind(category.to_owned())
            .push(")");
    }
    if !filter.from.trim().is_empty() {
        let from = filter.from.trim();
        chrono::NaiveDate::parse_from_str(from, "%Y-%m-%d")
            .map_err(|_| Error::Validation("Data iniziale non valida".into()))?;
        q.push(" AND substr(created_at,1,10)>=")
            .push_bind(from.to_owned());
    }
    if !filter.to.trim().is_empty() {
        let to = filter.to.trim();
        chrono::NaiveDate::parse_from_str(to, "%Y-%m-%d")
            .map_err(|_| Error::Validation("Data finale non valida".into()))?;
        q.push(" AND substr(created_at,1,10)<=")
            .push_bind(to.to_owned());
    }
    if let Some(state) = filter
        .state
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if state.eq_ignore_ascii_case("active") {
            q.push(" AND state_id NOT IN (700,900)");
        } else if let Ok(id) = state.parse::<i64>() {
            q.push(" AND state_id=").push_bind(id);
        } else {
            return Err(Error::Validation("Filtro stato non valido".into()));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{DateTime, Duration, Utc};

    #[tokio::test]
    async fn shop_templates_are_admin_only_atomic_and_compatible_with_older_clients() {
        let dir = tempfile::tempdir().unwrap();
        let db = SmartAssist::open(dir.path().join("shop.db"), [37; 32])
            .await
            .unwrap();
        let mut operator = Principal {
            id: "test-shop".into(),
            name: "Test".into(),
            is_admin: true,
        };
        let read = |s: ShopConfig| serde_json::to_value(s).unwrap();
        let body = |v: Value| serde_json::from_value::<ShopConfig>(v).unwrap();
        let current = read(db.shop_config().await.unwrap());
        assert_eq!(current["whatsapp_templates"], json!({}));
        let first = body(
            json!({"name":"Demo", "sms_text":"Originale","whatsapp_templates":{
                "estimate":"Preventivo [QUOTE]", "parts":"Avviso 📱 [NOME]", "appointment":"  \n","update":""
            }}),
        );
        db.save_shop_config(&operator, first).await.unwrap();
        let expected = json!({"estimate":"Preventivo [QUOTE]","parts":"Avviso 📱 [NOME]"});
        assert_eq!(
            read(db.shop_config().await.unwrap())["whatsapp_templates"],
            expected
        );
        db.save_shop_config(
            &operator,
            body(json!({"name":"Legacy","sms_text":"Modello classico"})),
        )
        .await
        .unwrap();
        let old = read(db.shop_config().await.unwrap());
        assert_eq!(old["name"], "Legacy");
        assert_eq!(old["sms_text"], "Modello classico");
        assert_eq!(old["whatsapp_templates"], expected);
        operator.is_admin = false;
        let clear = body(json!({"name":"Nuovo","whatsapp_templates":{}}));
        assert!(matches!(
            db.save_shop_config(&operator, clear.clone()).await,
            Err(Error::Forbidden)
        ));
        operator.is_admin = true;
        let invalid = body(json!({"name":"Errore","whatsapp_templates":{"parts":"[DUE]"}}));
        assert!(matches!(
            db.save_shop_config(&operator, invalid).await,
            Err(Error::Validation(_))
        ));
        assert_eq!(read(db.shop_config().await.unwrap()), old);

        // A storage error after deletion of the previous templates must
        // roll back both the header change and the template replacement.
        sqlx::raw_sql(
            "CREATE TRIGGER fail_template BEFORE INSERT ON shop_whatsapp_templates
                       BEGIN SELECT RAISE(ABORT,'test failure'); END;",
        )
        .execute(db.pool())
        .await
        .unwrap();
        let bad = body(json!({"name":"Rollback","whatsapp_templates":{"parts":"Prova"}}));
        assert!(matches!(
            db.save_shop_config(&operator, bad).await,
            Err(Error::Database(_))
        ));
        assert_eq!(read(db.shop_config().await.unwrap()), old);
        sqlx::query("DROP TRIGGER fail_template")
            .execute(db.pool())
            .await
            .unwrap();
        db.save_shop_config(&operator, clear).await.unwrap();
        let cleared = read(db.shop_config().await.unwrap());
        assert_eq!(cleared["name"], "Nuovo");
        assert_eq!(cleared["whatsapp_templates"], json!({}));
    }

    #[tokio::test]
    async fn shop_templates_read_only_legacy_and_full_unicode_budget() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("previous.db");
        let db = SmartAssist::open(&path, [25; 32]).await.unwrap();
        let original = db.shop_config().await.unwrap();
        sqlx::query("DROP TABLE shop_whatsapp_templates")
            .execute(db.pool())
            .await
            .unwrap();
        sqlx::query("DROP TABLE shop_branding")
            .execute(db.pool())
            .await
            .unwrap();
        db.close().await;
        let old = SmartAssist::open_read_only(&path, [25; 32]).await.unwrap();
        let shop = old.shop_config().await.unwrap();
        assert_eq!(shop.name, original.name);
        assert!(shop.logo_data_url.is_none() && shop.terms_url.is_none());
        let public = serde_json::to_value(old.public_identity().await.unwrap()).unwrap();
        assert_eq!(public["name"], original.name);
        assert_eq!(public["logo_data_url"], "");
        assert_eq!(public.as_object().unwrap().len(), 6);
        assert_eq!(shop.whatsapp_templates, Some(Default::default()));
        old.close().await;

        let db = SmartAssist::open(&path, [25; 32]).await.unwrap();
        let mut shop = db.shop_config().await.unwrap();
        let items = shop.whatsapp_templates.as_mut().unwrap();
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
            let token = match event {
                "estimate" => "[QUOTE]",
                "appointment" => "[DATE]",
                _ => "",
            };
            items.insert(
                event.to_string(),
                format!("{token}{}", "📱".repeat(480 - token.len())),
            );
        }
        assert!(serde_json::to_vec(&shop).unwrap().len() > 16384);
        let admin = Principal {
            id: "admin-demo".into(),
            name: "Test".into(),
            is_admin: true,
        };
        db.save_shop_config(&admin, shop.clone()).await.unwrap();
        let restored = db.shop_config().await.unwrap();
        assert_eq!(restored.whatsapp_templates, shop.whatsapp_templates);
        assert_eq!(restored.sms_text, original.sms_text);
    }

    #[tokio::test]
    async fn alert_totals_and_paginated_results_share_rome_day_thresholds() {
        let dir = tempfile::tempdir().unwrap();
        let app = SmartAssist::open(dir.path().join("alerts.db"), [1; 32])
            .await
            .unwrap();
        let p = Principal {
            id: "operator".into(),
            name: "Test".into(),
            is_admin: false,
        };
        // Midnight in Rome after the autumn clock change. Count calendar
        // days even when the last 24 hours started on the same UTC date.
        let at = "2026-10-25T23:00:00Z".parse::<DateTime<Utc>>().unwrap();
        let today = at.with_timezone(&chrono_tz::Europe::Rome).date_naive();
        let mut work_ids = Vec::new();
        for (state_id, days) in [
            (100, 2),
            (100, 3),
            (200, 2),
            (200, 3),
            (300, 0),
            (300, 1),
            (400, 14),
            (400, 15),
            (500, 4),
            (600, 150),
            (700, 150),
            (900, 150),
        ] {
            let r = app
                .create_repair(
                    &p,
                    Repair {
                        state_id,
                        customer_name: "Test".into(),
                        mobile: "0000000000".into(),
                        model: "Notebook".into(),
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            let stamp = format!("{} 23:59:59", today - Duration::days(days));
            sqlx::query("UPDATE repair_state_clock SET entered_at=? WHERE repair_id=?")
                .bind(stamp)
                .bind(&r.id)
                .execute(app.pool())
                .await
                .unwrap();
            sqlx::query("UPDATE repair_workflow SET data=json_remove(data,'$.last_activity_at') WHERE repair_id=?")
                .bind(&r.id).execute(app.pool()).await.unwrap();
            if matches!(state_id, 300 | 500) && days >= 1 {
                work_ids.push(r.id);
            }
        }
        let counts = app.stats_at(at).await.unwrap().alerts;
        assert_eq!(
            json!(counts),
            json!({
                "start":1,"quote":1,"work":2,"parts":1,"pending":1,"reminder":0,"review":0,
                "followup":0,"second":0,"order":0,"external":0,"opportunity":0
            })
        );
        for (group, count) in counts {
            let filter = RepairFilter {
                alert: group.clone(),
                limit: Some(1),
                ..Default::default()
            };
            let (page, total) = app.list_repairs_at(&filter, at).await.unwrap();
            assert_eq!(total, count, "{group}");
            assert_eq!(page.len(), count.min(1) as usize);
            assert!(page.iter().all(|row| row.alert == group));
            if group == "work" {
                assert_eq!(page[0].id, work_ids[1]);
                assert_eq!(page[0].state_days, 4);
                let next = RepairFilter {
                    offset: 1,
                    ..filter.clone()
                };
                let (page, total) = app.list_repairs_at(&next, at).await.unwrap();
                assert_eq!(total, 2);
                assert_eq!(page[0].id, work_ids[0]);
                assert_eq!(page[0].state_days, 1);
                let one = RepairFilter {
                    state: Some("500".into()),
                    ..filter
                };
                assert_eq!(app.list_repairs_at(&one, at).await.unwrap().1, 1);
            }
        }
        let unknown = RepairFilter {
            alert: "unknown".into(),
            ..Default::default()
        };
        assert!(matches!(
            app.list_repairs_at(&unknown, at).await,
            Err(Error::Validation(_))
        ));
        let before = app.stats_at(at - Duration::milliseconds(1)).await.unwrap();
        assert_eq!(
            json!(before.alerts),
            json!({
                "start":0,"quote":0,"work":1,"parts":0,"pending":1,"reminder":0,"review":0,
                "followup":0,"second":0,"order":0,"external":0,"opportunity":0
            })
        );
    }

    #[tokio::test]
    async fn pickup_window_includes_day_90_in_rome_before_pagination() {
        let dir = tempfile::tempdir().unwrap();
        let app = SmartAssist::open(dir.path().join("test.db"), [1; 32])
            .await
            .unwrap();
        let p = Principal {
            id: "operator".into(),
            name: "Test".into(),
            is_admin: false,
        };
        let mut ids = Vec::new();
        for day in [1, 2, 3] {
            let r = app
                .create_repair(
                    &p,
                    Repair {
                        state_id: 600,
                        customer_name: "Test".into(),
                        mobile: "0000000000".into(),
                        model: "Notebook".into(),
                        ..Default::default()
                    },
                )
                .await
                .unwrap();
            let stamp = format!("2026-03-0{day}T08:30:00.000Z");
            sqlx::query("UPDATE repair_pickup SET pickup_notified_at=?, pickup_last_notified_at=? WHERE repair_id=?")
                .bind(&stamp).bind(&stamp).bind(&r.id).execute(app.pool()).await.unwrap();
            ids.push(r.id);
        }
        let mut f = RepairFilter {
            pickup: "overdue".into(),
            state: Some("active".into()),
            limit: Some(1),
            ..Default::default()
        };
        // Local midnight on May 30 is day 90 after March 1, across DST.
        let boundary = "2026-05-29T22:00:00.000Z".parse::<DateTime<Utc>>().unwrap();
        assert_eq!(
            app.list_repairs_at(&f, boundary - Duration::milliseconds(1))
                .await
                .unwrap()
                .1,
            0
        );
        let (rows, count) = app.list_repairs_at(&f, boundary).await.unwrap();
        assert_eq!(count, 1);
        assert!(rows[0].pickup_overdue);
        assert_eq!(rows[0].alert, "reminder");
        assert_eq!(rows[0].pickup_days, 90);
        assert_eq!(rows[0].id, ids[0]);
        assert_eq!(app.stats_at(boundary).await.unwrap().alerts["reminder"], 1);
        f.offset = 1;
        let (rows, count) = app
            .list_repairs_at(&f, boundary + Duration::days(1))
            .await
            .unwrap();
        assert_eq!(count, 2);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, ids[1]);
        f.name = "absent".into();
        assert_eq!(
            app.list_repairs_at(&f, boundary + Duration::days(3))
                .await
                .unwrap()
                .1,
            0
        );
        f.pickup = "unknown".into();
        assert!(matches!(
            app.list_repairs_page(&f).await,
            Err(Error::Validation(_))
        ));

        // One valid reminder at local midnight on day 90. The second
        // reminder is just before day 90 for its ticket and does not count.
        for (id, last) in [
            (&ids[0], "2026-05-29T22:00:00.000Z"),
            (&ids[1], "2026-05-30T21:59:59.999Z"),
        ] {
            sqlx::query("UPDATE repair_pickup SET pickup_last_notified_at=? WHERE repair_id=?")
                .bind(last)
                .bind(id)
                .execute(app.pool())
                .await
                .unwrap();
        }
        let review_at = boundary + Duration::days(30);
        let before = app
            .stats_at(review_at - Duration::milliseconds(1))
            .await
            .unwrap();
        assert_eq!(before.alerts["review"], 0);
        assert_eq!(before.alerts["reminder"], 2);
        let at = app.stats_at(review_at).await.unwrap();
        assert_eq!(at.alerts["review"], 1);
        assert_eq!(at.alerts["reminder"], 2);
        let later = review_at + Duration::days(5);
        let mut f = RepairFilter {
            pickup: "overdue".into(),
            ..Default::default()
        };
        assert_eq!(app.list_repairs_at(&f, later).await.unwrap().1, 3);
        f.alert = "review".into();
        let (items, total) = app.list_repairs_at(&f, later).await.unwrap();
        assert_eq!(total, 1);
        assert_eq!(items[0].id, ids[0]);
        assert_eq!(items[0].alert, "review");
        f.alert = "reminder".into();
        let (items, total) = app.list_repairs_at(&f, later).await.unwrap();
        assert_eq!(total, 2);
        assert_eq!(items[0].id, ids[1]);
        assert_eq!(items[1].id, ids[2]);
        assert!(items
            .iter()
            .all(|r| r.state_id == 600 && r.alert == "reminder"));
    }
}
