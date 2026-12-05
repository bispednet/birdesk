#!/usr/bin/env python3
"""Validate a birdesk native deployment before any build. Does not generate a universal password."""
import argparse
import base64
import hashlib
import json
import os
import re
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[2]
PUBLIC_UPSTREAM_KEY = "OeVuKk5nlHiXp+APNn0Y3pC1Iwpwn44JGqrQCsWqmBw="


def deployment(env):
    relay_only = env.get("BIRDESK_VPS_MODE", "").strip().lower() == "relay-only"
    keys = ("BIRDESK_RENDEZVOUS_SERVER", "BIRDESK_RELAY_SERVER", "BIRDESK_API_URL", "BIRDESK_PUBLIC_KEY")
    cfg = {key: env.get(key, "").strip() for key in keys}
    for key, value in cfg.items():
        if value != env.get(key, ""):
            raise ValueError(f"{key}: remove leading or trailing whitespace")
        if key == "BIRDESK_API_URL" and relay_only and value == "":
            continue
        if not value or any(word in value.lower() for word in ("change_me", "example.", ".invalid", "rustdesk.com", "hopto.org")):
            raise ValueError(f"{key}: supply the real Bisped deployment value")
    for key in keys[:2]:
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?", cfg[key]):
            raise ValueError(f"{key}: expected a DNS hostname with optional port")
        parsed = urlparse("tcp://" + cfg[key])
        if parsed.port is not None and not 1 <= parsed.port <= 65535:
            raise ValueError(f"{key}: invalid port")
    if cfg["BIRDESK_API_URL"] or not relay_only:
        api = urlparse(cfg["BIRDESK_API_URL"])
        if api.scheme != "https" or not api.hostname or api.username or api.password or api.query or api.fragment or api.path != "":
            raise ValueError("BIRDESK_API_URL must be an HTTPS origin without credentials or path")
        cfg["BIRDESK_API_URL"] = cfg["BIRDESK_API_URL"].rstrip("/")
    try:
        public_key = base64.b64decode(cfg["BIRDESK_PUBLIC_KEY"], validate=True)
    except Exception as exc:
        raise ValueError("BIRDESK_PUBLIC_KEY must be the server's base64 Ed25519 public key") from exc
    if len(public_key) != 32 or public_key == bytes(32) or cfg["BIRDESK_PUBLIC_KEY"] == PUBLIC_UPSTREAM_KEY:
        raise ValueError("BIRDESK_PUBLIC_KEY must be a non-default 32-byte Ed25519 public key")
    return cfg


def check_source():
    client = ROOT / "clients/native"
    for relative in ("src/birdesk_config.rs", "src/birdesk_policy.rs", "src/birdesk_events.rs", "flutter/lib/birdesk/lite_page.dart", "flutter/lib/birdesk/management_page.dart", "libs/hbb_common/src/config.rs", "flutter/windows/runner/resources/app_icon.ico"):
        if not (client / relative).is_file():
            raise ValueError(f"Missing materialized client source: {relative}")
    defaults = (client / "libs/hbb_common/src/config.rs").read_text()
    if "rs-ny.rustdesk.com" in defaults or PUBLIC_UPSTREAM_KEY in defaults:
        raise ValueError("Public upstream discovery defaults remain in the native client")
    if 'env!("BIRDESK_PUBLIC_KEY")' not in defaults or 'RwLock::new("birdesk".to_owned())' not in defaults:
        raise ValueError("birdesk deployment hooks or identity missing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--edition", choices=("Lite", "Technician"), default="Technician")
    parser.add_argument("--record", type=Path, help="write public build metadata to this JSON file")
    args = parser.parse_args()
    cfg = deployment(os.environ)
    check_source()
    if args.record:
        args.record.parent.mkdir(parents=True, exist_ok=True)
        args.record.write_text(json.dumps({
            "product": "birdesk", "edition": args.edition.lower(), "outbound_enabled": args.edition == "Technician",
            "vps_mode": "relay-only" if not cfg["BIRDESK_API_URL"] else "full",
            "deployment": cfg, "public_key_sha256": hashlib.sha256(base64.b64decode(cfg["BIRDESK_PUBLIC_KEY"])).hexdigest(),
            "embedded_password": False,
        }, indent=2) + "\n")
    print("birdesk deployment validated: dedicated servers, server public key, no shared password.")


if __name__ == "__main__":
    try:
        main()
    except ValueError as exc:
        raise SystemExit(str(exc))
