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
    }
}
const CUSTOMER_SELECT:&str="SELECT c.*, (SELECT COUNT(*) FROM repairs r WHERE r.customer_id=c.id) total_repairs FROM customers c";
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
            customer_id: s(row, "customer_id"),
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
            tracking_code: s(row, "tracking_code"),
            ..Repair::default()
        })
    }
    pub async fn stats(&self) -> Result<Stats> {
        let month = chrono::Utc::now()
            .with_timezone(&chrono_tz::Europe::Rome)
            .format("%Y-%m")
            .to_string();
        let row=sqlx::query("SELECT COUNT(*) total_repairs,COALESCE(SUM(state_id IN (100,200,300,500)),0) open_repairs,COALESCE(SUM(state_id=400),0) waiting_parts,COALESCE(SUM(state_id=600),0) ready_to_pickup,COALESCE(SUM(state_id=700 AND substr(COALESCE((SELECT closed_at FROM repair_lifecycle WHERE repair_id=repairs.id),updated_at,created_at),1,7)=?),0) closed_month,COALESCE(SUM(CASE WHEN state_id=700 AND substr(COALESCE((SELECT closed_at FROM repair_lifecycle WHERE repair_id=repairs.id),updated_at,created_at),1,7)=? THEN total_amount ELSE 0 END),0) month_revenue,(SELECT COUNT(*) FROM customers) total_custs FROM repairs")
   .bind(&month).bind(&month).fetch_one(&self.pool).await?;
        Ok(Stats {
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
        let limit = match filter.limit {
            Some(n) if (1..=500).contains(&n) => n,
            _ => 25,
        };
        let offset = filter.offset.max(0);
        let mut count_q = QueryBuilder::<Sqlite>::new("SELECT COUNT(*) FROM repairs WHERE 1=1");
        push_repair_filters(&mut count_q, filter)?;
        let total: i64 = count_q.build_query_scalar().fetch_one(&self.pool).await?;
        let mut q = QueryBuilder::<Sqlite>::new("SELECT * FROM repairs WHERE 1=1");
        push_repair_filters(&mut q, filter)?;
        q.push(" ORDER BY substr(COALESCE(created_at,''),1,10) DESC,COALESCE(created_at,'') DESC,year DESC,number DESC LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(offset);
        let items = q
            .build()
            .fetch_all(&self.pool)
            .await?
            .iter()
            .map(|r| self.repair(r, false))
            .collect::<Result<Vec<_>>>()?;
        Ok((items, total))
    }
    pub async fn get_repair(&self, id: &str) -> Result<Repair> {
        let row = sqlx::query("SELECT * FROM repairs WHERE id=?")
            .bind(id)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(Error::NotFound)?;
        self.repair(&row, true)
    }
    pub async fn list_customers(
        &self,
        query: &str,
        limit: Option<i64>,
        offset: i64,
    ) -> Result<Vec<Customer>> {
        let limit = limit
            .unwrap_or(if query.is_empty() { 100 } else { 25 })
            .clamp(1, 500);
        let mut q = QueryBuilder::<Sqlite>::new(CUSTOMER_SELECT);
        if !query.trim().is_empty() {
            let pat = format!("%{}%", query.trim());
            q.push(" WHERE (");
            for (i, col) in [
                "c.name",
                "c.mobile",
                "c.phone",
                "c.email",
                "c.fiscal_code",
                "c.vat_no",
                "c.id",
            ]
            .iter()
            .enumerate()
            {
                if i > 0 {
                    q.push(" OR ");
                }
                q.push(*col).push(" LIKE ").push_bind(pat.clone());
            }
            q.push(") ORDER BY CASE WHEN c.name LIKE ")
                .push_bind(format!("{}%", query.trim()))
                .push(" THEN 0 ELSE 1 END,c.name ASC");
        } else {
            q.push(" ORDER BY c.name ASC");
        }
        q.push(" LIMIT ")
            .push_bind(limit)
            .push(" OFFSET ")
            .push_bind(offset.max(0));
        Ok(q.build()
            .fetch_all(&self.pool)
            .await?
            .iter()
            .map(customer)
            .collect())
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
    pub async fn create_repair(&self, p: &Principal, mut r: Repair) -> Result<Repair> {
        r.customer_name = r.customer_name.trim().to_owned();
        r.mobile = r.mobile.trim().to_owned();
        r.email = r.email.trim().to_lowercase();
        if r.customer_type.is_empty() {
            r.customer_type = "Privato".into();
        }
        if r.device_category.is_empty() {
            r.device_category = "Computer".into();
        }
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
        if r.state_id == 700 {
            record_closure(&mut tx, &r.id, Some(&r.updated_at)).await?;
        }
        self.audit(&mut tx, &p.id, "create", "repair", &r.id)
            .await?;
        tx.commit().await?;
        self.get_repair(&r.id).await
    }
    pub async fn update_repair(&self, p: &Principal, id: &str, patch: Value) -> Result<Repair> {
        let _guard = self.writes.lock().await;
        let old = self.get_repair(id).await?;
        if let Some(expected) = patch.get("updated_at") {
            if expected.as_str() != Some(old.updated_at.as_str()) {
                return Err(Error::Conflict(
                    "La scheda è stata modificata da un altro operatore. Ricaricare prima di salvare.".into(),
                ));
            }
        }
        let r: Repair = merge_fields(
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
        validate_repair(&r, Some(old.state_id))?;
        let mut tx = self.pool.begin().await?;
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
        self.audit(&mut tx, &p.id, "update", "repair", id).await?;
        tx.commit().await?;
        self.get_repair(id).await
    }
    pub async fn set_repair_status(&self, p: &Principal, id: &str, state: i64) -> Result<()> {
        if !valid_state(state) {
            return Err(Error::Validation("Stato non valido".into()));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        let stamp = local_now();
        // Read the previous state within the same write transaction. Repeating a closed
        // status must not move historical revenue into the current month.
        let previous: i64 = sqlx::query_scalar("SELECT state_id FROM repairs WHERE id=?")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(Error::NotFound)?;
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
            record_closure(&mut tx, id, if state == 700 { Some(&stamp) } else { None }).await?;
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
        let r = sqlx::query("SELECT * FROM shop_config WHERE id=1")
            .fetch_one(&self.pool)
            .await?;
        Ok(ShopConfig {
            name: s(&r, "name"),
            tagline: s(&r, "tagline"),
            address: s(&r, "address"),
            vat: s(&r, "vat"),
            phone: s(&r, "phone"),
            email: s(&r, "email"),
            sms_text: s(&r, "sms_text"),
        })
    }
    pub async fn save_shop_config(&self, p: &Principal, config: ShopConfig) -> Result<()> {
        if !p.is_admin {
            return Err(Error::Forbidden);
        }
        if serde_json::to_vec(&config)?.len() > 16384 {
            return Err(Error::Validation("Configurazione troppo lunga".into()));
        }
        let _guard = self.writes.lock().await;
        let mut tx = self.pool.begin().await?;
        sqlx::query("INSERT INTO shop_config(id,name,tagline,address,vat,phone,email,sms_text) VALUES(1,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,tagline=excluded.tagline,address=excluded.address,vat=excluded.vat,phone=excluded.phone,email=excluded.email,sms_text=excluded.sms_text")
   .bind(config.name).bind(config.tagline).bind(config.address).bind(config.vat).bind(config.phone).bind(config.email).bind(config.sms_text).execute(&mut *tx).await?;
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
        let random = code.starts_with("BTR-") && code.len() == 47;
        if !random && phone.map(normalize_phone).unwrap_or_default().len() < 8 {
            return Err(Error::NotFound);
        }
        // Deliberately never accept a sequential repair number or expose whether a legacy code exists.
        let row = sqlx::query("SELECT * FROM repairs WHERE tracking_code=?")
            .bind(code)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(Error::NotFound)?;
        if !random
            && normalize_phone(&s(&row, "mobile")) != normalize_phone(phone.unwrap_or_default())
        {
            return Err(Error::NotFound);
        }
        let r = self.repair(&row, false)?;
        Ok(
            json!({"number":r.number,"year":r.year,"created_at":r.created_at,"updated_at":r.updated_at,"state_id":r.state_id,"state_name":r.state_name,"state_color":r.state_color,"device_category":r.device_category,"brand":r.brand,"model":r.model,"defect":"","backup_data":"","resolution":"","total_amount":r.total_amount,"advance_amount":r.advance_amount,"due_amount":r.due_amount,"tracking_code":r.tracking_code}),
        )
    }
}
async fn record_closure(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    id: &str,
    closed_at: Option<&str>,
) -> Result<()> {
    sqlx::query("INSERT INTO repair_lifecycle(repair_id,closed_at) VALUES(?,?) ON CONFLICT(repair_id) DO UPDATE SET closed_at=excluded.closed_at")
        .bind(id).bind(closed_at).execute(&mut **tx).await?;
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
    if existing_state.is_none()
        && (r.customer_name.trim().is_empty()
            || r.mobile.trim().is_empty()
            || r.model.trim().is_empty())
    {
        return Err(Error::Validation(
            "Cliente, cellulare e modello sono obbligatori".into(),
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
fn push_repair_filters(q: &mut QueryBuilder<Sqlite>, filter: &RepairFilter) -> Result<()> {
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
            "brand",
            "model",
            "serial",
            "defect",
            "tracking_code",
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
    if !filter.category.trim().is_empty() {
        q.push(" AND lower(device_category)=lower(")
            .push_bind(filter.category.trim().to_owned())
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
