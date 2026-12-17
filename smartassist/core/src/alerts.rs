//! Workshop alerts are a read model. An alert never changes a ticket or sends a message.
use crate::{Error, Repair, Result, Workflow};
use chrono::{DateTime, NaiveDate, Utc};
use chrono_tz::Europe::Rome;
use sqlx::SqliteConnection;
use std::collections::BTreeMap;

#[cfg(test)]
mod tests;

const GROUPS: [&str; 12] = [
    "start",
    "quote",
    "work",
    "order",
    "parts",
    "external",
    "opportunity",
    "pending",
    "followup",
    "second",
    "reminder",
    "review",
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
    opportunity: bool,
    late_part: bool,
    next_in_ms: Option<i64>,
}

impl Alert {
    pub fn overdue(&self) -> bool {
        self.pickup_days >= REMINDER_DAY
    }

    fn matches(&self, group: &str) -> bool {
        self.group == group
            || (group == "opportunity" && self.opportunity)
            || (group == "parts" && self.late_part)
    }
}

impl Clock {
    pub fn new(at: DateTime<Utc>) -> Self {
        Self {
            at,
            today: at.with_timezone(&Rome).date_naive(),
        }
    }

    fn notice_time(self, stamp: &str) -> Option<DateTime<Utc>> {
        let value = DateTime::parse_from_rfc3339(stamp).ok()?.to_utc();
        (value <= self.at).then_some(value)
    }

    pub fn pickup(self, first: &str, last: &str) -> Alert {
        self.scheduled(first, last, "")
    }

    pub fn scheduled(self, first: &str, last: &str, agreed: &str) -> Alert {
        let mut result = Alert::default();
        if first.is_empty() {
            result.group = "pending";
        } else if let Some(first_at) = self.notice_time(first) {
            // A missing second timestamp is expected for old records. A
            // contradictory timestamp cannot establish that another message
            // is due or that the final written reminder has been sent.
            let last_at = if last.is_empty() {
                Some(first_at)
            } else {
                self.notice_time(last).filter(|t| *t >= first_at)
            };
            let day = first_at.with_timezone(&Rome).date_naive();
            result.pickup_days = (self.today - day).num_days();
            if result.overdue() {
                let reminded = last_at.is_some_and(|t| {
                    (t.with_timezone(&Rome).date_naive() - day).num_days() >= REMINDER_DAY
                });
                result.group = match (reminded, result.pickup_days >= REVIEW_DAY) {
                    (false, _) => "reminder",
                    (true, true) => "review",
                    (true, false) => "",
                };
            } else if let Some(last_at) =
                last_at.filter(|_| state_date(agreed).is_none_or(|date| date < self.today))
            {
                // Only surface the latest due reminder. Keep a minimum of 48
                // actual hours after a contact, also across DST changes.
                let last_day = last_at.with_timezone(&Rome).date_naive();
                if self.at.signed_duration_since(last_at) >= chrono::Duration::hours(48) {
                    if result.pickup_days >= 10 && (last_day - day).num_days() < 10 {
                        result.group = "second";
                    } else if last_at == first_at {
                        result.group = "followup";
                    }
                } else if last_at == first_at
                    || (result.pickup_days >= 10 && (last_day - day).num_days() < 10)
                {
                    // The client already checks for a new Rome calendar day.
                    // Give it the nearest elapsed-time deadline without extra polling.
                    let wait = chrono::Duration::hours(48) - self.at.signed_duration_since(last_at);
                    result.next_in_ms = Some(wait.num_milliseconds().max(1));
                }
            }
        }
        result
    }

    fn classify(
        self,
        state: i64,
        since: &str,
        first: &str,
        last: &str,
        agreed: &str,
        workflow: &Workflow,
    ) -> Alert {
        let mut result = if state == 600 {
            self.scheduled(first, last, agreed)
        } else {
            Alert::default()
        };
        // Status stamps are Rome wall times. Legacy records can also contain
        // an explicit offset, which takes precedence over the date prefix.
        result.state_since = state_date(since);
        result.state_days = result
            .state_since
            .map_or(0, |date| (self.today - date).num_days().max(0));
        // A follow-up may coincide with collection. One urgent part must
        // not hide another supplier's missed delivery on the same ticket.
        result.opportunity = matches!(state, 600 | 700) && workflow.opportunity == "open";
        result.late_part = state == 400
            && ((workflow.parts.is_empty() && result.state_days >= 15)
                || workflow.parts.iter().any(|part| {
                    part.status == "ordered"
                        && state_date(&part.expected_on)
                            .or_else(|| {
                                state_date(&part.ordered_at)?
                                    .checked_add_days(chrono::Days::new(15))
                            })
                            .is_some_and(|due| self.today >= due)
                }));
        result.group = match state {
            100 if result.state_days >= 3 => "start",
            200 if result.state_days >= 3 => "quote",
            300 | 500
                if state_date(&workflow.last_activity_at)
                    .max(result.state_since)
                    .is_some_and(|date| self.today > date) =>
            {
                "work"
            }
            400 if workflow.parts.iter().any(|part| part.status == "needed") => "order",
            400 if result.late_part => "parts",
            450 if workflow
                .external
                .as_ref()
                .and_then(|e| state_date(&e.due_on))
                .is_some_and(|due| self.today >= due) =>
            {
                "external"
            }
            _ if result.group.is_empty() && result.opportunity => "opportunity",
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
            &r.pickup_agreed_on,
            &r.workflow,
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

    // Exclude customer records, PINs and activity history from this pass.
    // Classification, filtered count and page share one read transaction.
    async fn visit(
        self,
        conn: &mut SqliteConnection,
        mut f: impl FnMut(String, Alert),
    ) -> Result<()> {
        let rows = sqlx::query_as::<_, (String, i64, String, String, String, String, Option<String>)>(
            "SELECT r.id,r.state_id,COALESCE(c.entered_at,''),
                    COALESCE(p.pickup_notified_at,''),COALESCE(p.pickup_last_notified_at,''),COALESCE(a.agreed_on,''),w.data
             FROM repairs r LEFT JOIN repair_state_clock c ON c.repair_id=r.id
             LEFT JOIN repair_workflow w ON w.repair_id=r.id
             LEFT JOIN repair_pickup p ON p.repair_id=r.id AND r.state_id=600
             LEFT JOIN repair_pickup_plan a ON a.repair_id=p.repair_id
             WHERE r.state_id IN (100,200,300,400,450,500,600)
                OR (r.state_id=700 AND json_extract(w.data,'$.opportunity')='open')",
        )
        .fetch_all(conn)
        .await?;
        for (id, state, since, first, last, agreed, data) in rows {
            let workflow = Workflow::parse(data.as_deref())?;
            f(
                id,
                self.classify(state, &since, &first, &last, &agreed, &workflow),
            );
        }
        Ok(())
    }

    pub async fn counts(
        self,
        conn: &mut SqliteConnection,
    ) -> Result<(BTreeMap<String, i64>, Option<i64>)> {
        let mut next = None;
        let mut counts: BTreeMap<_, _> = GROUPS.map(|key| (key.to_owned(), 0)).into();
        self.visit(conn, |_, a| {
            if let Some(ms) = a.next_in_ms {
                next = Some(ms.min(next.unwrap_or(ms)));
            }
            for (key, n) in &mut counts {
                if a.matches(key) {
                    *n += 1;
                }
            }
        })
        .await?;
        Ok((counts, next))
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
            if (!overdue || a.overdue()) && (group.is_empty() || a.matches(group)) {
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
