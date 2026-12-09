#!/usr/bin/env python3
"""Run repeatable source-release gates and retain an honest JSON result per gate.

Run with --install to install the two locked Node dependency trees first.
--quick verifies Python/frontend behavior; the default additionally builds and
exercises the real Rust server and both native contract editions.
Windows desktop acceptance and Authenticode are separate physical release gates.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]


def gates(quick: bool, install: bool, browser: bool):
    commands = []
    if install:
        for folder in ("portal", "workspace"):
            commands.append(
                (
                    f"{folder}-dependencies",
                    [
                        "npm",
                        "--prefix",
                        f"smartassist/{folder}",
                        "ci",
                        "--ignore-scripts",
                    ],
                )
            )
    commands.extend(
        [
            (
                "native-installation-and-backup",
                [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py", "-v"],
            ),
            (
                "release-and-source-security",
                [
                    sys.executable,
                    "-m",
                    "unittest",
                    "discover",
                    "-s",
                    "scripts/tests",
                    "-p",
                    "test_*.py",
                    "-v",
                ],
            ),
            (
                "native-preflight",
                [
                    sys.executable,
                    "-m",
                    "unittest",
                    "discover",
                    "-s",
                    "clients/policy",
                    "-p",
                    "test_*.py",
                    "-v",
                ],
            ),
            (
                "workspace-syntax",
                ["npm", "--prefix", "smartassist/workspace", "run", "check"],
            ),
            (
                "workspace-regression",
                ["npm", "--prefix", "smartassist/workspace", "test"],
            ),
            ("portal-regression", ["npm", "--prefix", "smartassist/portal", "test"]),
            ("portal-build", ["npm", "--prefix", "smartassist/portal", "run", "build"]),
            (
                "portal-dependency-security",
                ["npm", "--prefix", "smartassist/portal", "audit", "--audit-level=low"],
            ),
            (
                "workspace-dependency-security",
                [
                    "npm",
                    "--prefix",
                    "smartassist/workspace",
                    "audit",
                    "--audit-level=low",
                ],
            ),
        ]
    )
    if browser:
        commands.append(
            (
                "browser-flows",
                ["npm", "--prefix", "smartassist/workspace", "run", "test:browser"],
            )
        )
    if not quick:
        commands.extend(
            [
                (
                    "build-boundaries",
                    [sys.executable, "scripts/verify_build_support.py"],
                ),
                (
                    "rust-domain-auth-store",
                    [
                        "cargo",
                        "test",
                        "--locked",
                        "-p",
                        "smartassist-core",
                        "-p",
                        "smartassist-store",
                        "-p",
                        "birdesk-control",
                    ],
                ),
                (
                    "relay-regression",
                    [
                        "cargo",
                        "test",
                        "--locked",
                        "--no-default-features",
                        "-p",
                        "birdesk-relay-engine",
                        "--lib",
                    ],
                ),
                (
                    "native-technician-contract",
                    [
                        "cargo",
                        "test",
                        "--locked",
                        "--manifest-path",
                        "clients/policy/native-contract-check/Cargo.toml",
                    ],
                ),
                (
                    "native-lite-contract",
                    [
                        "cargo",
                        "test",
                        "--locked",
                        "--manifest-path",
                        "clients/policy/native-contract-check/Cargo.toml",
                        "--features",
                        "birdesk-lite",
                    ],
                ),
                (
                    "native-audio-contract",
                    [
                        "cargo",
                        "test",
                        "--locked",
                        "--manifest-path",
                        "clients/policy/audio-contract-check/Cargo.toml",
                    ],
                ),
                (
                    "dtls-security-regression",
                    [
                        "cargo",
                        "test",
                        "--locked",
                        "--manifest-path",
                        "vendor/webrtc-dtls/Cargo.toml",
                        "--all-features",
                        "--lib",
                    ],
                ),
                (
                    "native-identity-regression",
                    [
                        "cargo",
                        "test",
                        "--locked",
                        "-p",
                        "state@0.1.0",
                        "-p",
                        "birdesk-identity-api",
                        "--lib",
                    ],
                ),
                (
                    "server-unit-tests",
                    ["cargo", "test", "--locked", "-p", "birdesk-server"],
                ),
                (
                    "server-build",
                    ["cargo", "build", "--locked", "-p", "birdesk-server"],
                ),
                (
                    "monolith-http",
                    [sys.executable, "tests/integration/monolith_http.py"],
                ),
            ]
        )
    return commands


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--quick", action="store_true")
    parser.add_argument("--install", action="store_true")
    parser.add_argument(
        "--browser", action="store_true", help="Also exercise real Chromium UI flows"
    )
    parser.add_argument("--output", type=Path, default=ROOT / ".qa/verification")
    parser.add_argument(
        "--timeout", type=int, default=1800, help="Maximum seconds for each gate"
    )
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    cargo_bin = Path.home() / ".cargo/bin"
    if cargo_bin.is_dir():
        env["PATH"] = str(cargo_bin) + os.pathsep + env.get("PATH", "")
    env.setdefault("CARGO_BUILD_JOBS", "4")
    env.update(
        {
            "DATABASE_URL": "sqlite://"
            + str(ROOT / "infra/relay-engine/db_v2.sqlite3"),
            "BIRDESK_RENDEZVOUS_SERVER": "127.0.0.1:21116",
            "BIRDESK_RELAY_SERVER": "127.0.0.1:21117",
            "BIRDESK_PUBLIC_KEY": "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
            "BIRDESK_API_URL": "https://localhost",
            "BIRDESK_ADMIN_USERNAME": "fixture-admin",
            "BIRDESK_ADMIN_PASSWORD": "fixture-admin-password-long-for-local-tests",
            "BIRDESK_TEST_REPORT": str(output / "monolith-http.json"),
        }
    )
    report = {
        "schema": 1,
        "version": json.loads((ROOT / "package.json").read_text())["version"],
        "started_at": datetime.now(timezone.utc).isoformat(),
        "scope": "quick" if args.quick else "source-release",
        "production_certified": False,
        "external_acceptance_required": [
            "Windows Lite and Technician behavior",
            "Authenticode signing",
            "real external-network relay",
            "deployment TLS and restore drill",
        ],
        "gates": [],
    }
    for name, command in gates(args.quick, args.install, args.browser):
        start = time.monotonic()
        log_path = output / f"{name}.log"
        row = {"name": name, "command": command, "log": log_path.name}
        print(f"Running {name}…", flush=True)
        executable = shutil.which(command[0], path=env.get("PATH"))
        if executable is None:
            row.update(status="blocked", reason=f"Missing executable: {command[0]}")
        else:
            command = [executable, *command[1:]]
            try:
                with log_path.open("w", encoding="utf-8") as log:
                    result = subprocess.run(
                        command,
                        cwd=ROOT,
                        env=env,
                        stdout=log,
                        stderr=subprocess.STDOUT,
                        timeout=args.timeout,
                    )
                row.update(
                    status="passed" if result.returncode == 0 else "failed",
                    exit_code=result.returncode,
                )
            except subprocess.TimeoutExpired:
                row.update(
                    status="failed", reason=f"Timeout after {args.timeout} seconds"
                )
            except OSError as exc:
                row.update(status="blocked", reason=str(exc))
        row["duration_seconds"] = round(time.monotonic() - start, 3)
        report["gates"].append(row)
        report["all_selected_gates_passed"] = all(
            gate["status"] == "passed" for gate in report["gates"]
        )
        (output / "results.json").write_text(json.dumps(report, indent=2) + "\n")
        print(f"{name}: {row['status']} ({row['duration_seconds']} s)", flush=True)
    report["completed_at"] = datetime.now(timezone.utc).isoformat()
    (output / "results.json").write_text(json.dumps(report, indent=2) + "\n")
    print(f"Verification report: {output / 'results.json'}")
    return 0 if report["all_selected_gates_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
