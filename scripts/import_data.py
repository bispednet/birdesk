#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Create and verify the private SmartAssist customer/repair import ZIP.

This tool never starts a service or overwrites an installed database. Installers
pass the verified legacy database to the application's migration command.
"""
from __future__ import annotations

import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import tempfile
import zipfile

NAMES = {"manifest.json", "smartassist.db", "LEGGIMI.txt"}
MAX_DATABASE_BYTES = 10 * 1024**3
TABLES = ("customers", "repairs", "shop_config")
README = """IMPORTAZIONE SMARTASSIST — DATI RISERVATI

Questo archivio contiene clienti, interventi e configurazione negozio. Non va
pubblicato sul sito, nel repository o nella pagina dei download.

Windows: selezionare questo ZIP nel programma di installazione, prima di avviare
il gestionale per la prima volta. Su Linux usare install_native.py import-legacy
con --source-zip. L'importazione richiede una destinazione nuova e un servizio
fermo; conserva l'originale e cifra i PIN nella copia gestita dall'applicativo.
La configurazione del negozio importata va adattata al punto vendita.

PRIVATE SMARTASSIST DATA IMPORT
Contains customers, repairs and shop settings. Keep this archive private.
Import into a new installation before the first start. The application preserves
the original input and migrates a copy. Existing installations must be backed up
and migrated deliberately; the installer does not overwrite their databases.
"""


def sha256_file(path):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def database_counts(path):
    path = Path(path).resolve(strict=True)
    if path.stat().st_size > MAX_DATABASE_BYTES:
        raise ValueError("Database exceeds the supported import size")
    with path.open("rb") as stream:
        if stream.read(16) != b"SQLite format 3\x00":
            raise ValueError("The import must contain a SQLite database")
    with sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("Database integrity check failed")
        if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise ValueError("Database foreign key check failed")
        return {name: db.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0] for name in TABLES}


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON field in import manifest")
        result[key] = value
    return result


def read_manifest(archive):
    """Validate the container and manifest without trusting any archive path."""
    infos = archive.infolist()
    if len(infos) != len(NAMES) or {i.filename for i in infos} != NAMES:
        raise ValueError("The import ZIP must contain exactly the three documented files")
    for info in infos:
        mode = info.external_attr >> 16
        if info.is_dir() or stat.S_ISLNK(mode) or stat.S_IFMT(mode) not in (0, stat.S_IFREG):
            raise ValueError("Only regular files are allowed in the import ZIP")
        limit = MAX_DATABASE_BYTES if info.filename == "smartassist.db" else 65536
        if info.file_size < 0 or info.file_size > limit or info.flag_bits & 1:
            raise ValueError("Unsupported import ZIP member")
    manifest = json.loads(archive.read("manifest.json"), object_pairs_hook=unique_object)
    if not isinstance(manifest, dict) or type(manifest.get("schema")) is not int or manifest["schema"] != 1 or manifest.get("type") != "birdesk-smartassist-import":
        raise ValueError("Unsupported import manifest")
    database = manifest.get("database", {})
    if not isinstance(database, dict) or database.get("path") != "smartassist.db" or type(database.get("size_bytes")) is not int:
        raise ValueError("Invalid database description")
    if not re.fullmatch(r"[a-f0-9]{64}", str(database.get("sha256", ""))) or database["size_bytes"] != archive.getinfo("smartassist.db").file_size:
        raise ValueError("Invalid database digest or size")
    counts = manifest.get("tables")
    if not isinstance(counts, dict) or set(counts) != set(TABLES) or any(type(n) is not int or n < 0 for n in counts.values()):
        raise ValueError("Invalid database row counts")
    return manifest


@contextmanager
def verified_import(archive_path):
    """Yield (private temporary database, verified manifest); clean up on exit."""
    with tempfile.TemporaryDirectory(prefix="birdesk-import-") as temporary:
        target = Path(temporary) / "smartassist.db"
        with zipfile.ZipFile(archive_path) as archive:
            manifest = read_manifest(archive)
            with archive.open("smartassist.db") as source, os.fdopen(os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as destination:
                shutil.copyfileobj(source, destination, length=1024 * 1024)
            # Reading all members checks their ZIP CRC as well as our SHA-256.
            archive.read("LEGGIMI.txt")
        if target.stat().st_size != manifest["database"]["size_bytes"] or sha256_file(target) != manifest["database"]["sha256"]:
            raise ValueError("The database does not match the import manifest")
        if database_counts(target) != manifest["tables"]:
            raise ValueError("Database row counts do not match the import manifest")
        yield target, manifest


def extract_import_archive(archive_path, destination):
    """Extract to a newly created directory; refuse any pre-existing target."""
    destination = Path(destination)
    with verified_import(archive_path) as (database, manifest):
        destination.mkdir(mode=0o700, parents=False, exist_ok=False)
        try:
            for name, content in (("manifest.json", json.dumps(manifest, indent=2).encode()), ("LEGGIMI.txt", README.encode())):
                with os.fdopen(os.open(destination / name, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as stream:
                    stream.write(content)
            output = destination / "smartassist.db"
            with database.open("rb") as source, os.fdopen(os.open(output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "wb") as stream:
                shutil.copyfileobj(source, stream)
            return output
        except BaseException:
            shutil.rmtree(destination)
            raise


def package_import(database, output, version="2.0.0-rc.3"):
    database, output = Path(database).resolve(strict=True), Path(output).absolute()
    if output.exists() or output.is_symlink():
        raise ValueError("Refusing to overwrite an existing import archive")
    wal = Path(str(database) + "-wal")
    if wal.exists() and wal.stat().st_size:
        raise ValueError("Use a consistent offline SQLite snapshot; a live WAL exists")
    original_hash = sha256_file(database)
    counts = database_counts(database)
    manifest = {"schema": 1, "type": "birdesk-smartassist-import", "version": version,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "database": {"path": "smartassist.db", "size_bytes": database.stat().st_size, "sha256": original_hash},
                "tables": counts}
    output.parent.mkdir(parents=True, exist_ok=True)
    fd, pending = tempfile.mkstemp(prefix=".birdesk-import-", suffix=".part", dir=output.parent)
    os.close(fd)
    try:
        with zipfile.ZipFile(pending, "w", zipfile.ZIP_DEFLATED, compresslevel=7) as archive:
            archive.write(database, "smartassist.db")
            archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
            archive.writestr("LEGGIMI.txt", README)
        with verified_import(pending):
            pass
        if sha256_file(database) != original_hash:
            raise ValueError("Source database changed while preparing the import")
        # A hard link commits without replacing a file created concurrently.
        os.link(pending, output)
        return {"archive": str(output), "sha256": sha256_file(output), "size_bytes": output.stat().st_size, "tables": counts, "original_unchanged": True}
    finally:
        Path(pending).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_mutually_exclusive_group(required=True)
    actions.add_argument("--package", type=Path, metavar="DATABASE")
    actions.add_argument("--verify", type=Path, metavar="ZIP")
    actions.add_argument("--extract", type=Path, metavar="ZIP")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--destination", type=Path)
    args = parser.parse_args()
    try:
        if args.package:
            if not args.output:
                parser.error("--package requires --output")
            result = package_import(args.package, args.output)
        elif args.extract:
            if not args.destination:
                parser.error("--extract requires a new --destination directory")
            result = {"database": str(extract_import_archive(args.extract, args.destination))}
        else:
            with verified_import(args.verify) as (_, manifest):
                result = {"verified": True, **manifest}
        print(json.dumps(result, indent=2))
    except (OSError, ValueError, sqlite3.Error, zipfile.BadZipFile) as error:
        parser.exit(1, f"Import refused: {error}\n")


if __name__ == "__main__":
    main()
