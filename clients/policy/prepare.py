#!/usr/bin/env python3
"""Validate a birdesk native deployment before any build. Does not generate a universal password."""

import argparse
import base64
import hashlib
import ipaddress
import json
import os
import re
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
PUBLIC_UPSTREAM_KEY = "OeVuKk5nlHiXp+APNn0Y3pC1Iwpwn44JGqrQCsWqmBw="


def validate_authority(value):
    """Validate the host[:port] that will actually be compiled into the client."""
    if not value or any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in value):
        raise ValueError(
            "Server addresses cannot contain whitespace or control characters"
        )
    if not value.isascii() or any(c in value for c in "/\\?#@"):
        raise ValueError(
            "Expected a DNS/IP host with optional port, without credentials or path"
        )
    if value.startswith("[") and not re.fullmatch(
        r"\[[0-9A-Fa-f:.]+\](?::[0-9]+)?", value
    ):
        raise ValueError("Invalid bracketed IPv6 authority")
    parsed = urlparse("tcp://" + value)
    host = parsed.hostname or ""
    # urlparse accepts an empty port, whereas native transports interpret it differently.
    if value.endswith(":") or (
        parsed.port is not None and not 1 <= parsed.port <= 65535
    ):
        raise ValueError("Server port must be between 1 and 65535")
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        if (
            not host
            or len(host) > 253
            or not all(
                re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", label)
                for label in host.split(".")
            )
        ):
            raise ValueError("Invalid DNS hostname")
    else:
        if address.is_unspecified or address.is_multicast:
            raise ValueError("A reachable server address is required")
    host = host.lower()
    blocked = ("rustdesk.com", "hopto.org", "example.com", "example.net", "example.org")
    if (
        any(host == item or host.endswith("." + item) for item in blocked)
        or host.endswith((".invalid", ".example", ".test"))
        or "change_me" in host
    ):
        raise ValueError("Supply your own deployment hostname")


def deployment(env):
    transport = env.get("BIRDESK_TRANSPORT", "native")
    if transport not in ("native", "wss"):
        raise ValueError("BIRDESK_TRANSPORT must be native or wss")
    relay_only = env.get("BIRDESK_VPS_MODE", "").strip().lower() == "relay-only"
    keys = (
        "BIRDESK_RENDEZVOUS_SERVER",
        "BIRDESK_RELAY_SERVER",
        "BIRDESK_API_URL",
        "BIRDESK_PUBLIC_KEY",
    )
    cfg = {key: env.get(key, "").strip() for key in keys}
    for key, value in cfg.items():
        if value != env.get(key, ""):
            raise ValueError(f"{key}: remove leading or trailing whitespace")
        if key == "BIRDESK_API_URL" and relay_only and value == "":
            continue
        if not value:
            raise ValueError(f"{key}: supply the real Bisped deployment value")
    for key in keys[:2]:
        validate_authority(cfg[key])
        if transport == "wss":
            try:
                ipaddress.ip_address(urlparse("tcp://" + cfg[key]).hostname)
            except ValueError:
                pass
            else:
                raise ValueError("WSS requires a DNS hostname with a valid HTTPS certificate")
    if cfg["BIRDESK_API_URL"] or not relay_only:
        api = urlparse(cfg["BIRDESK_API_URL"])
        if (
            not cfg["BIRDESK_API_URL"].startswith("https://")
            or api.scheme != "https"
            or not api.hostname
            or api.username
            or api.password
            or api.query
            or api.fragment
            or api.path != ""
        ):
            raise ValueError(
                "BIRDESK_API_URL must be an HTTPS origin without credentials or path"
            )
        validate_authority(cfg["BIRDESK_API_URL"][len("https://") :])
    try:
        public_key = base64.b64decode(cfg["BIRDESK_PUBLIC_KEY"], validate=True)
    except Exception as exc:
        raise ValueError(
            "BIRDESK_PUBLIC_KEY must be the server's base64 Ed25519 public key"
        ) from exc
    if (
        len(public_key) != 32
        or public_key == bytes(32)
        or cfg["BIRDESK_PUBLIC_KEY"] == PUBLIC_UPSTREAM_KEY
        or base64.b64encode(public_key).decode() != cfg["BIRDESK_PUBLIC_KEY"]
    ):
        raise ValueError(
            "BIRDESK_PUBLIC_KEY must be a non-default 32-byte Ed25519 public key"
        )
    cfg["BIRDESK_TRANSPORT"] = transport
    return cfg


def check_source():
    client = ROOT / "clients/native"
    for relative in (
        "src/birdesk_config.rs",
        "src/birdesk_policy.rs",
        "src/birdesk_events.rs",
        "flutter/lib/birdesk/lite_page.dart",
        "flutter/lib/birdesk/management_page.dart",
        "libs/hbb_common/src/config.rs",
        "flutter/windows/runner/resources/app_icon.ico",
    ):
        if not (client / relative).is_file():
            raise ValueError(f"Missing materialized client source: {relative}")
    defaults = (client / "libs/hbb_common/src/config.rs").read_text()
    if "rs-ny.rustdesk.com" in defaults or PUBLIC_UPSTREAM_KEY in defaults:
        raise ValueError(
            "Public upstream discovery defaults remain in the native client"
        )
    if (
        'env!("BIRDESK_PUBLIC_KEY")' not in defaults
        or 'RwLock::new("birdesk".to_owned())' not in defaults
    ):
        raise ValueError("birdesk deployment hooks or identity missing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--edition", choices=("Lite", "Technician"), default="Technician"
    )
    parser.add_argument(
        "--record", type=Path, help="write public build metadata to this JSON file"
    )
    args = parser.parse_args()
    cfg = deployment(os.environ)
    check_source()
    if args.record:
        args.record.parent.mkdir(parents=True, exist_ok=True)
        args.record.write_text(
            json.dumps(
                {
                    "product": "birdesk",
                    "edition": args.edition.lower(),
                    "outbound_enabled": args.edition == "Technician",
                    "vps_mode": "relay-only" if not cfg["BIRDESK_API_URL"] else "full",
                    "deployment": cfg,
                    "public_key_sha256": hashlib.sha256(
                        base64.b64decode(cfg["BIRDESK_PUBLIC_KEY"])
                    ).hexdigest(),
                    "embedded_password": False,
                },
                indent=2,
            )
            + "\n"
        )
    print(
        "birdesk deployment validated: dedicated servers, server public key, no shared password."
    )


if __name__ == "__main__":
    try:
        main()
    except ValueError as exc:
        raise SystemExit(str(exc))
