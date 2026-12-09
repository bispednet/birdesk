#!/usr/bin/env python3
"""Fetch only the pinned official WinSW framework wrapper; no bundled .NET runtime."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
from urllib.parse import urlparse
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
SPEC_PATH = Path(__file__).resolve().parent / "dependencies/winsw.json"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def atomic_write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".winsw-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def validate_wrapper(data, spec):
    if len(data) != spec["size_bytes"] or digest(data) != spec["sha256"]:
        raise ValueError("WinSW size/SHA-256 mismatch; no alternative wrapper is permitted")
    if len(data) < 256 or data[:2] != b"MZ":
        raise ValueError("Invalid WinSW executable")
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if pe + 256 > len(data) or data[pe:pe + 4] != b"PE\x00\x00":
        raise ValueError("Invalid WinSW PE header")
    # The official .NET Framework executable is PE32/AnyCPU, not an x86 native
    # wrapper. A strict content pin prevents replacing it with a different build.
    if struct.unpack_from("<H", data, pe + 4)[0] != 0x14C:
        raise ValueError("Unexpected WinSW framework executable architecture")
    optional = pe + 24
    if struct.unpack_from("<H", data, optional)[0] != 0x10B:
        raise ValueError("Expected the pinned managed PE32 wrapper")
    cli_rva, cli_size = struct.unpack_from("<II", data, optional + 96 + 14 * 8)
    sections = struct.unpack_from("<H", data, pe + 6)[0]
    table = optional + struct.unpack_from("<H", data, pe + 20)[0]
    cli_offset = None
    for index in range(sections):
        position = table + index * 40
        virtual_size, virtual_address, raw_size, raw_offset = struct.unpack_from("<IIII", data, position + 8)
        if virtual_address <= cli_rva < virtual_address + max(virtual_size, raw_size):
            cli_offset = raw_offset + cli_rva - virtual_address
            break
    if cli_offset is None or cli_size < 24 or cli_offset + 24 > len(data):
        raise ValueError("WinSW managed runtime header is missing")
    flags = struct.unpack_from("<I", data, cli_offset + 16)[0]
    if not flags & 1 or flags & 2:
        raise ValueError("WinSW must support AnyCPU without requiring 32-bit execution")


def prepare(cache, supplied=None, spec_path=SPEC_PATH):
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    if spec.get("schema") != 1 or spec.get("variant") != "NET461" or spec.get("version") != "2.12.0":
        raise ValueError("Unsupported WinSW manifest")
    license_path = spec_path.parent / spec["license"]["path"]
    if digest(license_path.read_bytes()) != spec["license"]["sha256"]:
        raise ValueError("WinSW license pin mismatch")
    cache = cache.resolve()
    destination = cache / f"winsw-{spec['version']}-{spec['sha256']}" / "WinSW.NET461.exe"
    if supplied is not None:
        data = supplied.read_bytes()
    elif destination.exists():
        data = destination.read_bytes()
    else:
        with urlopen(spec["url"], timeout=60) as response:
            actual = urlparse(response.geturl())
            if actual.scheme != "https" or actual.hostname not in {"github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"}:
                raise ValueError("Unexpected WinSW download origin")
            data = response.read(spec["size_bytes"] + 1)
    validate_wrapper(data, spec)
    atomic_write(destination, data)
    return {"name": spec["name"], "version": spec["version"], "variant": spec["variant"],
            "target": spec["target"], "runtime_requirement": spec["runtime_requirement"],
            "source_url": spec["url"], "sha256": spec["sha256"],
            "path": str(destination), "license_path": str(license_path.resolve())}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache-dir", type=Path, default=ROOT / "target/dependency-cache")
    parser.add_argument("--binary", type=Path, help="Previously obtained exact official wrapper for offline builds")
    parser.add_argument("--record", type=Path)
    args = parser.parse_args()
    try:
        record = prepare(args.cache_dir, args.binary)
        if args.record:
            public = {key: value for key, value in record.items() if key not in {"path", "license_path"}}
            atomic_write(args.record, (json.dumps(public, indent=2) + "\n").encode())
        print(json.dumps(record))
    except (OSError, ValueError, KeyError, struct.error) as error:
        print(f"WinSW preparation refused: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
