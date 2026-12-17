//! Synthetic tickets only. Contact confirmation never opens a messaging app.
use super::*;
use crate::{Principal, RepairFilter, SmartAssist};
use chrono::Duration;

fn utc(value: &str) -> DateTime<Utc> {
    value.parse().unwrap()
}

#[test]
fn first_followup_uses_elapsed_hours_across_both_clock_changes() {
    for (first, deadline) in [
        ("2026-03-28T09:00:00Z", "2026-03-30T09:00:00Z"),
        ("2026-10-24T08:00:00Z", "2026-10-26T08:00:00Z"),
    ] {
        let at = utc(deadline);
        let just_before = Clock::new(at - Duration::milliseconds(1));
        assert_eq!(just_before.pickup(first, first).group, "");
        assert_eq!(just_before.pickup(first, first).next_in_ms, Some(1));
        assert_eq!(Clock::new(at).pickup(first, first).next_in_ms, None);
        assert_eq!(Clock::new(at).pickup(first, first).group, "followup");
        assert_eq!(
            Clock::new(at + Duration::days(4))
                .pickup(first, deadline)
                .group,
            ""
        );
    }
}

#[test]
fn day_ten_replaces_the_first_followup_but_preserves_minimum_contact_spacing() {
    let first = "2026-03-20T22:30:00Z";
    // The local date changes to March 30 at 22:00 UTC, after the DST switch.
    let tenth = utc("2026-03-29T22:00:00Z");
    let before = Clock::new(tenth - Duration::milliseconds(1));
    let due = Clock::new(tenth);
    assert_eq!(before.pickup(first, first).group, "followup");
    assert_eq!(due.pickup(first, first).group, "second");
    assert_eq!(due.pickup(first, "2026-03-23T12:00:00Z").group, "second");
    let recent = "2026-03-28T18:00:00Z";
    assert_eq!(due.pickup(first, recent).group, "");
    let eligible = utc(recent) + Duration::hours(48);
    assert_eq!(Clock::new(eligible).pickup(first, recent).group, "second");
    assert_eq!(
        Clock::new(eligible + Duration::days(5))
            .pickup(first, &eligible.to_rfc3339())
            .group,
        ""
    );
    // The appointment includes its whole local calendar day.
    assert_eq!(due.scheduled(first, first, "2026-03-30").group, "");
    assert_eq!(
        Clock::new(tenth + Duration::days(1))
            .scheduled(first, first, "2026-03-30")
            .group,
        "second"
    );
}

#[test]
fn corrupt_or_out_of_order_contact_must_not_suggest_a_repeat_message() {
    let first = "2026-03-20T22:30:00Z";
    let now = Clock::new(utc("2026-03-26T09:00:00Z"));
    // Imported first notices can lack a separate last-contact timestamp.
    assert_eq!(now.pickup(first, "").group, "followup");
    for last in ["invalid", "2026-03-18T10:00:00Z", "2026-05-01T10:00:00Z"] {
        assert_eq!(now.pickup(first, last).group, "");
    }
}

#[test]
fn a_plan_never_hides_the_final_deadline_and_only_a_timely_reminder_allows_review() {
    let first = "2026-01-01T22:00:00Z";
    let plan = "2026-06-30";
    let final_stamp = "2026-03-31T22:00:00Z";
    let day90 = utc(final_stamp);
    let day120 = utc("2026-04-30T22:00:00Z");
    let before = day90 - Duration::milliseconds(1);
    assert_eq!(Clock::new(before).scheduled(first, first, plan).group, "");
    let due = Clock::new(day90).scheduled(first, first, plan);
    assert_eq!((due.pickup_days, due.group), (90, "reminder"));
    let reminded = Clock::new(day90).scheduled(first, final_stamp, plan);
    assert!(reminded.overdue());
    assert_eq!(reminded.group, "");
    let before_review = Clock::new(day120 - Duration::milliseconds(1));
    assert_eq!(before_review.pickup(first, final_stamp).group, "");
    let review = Clock::new(day120);
    assert_eq!(review.scheduled(first, final_stamp, plan).group, "review");
    assert_eq!(review.pickup(first, &before.to_rfc3339()).group, "reminder");
    assert_eq!(
        review.pickup(first, "2026-09-10T00:00:00Z").group,
        "reminder"
    );
    assert_eq!(review.pickup(first, "invalid").group, "reminder");
    assert_eq!(review.pickup("invalid", "").group, "");
    assert_eq!(review.pickup("2027-01-02T10:00:00Z", "").group, "");
}

fn actor() -> Principal {
    Principal {
        id: "test-operator".into(),
        name: "Operatore demo".into(),
        is_admin: false,
    }
}

