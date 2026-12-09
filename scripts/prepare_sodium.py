#!/usr/bin/env python3
"""Prepare the pinned, officially signed libsodium MSVC x64 /MT static library.

Runtime verification uses the reviewed SHA-256 pin. Upstream Minisign verification
and binary/CRT inspection are recorded in scripts/dependencies/PROVENANCE.md. No fallback
to the older library bundled in libsodium-sys is permitted by this build helper.
Only Python's standard library is needed; --archive supports offline builds.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import stat
import sys
import tempfile
from urllib.parse import urlparse
from urllib.request import urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SPEC_PATH = Path(__file__).resolve().parent / "dependencies/libsodium-msvc.json"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def load_spec() -> dict:
    spec = json.loads(SPEC_PATH.read_text(encoding="utf-8"))
    if (
        spec.get("schema") != 1
        or spec.get("target") != "x86_64-pc-windows-msvc"
        or spec.get("crt") != "MT_StaticRelease"
        or spec.get("toolset") != "v143"
    ):
        raise ValueError("Unsupported libsodium architecture, CRT or manifest")
    return spec


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".sodium-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def validate_archive(path: Path, spec: dict) -> dict[str, bytes]:
    if path.stat().st_size != spec["size_bytes"]:
        raise ValueError("libsodium archive size does not match the reviewed pin")
    # Read once: verify the exact bytes that are subsequently opened as a ZIP.
    data = path.read_bytes()
    if sha256(data) != spec["sha256"]:
        raise ValueError("libsodium archive SHA-256 mismatch; refusing unsafe fallback")
    from io import BytesIO

    selected = {}
    with zipfile.ZipFile(BytesIO(data)) as archive:
        names = set()
        for info in archive.infolist():
            entry = PurePosixPath(info.filename)
            if (
                entry.is_absolute()
                or ".." in entry.parts
                or "\\" in info.filename
                or ":" in info.filename
                or stat.S_ISLNK(info.external_attr >> 16)
                or info.filename in names
            ):
                raise ValueError("Unsafe or duplicated libsodium archive member")
            names.add(info.filename)
        for role in ("library", "version_header"):
            expected = spec[role]
            info = archive.getinfo(expected["path"])
            if info.is_dir() or info.file_size != expected["size_bytes"]:
                raise ValueError(f"Invalid libsodium {role} size")
            content = archive.read(info)
            if sha256(content) != expected["sha256"]:
                raise ValueError(f"libsodium {role} SHA-256 mismatch")
            selected[role] = content
    library = selected["library"]
    if (
        not library.startswith(b"!<arch>\n")
        or b'/DEFAULTLIB:"LIBCMT"' not in library
        or b"MSVCRT" in library
        or b"LIBCMTD" in library
    ):
        raise ValueError("libsodium must be a release static /MT COFF library")
    expected_version = f'#define SODIUM_VERSION_STRING "{spec["version"]}"'.encode()
    if expected_version not in selected["version_header"]:
        raise ValueError("libsodium version header does not match the pinned release")
    return selected


def fetch_archive(cache: Path, spec: dict) -> Path:
    path = cache / f"libsodium-{spec['version']}-msvc-{spec['sha256'][:16]}.zip"
    if path.exists():
        # A corrupt cached download is an error, never a reason to use bundled code.
        validate_archive(path, spec)
        return path
    with urlopen(spec["url"], timeout=60) as response:
        final_url = urlparse(response.geturl())
        if (
            final_url.scheme != "https"
            or final_url.hostname != "download.libsodium.org"
        ):
            raise ValueError("Unexpected libsodium download origin")
        data = response.read(spec["size_bytes"] + 1)
    if len(data) != spec["size_bytes"] or sha256(data) != spec["sha256"]:
        raise ValueError("Downloaded libsodium does not match the reviewed pin")
    atomic_write(path, data)
    return path


def prepare(cache: Path, archive: Path | None, spec: dict) -> dict:
    cache = cache.resolve()
    cache.mkdir(parents=True, exist_ok=True)
    archive = archive.resolve() if archive is not None else fetch_archive(cache, spec)
    selected = validate_archive(archive, spec)
    license_path = SPEC_PATH.parent / spec["license"]["path"]
    license_data = license_path.read_bytes()
    if sha256(license_data) != spec["license"]["sha256"]:
        raise ValueError("libsodium license does not match the pinned source")
    destination = cache / f"verified-{spec['sha256']}"
    # Extract only the two explicitly pinned members; never use extractall().
    for role, data in selected.items():
        atomic_write(destination / spec[role]["path"], data)
    library = destination / spec["library"]["path"]
    return {
        "name": spec["name"],
        "version": spec["version"],
        "target": spec["target"],
        "crt": spec["crt"],
        "toolset": spec["toolset"],
        "source_url": spec["url"],
        "archive_sha256": spec["sha256"],
        "library_sha256": spec["library"]["sha256"],
        "library_archive_path": spec["library"]["path"],
        "verification": "SHA-256 pin verified; upstream Minisign provenance recorded",
        "lib_dir": str(library.parent),
        "license_path": str(license_path.resolve()),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--cache-dir", type=Path, default=ROOT / "target/dependency-cache"
    )
    parser.add_argument("--archive", type=Path, help="Use the exact pinned ZIP offline")
    parser.add_argument(
        "--record", type=Path, help="Write distributable dependency provenance"
    )
    args = parser.parse_args()
    try:
        result = prepare(args.cache_dir, args.archive, load_spec())
        if args.record:
            record = {
                k: v for k, v in result.items() if k not in {"lib_dir", "license_path"}
            }
            atomic_write(args.record, (json.dumps(record, indent=2) + "\n").encode())
        print(json.dumps(result))
        return 0
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
        print(f"libsodium preparation failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
