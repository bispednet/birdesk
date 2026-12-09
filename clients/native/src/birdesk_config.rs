//! Bisped deployment values are supplied at build time, never downloaded from public discovery.
use hbb_common::config;

pub const API_SERVER: &str = match option_env!("BIRDESK_API_URL") {
    Some(v) => v,
    None => "",
};
pub const RENDEZVOUS_SERVER: &str = env!("BIRDESK_RENDEZVOUS_SERVER");
pub const RELAY_SERVER: &str = env!("BIRDESK_RELAY_SERVER");
pub const PUBLIC_KEY: &str = env!("BIRDESK_PUBLIC_KEY");

pub const TRANSPORT: &str = match option_env!("BIRDESK_TRANSPORT") {
    Some(value) => value,
    None => "native",
};

pub fn apply() {
    *config::APP_NAME.write().unwrap() = "birdesk".to_owned();
    let mut settings = config::OVERWRITE_SETTINGS.write().unwrap();
    for (name, value) in [
        ("custom-rendezvous-server", RENDEZVOUS_SERVER),
        ("relay-server", RELAY_SERVER),
        ("api-server", API_SERVER),
        ("key", PUBLIC_KEY),
        ("direct-server", "N"),
        ("enable-lan-discovery", "N"),
        ("allow-auto-update", "N"),
        ("allow-insecure-tls-fallback", "N"),
        ("allow-websocket", if TRANSPORT == "wss" { "Y" } else { "N" }),
    ] {
        settings.insert(name.to_owned(), value.to_owned());
    }
    drop(settings);
    let mut hard = config::HARD_SETTINGS.write().unwrap();
    hard.insert("hide-network-settings".to_owned(), "Y".to_owned());
    if crate::birdesk_policy::LITE {
        hard.insert("conn-type".to_owned(), "incoming".to_owned());
        drop(hard);
        let mut settings = config::OVERWRITE_SETTINGS.write().unwrap();
        // Installing the service does not silently opt the customer into unattended access.
        settings.insert(
            "verification-method".to_owned(),
            "use-temporary-password".to_owned(),
        );
        settings.insert("temporary-password-length".to_owned(), "10".to_owned());
        settings.insert("allow-numeric-one-time-password".to_owned(), "N".to_owned());
        settings.insert("approve-mode".to_owned(), "password".to_owned());
        settings.insert("enable-trusted-devices".to_owned(), "N".to_owned());
        settings.insert("allow-hide-cm".to_owned(), "N".to_owned());
        let mut built = config::BUILTIN_SETTINGS.write().unwrap();
        built.insert("disable-change-id".to_owned(), "Y".to_owned());
        built.insert(
            "disable-change-permanent-password".to_owned(),
            "Y".to_owned(),
        );
    }
    // Technician keeps the explicit per-device unattended flow. No password is embedded.
}
