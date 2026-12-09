# SPDX-License-Identifier: MIT
"""Offline backup regression tests with synthetic files and actual flock contention."""
import fcntl
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

REPO = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("native_backup", REPO / "scripts/backup_native.py")
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


class NativeBackupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.root = self.base / "host"
        self.data = self.root / "var/lib/birdesk/monolith"
        self.data.mkdir(parents=True)
        with sqlite3.connect(self.data / "smartassist.sqlite3") as connection:
            connection.execute("CREATE TABLE fixture(value TEXT)")
            connection.execute("INSERT INTO fixture VALUES('synthetic customer')")
        (self.data / "id_ed25519").write_bytes(b"synthetic-private-key")
        (self.data / "releases").mkdir()
        (self.data / "releases/example.bin").write_bytes(b"synthetic published bytes")
        self.config = self.root / "etc/birdesk/monolith.env"
        self.config.parent.mkdir(parents=True)
        self.config.write_text("BIRDESK_SECRET_KEY=synthetic-fixture-key\n")
        self.ingress = self.root / "etc/caddy/birdesk/monolith.caddy"
        self.ingress.parent.mkdir(parents=True)
        self.ingress.write_text("https://fixture.birdesk.local {\n tls internal\n}\n")
        self.saved = self.base / "backup"

    def tearDown(self):
        self.tmp.cleanup()

    def test_roundtrip_contains_every_data_file_and_original_key_private(self):
        original = {f.relative_to(self.data).as_posix(): f.read_bytes()
                    for f in self.data.rglob("*") if f.is_file()}
        result = backup.backup("monolith", self.saved, self.root)
        self.assertTrue(result["contains_private_keys"])
        self.assertFalse(result["encrypted"])
        restored = self.base / "restored"
        outcome = backup.restore(self.saved, restored)
        self.assertFalse(outcome["started"])
        self.assertEqual((restored / "config.env").read_bytes(), self.config.read_bytes())
        self.assertEqual((restored / "ingress.caddy").read_bytes(), self.ingress.read_bytes())
        for name, content in original.items():
            self.assertEqual((restored / "data" / name).read_bytes(), content)
        for directory in (self.saved, restored):
            self.assertEqual(directory.stat().st_mode & 0o777, 0o700)
            for file in directory.rglob("*"):
                self.assertEqual(file.stat().st_mode & 0o777, 0o700 if file.is_dir() else 0o600)
        self.assertFalse((restored / "data/birdesk.instance.lock").exists())

    def test_running_instance_lock_rejects_backup_without_output(self):
        lock = self.data / "birdesk.instance.lock"
        with lock.open("w") as stream:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(backup.BackupError):
                backup.backup("monolith", self.saved, self.root)
        self.assertFalse(self.saved.exists())

    def test_installation_operation_lock_rejects_backup(self):
        lock = self.root / "opt/birdesk/installer.lock"
        lock.parent.mkdir(parents=True)
        with lock.open("w") as stream:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(backup.BackupError):
                backup.backup("monolith", self.saved, self.root)
        self.assertFalse(self.saved.exists())

    def test_backup_cannot_write_into_its_source_tree(self):
        with self.assertRaises(backup.BackupError):
            backup.backup("monolith", self.data / "backup", self.root)

    def test_restore_refuses_existing_destination_and_tampered_backup(self):
        backup.backup("monolith", self.saved, self.root)
        existing = self.base / "existing"
        existing.mkdir()
        (existing / "keep").write_text("preserve")
        with self.assertRaises(backup.BackupError):
            backup.restore(self.saved, existing)
        self.assertEqual((existing / "keep").read_text(), "preserve")
        (self.saved / "config.env").write_text("tampered")
        with self.assertRaises(backup.BackupError):
            backup.restore(self.saved, self.base / "new")
        self.assertFalse((self.base / "new").exists())

    def test_symlink_and_extra_file_cannot_escape_inventory(self):
        (self.data / "unsafe").symlink_to(self.config)
        with self.assertRaises(backup.BackupError):
            backup.backup("monolith", self.saved, self.root)
        self.assertFalse(self.saved.exists())
        (self.data / "unsafe").unlink()
        backup.backup("monolith", self.saved, self.root)
        (self.saved / "unexpected").write_text("extra")
        with self.assertRaises(backup.BackupError):
            backup.verify_backup(self.saved)

    def test_plan_does_not_create_backup_or_lock_files(self):
        result = backup.backup("monolith", self.saved, self.root, plan=True)
        self.assertEqual(result["mode"], "plan")
        self.assertFalse(self.saved.exists())
        self.assertFalse((self.data / "birdesk.instance.lock").exists())
        self.assertFalse((self.root / "opt").exists())

    def test_store_lock_name_is_enforced(self):
        store = self.root / "var/lib/birdesk/store"
        store.mkdir()
        (self.root / "etc/birdesk/store.env").write_text("BIRDESK_SECRET_KEY=fixture\n")
        with (store / "store.instance.lock").open("w") as stream:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(backup.BackupError):
                backup.backup("store", self.saved, self.root)


if __name__ == "__main__":
    unittest.main()
