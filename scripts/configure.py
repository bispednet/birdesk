#!/usr/bin/env python3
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
    p.add_argument("--domain", required=True, help="Public DNS hostname, no scheme or path")
    p.add_argument("--email", required=True, help="ACME / support contact email")
    p.add_argument("--admin", default="birdesk-admin")
    p.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "infra/deploy/.env")
    args = p.parse_args()
    if not re.fullmatch(r"(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}", args.domain):
        p.error("Use a public DNS hostname without protocol, port or path")
    if args.domain.lower().endswith((".invalid", ".example", ".test")) or args.domain in {"example.com", "example.net", "example.org"}:
        p.error("A real deployment hostname is required")
    if not re.fullmatch(r"[^\s'\"$`=]+@[^\s'\"$`=]+\.[^\s'\"$`=]+", args.email):
        p.error("Invalid contact email")
    if not re.fullmatch(r"[A-Za-z0-9_.-]{3,64}", args.admin):
        p.error("Administrator name must contain 3–64 letters, digits, dot, underscore or hyphen")
    if args.output.exists():
        p.error("Refusing to overwrite an existing environment; rotate secrets deliberately")
    values = {
        "BIRDESK_DOMAIN": args.domain.lower(), "ACME_EMAIL": args.email,
        "BIRDESK_ADMIN_USERNAME": args.admin, "BIRDESK_ADMIN_PASSWORD": secrets.token_urlsafe(36),
        "BIRDESK_SECRET_KEY": base64.b64encode(secrets.token_bytes(32)).decode(),
        "BIRDESK_BRIDGE_KEY": secrets.token_urlsafe(48), "BIRDESK_RELEASE_PUBLIC_KEY": "",
        "BIRDESK_SUPPORT_EMAIL": args.email, "BIRDESK_SUPPORT_PHONE": "",
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(args.output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write("# Deployment secrets: keep private, include in encrypted backups, never commit.\n")
        for key, value in values.items():
            f.write(f"{key}={value}\n")
    print(f"Created {args.output}. Permissions: owner read/write only.")
    print("The generated administrator password is in that file. No secrets were printed.")
    print("Next: docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml up -d --build")


if __name__ == "__main__":
    main()