async fn ready() -> (tempfile::TempDir, SmartAssist, Repair) {
    let dir = tempfile::tempdir().unwrap();
    let app = SmartAssist::open(dir.path().join("pickup.db"), [13; 32])
        .await
        .unwrap();
    let r = app
        .create_repair(
            &actor(),
            Repair {
                customer_name: "Cliente demo".into(),
                mobile: "0000000000".into(),
                state_id: 600,
                ..Default::default()
            },
        )
        .await
        .unwrap();
    (dir, app, r)
}

async fn age(app: &SmartAssist, id: &str, days: i64) -> String {
    let first = (Utc::now() - Duration::days(days)).to_rfc3339();
    sqlx::query(
        "UPDATE repair_pickup SET pickup_notified_at=?,pickup_last_notified_at=? WHERE repair_id=?",
    )
    .bind(&first)
    .bind(&first)
    .bind(id)
    .execute(app.pool())
    .await
    .unwrap();
    first
}

async fn check_filter(app: &SmartAssist, group: &str, count: i64) {
    let f = RepairFilter {
        alert: group.into(),
        ..Default::default()
    };
    let (page, total) = app.list_repairs_page(&f).await.unwrap();
    assert_eq!(total, count);
    assert_eq!(app.stats().await.unwrap().alerts[group], count);
    assert!(page
        .iter()
        .all(|r| r.alert == group && r.pickup_history.is_empty()));
}

#[tokio::test]
async fn phone_appointment_and_cancellation_keep_the_first_notice_and_private_history() {
    let (_dir, app, r) = ready().await;
    let p = actor();
    let id = &r.id;
    let future = (Utc::now().with_timezone(&Rome).date_naive() + Duration::days(20)).to_string();
    let plan = Some(future.as_str());
    let first = app
        .record_pickup(&p, id, &r.pickup_token, "phone", plan)
        .await
        .unwrap();
    assert_eq!(first["pickup_agreed_on"], future);
    assert_eq!(
        first["pickup_last_notified_at"],
        first["pickup_notified_at"]
    );
    assert_ne!(first["pickup_token"], r.pickup_token);
    check_filter(&app, "pending", 0).await;
    let notified = age(&app, id, 4).await;
    check_filter(&app, "followup", 0).await;
    let token = first["pickup_token"].as_str().unwrap();
    let cancelled = app
        .record_pickup(&p, id, token, "plan", Some(""))
        .await
        .unwrap();
    assert_eq!(cancelled["pickup_agreed_on"], "");
    assert_eq!(cancelled["pickup_last_notified_at"], notified);
    assert_eq!(cancelled["alert"], "followup");
    check_filter(&app, "followup", 1).await;
    let updated = app
        .record_pickup(
            &p,
            id,
            cancelled["pickup_token"].as_str().unwrap(),
            "plan",
            plan,
        )
        .await
        .unwrap();
    assert_eq!(updated["alert"], "");
    assert_eq!(updated["pickup_notified_at"], notified);
    assert_eq!(updated["pickup_last_notified_at"], notified);
    check_filter(&app, "followup", 0).await;
    let detail = app.get_repair(id).await.unwrap();
    let log = &detail.pickup_history;
    assert_eq!(log.len(), 3);
    assert_eq!(log[0]["step"], "appointment");
    assert_eq!(log[1]["step"], "cancel");
    assert_eq!(log[2]["step"], "initial");
    assert_eq!(log[2]["actor"], p.name);
    assert_eq!(log[2]["channel"], "phone");
    assert_eq!(log[2]["agreed_on"], future);
    let public = app.public_tracking(&r.tracking_code, None).await.unwrap();
    for field in [
        "pickup_history",
        "pickup_token",
        "pickup_agreed_on",
        "pickup_notified_at",
    ] {
        assert!(public.get(field).is_none());
    }
}

#[tokio::test]
async fn confirming_an_early_reminder_removes_it_from_the_queue_once_and_records_its_step() {
    for (days, group) in [(4, "followup"), (14, "second")] {
        let (_dir, app, r) = ready().await;
        let first = age(&app, &r.id, days).await;
        check_filter(&app, group, 1).await;
        let sent = app
            .confirm_pickup_notice(&actor(), &r.id, &r.pickup_token)
            .await
            .unwrap();
        assert_eq!(sent["alert"], "");
        assert_eq!(sent["pickup_notified_at"], first);
        assert_ne!(sent["pickup_last_notified_at"], first);
        check_filter(&app, "followup", 0).await;
        check_filter(&app, "second", 0).await;
        let history = app.get_repair(&r.id).await.unwrap().pickup_history;
        assert_eq!(history.len(), 1);
        assert_eq!(history[0]["step"], group);
        assert_eq!(history[0]["channel"], "whatsapp");
    }
}

