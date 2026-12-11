#!/usr/bin/env python3
"""Fetch and verify the pinned Microsoft.Web.WebView2 static SDK for Windows x64."""

from __future__ import annotations

import argparse
import hashlib
import io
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
SPEC_PATH = Path(__file__).resolve().parent / "dependencies/webview2.json"


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".webview2-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def safe_zip_read(archive: zipfile.ZipFile, member_path: str, max_bytes: int) -> bytes:
    if member_path.startswith("/") or "\\" in member_path or ".." in PurePosixPath(member_path).parts:
        raise ValueError(f"Unsafe archive member path: {member_path}")
    matches = [info for info in archive.infolist() if info.filename == member_path]
    if len(matches) != 1:
        raise ValueError(f"Missing or duplicate archive member: {member_path}")
    info = matches[0]
    mode = info.external_attr >> 16
    if info.is_dir() or stat.S_ISLNK(mode):
        raise ValueError(f"Unexpected directory or symlink for member: {member_path}")
    if info.file_size > max_bytes:
        raise ValueError(f"Oversized archive member: {member_path}")
    data = archive.read(info)
    if len(data) != info.file_size:
        raise ValueError(f"Archive member size mismatch: {member_path}")
    return data


def validate_nupkg(data: bytes, spec: dict, local_license_sha: str) -> tuple[bytes, bytes]:
    if len(data) != spec["size_bytes"] or digest(data) != spec["sha256"]:
        raise ValueError("WebView2 package size/SHA-256 mismatch")
    with zipfile.ZipFile(io.BytesIO(data), "r") as archive:
        lic_cfg = spec["license"]
        lic_data = safe_zip_read(archive, lic_cfg["archive_path"], 1024 * 1024)
        if digest(lic_data) != lic_cfg["sha256"] or digest(lic_data) != local_license_sha:
            raise ValueError("WebView2 archive license mismatch")

        hdr_cfg = spec["header"]
        hdr_data = safe_zip_read(archive, hdr_cfg["path"], hdr_cfg["size_bytes"] + 1)
        if len(hdr_data) != hdr_cfg["size_bytes"] or digest(hdr_data) != hdr_cfg["sha256"]:
            raise ValueError("WebView2.h size/SHA-256 mismatch")

        lib_cfg = spec["library"]
        lib_data = safe_zip_read(archive, lib_cfg["path"], lib_cfg["size_bytes"] + 1)
        if len(lib_data) != lib_cfg["size_bytes"] or digest(lib_data) != lib_cfg["sha256"]:
            raise ValueError("WebView2LoaderStatic.lib size/SHA-256 mismatch")
    return hdr_data, lib_data


def prepare(cache: Path, supplied: Path | None = None, spec_path: Path = SPEC_PATH) -> dict:
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    if spec.get("schema") != 1 or spec.get("name") != "Microsoft.Web.WebView2" or spec.get("target") != "x86_64-pc-windows-msvc":
        raise ValueError("Unsupported WebView2 manifest")
    license_path = spec_path.parent / spec["license"]["path"]
    local_license_sha = digest(license_path.read_bytes())
    if local_license_sha != spec["license"]["sha256"]:
        raise ValueError("WebView2 license pin mismatch")

    cache = cache.resolve()
    dest_root = cache / f"webview2-{spec['version']}-{spec['sha256']}"
    archive_dest = dest_root / f"Microsoft.Web.WebView2.{spec['version']}.nupkg"
    include_dir = dest_root / "include"
    lib_dir = dest_root / "x64"
    header_dest = include_dir / "WebView2.h"
    lib_dest = lib_dir / "WebView2LoaderStatic.lib"

    if (
        supplied is None
        and header_dest.is_file()
        and lib_dest.is_file()
        and digest(header_dest.read_bytes()) == spec["header"]["sha256"]
        and digest(lib_dest.read_bytes()) == spec["library"]["sha256"]
    ):
        pass
    else:
        if supplied is not None:
            data = supplied.read_bytes()
        elif archive_dest.is_file() and digest(archive_dest.read_bytes()) == spec["sha256"]:
            data = archive_dest.read_bytes()
        else:
            with urlopen(spec["url"], timeout=60) as response:
                actual = urlparse(response.geturl())
                if actual.scheme != "https" or actual.hostname not in {"api.nuget.org", "www.nuget.org", "globalcdn.nuget.org"}:
                    raise ValueError("Unexpected WebView2 download origin")
                data = response.read(spec["size_bytes"] + 1)
        hdr_data, lib_data = validate_nupkg(data, spec, local_license_sha)
        atomic_write(archive_dest, data)
        atomic_write(header_dest, hdr_data)
        atomic_write(lib_dest, lib_data)

    return {
        "name": spec["name"],
        "version": spec["version"],
        "target": spec["target"],
        "crt": spec["crt"],
        "source_url": spec["url"],
        "archive_sha256": spec["sha256"],
        "header_sha256": spec["header"]["sha256"],
        "library_sha256": spec["library"]["sha256"],
        "include_dir": str(include_dir.resolve()),
        "lib_dir": str(lib_dir.resolve()),
        "license_path": str(license_path.resolve()),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache-dir", type=Path, default=ROOT / "target/dependency-cache")
    parser.add_argument("--archive", type=Path, help="Previously obtained exact official .nupkg for offline builds")
    parser.add_argument("--record", type=Path)
    args = parser.parse_args()
    try:
        record = prepare(args.cache_dir, args.archive)
        if args.record:
            public = {key: value for key, value in record.items() if key not in {"include_dir", "lib_dir", "license_path"}}
            atomic_write(args.record, (json.dumps(public, indent=2) + "\n").encode("utf-8"))
        print(json.dumps(record))
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as error:
        print(f"WebView2 preparation refused: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
