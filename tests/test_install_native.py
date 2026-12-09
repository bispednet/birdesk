# SPDX-License-Identifier: MIT
"""Filesystem/lifecycle regressions; never creates host users or starts services."""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

REPO = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("native_install", REPO / "scripts/install_native.py")
install = importlib.util.module_from_spec(spec)
spec.loader.exec_module(install)


def make_bundle(path, version="2.0.0-rc.3", arch="x86_64"):
    path.mkdir()
    (path / "bin").mkdir()
    binaries = {}
    for name in ("birdesk-server", "smartassist-store", "smartassist-tool"):
        header = bytearray(64)
        header[:6] = b"\x7fELF\x02\x01"
        header[18:20] = install.ARCHES[arch].to_bytes(2, "little")
        file = path / "bin" / name
        file.write_bytes(header + f"synthetic:{name}:{version}".encode())
        binaries[name] = {"path": f"bin/{name}", "sha256": install.digest(file), "linked_libraries": []}
    (path / "service-tools").mkdir()
    for helper in install.HELPERS:
        shutil.copyfile(REPO / "scripts" / helper, path / "service-tools" / helper)
    shutil.copytree(REPO / "infra/deploy/native", path / "service-tools/native")
    (path / "LICENSE").write_text("Synthetic fixture license; no executable code.\n")
    (path / "NOTICE").write_text("Synthetic fixture notice.\n")
    manifest = {"schema": 1, "type": "birdesk-native-runtime", "source_version": version,
                "architecture": arch, "os": install.host_os(), "binaries": binaries,
                "files": {file.relative_to(path).as_posix(): install.digest(file)
                          for file in path.rglob("*") if file.is_file()}}
    (path / "runtime-manifest.json").write_text(json.dumps(manifest))
    return path


def env_file(path, profile):
    fields = {"BIRDESK_DATA_DIR": f"/var/lib/birdesk/{profile}",
              "BIRDESK_PUBLIC_URL": "https://shop.example.invalid:8443" if profile == "store" else "https://support.example.invalid",
              "BIRDESK_CADDY_TLS": "internal" if profile == "store" else "public",
              "ACME_EMAIL": "operator@example.invalid", "BIRDESK_REQUIRE_MFA": "true",
              "BIRDESK_RENDEZVOUS_PORT": "21116", "BIRDESK_RELAY_HOST": "support.example.invalid"}
    if profile == "relay":
        fields.update(BIRDESK_ENV="relay-only", BIRDESK_RELAY_ONLY="1")
    else:
        fields.update(BIRDESK_HTTP_BIND="127.0.0.1:8095" if profile == "store" else "127.0.0.1:8090",
                      BIRDESK_SECRET_KEY="11" * 32 if profile == "store" else base64.b64encode(bytes([17]) * 32).decode())
    if profile == "store":
        fields.pop("BIRDESK_DATA_DIR")
        fields.update(BIRDESK_STORE_DATA_DIR="/var/lib/birdesk/store", BIRDESK_STORE_MODE="network", BIRDESK_COOKIE_SECURE="true")
    if profile == "monolith":
        fields.update(BIRDESK_ENV="production", BIRDESK_NATIVE_API_URL="http://127.0.0.1:21114",
                      BIRDESK_BRIDGE_KEY="synthetic-test-bridge-" * 3,
                      BIRDESK_ADMIN_USERNAME="test-admin", BIRDESK_ADMIN_PASSWORD="synthetic-test-password-long")
    path.write_text("".join(f"{key}={value}\n" for key, value in fields.items()))
    path.chmod(0o600)
    return path


class NativeInstallTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.bundle = make_bundle(self.base / "bundle")
        self.env = env_file(self.base / "config.env", "monolith")
        self.root = self.base / "stage"

    def tearDown(self):
        self.temp.cleanup()

    def installer(self, profile="monolith", plan=False):
        return install.Installer(profile, self.root, plan)

    def test_plan_is_read_only_and_does_not_disclose_secrets(self):
        with patch.object(install.subprocess, "run", side_effect=AssertionError("host execution")):
            result = self.installer(plan=True).install(self.bundle, self.env)
        self.assertFalse(self.root.exists())
        self.assertNotIn("synthetic-test-password", json.dumps(result))
        self.assertFalse(result["started"])

    def test_stages_every_profile_without_host_commands_and_private_permissions(self):
        for profile in install.PROFILES:
            with self.subTest(profile=profile):
                env = env_file(self.base / f"{profile}.env", profile)
                engine = self.installer(profile)
                with patch.object(install.subprocess, "run", side_effect=AssertionError("host execution")):
                    result = engine.install(self.bundle, env)
                self.assertEqual(result["mode"], "staged")
                self.assertEqual(engine.path(engine.env).stat().st_mode & 0o777, 0o600)
                self.assertEqual(engine.path(engine.data).stat().st_mode & 0o777, 0o700)
                self.assertTrue(engine.path(f"{engine.home}/current", leaf_link=True).is_symlink())
                unit = engine.path(engine.unit).read_text()
                self.assertIn("ExecStartPre=/usr/local/lib/birdesk/install_native.py guard-start", unit)
                self.assertIn("NoNewPrivileges=true", unit)
                caddy = engine.path(engine.caddy).read_text()
                self.assertIn("127.0.0.1:", caddy)
                self.assertNotIn("@ORIGIN@", caddy)
                self.assertNotIn("synthetic-test", caddy)
                self.assertNotIn("admin off", caddy)

    def test_reinstall_preserves_existing_secrets(self):
        engine = self.installer()
        engine.install(self.bundle, self.env)
        before = engine.path(engine.env).read_bytes()
        self.env.write_text(self.env.read_text().replace("synthetic-test-password-long", "changed-test-password-long"))
        result = engine.install(self.bundle, self.env)
        self.assertTrue(result["configuration_preserved"])
        self.assertEqual(before, engine.path(engine.env).read_bytes())

    def test_update_and_acknowledged_rollback_preserve_data_and_do_not_start(self):
        engine = self.installer()
        engine.install(self.bundle, self.env)
        first = engine.selected("current")
        data = engine.path(f"{engine.data}/customer-data.txt")
        data.write_text("synthetic customer data")
        second_bundle = make_bundle(self.base / "bundle2", "2.0.0-rc.4")
        result = engine.install(second_bundle, update=True)
        second = engine.selected("current")
        self.assertNotEqual(first, second)
        self.assertEqual(engine.selected("previous"), first)
        self.assertFalse(result["started"])
        with self.assertRaises(install.InstallError):
            engine.rollback()
        engine.rollback(acknowledged=True)
        self.assertEqual(engine.selected("current"), first)
        self.assertEqual(engine.selected("previous"), second)
        self.assertEqual(data.read_text(), "synthetic customer data")

    def test_first_start_guard_and_empty_restore_choices(self):
        engine = self.installer()
        engine.install(self.bundle, self.env)
        with self.assertRaises(install.InstallError):
            engine.guard_start()
        planner = self.installer(plan=True)
        with self.assertRaises(install.InstallError):
            planner.start()
        self.assertFalse(planner.start(initialize_empty=True)["started"])
        engine.path(f"{engine.data}/smartassist.sqlite3").write_bytes(b"existing")
        with self.assertRaises(install.InstallError):
            planner.start(initialize_empty=True)
        self.assertFalse(planner.start(use_existing_data=True)["started"])
        with self.assertRaises(install.InstallError):
            engine.start(use_existing_data=True)  # --root never executes services

    def test_import_never_overwrites_existing_destination(self):
        engine = self.installer()
        engine.install(self.bundle, self.env)
        source = self.base / "source.sqlite3"
        source.write_bytes(b"source")
        self.assertEqual(self.installer(plan=True).import_legacy(source)["action"], "import-legacy")
        destination = engine.path(f"{engine.data}/smartassist.sqlite3")
        destination.write_bytes(b"existing")
        with self.assertRaises(install.InstallError):
            self.installer(plan=True).import_legacy(source)
        self.assertEqual(destination.read_bytes(), b"existing")

    def test_uninstall_preserves_configuration_data_releases(self):
        engine = self.installer()
        engine.install(self.bundle, self.env)
        release = engine.selected("current")
        data = engine.path(f"{engine.data}/keys.txt")
        data.write_text("synthetic keys")
        engine.uninstall()
        self.assertTrue(data.exists())
        self.assertTrue(engine.path(engine.env).exists())
        self.assertTrue(engine.path(f"{engine.home}/releases/{release}").exists())
        self.assertFalse(engine.path(engine.unit).exists())
        self.assertFalse(engine.path(engine.caddy).exists())
        self.assertIsNone(engine.selected("current"))

    def test_tampering_and_unlisted_files_fail_before_staging(self):
        (self.bundle / "bin/birdesk-server").write_bytes(b"modified")
        with self.assertRaises(install.InstallError):
            self.installer().install(self.bundle, self.env)
        self.assertFalse(self.root.exists())

    def test_bundle_symlink_and_path_traversal_are_rejected(self):
        (self.bundle / "escaped").symlink_to(self.env)
        with self.assertRaises(install.InstallError):
            install.verify_bundle(self.bundle, "monolith", True)
        for value in ("../escape", "/etc/passwd", "bin/../server", "bin\\server"):
            with self.assertRaises(install.InstallError):
                install.relative_name(value)

    def test_destination_symlink_cannot_escape_staging(self):
        self.root.mkdir()
        external = self.base / "outside"
        external.mkdir()
        (self.root / "etc").symlink_to(external, target_is_directory=True)
        with self.assertRaises(install.InstallError):
            self.installer().install(self.bundle, self.env)
        self.assertEqual(list(external.iterdir()), [])

    def test_arm64_can_be_staged_but_not_installed_on_x86(self):
        arm = make_bundle(self.base / "arm", arch="aarch64")
        self.installer().install(arm, self.env)
        with patch.object(install.platform, "machine", return_value="x86_64"):
            with self.assertRaises(install.InstallError):
                install.verify_bundle(arm, "monolith", False)

    def test_destination_library_must_meet_build_security_version_floor(self):
        library = {"package": "libsodium23:amd64", "package_version": "1.0.18-1+deb12u2", "path": "/usr/lib/x86_64-linux-gnu/libsodium.so.23.3.0"}
        for comparison in (0, 1):
            def execute(command, **_kwargs):
                if command[:2] == ["dpkg-query", "-W"]:
                    return subprocess.CompletedProcess(command, 0, "libsodium23:amd64\t1.0.18-1+deb12u3\tii \n", "")
                if command[:2] == ["dpkg", "--verify"]:
                    return subprocess.CompletedProcess(command, 0, "", "")
                if command[:2] == ["dpkg", "--compare-versions"]:
                    self.assertEqual(command[-1], library["package_version"])
                    return subprocess.CompletedProcess(command, comparison, "", "")
                return subprocess.CompletedProcess(command, 0, f"libsodium23:amd64: {library['path']}\n", "")
            with patch.object(install.subprocess, "run", side_effect=execute):
                if comparison:
                    with self.assertRaises(install.InstallError):
                        install.verify_runtime_package(library, {})
                else:
                    install.verify_runtime_package(library, {})

    def test_modified_sodium_package_is_rejected(self):
        library = {"package": "libsodium23:amd64", "package_version": "1.0.18-1+deb12u2", "path": "/usr/lib/x86_64-linux-gnu/libsodium.so.23.3.0"}
        replies = [subprocess.CompletedProcess([], 0, "libsodium23:amd64\t1.0.18-1+deb12u3\tii \n", ""),
                   subprocess.CompletedProcess([], 0, "??5?????? /usr/lib/x86_64-linux-gnu/libsodium.so.23.3.0\n", "")]
        with patch.object(install.subprocess, "run", side_effect=replies):
            with self.assertRaises(install.InstallError):
                install.verify_runtime_package(library, {})

    def test_environment_injection_and_public_bind_are_rejected(self):
        for needle, replacement in (("127.0.0.1:8090", "0.0.0.0:8090"),
                                    ("https://support.example.invalid", "https://support.example.invalid/{bad}"),
                                    ("operator@example.invalid", "operator@example.invalid\\nadmin=off")):
            original = self.env.read_text()
            self.env.write_text(original.replace(needle, replacement))
            with self.assertRaises(install.InstallError):
                install.read_env(self.env, "monolith")
            self.env.write_text(original)

    def test_cli_plan_on_pristine_root_is_unprivileged(self):
        result = subprocess.run([sys.executable, str(REPO / "scripts/install_native.py"), "install",
                                 "--profile", "monolith", "--bundle", str(self.bundle),
                                 "--env-file", str(self.env), "--root", str(self.root), "--plan"],
                                capture_output=True, text=True, check=True)
        self.assertEqual(json.loads(result.stdout)["mode"], "plan")
        self.assertFalse(self.root.exists())

    def test_real_configuration_generator_matches_all_installer_profiles(self):
        for profile in install.PROFILES:
            target = self.base / f"generated-{profile}.env"
            subprocess.run([sys.executable, str(REPO / "scripts/configure.py"), "--profile", profile,
                            "--domain", "service.birdesk.local", "--tls", "internal", "--email", "operator@example.invalid",
                            "--output", str(target)], capture_output=True, check=True)
            result = self.installer(profile, plan=True).install(self.bundle, target)
            self.assertEqual(result["profile"], profile)
        self.assertFalse(self.root.exists())

    def test_verified_data_zip_is_supported_without_starting_or_changing_source(self):
        spec = importlib.util.spec_from_file_location("import_fixture", REPO / "scripts/import_data.py")
        importer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(importer)
        source = self.base / "fixture.db"
        with sqlite3.connect(source) as db:
            for name in ("customers", "repairs", "shop_config"):
                db.execute(f"CREATE TABLE {name}(id INTEGER PRIMARY KEY)")
                db.execute(f"INSERT INTO {name} DEFAULT VALUES")
        original = install.digest(source)
        archive = self.base / "fixture.zip"
        importer.package_import(source, archive)
        self.installer().install(self.bundle, self.env)
        result = self.installer(plan=True).import_archive(archive)
        self.assertEqual(result["source_archive"], str(archive))
        self.assertEqual(install.digest(source), original)
        self.assertFalse(self.installer().path(f"{self.installer().data}/smartassist.sqlite3").exists())

    @unittest.skipUnless(shutil.which("systemd-analyze"), "systemd-analyze is not installed")
    def test_systemd_units_verify_without_starting_or_installing_host_services(self):
        units = []
        for profile in install.PROFILES:
            engine = self.installer(profile)
            engine.install(self.bundle, env_file(self.base / f"{profile}.env", profile))
            text = engine.path(engine.unit).read_text()
            for prefix in ("/opt/birdesk/", "/usr/local/lib/birdesk/", "/var/lib/birdesk/", "/etc/birdesk/"):
                text = text.replace(prefix, str(self.root) + prefix)
            file = self.base / f"birdesk-{profile}.service"
            file.write_text(text)
            units.append(str(file))
        result = subprocess.run(["systemd-analyze", "verify", "--man=no", *units], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
