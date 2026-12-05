import base64
import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("birdesk_prepare", Path(__file__).with_name("prepare.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class DeploymentTests(unittest.TestCase):
    def good(self):
        return {"BIRDESK_RENDEZVOUS_SERVER": "support.bisped.net", "BIRDESK_RELAY_SERVER": "support.bisped.net:21117",
                "BIRDESK_API_URL": "https://support.bisped.net", "BIRDESK_PUBLIC_KEY": base64.b64encode(bytes(range(32))).decode()}

    def test_missing_and_upstream_configuration_are_refused(self):
        with self.assertRaises(ValueError): module.deployment({})
        for field in ("BIRDESK_RENDEZVOUS_SERVER", "BIRDESK_RELAY_SERVER"):
            cfg = self.good(); cfg[field] = "rs-ny.rustdesk.com"
            with self.assertRaises(ValueError): module.deployment(cfg)

    def test_public_key_and_api_origin_are_validated(self):
        for field, value in [("BIRDESK_PUBLIC_KEY", module.PUBLIC_UPSTREAM_KEY), ("BIRDESK_PUBLIC_KEY", "secret"),
                             ("BIRDESK_API_URL", "http://support.bisped.net"), ("BIRDESK_API_URL", "https://user:pass@support.bisped.net")]:
            cfg = self.good(); cfg[field] = value
            with self.assertRaises(ValueError): module.deployment(cfg)
        self.assertEqual(module.deployment(self.good())["BIRDESK_API_URL"], "https://support.bisped.net")

    def test_relay_only_mode_allows_empty_api_url_but_requires_public_key_and_relay(self):
        cfg = self.good()
        cfg["BIRDESK_API_URL"] = ""
        cfg["BIRDESK_VPS_MODE"] = "relay-only"
        validated = module.deployment(cfg)
        self.assertEqual(validated["BIRDESK_API_URL"], "")
        cfg["BIRDESK_API_URL"] = "http://insecure.bisped.net"
        with self.assertRaises(ValueError):
            module.deployment(cfg)


if __name__ == "__main__": unittest.main()
