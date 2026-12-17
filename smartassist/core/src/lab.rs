//! Workshop aggregates. The repair timestamps are local Europe/Rome wall times.
//! An intake and its delivery belong to their own periods, even across a year end.
use crate::{Error, Principal, Result, SmartAssist};
use chrono::{DateTime, Datelike, Months, NaiveDate, NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::collections::BTreeMap;

#[derive(Deserialize)]
pub(crate) struct LabFilter {
    period: String,
    compare: Option<String>,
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

    fn years(a: &str, b: &str, today: NaiveDate) -> Option<(Self, Self)> {
        if a.len() != 4 || b.len() != 4 || a == b {
            return None;
        }
        let (mut current, mut reference) = (Self::parse(a)?, Self::parse(b)?);
        let latest = current.from.year().max(reference.from.year());
        if latest > today.year() {
            return None;
        }
        // Compare both years up to the same calendar day, regardless of which
        // one the operator has selected first. Clamp Feb 29 in a common year.
        if latest == today.year() {
            for p in [&mut current, &mut reference] {
                let year = p.from.year();
                let last = today
                    .with_year(year)
                    .or_else(|| NaiveDate::from_ymd_opt(year, 2, 28))?;
                p.until = last.succ_opt()?;
            }
        }
        Some((current, reference))
    }
}

#[derive(Default, Serialize)]
struct Metrics {
    opened: i64,
    delivered: i64,
    value_cents: i64,
    average_cents: Option<i64>,
    stay_seconds: i64,
    measured: i64,
}

impl Metrics {
    fn add(&mut self, row: &Self) {
        self.opened += row.opened;
        self.delivered += row.delivered;
        self.value_cents += row.value_cents;
        // Divide the aggregate once, including zero-value deliveries. Missing
        // deliveries have no average. Avoid a mean of rounded category means.
        self.average_cents = (self.delivered > 0).then(|| {
            let count = i128::from(self.delivered);
            let cents = i128::from(self.value_cents);
            ((cents + cents.signum() * (count / 2)) / count) as i64
        });
        self.stay_seconds += row.stay_seconds;
        self.measured += row.measured;
    }
}

#[derive(Serialize)]
pub(crate) struct LabReport {
    excluded_history: i64,
    outstanding_cents: i64,
    #[serde(flatten)]
    series: Series,
    #[serde(skip_serializing_if = "Option::is_none")]
    comparison: Option<Series>,
}

#[derive(Serialize)]
struct Series {
    period: String,
    through: NaiveDate,
    summary: Metrics,
    insights: Insights,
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
        let (period, reference) = if let Some(year) = q.compare {
            let today = chrono::Utc::now()
                .with_timezone(&chrono_tz::Europe::Rome)
                .date_naive();
            let (a, b) = Period::years(&q.period, &year, today).ok_or_else(|| {
                Error::Validation("Scegli due anni distinti, fino all’anno corrente".into())
            })?;
            (a, Some((year, b)))
        } else {
            (
                Period::parse(&q.period)
                    .ok_or_else(|| Error::Validation("Periodo di laboratorio non valido".into()))?,
                None,
            )
        };
        // Both series and the archive count share the same read snapshot.
        let mut tx = self.pool.begin().await?;
        let excluded_history = sqlx::query_scalar(
            "SELECT count(*) FROM repair_history_baseline b
             WHERE NOT EXISTS (SELECT 1 FROM repair_history_reopens h WHERE h.repair_id=b.repair_id)"
        ).fetch_one(&mut *tx).await?;
        // Live balance, independent of the selected period or comparison.
        // Clamp each repair before summing so an overpayment cannot offset
        // another customer's balance.
        let outstanding_cents = sqlx::query_scalar(
            "SELECT COALESCE(sum(max(0,
                 CAST(round(COALESCE(r.total_amount,0)*100) AS INTEGER) -
                 CAST(round(COALESCE(r.advance_amount,0)*100) AS INTEGER))),0)
             FROM repairs r LEFT JOIN repair_history_baseline b ON b.repair_id=r.id
             LEFT JOIN repair_history_reopens h ON h.repair_id=r.id
             WHERE r.state_id=600 AND (b.repair_id IS NULL OR h.repair_id IS NOT NULL)",
        )
        .fetch_one(&mut *tx)
        .await?;
        let series = Series::read(&mut tx, q.period, period).await?;
        let comparison = match reference {
            Some((year, p)) => Some(Series::read(&mut tx, year, p).await?),
            None => None,
        };
        tx.commit().await?;
        Ok(LabReport {
            excluded_history,
            outstanding_cents,
            series,
            comparison,
        })
    }
}

