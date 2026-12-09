#!/usr/bin/python3
# SPDX-License-Identifier: MIT
"""Offline native backup/restore. Private directories, exact hashes, no service startup."""
from __future__ import annotations

import argparse
from contextlib import contextmanager, ExitStack
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import stat
import sys
import tempfile

PROFILES = ("monolith", "store", "relay")
LOCKS = {"monolith": "birdesk.instance.lock", "store": "store.instance.lock", "relay": "birdesk.instance.lock"}


class BackupError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise BackupError(message)


def safe_path(path):
    path = Path(os.path.abspath(path))
    for candidate in (path, *path.parents):
        require(not candidate.is_symlink(), f"Symlinks are not allowed: {candidate}")
    return path


def checksum(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def file_inventory(directory):
    files = {}
    for path in directory.rglob("*"):
        require(not path.is_symlink() and (path.is_dir() or path.is_file()), "Backup contains a symlink or special file")
        name = path.relative_to(directory).as_posix()
        if path.is_file() and name != "backup-manifest.json":
            files[name] = {"size_bytes": path.stat().st_size, "sha256": checksum(path)}
    return files


@contextmanager
def exclusive_lock(path, owner=None):
    safe_path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    existed = path.exists()
    fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        if not existed and owner and os.geteuid() == 0:
            os.fchown(fd, owner.st_uid, owner.st_gid)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise BackupError("Service or another maintenance operation is active; stop it before backup")
        yield
    finally:
        os.close(fd)


def copy_private_tree(source, destination, excluded=()):
    destination.mkdir(mode=0o700)
    for item in source.iterdir():
        require(not item.is_symlink(), "Source data contains a symlink")
        if item.name in excluded:
            continue
        target = destination / item.name
        if item.is_dir():
            copy_private_tree(item, target)
        elif item.is_file():
            shutil.copyfile(item, target)
            target.chmod(0o600)
            with target.open("rb") as stream:
                os.fsync(stream.fileno())
        else:
            raise BackupError("Source data contains a special file")


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def backup(profile, output, root="/", plan=False):
    root = safe_path(root)
    data = safe_path(root / f"var/lib/birdesk/{profile}")
    env = safe_path(root / f"etc/birdesk/{profile}.env")
    output = safe_path(output)
    require(data.is_dir() and env.is_file(), "The profile's data and original environment file are required")
    require(not output.exists(), "Backup destination must not exist")
    require(not output.is_relative_to(data), "Backup destination cannot be inside the data directory")
    if plan:
        return {"action": "backup", "profile": profile, "mode": "plan", "output": str(output), "contains_private_keys": True}
    with ExitStack() as locks:
        locks.enter_context(exclusive_lock(root / "opt/birdesk/installer.lock"))
        locks.enter_context(exclusive_lock(data / LOCKS[profile], data.stat()))
        output.parent.mkdir(parents=True, exist_ok=True)
        stage = Path(tempfile.mkdtemp(prefix=".birdesk-backup-", dir=output.parent))
        try:
            copy_private_tree(data, stage / "data", excluded=(LOCKS[profile],))
            shutil.copyfile(env, stage / "config.env")
            (stage / "config.env").chmod(0o600)
            metadata = safe_path(root / f"opt/birdesk/{profile}/installation.json")
            if metadata.is_file():
                shutil.copyfile(metadata, stage / "installation.json")
                (stage / "installation.json").chmod(0o600)
            ingress = safe_path(root / f"etc/caddy/birdesk/{profile}.caddy")
            if ingress.is_file():
                shutil.copyfile(ingress, stage / "ingress.caddy")
                (stage / "ingress.caddy").chmod(0o600)
            manifest = {"schema": 1, "type": "birdesk-native-backup", "profile": profile,
                        "created_at": datetime.now(timezone.utc).isoformat(),
                        "files": file_inventory(stage)}
            target = stage / "backup-manifest.json"
            target.write_text(json.dumps(manifest, indent=2) + "\n")
            target.chmod(0o600)
            for file in stage.iterdir():
                if file.is_file():
                    with file.open("rb") as stream:
                        os.fsync(stream.fileno())
            sync_dir(stage)
            require(not output.exists(), "Backup destination appeared during copy")
            os.rename(stage, output)
            sync_dir(output.parent)
        finally:
            if stage.exists():
                shutil.rmtree(stage)
    return {"action": "backup", "profile": profile, "output": str(output),
            "files": len(manifest["files"]), "contains_private_keys": True, "encrypted": False}


def verify_backup(directory):
    directory = safe_path(directory)
    file = safe_path(directory / "backup-manifest.json")
    require(file.is_file() and file.stat().st_size <= 16 * 1024 * 1024, "Missing/oversized backup manifest")
    manifest = json.loads(file.read_text())
    require(manifest.get("schema") == 1 and manifest.get("type") == "birdesk-native-backup"
            and manifest.get("profile") in PROFILES, "Unsupported backup manifest")
    files = manifest.get("files")
    require(isinstance(files, dict) and "config.env" in files, "Missing original configuration")
    for name in files:
        value = PurePosixPath(name)
        require(name == value.as_posix() and not value.is_absolute() and ".." not in value.parts
                and "\\" not in name and "\0" not in name, "Unsafe backup path")
        require(name in ("config.env", "installation.json", "ingress.caddy") or name.startswith("data/"), "Unexpected backup file")
    require(directory.joinpath("data").is_dir() and file_inventory(directory) == files, "Backup integrity/inventory check failed")
    return directory, manifest


def restore(archive, destination, plan=False):
    archive, manifest = verify_backup(archive)
    destination = safe_path(destination)
    require(not destination.exists(), "Restore destination must be new and absent")
    require(not destination.is_relative_to(archive), "Restore cannot be placed inside the backup")
    if not plan:
        destination.parent.mkdir(parents=True, exist_ok=True)
        stage = Path(tempfile.mkdtemp(prefix=".birdesk-restore-", dir=destination.parent))
        try:
            # Separate data and configuration for explicit administrator placement;
            # never overwrite a configured service or start a restored database.
            copy_private_tree(archive / "data", stage / "data")
            for name in ("config.env", "installation.json", "ingress.caddy", "backup-manifest.json"):
                if (archive / name).is_file():
                    shutil.copyfile(archive / name, stage / name)
                    (stage / name).chmod(0o600)
            require(file_inventory(stage) == manifest["files"], "Backup changed during restore")
            require(not destination.exists(), "Restore destination appeared during copy")
            sync_dir(stage)
            os.rename(stage, destination)
            sync_dir(destination.parent)
        finally:
            if stage.exists():
                shutil.rmtree(stage)
    return {"action": "restore", "profile": manifest["profile"], "destination": str(destination),
            "mode": "plan" if plan else "restored", "started": False,
            "next": "Verify data and original keys, place data/config under the managed profile, install runtime and use start --use-existing-data"}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    save = commands.add_parser("backup")
    save.add_argument("--profile", choices=PROFILES, required=True)
    save.add_argument("--output", required=True)
    save.add_argument("--root", default="/", help="Read a staged native installation")
    save.add_argument("--plan", action="store_true")
    load = commands.add_parser("restore")
    load.add_argument("--backup", required=True)
    load.add_argument("--destination", required=True)
    load.add_argument("--plan", action="store_true")
    args = parser.parse_args(argv)
    try:
        result = backup(args.profile, args.output, args.root, args.plan) if args.action == "backup" else restore(args.backup, args.destination, args.plan)
        print(json.dumps(result, indent=2))
        return 0
    except (BackupError, OSError, ValueError, KeyError) as error:
        print(f"Native backup failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
