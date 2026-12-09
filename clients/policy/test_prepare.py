import base64
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "birdesk_prepare", Path(__file__).with_name("prepare.py")
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class DeploymentTests(unittest.TestCase):
    def good(self):
        return {
            "BIRDESK_RENDEZVOUS_SERVER": "support.bisped.net",
            "BIRDESK_RELAY_SERVER": "support.bisped.net:21117",
            "BIRDESK_API_URL": "https://support.bisped.net",
            "BIRDESK_PUBLIC_KEY": base64.b64encode(bytes(range(32))).decode(),
        }

    def test_missing_and_upstream_configuration_are_refused(self):
        with self.assertRaises(ValueError):
            module.deployment({})
        for field in ("BIRDESK_RENDEZVOUS_SERVER", "BIRDESK_RELAY_SERVER"):
            cfg = self.good()
            cfg[field] = "rs-ny.rustdesk.com"
            with self.assertRaises(ValueError):
                module.deployment(cfg)

    def test_public_key_and_api_origin_are_validated(self):
        for field, value in [
            ("BIRDESK_PUBLIC_KEY", module.PUBLIC_UPSTREAM_KEY),
            ("BIRDESK_PUBLIC_KEY", "secret"),
            ("BIRDESK_API_URL", "http://support.bisped.net"),
            ("BIRDESK_API_URL", "https://user:pass@support.bisped.net"),
        ]:
            cfg = self.good()
            cfg[field] = value
            with self.assertRaises(ValueError):
                module.deployment(cfg)
        self.assertEqual(
            module.deployment(self.good())["BIRDESK_API_URL"],
            "https://support.bisped.net",
        )

    def test_relay_only_mode_allows_empty_api_url_but_requires_public_key_and_relay(
        self,
    ):
        cfg = self.good()
        cfg["BIRDESK_API_URL"] = ""
        cfg["BIRDESK_VPS_MODE"] = "relay-only"
        validated = module.deployment(cfg)
        self.assertEqual(validated["BIRDESK_API_URL"], "")
        cfg["BIRDESK_API_URL"] = "http://insecure.bisped.net"
        with self.assertRaises(ValueError):
            module.deployment(cfg)

    def test_native_authorities_reject_ambiguous_or_unusable_addresses(self):
        for field in (
            "BIRDESK_RENDEZVOUS_SERVER",
            "BIRDESK_RELAY_SERVER",
            "BIRDESK_API_URL",
        ):
            for value in (
                "host:",
                "host:0",
                "host:65536",
                "host:abc",
                "host/path",
                "host?token=x",
                "user@host",
                "0.0.0.0",
                "[::]",
                "host..net",
                "-host.net",
                "RUSTDESK.COM",
                "host.invalid",
            ):
                with self.subTest(field=field, value=value):
                    cfg = self.good()
                    cfg[field] = (
                        "https://" if field == "BIRDESK_API_URL" else ""
                    ) + value
                    with self.assertRaises(ValueError):
                        module.deployment(cfg)

    def test_ipv6_and_canonical_public_key(self):
        cfg = self.good()
        cfg.update(
            BIRDESK_RENDEZVOUS_SERVER="[::1]:21116",
            BIRDESK_RELAY_SERVER="[::1]:21117",
            BIRDESK_API_URL="https://[::1]:8443",
        )
        self.assertEqual(
            module.deployment(cfg)["BIRDESK_API_URL"], "https://[::1]:8443"
        )
        cfg["BIRDESK_PUBLIC_KEY"] = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh9="
        with self.assertRaises(ValueError):
            module.deployment(cfg)

    def test_wss_requires_a_dns_hostname_and_known_transport(self):
        cfg = self.good()
        cfg["BIRDESK_TRANSPORT"] = "wss"
        self.assertEqual(module.deployment(cfg)["BIRDESK_TRANSPORT"], "wss")
        for value in ("127.0.0.1:21116", "[::1]:21116"):
            cfg["BIRDESK_RENDEZVOUS_SERVER"] = value
            with self.assertRaises(ValueError):
                module.deployment(cfg)
        cfg = self.good() | {"BIRDESK_TRANSPORT": "ws"}
        with self.assertRaises(ValueError):
            module.deployment(cfg)


if __name__ == "__main__":
    unittest.main()
