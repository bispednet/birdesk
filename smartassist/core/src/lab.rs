//! Workshop aggregates. The repair timestamps are local Europe/Rome wall times.
//! An intake and its delivery belong to their own periods, even across a year end.
use crate::{Error, Principal, Result, SmartAssist};
use chrono::{Datelike, Months, NaiveDate};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub(crate) struct LabFilter {
    period: String,
}

struct Period {
    from: NaiveDate,
    until: NaiveDate,
    format: &'static str,
    slots: usize,
}

impl Period {
    fn parse(value: &str) -> Option<Self> {
        let (first, format) = match value.len() {
            4 => (format!("{value}-01-01"), "%m"),
            7 => (format!("{value}-01"), "%d"),
            10 => (value.to_owned(), "%H"),
            _ => return None,
        };
        let from = NaiveDate::parse_from_str(&first, "%Y-%m-%d").ok()?;
        if from.to_string() != first || !(1900..=9998).contains(&from.year()) {
            return None;
        }
        let (until, slots) = match format {
            "%m" => (from.checked_add_months(Months::new(12))?, 12),
            "%d" => {
                let next = from.checked_add_months(Months::new(1))?;
                (next, (next - from).num_days() as usize)
            }
            _ => (from.succ_opt()?, 24),
        };
        Some(Self {
            from,
            until,
            format,
            slots,
        })
    }
}

#[derive(Default, Serialize)]
struct Metrics {
    opened: i64,
    delivered: i64,
    value_cents: i64,
    stay_seconds: i64,
    measured: i64,
}

impl Metrics {
    fn add(&mut self, row: &Self) {
        self.opened += row.opened;
        self.delivered += row.delivered;
        self.value_cents += row.value_cents;
        self.stay_seconds += row.stay_seconds;
        self.measured += row.measured;
    }
}

#[derive(Serialize)]
pub(crate) struct LabReport {
    period: String,
    excluded_history: i64,
    summary: Metrics,
    timeline: Vec<Metrics>,
    by_category: BTreeMap<String, Metrics>,
}

impl SmartAssist {
    /// Workshop totals follow the same authenticated operator scope as /stats
    /// and /repairs. The response never contains names, IDs or free-text notes.
    pub(crate) async fn lab_report(&self, user: &Principal, q: LabFilter) -> Result<LabReport> {
        if user.id.trim().is_empty() {
            return Err(Error::Forbidden);
        }
        let p = Period::parse(&q.period)
            .ok_or_else(|| Error::Validation("Periodo di laboratorio non valido".into()))?;
        let mut tx = self.pool.begin().await?;
        let excluded_history = sqlx::query_scalar(
            "SELECT count(*) FROM repair_history_baseline b
             WHERE NOT EXISTS (SELECT 1 FROM repair_history_reopens h WHERE h.repair_id=b.repair_id)"
        ).fetch_one(&mut *tx).await?;
        // Never use the archive conversion date for delivery or stay time.
        // Count only completed jobs towards value. The final amount already
        // includes any deposit, so do not sum advances or quotes again.
        let rows = sqlx::query(
            "WITH work AS (
                SELECT trim(COALESCE(r.device_category,'')) AS category,
                       COALESCE(h.reopened_at,r.created_at) AS intake,
                       CASE WHEN r.state_id=700 THEN l.closed_at END AS delivery,
                       CAST(round(COALESCE(r.total_amount,0)*100) AS INTEGER) AS cents
                FROM repairs r LEFT JOIN repair_lifecycle l ON l.repair_id=r.id
                LEFT JOIN repair_history_baseline b ON b.repair_id=r.id
                LEFT JOIN repair_history_reopens h ON h.repair_id=r.id
                WHERE b.repair_id IS NULL OR h.repair_id IS NOT NULL
            ), events AS (
                SELECT category, intake AS stamp, 1 AS opened, 0 AS delivered, 0 AS value, NULL AS stay
                FROM work WHERE intake>=?1 AND intake<?2
                UNION ALL
                SELECT category, delivery, 0, 1, cents,
                       unixepoch(substr(delivery,1,19))-unixepoch(substr(intake,1,19))
                FROM work WHERE delivery>=?1 AND delivery<?2
            )
            SELECT category, CAST(strftime(?3,substr(stamp,1,19)) AS INTEGER) AS slot,
                   sum(opened) AS opened, sum(delivered) AS delivered, sum(value) AS cents,
                   sum(CASE WHEN stay>=0 THEN stay ELSE 0 END) AS seconds,
                   count(CASE WHEN stay>=0 THEN 1 END) AS measured
            FROM events GROUP BY category,slot"
        ).bind(p.from.to_string()).bind(p.until.to_string()).bind(p.format)
         .fetch_all(&mut *tx).await?;
        tx.commit().await?;
        let mut report = LabReport {
            period: q.period,
            excluded_history,
            summary: Metrics::default(),
            timeline: (0..p.slots).map(|_| Metrics::default()).collect(),
            by_category: BTreeMap::new(),
        };
        for row in rows {
            let slot: i64 = row.try_get("slot")?;
            let idx = slot - i64::from(p.format != "%H");
            let stats = Metrics {
                opened: row.try_get("opened")?,
                delivered: row.try_get("delivered")?,
                value_cents: row.try_get("cents")?,
                stay_seconds: row.try_get("seconds")?,
                measured: row.try_get("measured")?,
            };
            let entry = report
                .timeline
                .get_mut(idx as usize)
                .ok_or_else(|| Error::Validation("Data della scheda non valida".into()))?;
            entry.add(&stats);
            report.summary.add(&stats);
            report
                .by_category
                .entry(row.try_get("category")?)
                .or_default()
                .add(&stats);
        }
        Ok(report)
    }
}
