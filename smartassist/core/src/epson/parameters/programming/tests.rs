//! Disposable loopback only. No local or network register is contacted.
use super::*;
use crate::epson::tests::{mock, ok, parameter_reply, response, BASIC, RT, SERIAL};
use roxmltree::Document;

fn identity(serial: &str) -> Option<String> {
    ok(response(&format!("<serialNumber>{serial}</serialNumber>")))
}

fn status(day: &str) -> Vec<Option<String>> {
    let extra = if day.is_empty() {
        String::new()
    } else {
        format!("<rtDailyOpen>{day}</rtDailyOpen>")
    };
    vec![
        identity(SERIAL),
        ok(response(&format!("{RT}{extra}"))),
        ok(response(BASIC)),
    ]
}

fn record(id: u8, name: &str, kind: u8) -> String {
    let data = format!("{id:02}{name:<20}0012345671234567899876543211020001112220410  {kind}0103");
    assert_eq!(data.chars().count(), 72);
    data
}

fn read(data: &str) -> Option<String> {
    parameter_reply("4202", &escape_text(data, true).unwrap())
}

fn preflight(data: &str) -> Vec<Option<String>> {
    let mut replies = vec![
        identity(SERIAL),
        read(data),
        parameter_reply("4205", "022200"),
    ];
    replies.extend(status("0"));
    replies
}

fn fingerprint(data: &str) -> String {
    Snapshot::new(
        SERIAL,
        data.into(),
        department(2, data).unwrap(),
        Some(2200),
    )
    .entry
    .fingerprint
}

#[tokio::test]
async fn read_page_checks_day_and_serial_and_caches_rates_without_exposing_pdu() {
    for day in ["0", "1", "", "0 ", "?"] {
        let mut replies = status(day);
        for id in 1..=10 {
            let name = if id == 2 { "ASSISTENZA" } else { "Altro" };
            replies.push(read(&record(id, name, 0)));
            if id == 1 {
                replies.push(parameter_reply("4205", "022200"));
            }
        }
        replies.push(identity(SERIAL));
        let (printer, trace) = mock(replies).await;
        let page = printer.department_page(1, SERIAL, 1).await.unwrap();
        let data = serde_json::to_value(&page).unwrap();
        assert_eq!(data["ready"], day == "0");
        assert_eq!(data["next_department"], 11);
        assert!(data["read_warning"].as_str().unwrap().is_empty());
        assert_eq!(data["serial"], SERIAL);
        assert_eq!(page.departments.len(), 10);
        let row = &data["departments"][1];
        assert_eq!(row["name"], "ASSISTENZA");
        assert_eq!(row["id"], 2);
        assert_eq!(row["kind"], "part");
        assert_eq!(row["vat_basis_points"], 2200);
        assert_eq!(row["vat_group"], 2);
        assert_eq!(
            row["fingerprint"].as_str().unwrap().len(),
            if day == "0" { 64 } else { 0 }
        );
        assert_eq!(row["issue"], "");
        assert!(!data.to_string().contains("123456789987654321"));
        let calls = trace.lock().unwrap();
        assert_eq!(calls.len(), 15);
        assert!(calls.iter().all(|c| !c.contains("4002")));
    }
}

#[tokio::test]
async fn last_page_preserves_non_taxable_groups_and_blocks_incomplete_rates_or_layouts() {
    let mut replies = status("0");
    for id in 91..=99 {
        let mut data = record(id, "Esempio", 0);
        match id {
            91 => data.replace_range(50..52, "10"),
            92 => data.truncate(68),
            93 => data.replace_range(50..52, "21"),
            94 => data.replace_range(50..52, "03"),
            _ => {}
        }
        replies.push(read(&data));
        if id == 92 {
            replies.push(parameter_reply("4205", "022200"));
        } else if id == 94 {
            replies.push(None);
        }
    }
    replies.push(identity(SERIAL));
    let (printer, trace) = mock(replies).await;
    for start in [0, 2, 92, 99, 255] {
        assert!(printer.department_page(1, SERIAL, start).await.is_err());
    }
    assert!(printer.department_page(1, "", 91).await.is_err());
    assert!(printer.department_page(0, SERIAL, 91).await.is_err());
    assert!(trace.lock().unwrap().is_empty());
    let page = printer.department_page(1, SERIAL, 91).await.unwrap();
    assert_eq!(page.next_department, None);
    assert_eq!(page.departments.len(), 9);
    assert_eq!(page.departments[0].department.vat_basis_points, None);
    assert_eq!(page.departments[0].fingerprint.len(), 64);
    for row in &page.departments[1..4] {
        assert!(!row.issue.is_empty());
        assert!(row.fingerprint.is_empty());
    }
    assert_eq!(page.departments[8].department.vat_basis_points, Some(2200));
    assert_eq!(page.departments[8].fingerprint.len(), 64);
    assert!(trace.lock().unwrap().iter().all(|c| !c.contains("4002")));
}

