#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Create a deployment-specific environment without printing secrets."""

import argparse
import base64
import os
from pathlib import Path
import re
import secrets
import sys


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--profile", choices=("monolith", "store", "relay"), default="monolith")
    p.add_argument("--tls", choices=("public", "internal"), help="Certificate authority: public by default; internal for Store")
    p.add_argument(
        "--domain", required=True, help="Public DNS hostname, no scheme or path"
    )
    p.add_argument(
        "--email", help="ACME / support contact email (required for public TLS)"
    )
    p.add_argument("--admin", default="birdesk-admin")
    p.add_argument(
        "--output",
        type=Path,
        help="New environment file; existing files are never overwritten",
    )
    args = p.parse_args()
    source_root = Path(__file__).resolve().parents[1]
    is_runtime_bundle = (source_root / "runtime-manifest.json").exists()
    if args.output is None:
        if is_runtime_bundle:
            p.error("Use --output with a private path outside the runtime bundle")
        relative = f".deployment/{args.profile}.env"
        args.output = source_root / relative
    if is_runtime_bundle and args.output.resolve().is_relative_to(source_root):
        p.error("Configuration must stay outside the verified runtime bundle")
    tls = args.tls or ("internal" if args.profile == "store" else "public")
    if not re.fullmatch(
        r"(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}",
        args.domain,
    ):
        p.error("Use a public DNS hostname without protocol, port or path")
    if args.domain.lower().endswith(
        (".invalid", ".example", ".test")
    ) or args.domain.lower() in {"example.com", "example.net", "example.org"}:
        p.error("A real deployment hostname is required")
    if (tls == "public" and not args.email) or (
        args.email
        and not re.fullmatch(r"[^\s'\"$`=]+@[^\s'\"$`=]+\.[^\s'\"$`=]+", args.email)
    ):
        p.error("A valid contact email is required for public TLS")
    if not re.fullmatch(r"[A-Za-z0-9_.-]{3,64}", args.admin):
        p.error(
            "Administrator name must contain 3–64 letters, digits, dot, underscore or hyphen"
        )
    if args.output.exists():
        p.error(
            "Refusing to overwrite an existing environment; rotate secrets deliberately"
        )
    domain = args.domain.lower()
    values = {
        "BIRDESK_CADDY_TLS": tls,
        "ACME_EMAIL": args.email or "",
        "BIRDESK_PUBLIC_URL": f"https://{domain}",
        "RUST_LOG": "warn",
    }
    if args.profile == "monolith":
        values.update({
        "BIRDESK_ENV": "production",
        "BIRDESK_DATA_DIR": "/var/lib/birdesk/monolith",
        "BIRDESK_HTTP_BIND": "127.0.0.1:8090",
        "BIRDESK_NATIVE_API_URL": "http://127.0.0.1:21114",
        "BIRDESK_RENDEZVOUS_PORT": "21116",
        "BIRDESK_RELAY_HOST": domain,
        "BIRDESK_REQUIRE_MFA": "true",
        "BIRDESK_ADMIN_USERNAME": args.admin,
        "BIRDESK_ADMIN_PASSWORD": secrets.token_urlsafe(36),
        "BIRDESK_SECRET_KEY": base64.b64encode(secrets.token_bytes(32)).decode(),
        "BIRDESK_BRIDGE_KEY": secrets.token_urlsafe(48),
        "BIRDESK_RELEASE_PUBLIC_KEY": "",
        "BIRDESK_SUPPORT_EMAIL": args.email or "",
        "BIRDESK_SUPPORT_PHONE": "",
        })
    elif args.profile == "store":
        values.update({
            "BIRDESK_STORE_DATA_DIR": "/var/lib/birdesk/store",
            "BIRDESK_STORE_MODE": "network",
            "BIRDESK_SECRET_KEY": secrets.token_hex(32),
            "BIRDESK_PUBLIC_URL": f"https://{domain}:8443",
            "BIRDESK_HTTP_BIND": "127.0.0.1:8095",
            "BIRDESK_COOKIE_SECURE": "true",
            "BIRDESK_REQUIRE_MFA": "true",
        })
    else:
        values.update({
            "BIRDESK_ENV": "relay-only",
            "BIRDESK_RELAY_ONLY": "1",
            "BIRDESK_DATA_DIR": "/var/lib/birdesk/relay",
            "BIRDESK_RENDEZVOUS_PORT": "21116",
            "BIRDESK_RELAY_HOST": domain,
        })
    args.output.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(args.output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(
            "# Deployment secrets: keep private, include in encrypted backups, never commit.\n"
        )
        for key, value in values.items():
            f.write(f"{key}={value}\n")
    print(f"Created {args.output}. Permissions: owner read/write only.")
    if args.profile == "monolith":
        print(
            "The generated administrator password is in that file. No secrets were printed."
        )
    print("Install the native runtime bundle using scripts/install_native.py; see docs/INSTALLAZIONE.md.")
    if tls == "internal":
        print("Trust the Caddy local CA on each authorized workstation before connecting.")
    if args.profile == "store":
        print(
            "Create the first administrator in the browser setup wizard before opening LAN access to other users."
        )


if __name__ == "__main__":
    main()
