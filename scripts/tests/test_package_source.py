"""Exercise the deliverable boundary with real archives and corrupted inputs."""

import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

LOCATION = Path(__file__).resolve().parents[1] / "package_source.py"
SPEC = importlib.util.spec_from_file_location("package_source", LOCATION)
package = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(package)


class SourceArchiveSecurity(unittest.TestCase):
    def test_runtime_secrets_and_wal_sidecars_are_excluded(self):
        for name in (
            "infra/deploy/.env",
            "data/server.json",
            "backups/private.txt",
            "nested/initial-admin.txt",
            "nested/credentials.json",
            "store.env",
            "nested/secret_key.txt",
            "identity/id_ed25519",
            "identity/id_ed25519.pub",
            "nested/private.pem",
            "nested/client.pfx",
            "nested/migration.bsa",
            "nested/automatic-backup-v1.sealed",
            "nested/automatic-backup-epoch",
            "nested/SmartAssist-chiave-ripristino (1).txt",
            "nested/Passphrase-archivio.txt",
            "nested/GOOGLE-DRIVE-DESKTOP.json",
            "nested/client_secret_fixture.json",
            "nested/SmartAssist.BSA",
            "nested/clients.db-journal",
            "nested/customers.sqlite3-wal",
            "nested/customers.pre-birdesk-2026",
            "upload/customer-dump.txt",
            "dist/server/runtime-manifest.json",
            ".deployment/private-config.txt",
            "previous-evidence/report.txt",
            "accidental-private-data.zip",
            "clients/native/libs/portable/data.bin",
            "clients/native/flutter/android/local.properties",
            "clients/native/flutter/.flutter-plugins",
            "clients/native/flutter/.flutter-plugins-dependencies",
            "clients/native/flutter/build/runner.exe",
            "nested/client.dll",
            "nested/client.pdb",
        ):
            with self.subTest(name=name):
                self.assertTrue(package.excluded(Path(name)))
        for name in ("infra/deploy/.env.example", "src/lib.rs", "docs/SECURITY.md"):
            self.assertFalse(package.excluded(Path(name)))

    def test_renamed_database_and_private_key_fail_closed(self):
        for content in (
            b"SQLite format 3\x00rest",
            b"\n-----BEGIN PRIVATE KEY-----\nfixture",
        ):
            with self.assertRaises(ValueError):
                package.inspect_source(Path("README-leak.txt"), content)

    def test_server_sources_included_without_local_relay_exports(self):
        source_files = {
            "infra/deploy/windows/server.iss",
            "infra/deploy/windows/setup-common.iss",
            "infra/deploy/windows/native-common.ps1",
            "clients/native/src/birdesk_relay.rs",
            "clients/native/flutter/lib/birdesk/relay_settings.dart",
            "scripts/build-server.ps1",
            "scripts/build-windows-downloads.ps1",
        }
        local_files = {
            "Birdesk-Server.birdesk.json",
            "backup/Birdesk-Server.birdesk (1).json",
            "Birdesk-Server.public-key.sha256.txt",
            "backup/Shop.BIRDESK.JSON",
            "backup/Shop.public-key.sha256.txt",
            "backup/BIRDESK-SERVER.PUBLIC-KEY.SHA256 (1).TXT",
            "runtime/tmp/BirdeskServer-Setup-fixture.exe",
        }
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in source_files | local_files:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("synthetic fixture")
            with patch.object(package, "ROOT", root):
                exported = {relative.as_posix() for relative, _ in package.files()}
            self.assertEqual(exported, source_files)

    def test_host_directories_never_enter_public_sources(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in (
                "private/imports/audit.md",
                "private/cloudflared/tunnel.token",
                "runtime/config/host.json",
                "runtime/packages/cloudflared",
                "README.md",
            ):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("fixture")
            with patch.object(package, "ROOT", root):
                self.assertEqual([str(relative) for relative, _ in package.files()], ["README.md"])

    def test_removed_product_scope_cannot_reenter_source_archive(self):
        for name in ("infra/deploy/Dockerfile", "infra/deploy/compose.yaml", "clients/native/src/lang/fr.rs"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                package.inspect_source(Path(name), b"not allowed")
        package.inspect_source(Path("clients/native/src/lang/it.rs"), b"Italian translation")

    def test_preserved_historical_files_are_not_exported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("infra/deploy/Dockerfile", "infra/deploy/compose.yaml", "clients/native/src/lang/fr.rs", "clients/native/src/lang/it.rs", "README.md"):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("synthetic fixture")
            with patch.object(package, "ROOT", root):
                exported = {Path(relative).as_posix() for relative, _ in package.files()}
            self.assertEqual(exported, {"README.md", "clients/native/src/lang/it.rs"})
            self.assertTrue((root / "infra/deploy/Dockerfile").is_file())
            self.assertTrue((root / "clients/native/src/lang/fr.rs").is_file())

    def test_public_fixtures_are_pinned_to_reviewed_bytes(self):
        for name in (
            package.PUBLIC_TEST_CERTS.keys() | package.SQL_FIXTURE_HASHES.keys() | package.PUBLIC_NATIVE_DEPS.keys()
        ):
            original = package.ROOT / name
            package.inspect_source(Path(name), original.read_bytes())
            with self.assertRaisesRegex(ValueError, "fixture changed"):
                package.inspect_source(Path(name), original.read_bytes() + b"modified")

    def test_build_kit_accepts_only_public_dns_configuration(self):
        import base64
        settings = {
            "BIRDESK_RENDEZVOUS_SERVER": "support.bisped.net:21116",
            "BIRDESK_RELAY_SERVER": "support.bisped.net:21117",
            "BIRDESK_API_URL": "", "BIRDESK_VPS_MODE": "relay-only",
            "BIRDESK_PUBLIC_KEY": base64.b64encode(bytes(range(32))).decode(),
            "BIRDESK_TRANSPORT": "wss",
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "settings.json"
            path.write_text(json.dumps(settings))
            self.assertEqual(json.loads(package.public_client_settings(path)), settings)
            path.write_text(json.dumps(settings | {"API_TOKEN": "synthetic-secret"}))
            with self.assertRaises(ValueError):
                package.public_client_settings(path)
            for key in ("BIRDESK_RENDEZVOUS_SERVER", "BIRDESK_RELAY_SERVER"):
                path.write_text(json.dumps(settings | {key: "192.0.2.1:21116", "BIRDESK_TRANSPORT": "native"}))
                with self.assertRaisesRegex(ValueError, "never operational IP"):
                    package.public_client_settings(path)

    def test_cross_platform_path_traversal_is_rejected(self):
        for name in (
            "/root/config",
            "../config",
            "birdesk/../../config",
            "C:/config",
            "birdesk\\config",
            "birdesk/secret\n.txt",
        ):
            with self.subTest(name=name), self.assertRaises(ValueError):
                package.validate_member_name(name)

    def test_archive_hashes_detect_content_tampering(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "source.zip"
            raw = b"source"
            row = {
                "path": "birdesk/main.rs",
                "size_bytes": len(raw),
                "sha256": package.hashlib.sha256(raw).hexdigest(),
            }
            manifest = {"files": [row], "private_input_files": []}
            with zipfile.ZipFile(target, "w") as archive:
                archive.writestr("birdesk/main.rs", b"tampered")
                archive.writestr("birdesk/SOURCE_MANIFEST.json", json.dumps(manifest))
            with patch.object(package, "REQUIRED", {"main.rs"}):
                with self.assertRaisesRegex(ValueError, "Hash mismatch"):
                    package.verify(target)

    def test_manifest_cannot_hide_extra_or_duplicate_content(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "source.zip"
            with zipfile.ZipFile(target, "w") as archive:
                archive.writestr("birdesk/secret.txt", b"not manifested")
                archive.writestr(
                    "birdesk/SOURCE_MANIFEST.json",
                    json.dumps({"files": [], "private_input_files": []}),
                )
            with patch.object(package, "REQUIRED", set()):
                with self.assertRaisesRegex(ValueError, "Unmanifested"):
                    package.verify(target)

    def test_source_date_epoch_makes_manifest_time_reproducible(self):
        with patch.dict(os.environ, {"SOURCE_DATE_EPOCH": "1796428800"}):
            first = package.build_time()
            self.assertEqual(first, package.build_time())
            self.assertEqual(first.isoformat(), "2026-12-05T00:00:00+00:00")


if __name__ == "__main__":
    unittest.main()
