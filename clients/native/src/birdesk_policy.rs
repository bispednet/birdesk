//! Compile-time edition boundary: configuration and Dart cannot enable outbound sessions.
pub const LITE: bool = cfg!(feature = "birdesk-lite");
pub const OUTBOUND_DENIED: &str =
    "birdesk Lite riceve assistenza; le connessioni in uscita richiedono birdesk Technician";

pub fn edition() -> &'static str {
    if LITE {
        "lite"
    } else {
        "technician"
    }
}

pub fn outbound_allowed() -> bool {
    !LITE
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn edition_enforces_outbound_capability() {
        #[cfg(feature = "birdesk-lite")]
        assert!(!outbound_allowed(), "customer binary must never dial peers");
        #[cfg(not(feature = "birdesk-lite"))]
        assert!(
            outbound_allowed(),
            "technician retains multiple native sessions"
        );
    }
}
