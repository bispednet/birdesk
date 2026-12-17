//! Windows deployment override. This contains the relay's public identity only.
//! Read once per process so a running session never switches networks halfway.
#[path = "../birdesk_build_policy.rs"]
mod policy;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::{ErrorKind, Read};
use std::os::windows::ffi::OsStringExt;
use std::sync::OnceLock;
use winapi::um::{commdlg::*, winuser::*};
use winreg::{enums::*, RegKey};

const PATH: &str = r"SOFTWARE\Birdesk\Deployment";
const VALUE: &str = "RelayProfile";
const LIMIT: usize = 4096;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    schema: u8,
    pub rendezvous_server: String,
    pub relay_server: String,
    pub public_key: String,
    transport: String,
}

impl Profile {
    pub fn fingerprint(&self) -> String {
        // parse() already checked canonical Base64 and the public key length.
        let bytes = crate::common::decode64(&self.public_key).expect("validated relay public key");
        format!("{:x}", Sha256::digest(bytes))
    }
}

fn parse(raw: &str) -> Result<Profile, ()> {
    if raw.len() > LIMIT {
        return Err(());
    }
    let raw = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let p: Profile = serde_json::from_str(raw).map_err(|_| ())?;
    if p.schema != 1 || p.transport != "native" {
        return Err(());
    }
    policy::validate_deployment(
        &p.rendezvous_server,
        &p.relay_server,
        "",
        &p.public_key,
        true,
    )
    .map_err(|_| ())?;
    // The exported profile always specifies both ports, even the defaults.
    for address in [&p.rendezvous_server, &p.relay_server] {
        let (_, port) = address.rsplit_once(':').ok_or(())?;
        if port.parse::<u16>().map_err(|_| ())? == 0 {
            return Err(());
        }
    }
    if p.rendezvous_server.eq_ignore_ascii_case(&p.relay_server) {
        return Err(());
    }
    Ok(p)
}

fn read_profile() -> Result<Option<Profile>, ()> {
    let get = || -> std::io::Result<String> {
        let key = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey_with_flags(PATH, KEY_READ | KEY_WOW64_64KEY)?;
        if key.get_raw_value(VALUE)?.vtype != REG_SZ {
            return Err(ErrorKind::InvalidData.into());
        }
        key.get_value(VALUE)
    };
    match get() {
        Ok(raw) => parse(&raw).map(Some),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(_) => Err(()),
    }
}

static ACTIVE: OnceLock<Result<Option<Profile>, ()>> = OnceLock::new();

pub fn current() -> Option<&'static Profile> {
    ACTIVE.get_or_init(read_profile).as_ref().ok()?.as_ref()
}

pub fn invalid() -> bool {
    ACTIVE.get_or_init(read_profile).is_err()
}

fn write_profile(value: Option<&Profile>) -> Result<(), ()> {
    let (key, _) = RegKey::predef(HKEY_LOCAL_MACHINE)
        .create_subkey_with_flags(PATH, KEY_WRITE | KEY_WOW64_64KEY)
        .map_err(|_| ())?;
    match value {
        Some(p) => key
            .set_value(VALUE, &serde_json::to_string(p).map_err(|_| ())?)
            .map_err(|_| ()),
        None => match key.delete_value(VALUE) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
            Err(_) => Err(()),
        },
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

fn notify(message: &str, flags: u32) -> i32 {
    let title = wide("Birdesk · Server");
    let message = wide(message);
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            message.as_ptr(),
            title.as_ptr(),
            flags | MB_SETFOREGROUND,
        )
    }
}

fn pick_file() -> Result<Option<Profile>, ()> {
    let pattern = wide("Birdesk (*.birdesk.json)\0*.birdesk.json\0JSON\0*.json\0");
    let mut buffer = vec![0u16; 32768];
    let mut dialog: OPENFILENAMEW = unsafe { std::mem::zeroed() };
    dialog.lStructSize = std::mem::size_of::<OPENFILENAMEW>() as u32;
    dialog.lpstrFilter = pattern.as_ptr();
    dialog.lpstrFile = buffer.as_mut_ptr();
    dialog.nMaxFile = buffer.len() as u32;
    dialog.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_DONTADDTORECENT;
    if unsafe { GetOpenFileNameW(&mut dialog) } == 0 {
        return if unsafe { CommDlgExtendedError() } == 0 {
            Ok(None)
        } else {
            Err(())
        };
    }
    let n = buffer.iter().position(|v| *v == 0).ok_or(())?;
    let path = std::ffi::OsString::from_wide(&buffer[..n]);
    let file = std::fs::File::open(path).map_err(|_| ())?;
    if !file.metadata().map_err(|_| ())?.is_file() {
        return Err(());
    }
    let mut json = String::new();
    file.take((LIMIT + 1) as u64)
        .read_to_string(&mut json)
        .map_err(|_| ())?;
    parse(&json).map(Some)
}