#[tokio::test]
async fn a_phone_call_cannot_replace_the_final_written_reminder_or_duplicate_it() {
    let (_dir, app, r) = ready().await;
    let p = actor();
    let first = age(&app, &r.id, 96).await;
    let call = app
        .record_pickup(&p, &r.id, &r.pickup_token, "phone", None)
        .await
        .unwrap();
    assert_eq!(call["pickup_notified_at"], first);
    assert_eq!(call["pickup_last_notified_at"], first);
    assert_eq!(call["alert"], "reminder");
    let token = call["pickup_token"].as_str().unwrap();
    let (a, b) = tokio::join!(
        app.confirm_pickup_notice(&p, &r.id, token),
        app.confirm_pickup_notice(&p, &r.id, token)
    );
    assert!(matches!(
        (a, b),
        (Ok(_), Err(Error::Conflict(_))) | (Err(Error::Conflict(_)), Ok(_))
    ));
    check_filter(&app, "reminder", 0).await;
    let after = app.get_repair(&r.id).await.unwrap();
    assert_eq!(after.pickup_notified_at, first);
    assert_ne!(after.pickup_last_notified_at, first);
    assert_eq!(after.pickup_history.len(), 2);
    assert_eq!(after.pickup_history[0]["step"], "final");
    assert_eq!(after.pickup_history[1]["step"], "contact");
    let earlier = (Utc::now() - Duration::days(125)).to_rfc3339();
    sqlx::query("UPDATE repair_pickup SET pickup_notified_at=? WHERE repair_id=?")
        .bind(earlier)
        .bind(&r.id)
        .execute(app.pool())
        .await
        .unwrap();
    check_filter(&app, "review", 1).await;
    let again = app
        .record_pickup(&p, &r.id, &after.pickup_token, "phone", None)
        .await
        .unwrap();
    assert_eq!(
        again["pickup_last_notified_at"],
        after.pickup_last_notified_at
    );
    assert_eq!(again["alert"], "review");
}

#[tokio::test]
async fn invalid_input_and_stale_cycle_do_not_change_the_current_plan_or_history() {
    let (_dir, app, r) = ready().await;
    let p = actor();
    let id = &r.id;
    let t = &r.pickup_token;
    let date = (Utc::now().with_timezone(&Rome).date_naive() + Duration::days(1)).to_string();
    let future = Some(date.as_str());
    for (channel, plan) in [
        ("unknown", None),
        ("plan", None),
        ("plan", future),
        ("whatsapp", future),
        ("phone", Some("2026-02-29")),
        ("phone", Some("2001-02-01")),
        ("phone", Some("invalid")),
    ] {
        assert!(matches!(
            app.record_pickup(&p, id, t, channel, plan).await,
            Err(Error::Validation(_))
        ));
    }
    assert!(matches!(
        app.confirm_pickup_notice(&p, id, "bad").await,
        Err(Error::Validation(_))
    ));
    assert!(matches!(
        app.confirm_pickup_notice(&p, "missing", t).await,
        Err(Error::NotFound)
    ));
    let before = app.get_repair(id).await.unwrap();
    assert_eq!(before.pickup_token, *t);
    assert!(before.pickup_history.is_empty());
    let notice = app.record_pickup(&p, id, t, "phone", future).await.unwrap();
    let stale = notice["pickup_token"].as_str().unwrap();
    app.set_repair_status(&p, id, 700).await.unwrap();
    let closed = app.get_repair(id).await.unwrap();
    assert!(closed.pickup_token.is_empty() && closed.pickup_agreed_on.is_empty());
    assert!(matches!(
        app.confirm_pickup_notice(&p, id, stale).await,
        Err(Error::Conflict(_))
    ));
    app.set_repair_status(&p, id, 600).await.unwrap();
    let restarted = app.get_repair(id).await.unwrap();
    assert_ne!(restarted.pickup_token, stale);
    assert_eq!(restarted.alert, "pending");
    assert!(restarted.pickup_notified_at.is_empty() && restarted.pickup_agreed_on.is_empty());
    assert!(matches!(
        app.record_pickup(&p, id, stale, "plan", future).await,
        Err(Error::Conflict(_))
    ));
    let fresh = app.get_repair(id).await.unwrap();
    assert_eq!(fresh.pickup_token, restarted.pickup_token);
    assert_eq!(fresh.pickup_history, closed.pickup_history);
    assert_eq!(fresh.pickup_history.len(), 1);
    assert_eq!(fresh.pickup_history[0]["agreed_on"], date);
    check_filter(&app, "pending", 1).await;
}
