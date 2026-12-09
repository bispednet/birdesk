#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Render this checkout's single-directory hosting configuration; no system writes."""
import argparse
from pathlib import Path
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Also validate Caddy and PHP-FPM")
    args = parser.parse_args()
    # These paths are used in three different configuration languages.
    if not re.fullmatch(r"/[A-Za-z0-9_./-]+", str(ROOT)):
        parser.error("The checkout path must use ASCII letters, numbers, /, _, - and .")
    candidates = sorted(Path("/usr/sbin").glob("php-fpm[0-9]*"), reverse=True)
    php = shutil.which("php-fpm") or (str(candidates[0]) if candidates else None)
    if not php:
        parser.error("Install PHP-FPM before preparing the host")
    replacements = {"@ROOT@": str(ROOT), "@PHP_FPM@": php}
    destinations = {
        "Caddyfile.in": ROOT / "runtime/config/Caddyfile",
        "php-fpm.conf.in": ROOT / "runtime/config/php-fpm.conf",
    }
    templates = ROOT / "infra/host"
    for template in sorted(templates.glob("*.service.in")):
        destinations[template.name] = ROOT / "runtime/services" / template.name.removesuffix(".in")
    for name, destination in destinations.items():
        content = (templates / name).read_text()
        for marker, value in replacements.items():
            content = content.replace(marker, value)
        if re.search(r"@[A-Z_]+@", content):
            raise SystemExit("Unresolved configuration marker")
        destination.parent.mkdir(parents=True, exist_ok=True)
        temporary = destination.with_name(destination.name + ".new")
        temporary.write_text(content)
        temporary.chmod(0o644)
        temporary.replace(destination)
        print(destination.relative_to(ROOT))
    if args.check:
        subprocess.run([str(ROOT / "runtime/bin/caddy"), "validate", "--adapter", "caddyfile",
                        "--config", str(ROOT / "runtime/config/Caddyfile")], check=True)
        subprocess.run([php, "--test", "--fpm-config", str(ROOT / "runtime/config/php-fpm.conf")], check=True)
    print("Configuration prepared. Services and firewall were not changed.")


if __name__ == "__main__":
    main()
