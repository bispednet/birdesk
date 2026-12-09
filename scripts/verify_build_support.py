#!/usr/bin/env python3
"""Compile and execute the actual dependency-free Rust build boundary tests."""

from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    with tempfile.TemporaryDirectory(prefix="birdesk-build-support-") as temporary:
        for name in (
            "build-support/embed_assets.rs",
            "clients/native/birdesk_build_policy.rs",
        ):
            target = Path(temporary) / Path(name).stem
            subprocess.run(
                [
                    "rustc",
                    "--edition=2021",
                    "--test",
                    str(ROOT / name),
                    "-o",
                    str(target),
                ],
                check=True,
                cwd=ROOT,
            )
            subprocess.run([str(target)], check=True, cwd=ROOT)


if __name__ == "__main__":
    main()
