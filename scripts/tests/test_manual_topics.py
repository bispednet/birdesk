"""Keep client F1 destinations in sync with both published manuals."""

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "distribution/bisped-downloads/public"


class ManualTopics(unittest.TestCase):
    def test_context_help_targets(self):
        flutter = (ROOT / "clients/native/flutter/lib/birdesk/manual.dart").read_text(encoding="utf-8")
        enum = flutter.split("enum ManualTopic {", 1)[1].split("const ManualTopic(", 1)[0]
        birdesk = set(re.findall(r"\('([^']+)'\)", enum))
        self.assertIn("rd-connect", birdesk)
        self.assertIn("rd-toolbar", birdesk)

        js = (ROOT / "smartassist/workspace/workspace.js").read_text(encoding="utf-8")
        help_code = js.split("window.SmartAssistHelp = ", 1)[1].split("function open()", 1)[0]
        # Literal returns and both branches of a conditional return. The
        # checkout can also set a fixed chapter while preparing the dialog.
        workspace = set(re.findall(r"(?:\breturn|[?:])\s*'([a-z][a-z0-9-]*)'", help_code))
        workspace.update(re.findall(r"\.helpChapter\s*=\s*'([^']+)'", js))
        workspace.discard("home")
        self.assertIn("cash-payment", workspace)
        self.assertIn("cash-issued", workspace)
        self.assertIn("lab-intake", workspace)
        self.assertIn("rd-quick", workspace)

        editions = []
        for language in ("manuale", "manual"):
            with self.subTest(language=language):
                page = (PUBLIC / language / "index.html").read_text(encoding="utf-8")
                topics = re.findall(r'<article id="([^"]+)"', page)
                self.assertEqual(len(topics), len(set(topics)))
                self.assertFalse((workspace | birdesk).difference(topics))
                editions.append(topics)
        if len(editions) == 2:
            self.assertEqual(*editions)


if __name__ == "__main__":
    unittest.main()
