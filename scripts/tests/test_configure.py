"""Exercise secret creation, profile defaults and accidental overwrite protection."""

import base64
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "configure.py"


class DeploymentConfiguration(unittest.TestCase):
    def test_runtime_bundle_requires_external_output_and_keeps_inventory_unchanged(self):
        with tempfile.TemporaryDirectory() as tmp:
            bundle = Path(tmp) / "runtime"
            tools = bundle / "service-tools"
            tools.mkdir(parents=True)
            (bundle / "runtime-manifest.json").write_text("{}\n")
            script = tools / "configure.py"
            shutil.copyfile(SCRIPT, script)
            command = [sys.executable, str(script), "--profile", "store", "--domain", "store.bisped.net"]
            before = {p.relative_to(bundle) for p in bundle.rglob("*")}
            for arguments in ([], ["--output", str(bundle / "private.env")]):
                result = subprocess.run(command + arguments, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual({p.relative_to(bundle) for p in bundle.rglob("*")}, before)
            output = Path(tmp) / "store.env"
            result = subprocess.run(command + ["--output", str(output)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(output.is_file())
            self.assertEqual({p.relative_to(bundle) for p in bundle.rglob("*")}, before)

    def run_configure(self, output, *args):
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--output", str(output), *args],
            text=True,
            capture_output=True,
        )

    def test_monolith_secrets_are_private_and_not_printed(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "deployment.env"
            result = self.run_configure(
                output, "--domain", "support.bisped.net", "--email", "ops@bisped.net"
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            values = dict(
                line.split("=", 1)
                for line in output.read_text().splitlines()
                if line and not line.startswith("#")
            )
            self.assertEqual(len(base64.b64decode(values["BIRDESK_SECRET_KEY"])), 32)
            self.assertGreaterEqual(len(values["BIRDESK_ADMIN_PASSWORD"]), 40)
            for name in (
                "BIRDESK_SECRET_KEY",
                "BIRDESK_BRIDGE_KEY",
                "BIRDESK_ADMIN_PASSWORD",
            ):
                self.assertNotIn(values[name], result.stdout + result.stderr)
            if os.name == "posix":
                self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            original = output.read_bytes()
            retry = self.run_configure(
                output, "--domain", "support.bisped.net", "--email", "ops@bisped.net"
            )
            self.assertNotEqual(retry.returncode, 0)
            self.assertEqual(output.read_bytes(), original)

    def test_store_defaults_match_https_browser_setup(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "store.env"
            result = self.run_configure(
                output, "--profile", "store", "--domain", "store.bisped.net"
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            content = output.read_text()
            self.assertIn("BIRDESK_PUBLIC_URL=https://store.bisped.net:8443", content)
            self.assertIn("BIRDESK_COOKIE_SECURE=true", content)
            self.assertIn("BIRDESK_REQUIRE_MFA=true", content)
            self.assertIn("BIRDESK_HTTP_BIND=127.0.0.1:8095", content)
            self.assertIn("BIRDESK_STORE_DATA_DIR=/var/lib/birdesk/store", content)
            self.assertIn("BIRDESK_CADDY_TLS=internal", content)
            self.assertIn("browser setup wizard", result.stdout)
            self.assertNotIn("BIRDESK_ADMIN_PASSWORD=", content)

    def test_relay_does_not_generate_unneeded_application_secrets(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "relay.env"
            result = self.run_configure(output, "--profile", "relay", "--domain", "relay.bisped.net", "--email", "ops@bisped.net")
            self.assertEqual(result.returncode, 0, result.stderr)
            content = output.read_text()
            self.assertIn("BIRDESK_RELAY_ONLY=1", content)
            self.assertIn("BIRDESK_DATA_DIR=/var/lib/birdesk/relay", content)
            self.assertNotIn("BIRDESK_ADMIN_PASSWORD", content)
            self.assertNotIn("BIRDESK_SECRET_KEY", content)

    def test_public_tls_requires_contact_for_every_profile(self):
        for profile in ("monolith", "store", "relay"):
            with self.subTest(profile=profile), tempfile.TemporaryDirectory() as tmp:
                output = Path(tmp) / "config.env"
                result = self.run_configure(output, "--profile", profile, "--tls", "public", "--domain", "service.bisped.net")
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(output.exists())

    def test_placeholder_or_injected_domain_never_creates_a_file(self):
        for domain in (
            "EXAMPLE.COM",
            "host.invalid",
            "https://store.bisped.net",
            "store.bisped.net\nEVIL=1",
        ):
            with self.subTest(domain=domain), tempfile.TemporaryDirectory() as tmp:
                output = Path(tmp) / "store.env"
                result = self.run_configure(
                    output, "--profile", "store", "--domain", domain
                )
                self.assertNotEqual(result.returncode, 0)
                self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
