#!/usr/bin/env python3
"""Release gate for the exact signed native artifact and recorded Windows acceptance."""

import hashlib
import json
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

REQUIRED = (
    "portable_attended",
    "install_service",
    "id_after_restart",
    "unattended_unique_password",
    "uac_and_secure_desktop",
    "ctrl_alt_del",
    "file_transfer_roundtrip",
    "multi_monitor",
    "relay_external_network",
    "tenant_denial",
    "mfa_required",
    "revoked_session_denied",
    "uninstall",
    "upgrade_preserves_identity",
)

EDITION_CHECKS = {
    "lite": (
        "outbound_cli_uri_native_denied",
        "password_rotates_gui_with_live_service",
        "windows_autostart_on_off",
        "manual_service_open_same_identity",
        "temporary_only_no_unattended_fallback",
    ),
    "technician": (
        "parallel_outbound_sessions",
        "embedded_management_sso",
        "management_logout_clears_session",
        "foreign_origin_and_secret_links_denied",
        "receiver_signed_accounting",
    ),
}


def verify(artifact, evidence):
    with artifact.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    data = json.loads(evidence.read_text())
    if not isinstance(data, dict):
        raise ValueError("Acceptance must be a JSON object")
    if (
        data.get("artifact_sha256") != digest
        or data.get("authenticode_status") != "Valid"
    ):
        raise ValueError(
            "Acceptance must identify the exact artifact and a valid Authenticode signature"
        )
    edition = data.get("edition")
    if edition not in EDITION_CHECKS:
        raise ValueError("Acceptance must name the native edition: lite or technician")
    if f"-{edition}-" not in artifact.name.lower():
        raise ValueError("Artifact filename and acceptance edition differ")
    required = (
        tuple(
            key
            for key in REQUIRED
            if not (edition == "lite" and key == "unattended_unique_password")
        )
        + EDITION_CHECKS[edition]
    )
    checks = data.get("checks", {})
    if not isinstance(checks, dict):
        raise ValueError("Acceptance checks must be an object")

    def passed(key):
        check = checks.get(key)
        return (
            isinstance(check, dict)
            and check.get("result") == "passed"
            and isinstance(check.get("evidence"), str)
            and bool(check["evidence"].strip())
        )

    missing = [key for key in required if not passed(key)]
    if missing:
        raise ValueError("Production gate not passed: " + ", ".join(missing))
    if (
        not isinstance(data.get("tester"), str)
        or not data["tester"].strip()
        or not isinstance(data.get("tested_at"), str)
    ):
        raise ValueError("Acceptance must include tester and timestamp")
    try:
        tested_at = datetime.fromisoformat(data["tested_at"].replace("Z", "+00:00"))
        if tested_at.tzinfo is None or tested_at > datetime.now(
            timezone.utc
        ) + timedelta(minutes=5):
            raise ValueError()
    except ValueError as exc:
        raise ValueError(
            "Acceptance timestamp must be timezone-aware ISO 8601 and cannot be in the future"
        ) from exc
    return digest


if __name__ == "__main__":
    try:
        print(verify(Path(sys.argv[1]), Path(sys.argv[2])))
    except (ValueError, KeyError, OSError, IndexError) as exc:
        raise SystemExit(str(exc))