#[tokio::test]
async fn only_the_requested_sales_type_changes_once_and_preserves_every_other_field() {
    for (name, width, old_kind, new_kind) in [
        ("ASSISTENZA", 72, 0, 1),
        ("Ritiro è <A> & \"B\"'", 70, 1, 0),
    ] {
        let original: String = record(2, name, old_kind).chars().take(width).collect();
        let expected: String = record(2, name, new_kind).chars().take(width).collect();
        let mut script = preflight(&original);
        script.extend(preflight(&original));
        script.extend([
            parameter_reply("4002", "12"),
            identity(SERIAL),
            read(&expected),
            parameter_reply("4205", "022200"),
            identity(SERIAL),
        ]);
        let (printer, trace) = mock(script).await;
        let kind = if new_kind == 1 {
            WorkKind::Service
        } else {
            WorkKind::Part
        };
        let plan = printer
            .plan(1, SERIAL, 2, kind, &fingerprint(&original))
            .await
            .unwrap();
        assert_eq!(plan.before, original);
        assert_eq!(plan.after, expected);
        assert_eq!(plan.vat_basis_points, Some(2200));
        assert_eq!(trace.lock().unwrap().len(), 6);
        plan.apply().await.unwrap();
        let calls = trace.lock().unwrap();
        assert_eq!(calls.len(), 17);
        assert!(calls.iter().all(|c| c.contains("<printerCommand>")));
        assert_eq!(
            calls
                .iter()
                .filter(|c| c.contains("command=\"4002\""))
                .count(),
            1
        );
        assert!(calls[10].contains("statusType=\"1\""));
        assert!(calls[11].contains("statusType=\"0\""));
        let dom = Document::parse(&calls[12]).unwrap();
        let command = dom
            .descendants()
            .find(|node| node.has_tag_name("directIO"))
            .unwrap();
        assert_eq!(command.attribute("command"), Some("4002"));
        assert_eq!(command.attribute("data"), Some(expected.as_str()));
        assert!(calls[14].contains("command=\"4202\" data=\"02\""));
    }
}

#[tokio::test]
async fn stale_data_and_ineligible_registers_never_reach_the_write() {
    let original = record(2, "ASSISTENZA", 0);
    for failure in [
        "reprogrammed",
        "rate",
        "identity",
        "open",
        "missing",
        "mode",
        "document",
        "snapshot",
    ] {
        let mut second = preflight(&original);
        match failure {
            "reprogrammed" => second[1] = read(&original.replace("0410", "0510")),
            "rate" => second[2] = parameter_reply("4205", "021000"),
            "identity" => second[3] = identity("99IEB000345"),
            "open" => second[4] = status("1")[1].clone(),
            "missing" => second[4] = status("")[1].clone(),
            "mode" => second[5] = ok(response(&BASIC.replace("00110", "00112"))),
            "document" => second[5] = ok(response(&BASIC.replace("00110", "00100"))),
            "snapshot" => {}
            _ => unreachable!(),
        }
        let mut script = preflight(&original);
        script.extend(second);
        let (printer, trace) = mock(script).await;
        let mut plan = printer
            .plan(1, SERIAL, 2, WorkKind::Service, &fingerprint(&original))
            .await
            .unwrap();
        if failure == "snapshot" {
            plan.after = record(2, "NUOVO", 1);
        }
        assert!(
            matches!(plan.apply().await, Err(Failure::BeforeSend(_))),
            "{failure}"
        );
        assert!(trace
            .lock()
            .unwrap()
            .iter()
            .all(|s| !s.contains("command=\"4002\"")));
    }
}

