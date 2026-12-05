#!/usr/bin/env python3
"""Release gate for the exact signed native artifact and recorded Windows acceptance."""
import hashlib
import json
import sys
from pathlib import Path

REQUIRED = ("portable_attended", "install_service", "id_after_restart", "unattended_unique_password",
            "uac_and_secure_desktop", "ctrl_alt_del", "file_transfer_roundtrip", "multi_monitor",
            "relay_external_network", "tenant_denial", "mfa_required", "revoked_session_denied",
            "uninstall", "upgrade_preserves_identity")

EDITION_CHECKS = {
    "lite": ("outbound_cli_uri_native_denied", "password_rotates_gui_with_live_service", "windows_autostart_on_off", "manual_service_open_same_identity", "temporary_only_no_unattended_fallback"),
    "technician": ("parallel_outbound_sessions", "embedded_management_sso", "management_logout_clears_session", "foreign_origin_and_secret_links_denied", "receiver_signed_accounting"),
}

def verify(artifact, evidence):
    digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
    data = json.loads(evidence.read_text())
    if data.get("artifact_sha256") != digest or data.get("authenticode_status") != "Valid":
        raise ValueError("Acceptance must identify the exact artifact and a valid Authenticode signature")
    edition = data.get("edition")
    if edition not in EDITION_CHECKS:
        raise ValueError("Acceptance must name the native edition: lite or technician")
    if f"-{edition}-" not in artifact.name.lower():
        raise ValueError("Artifact filename and acceptance edition differ")
    required = tuple(key for key in REQUIRED if not (edition == "lite" and key == "unattended_unique_password")) + EDITION_CHECKS[edition]
    checks = data.get("checks", {})
    missing = [key for key in required if checks.get(key, {}).get("result") != "passed" or not checks.get(key, {}).get("evidence")]
    if missing:
        raise ValueError("Production gate not passed: " + ", ".join(missing))
    if not data.get("tester") or not data.get("tested_at"):
        raise ValueError("Acceptance must include tester and timestamp")
    return digest

if __name__ == "__main__":
    try:
        print(verify(Path(sys.argv[1]), Path(sys.argv[2])))
    except (ValueError, KeyError, OSError, IndexError) as exc:
        raise SystemExit(str(exc))