impl Series {
    async fn read(tx: &mut sqlx::SqliteConnection, period: String, p: Period) -> Result<Self> {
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
        let mut report = Series {
            period,
            through: p.until - chrono::Days::new(1),
            summary: Metrics::default(),
            insights: Insights::read(tx, &p).await?,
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
                ..Metrics::default()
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

#[derive(Default, Serialize)]
struct Insights {
    paid_average_cents: Option<i64>,
    free_warranty: i64,
    warranty: i64,
    returns: i64,
    unrepaired: i64,
    outcomes: i64,
    orders: i64,
    accepted: i64,
    work_seconds: Option<i64>,
    parts_seconds: Option<i64>,
    external_seconds: Option<i64>,
    pickup_seconds: Option<i64>,
}

#[derive(Default)]
struct Average {
    sum: i128,
    count: i128,
}

impl Average {
    fn add(&mut self, value: i64) {
        self.sum += i128::from(value);
        self.count += 1;
    }

    fn rounded(&self) -> Option<i64> {
        (self.count > 0).then(|| ((self.sum + self.count / 2) / self.count) as i64)
    }
}

// State events and closure timestamps are local wall times. Neither of the
// two possible UTC instants during the autumn overlap can be inferred.
fn instant(stamp: &str) -> Option<DateTime<Utc>> {
    if let Ok(value) = DateTime::parse_from_rfc3339(stamp) {
        return Some(value.to_utc());
    }
    let local = NaiveDateTime::parse_from_str(stamp, "%Y-%m-%d %H:%M:%S%.f").ok()?;
    Some(
        local
            .and_local_timezone(chrono_tz::Europe::Rome)
            .single()?
            .to_utc(),
    )
}

impl Insights {
    async fn read(tx: &mut sqlx::SqliteConnection, period: &Period) -> Result<Self> {
        // A part addition or price correction within a state is not a new
        // interval. Keep the transition that closed each preceding interval,
        // including transitions to states we do not time.
        let rows = sqlx::query(
            "SELECT r.id, CAST(round(COALESCE(r.total_amount,0)*100) AS INTEGER) AS cents,
                    json_extract(w.data,'$.warranty') AS warranty, w.parent_id,
                    json_extract(w.data,'$.outcome') AS outcome,
                    json_extract(w.data,'$.quote_decision') AS decision,
                    l.closed_at, c.notified_at, e.at, e.from_state_id, e.state_id
             FROM repairs r JOIN repair_lifecycle l ON l.repair_id=r.id
             LEFT JOIN repair_history_baseline b ON b.repair_id=r.id
             LEFT JOIN repair_history_reopens h ON h.repair_id=r.id
             LEFT JOIN repair_workflow w ON w.repair_id=r.id
             LEFT JOIN repair_collection_time c ON c.repair_id=r.id
             LEFT JOIN repair_work_events e ON e.repair_id=r.id
                AND (e.from_state_id IS NULL OR e.from_state_id<>e.state_id)
                AND e.at>=COALESCE(h.reopened_at,r.created_at) AND e.at<=l.closed_at
             WHERE r.state_id=700 AND l.closed_at>=? AND l.closed_at<?
               AND (b.repair_id IS NULL OR h.repair_id IS NOT NULL)
             ORDER BY r.id,e.seq",
        )
        .bind(period.from.to_string())
        .bind(period.until.to_string())
        .fetch_all(tx)
        .await?;
        let mut result = Self::default();
        let mut paid = Average::default();
        let mut pickup = Average::default();
        let mut durations = [Average::default(), Average::default(), Average::default()];
        for ticket in rows.chunk_by(|a, b| a.get::<&str, _>("id") == b.get::<&str, _>("id")) {
            let first = &ticket[0];
            let cents: i64 = first.try_get("cents")?;
            if cents > 0 {
                paid.add(cents);
            }
            let warranty = first.try_get::<Option<&str>, _>("warranty")?;
            if matches!(warranty, Some("shop" | "manufacturer" | "product")) {
                result.warranty += 1;
                result.free_warranty += i64::from(cents == 0);
                result.returns += i64::from(
                    warranty == Some("shop")
                        && first.try_get::<Option<&str>, _>("parent_id")?.is_some(),
                );
            }
            if let Some(value) = first
                .try_get::<Option<&str>, _>("outcome")?
                .filter(|s| !s.is_empty())
            {
                result.outcomes += 1;
                result.unrepaired += i64::from(matches!(
                    value,
                    "unrepaired" | "irreparable" | "declined" | "uneconomical"
                ));
            }
            if let Some(decision @ ("accepted" | "declined")) =
                first.try_get::<Option<&str>, _>("decision")?
            {
                result.orders += 1;
                result.accepted += i64::from(decision == "accepted");
            }
            let notice = first
                .try_get::<Option<&str>, _>("notified_at")?
                .and_then(|v| DateTime::parse_from_rfc3339(v).ok())
                .map(|v| v.to_utc());
            let closed = instant(first.try_get("closed_at")?);
            if let Some((from, to)) = notice.zip(closed).filter(|(from, to)| to >= from) {
                pickup.add((to - from).num_seconds());
            }
            // Sum all measured visits to a phase *per ticket*, then average
            // only the tickets with observed intervals in that phase.
            let mut seconds = [None; 3];
            for pair in ticket.windows(2) {
                let state: i64 = pair[0].try_get("state_id")?;
                let i = match state {
                    300 => 0,
                    400 => 1,
                    450 => 2,
                    _ => continue,
                };
                if pair[1].try_get::<Option<i64>, _>("from_state_id")? != Some(state) {
                    continue;
                }
                let from = instant(pair[0].try_get("at")?);
                let to = instant(pair[1].try_get("at")?);
                if let Some((from, to)) = from.zip(to).filter(|(from, to)| to >= from) {
                    *seconds[i].get_or_insert(0) += (to - from).num_seconds();
                }
            }
            for (avg, value) in durations.iter_mut().zip(seconds) {
                if let Some(value) = value {
                    avg.add(value);
                }
            }
        }
        result.paid_average_cents = paid.rounded();
        result.pickup_seconds = pickup.rounded();
        result.work_seconds = durations[0].rounded();
        result.parts_seconds = durations[1].rounded();
        result.external_seconds = durations[2].rounded();
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn comparison_cuts_both_years_at_today_including_leap_day() {
        let today = NaiveDate::from_ymd_opt(2024, 2, 29).unwrap();
        let (a, b) = Period::years("2023", "2024", today).unwrap();
        assert_eq!(a.until.to_string(), "2023-03-01");
        assert_eq!(b.until.to_string(), "2024-03-01");
        let (a, b) = Period::years("2024", "2021", today.with_day(12).unwrap()).unwrap();
        assert_eq!(a.until.to_string(), "2024-02-13");
        assert_eq!(b.until.to_string(), "2021-02-13");
        assert!(Period::years("2025", "2023", today).is_none());
    }
}