fn configure(command: &str, reset: bool, english: bool) -> Result<(), ()> {
    use crate::platform::windows::{elevate, is_elevated};
    let text = |it: &'static str, en: &'static str| if english { en } else { it };
    if !is_elevated(None).map_err(|_| ())? {
        // Only a fixed operation is elevated. The operator chooses the file
        // inside this dialog. No paths or server options can be injected by CLI.
        if !elevate(command).map_err(|_| ())? {
            notify(
                text("Configurazione annullata.", "Configuration cancelled."),
                MB_OK,
            );
        }
        return Ok(());
    }
    let profile = if reset {
        None
    } else {
        match pick_file()? {
            Some(p) => Some(p),
            None => return Ok(()),
        }
    };
    let details = if let Some(p) = &profile {
        let fingerprint = p.fingerprint();
        format!(
            "{}\n\nID   {}\nRelay   {}\nSHA-256   {}\n\n{}",
            text(
                "Verifica l’impronta con l’amministratore del server.",
                "Verify this fingerprint with the server administrator."
            ),
            p.rendezvous_server,
            p.relay_server,
            fingerprint,
            text(
                "Usare questa rete per Lite, Technician e il servizio Windows su questo PC?",
                "Use this network for Lite, Technician and the Windows service on this PC?"
            )
        )
    } else {
        format!(
            "{}\n\nID   {}\nRelay   {}",
            text(
                "Ripristinare la rete predefinita di Birdesk su questo PC?",
                "Restore the default Birdesk network on this PC?"
            ),
            crate::birdesk_config::RENDEZVOUS_SERVER,
            crate::birdesk_config::RELAY_SERVER
        )
    };
    if notify(&details, MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) != IDYES {
        return Ok(());
    }
    write_profile(profile.as_ref())?;
    notify(text("Profilo salvato. Termina le sessioni e riavvia Windows prima di collegarti. Controlla l’ID di ogni dispositivo sulla nuova rete.",
                "Profile saved. End sessions and restart Windows before connecting. Check each device ID on the new network."),
           MB_OK | MB_ICONINFORMATION);
    Ok(())
}

pub fn offer_repair() {
    if notify("Profilo server illeggibile. Importare un profilo valido?\nInvalid server profile. Import a valid profile?",
              MB_YESNO | MB_DEFBUTTON2 | MB_ICONWARNING) == IDYES {
        let _ = configure("--birdesk-relay-import-it", false, false);
    }
}

pub fn handle_command() -> bool {
    let mut args = std::env::args_os().skip(1);
    let Some(command) = args.next() else {
        return false;
    };
    let (operation, reset, english) = match command.to_str() {
        Some("--birdesk-relay-import-it") => ("--birdesk-relay-import-it", false, false),
        Some("--birdesk-relay-import-en") => ("--birdesk-relay-import-en", false, true),
        Some("--birdesk-relay-reset-it") => ("--birdesk-relay-reset-it", true, false),
        Some("--birdesk-relay-reset-en") => ("--birdesk-relay-reset-en", true, true),
        _ => return false,
    };
    if args.next().is_none() && configure(operation, reset, english).is_err() {
        notify(
            if english {
                "Could not apply the profile. Check the exported public file and administrator permissions."
            } else {
                "Profilo non applicato. Verifica il file pubblico esportato e i permessi di amministratore."
            },
            MB_ICONERROR | MB_OK,
        );
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> serde_json::Value {
        serde_json::json!({"schema":1,"transport":"native","rendezvous_server":"id.lab.local:21116",
            "relay_server":"id.lab.local:21117","public_key":crate::common::encode64([7u8;32])})
    }

    #[test]
    fn roundtrip_public_profile_with_windows_bom() {
        let p = parse(&format!("\u{feff}{}", sample())).unwrap();
        assert_eq!(serde_json::to_value(p).unwrap(), sample());
    }

    #[test]
    fn matches_the_setup_export_and_decoded_fingerprint() {
        // Same synthetic fixture as scripts/tests/test_windows_installer.ps1.
        let json = serde_json::json!({
            "schema": 1,
            "rendezvous_server": "demo.local:21116",
            "relay_server": "demo.local:21117",
            "public_key": crate::common::encode64((1u8..=32).collect::<Vec<_>>()),
            "transport": "native"
        });
        let p = parse(&json.to_string()).unwrap();
        assert_eq!(
            p.fingerprint(),
            "ae216c2ef5247a3782c135efa279a3e4cdc61094270f5d2be58c6204b7a612c9"
        );
    }

    #[test]
    fn reject_invalid_profiles_without_fallback() {
        for (k, v) in [
            ("transport", "wss"),
            ("rendezvous_server", "https://id.lab.local:21116"),
            ("relay_server", "id.lab.local"),
            ("relay_server", "id.lab.local:21116"),
            ("relay_server", "relay.lab.local:0"),
            ("public_key", "not-a-key"),
            ("api", "https://unrelated.local"),
            ("password", "unexpected"),
            ("private_key", "unexpected"),
            ("schema", "2"),
        ] {
            let mut raw = sample();
            raw[k] = v.into();
            assert!(parse(&raw.to_string()).is_err(), "{k}");
        }
        assert!(parse(&" ".repeat(LIMIT + 1)).is_err());
        assert!(parse("{}").is_err());
        assert!(parse(&sample().to_string().replace("{", "{\"schema\":1,")).is_err());
    }
}
