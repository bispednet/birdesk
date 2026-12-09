//! The same fail-closed deployment validation runs in Cargo builds and tests.
//! It deliberately has no dependencies, so `rustc --test` can verify the boundary.
use std::net::IpAddr;

const UPSTREAM_KEY: &str = "OeVuKk5nlHiXp+APNn0Y3pC1Iwpwn44JGqrQCsWqmBw=";

fn validate_host(host: &str) -> Result<(), &'static str> {
    if host.is_empty() || host.len() > 253 || !host.is_ascii() {
        return Err("invalid server host");
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        return if ip.is_unspecified() || ip.is_multicast() {
            Err("a reachable server address is required")
        } else {
            Ok(())
        };
    }
    if host.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && label.as_bytes()[0].is_ascii_alphanumeric()
            && label.as_bytes()[label.len() - 1].is_ascii_alphanumeric()
            && label
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-')
    }) {
        Ok(())
    } else {
        Err("invalid DNS hostname")
    }
}

fn validate_authority(value: &str) -> Result<(), &'static str> {
    if value.is_empty()
        || value
            .bytes()
            .any(|c| c.is_ascii_whitespace() || c.is_ascii_control())
    {
        return Err("server address contains whitespace");
    }
    let (host, port) = if let Some(rest) = value.strip_prefix('[') {
        let (host, suffix) = rest
            .split_once(']')
            .ok_or("invalid bracketed IPv6 address")?;
        if !matches!(host.parse::<IpAddr>(), Ok(IpAddr::V6(_))) {
            return Err("brackets require IPv6");
        }
        let port = if suffix.is_empty() {
            None
        } else {
            Some(suffix.strip_prefix(':').ok_or("invalid server port")?)
        };
        (host, port)
    } else if let Some((host, port)) = value.split_once(':') {
        (host, Some(port))
    } else {
        (value, None)
    };
    validate_host(host)?;
    if let Some(port) = port {
        if port.is_empty()
            || !port.bytes().all(|c| c.is_ascii_digit())
            || port.parse::<u16>().ok().filter(|p| *p != 0).is_none()
        {
            return Err("server port must be between 1 and 65535");
        }
    }
    let lower = host.to_ascii_lowercase();
    if [
        "rustdesk.com",
        "hopto.org",
        "example.com",
        "example.net",
        "example.org",
    ]
    .iter()
    .any(|blocked| lower == *blocked || lower.ends_with(&format!(".{blocked}")))
        || [".invalid", ".example", ".test"]
            .iter()
            .any(|suffix| lower.ends_with(suffix))
        || lower.contains("change_me")
    {
        return Err("configure your own deployment host");
    }
    Ok(())
}

fn valid_public_key(value: &str) -> bool {
    // A canonical base64-encoded Ed25519 public key is 43 symbols followed by '='.
    if value.len() != 44 || !value.ends_with('=') || value == UPSTREAM_KEY {
        return false;
    }
    let mut buffer: u32 = 0;
    let mut bits = 0;
    let mut decoded = Vec::with_capacity(32);
    for c in value.bytes().take(43) {
        let digit = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return false,
        };
        buffer = (buffer << 6) | u32::from(digit);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            decoded.push((buffer >> bits) as u8);
        }
        buffer &= (1 << bits) - 1;
    }
    decoded.len() == 32 && decoded.iter().any(|b| *b != 0) && buffer == 0
}

pub fn validate_deployment(
    rendezvous: &str,
    relay: &str,
    api: &str,
    key: &str,
    relay_only: bool,
) -> Result<(), &'static str> {
    validate_authority(rendezvous)?;
    validate_authority(relay)?;
    if !(relay_only && api.is_empty()) {
        let authority = api.strip_prefix("https://").ok_or("API must use HTTPS")?;
        // Authority validation rejects credentials, paths, query strings and fragments.
        validate_authority(authority)?;
    }
    if !valid_public_key(key) {
        return Err("provide a non-default canonical 32-byte Ed25519 public key");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const KEY: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
    #[test]
    fn dedicated_deployment_and_ipv6_are_accepted() {
        assert!(validate_deployment(
            "support.bisped.net",
            "support.bisped.net:21117",
            "https://support.bisped.net",
            KEY,
            false
        )
        .is_ok());
        assert!(validate_deployment(
            "[::1]:21116",
            "[::1]:21117",
            "https://[::1]:8443",
            KEY,
            false
        )
        .is_ok());
        assert!(validate_deployment("127.0.0.1:21116", "127.0.0.1:21117", "", KEY, true).is_ok());
    }
    #[test]
    fn unsafe_origins_keys_and_addresses_are_rejected() {
        for bad in [
            "https://support.bisped.net/path",
            "https://support.bisped.net/",
            "https://user:pass@support.bisped.net",
            "https://support.bisped.net?secret=x",
            "https://support.bisped.net#x",
            "https://support.bisped.net:0",
            "https://support.bisped.net:65536",
            "https://support.bisped.net:\n",
            "https://support.bisped.net:abc",
            "https://support.bisped.net\\evil",
            "http://support.bisped.net",
            "",
        ] {
            assert!(
                validate_deployment("support.bisped.net", "support.bisped.net", bad, KEY, false)
                    .is_err(),
                "{bad}"
            );
        }
        for bad in [
            "",
            "test-public-key",
            UPSTREAM_KEY,
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh9=",
        ] {
            assert!(validate_deployment(
                "support.bisped.net",
                "support.bisped.net",
                "https://support.bisped.net",
                bad,
                false
            )
            .is_err());
        }
        for bad in [
            "rs-ny.rustdesk.com",
            "RUSTDESK.COM",
            "host.invalid",
            "example.com",
            "0.0.0.0",
            "[::]",
            "host:99999",
            "host:",
            "host/path",
            "-host.net",
            "host..net",
            "host.net ",
        ] {
            assert!(
                validate_deployment(bad, "support.bisped.net", "", KEY, true).is_err(),
                "{bad}"
            );
        }
    }
}