#[tokio::test]
async fn uncertain_ack_or_mismatched_readback_never_trigger_another_write() {
    let original = record(2, "ASSISTENZA", 0);
    let expected = record(2, "ASSISTENZA", 1);
    for failure in [
        "lost",
        "operator",
        "command",
        "no_read",
        "unchanged",
        "other",
        "rate",
        "identity",
    ] {
        let mut final_check = [
            parameter_reply("4002", "01"),
            identity(SERIAL),
            read(&expected),
            parameter_reply("4205", "022200"),
            identity(SERIAL),
        ];
        match failure {
            "lost" => final_check[0] = None,
            "operator" => final_check[0] = parameter_reply("4002", "00"),
            "command" => final_check[0] = parameter_reply("4202", "01"),
            "no_read" => final_check[2] = None,
            "unchanged" => final_check[2] = read(&original),
            "other" => final_check[2] = read(&expected.replace("111222", "222333")),
            "rate" => final_check[3] = parameter_reply("4205", "021000"),
            "identity" => final_check[4] = identity("99IEB000345"),
            _ => unreachable!(),
        }
        let mut script = preflight(&original);
        script.extend(preflight(&original));
        script.extend(final_check);
        let (printer, trace) = mock(script).await;
        let plan = printer
            .plan(1, SERIAL, 2, WorkKind::Service, &fingerprint(&original))
            .await
            .unwrap();
        assert!(
            matches!(plan.apply().await, Err(Failure::Unknown(_))),
            "{failure}"
        );
        let calls = trace.lock().unwrap();
        assert_eq!(
            calls
                .iter()
                .filter(|c| c.contains("command=\"4002\""))
                .count(),
            1
        );
        assert!(calls[14].contains("command=\"4202\" data=\"02\""));
    }
}

#[tokio::test]
async fn recovery_reads_only_the_requested_department_on_the_original_device() {
    let raw = record(2, "ASSISTENZA", 1);
    for last in [SERIAL, "99IEB000345"] {
        let (printer, trace) = mock(vec![
            identity(SERIAL),
            read(&raw),
            parameter_reply("4205", "022200"),
            identity(last),
        ])
        .await;
        let data = printer.inspect(1, SERIAL, 2).await;
        if last == SERIAL {
            assert_eq!(data.unwrap(), (raw.clone(), Some(2200)));
        } else {
            assert!(data.is_err());
        }
        let calls = trace.lock().unwrap();
        assert_eq!(calls.len(), 4);
        assert!(calls[0].contains("getSerialNumber"));
        assert!(calls[1].contains("command=\"4202\" data=\"02\""));
        assert!(calls[2].contains("command=\"4205\""));
        assert!(calls[3].contains("getSerialNumber"));
    }
}

#[test]
fn rejects_stale_identity_unsupported_characters_and_ambiguous_settings() {
    let original = record(2, "ASSISTENZA", 0);
    let row = Snapshot::new(
        SERIAL,
        original.clone(),
        department(2, &original).unwrap(),
        Some(2200),
    );
    let fp = &row.entry.fingerprint;
    assert!(row.replacement(WorkKind::Part, fp).is_err());
    assert!(row.replacement(WorkKind::Service, "").is_err());
    let other = Snapshot::new(
        "99IEB000345",
        original.clone(),
        department(2, &original).unwrap(),
        Some(2200),
    );
    assert!(other.replacement(WorkKind::Service, fp).is_err());
    for name in ["€", "£", "🛠", "’", "–"] {
        assert!(fingerprint(&record(2, name, 0)).is_empty());
    }
    for raw in [
        original[..68].to_owned(),
        original.replace("0410", "0411"),
        original.replace("0103", "0203"),
        original.replace("0103", "0104"),
        original.replace("102000", "121000"),
    ] {
        assert!(fingerprint(&raw).is_empty());
    }
    assert!(department(2, &original[1..]).is_err());
    assert!(department(2, &format!("{original} ")).is_err());
    assert!(department(3, &original).is_err());
    for rate in [None, Some(0)] {
        let blocked = Snapshot::new(
            SERIAL,
            original.clone(),
            department(2, &original).unwrap(),
            rate,
        );
        assert!(blocked.entry.fingerprint.is_empty());
    }
}
