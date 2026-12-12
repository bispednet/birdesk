/// The service can be stopped while the UI and tray are still open.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct TrayStatus {
    pub(crate) running: bool,
    pub(crate) sessions: usize,
}

pub(crate) fn product(lite: bool) -> &'static str {
    if lite {
        "Birdesk Lite"
    } else {
        "Birdesk Technician"
    }
}

pub(crate) fn show_for_installation(startup: Option<&str>, running: bool) -> bool {
    match startup {
        Some("not-installed" | "missing-service") => false,
        Some("automatic" | "manual" | "disabled") => true,
        _ => running,
    }
}

impl TrayStatus {
    pub(crate) fn tooltip(self, lite: bool, translate: fn(String) -> String) -> String {
        let state = if self.running {
            "Service is running"
        } else {
            "Service is not running"
        };
        let mut text = format!("{} · {}", product(lite), translate(state.into()));
        if self.sessions > 0 {
            text.push('\n');
            text.push_str(&translate(format!("{{{}}} sessions", self.sessions)));
        }
        text
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_tray_for_portable_or_removed_service() {
        assert!(!show_for_installation(Some("not-installed"), false));
        assert!(!show_for_installation(Some("missing-service"), false));
        assert!(!show_for_installation(None, false));
        assert!(show_for_installation(None, true));
    }

    #[test]
    fn an_installed_service_can_be_pending_or_stopped() {
        for mode in ["automatic", "manual", "disabled"] {
            assert!(show_for_installation(Some(mode), false));
            assert!(show_for_installation(Some(mode), true));
        }
    }

    #[test]
    fn labels_distinguish_edition_service_and_sessions() {
        let mut status = TrayStatus {
            running: true,
            sessions: 2,
        };
        let identity = |text| text;
        assert_eq!(
            status.tooltip(true, identity),
            "Birdesk Lite · Service is running\n{2} sessions"
        );
        status.running = false;
        status.sessions = 0;
        assert_eq!(
            status.tooltip(false, identity),
            "Birdesk Technician · Service is not running"
        );
    }
}
