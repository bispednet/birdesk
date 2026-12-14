//! Workshop alerts are a read model. An alert never changes a ticket or sends a message.
use crate::{Error, Repair, Result};
use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Europe::Rome;
use sqlx::SqliteConnection;
use std::collections::BTreeMap;

const GROUPS: [&str; 7] = [
    "start", "quote", "work", "parts", "pending", "reminder", "review",
];
const REMINDER_DAY: i64 = 90;
const REVIEW_DAY: i64 = 120;

#[derive(Clone, Copy)]
pub(crate) struct Clock {
    at: DateTime<Utc>,
    today: NaiveDate,
}

#[derive(Default)]
pub(crate) struct Alert {
    pub group: &'static str,
    pub pickup_days: i64,
    state_since: Option<NaiveDate>,
    state_days: i64,
}

impl Alert {
    pub fn overdue(&self) -> bool {
        self.pickup_days >= REMINDER_DAY
    }
}

impl Clock {
    pub fn new(at: DateTime<Utc>) -> Self {
        Self {
            at,
            today: at.with_timezone(&Rome).date_naive(),
        }
    }

    // Notices use UTC. Convert BOTH endpoints before comparing dates, even
    // across the spring and autumn daylight-saving transitions.
    fn notice_day(self, stamp: &str) -> Option<NaiveDate> {
        let value = DateTime::parse_from_rfc3339(stamp).ok()?;
        (value <= self.at).then(|| value.with_timezone(&Rome).date_naive())
    }

    pub fn pickup(self, first: &str, last: &str) -> Alert {
        let mut result = Alert::default();
        if first.is_empty() {
            result.group = "pending";
        } else if let Some(day) = self.notice_day(first) {
            result.pickup_days = (self.today - day).num_days();
            if result.overdue() {
                let reminded = self
                    .notice_day(last)
                    .is_some_and(|last_day| (last_day - day).num_days() >= REMINDER_DAY);
                result.group = match (reminded, result.pickup_days >= REVIEW_DAY) {
                    (false, _) => "reminder",
                    (true, true) => "review",
                    (true, false) => "",
                };
            }
        }
        result
    }

    fn classify(self, state: i64, since: &str, first: &str, last: &str) -> Alert {
        let mut result = if state == 600 {
            self.pickup(first, last)
        } else {
            Alert::default()
        };
        // Status stamps are Rome wall times. Legacy records can also contain
        // an explicit offset, which takes precedence over the date prefix.
        result.state_since = state_date(since);
        result.state_days = result
            .state_since
            .map_or(0, |date| (self.today - date).num_days().max(0));
        result.group = match state {
            100 if result.state_days >= 3 => "start",
            200 if result.state_days >= 7 => "quote",
            300 | 500 if result.state_days >= 3 => "work",
            400 if result.state_days >= 15 => "parts",
            _ => result.group,
        };
        result
    }

    pub fn annotate(self, mut r: Repair) -> Repair {
        let result = self.classify(
            r.state_id,
            &r.state_since,
            &r.pickup_notified_at,
            &r.pickup_last_notified_at,
        );
        r.state_since = result
            .state_since
            .map(|d| d.to_string())
            .unwrap_or_default();
        r.state_days = result.state_days;
        r.pickup_days = result.pickup_days;
        r.pickup_overdue = result.overdue();
        r.alert = result.group.into();
        r
    }

    // Read only active tickets' identifiers and clocks. Do not fetch names,
    // PINs or notes outside the requested page. The caller holds one read
    // transaction for the classification, filtered count and page.
    async fn visit(
        self,
        conn: &mut SqliteConnection,
        mut f: impl FnMut(String, Alert),
    ) -> Result<()> {
        let rows = sqlx::query_as::<_, (String, i64, String, String, String)>(
            "SELECT r.id,r.state_id,COALESCE(c.entered_at,''),
                    COALESCE(p.pickup_notified_at,''),COALESCE(p.pickup_last_notified_at,'')
             FROM repairs r LEFT JOIN repair_state_clock c ON c.repair_id=r.id
             LEFT JOIN repair_pickup p ON p.repair_id=r.id AND r.state_id=600
             WHERE r.state_id IN (100,200,300,400,500,600)",
        )
        .fetch_all(conn)
        .await?;
        for (id, state, since, first, last) in rows {
            f(id, self.classify(state, &since, &first, &last));
        }
        Ok(())
    }

    pub async fn counts(self, conn: &mut SqliteConnection) -> Result<BTreeMap<String, i64>> {
        let mut counts: BTreeMap<_, _> = GROUPS.map(|key| (key.to_owned(), 0)).into();
        self.visit(conn, |_, a| {
            if let Some(n) = counts.get_mut(a.group) {
                *n += 1;
            }
        })
        .await?;
        Ok(counts)
    }

    pub async fn matching_ids(
        self,
        conn: &mut SqliteConnection,
        group: &str,
        overdue: bool,
    ) -> Result<Option<String>> {
        if group.is_empty() && !overdue {
            return Ok(None);
        }
        if !group.is_empty() && !GROUPS.contains(&group) {
            return Err(Error::Validation("Filtro avvisi non valido".into()));
        }
        let mut ids = Vec::new();
        self.visit(conn, |id, a| {
            if (!overdue || a.overdue()) && (group.is_empty() || a.group == group) {
                ids.push(id);
            }
        })
        .await?;
        // A single bound JSON array avoids SQLite's host parameter limit.
        Ok(Some(serde_json::to_string(&ids)?))
    }
}

fn state_date(stamp: &str) -> Option<NaiveDate> {
    if let Ok(value) = DateTime::parse_from_rfc3339(stamp) {
        return Some(value.with_timezone(&Rome).date_naive());
    }
    NaiveDate::parse_from_str(stamp.get(..10)?, "%Y-%m-%d").ok()
}
