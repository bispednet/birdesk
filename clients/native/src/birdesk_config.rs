//! Signed build defaults, or one explicitly approved machine-wide ID/relay pair.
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

pub fn api_server() -> &'static str {
    #[cfg(windows)]
    if crate::birdesk_relay::current().is_some() {
        // A standalone relay has no management API. The local SmartAssist
        // archive and its accounting connection remain independent.
        return "";
    }
    API_SERVER
}

pub fn endpoints() -> (&'static str, &'static str, &'static str, &'static str) {
    #[cfg(windows)]
    if let Some(profile) = crate::birdesk_relay::current() {
        return (
            &profile.rendezvous_server,
            &profile.relay_server,
            &profile.public_key,
            "native",
        );
    }
    (RENDEZVOUS_SERVER, RELAY_SERVER, PUBLIC_KEY, TRANSPORT)
}

pub fn apply() {
    #[cfg(windows)]
    if let Some(profile) = crate::birdesk_relay::current() {
        config::set_birdesk_peer_scope(&profile.fingerprint());
    }
    *config::APP_NAME.write().unwrap() = "birdesk".to_owned();
    let (id, relay, key, transport) = endpoints();
    let mut settings = config::OVERWRITE_SETTINGS.write().unwrap();
    for (name, value) in [
        ("custom-rendezvous-server", id),
        ("relay-server", relay),
        ("api-server", api_server()),
        ("key", key),
        ("direct-server", "N"),
        ("enable-lan-discovery", "N"),
        ("allow-auto-update", "N"),
        ("allow-insecure-tls-fallback", "N"),
        (
            "allow-websocket",
            if transport == "wss" { "Y" } else { "N" },
        ),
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
        // Lite allows one-time passwords by default and optional user-set fixed passwords for incoming support.
        settings.insert(
            "verification-method".to_owned(),
            "use-both-passwords".to_owned(),
        );
        settings.insert("temporary-password-length".to_owned(), "10".to_owned());
        settings.insert("allow-numeric-one-time-password".to_owned(), "N".to_owned());
        settings.insert("approve-mode".to_owned(), "password".to_owned());
        settings.insert("enable-trusted-devices".to_owned(), "N".to_owned());
        settings.insert("allow-hide-cm".to_owned(), "N".to_owned());
        settings.insert("stop-service".to_owned(), "".to_owned());
        let mut built = config::BUILTIN_SETTINGS.write().unwrap();
        built.insert("disable-change-id".to_owned(), "Y".to_owned());
    }
    // Technician keeps the explicit per-device unattended flow. No password is embedded.
}
