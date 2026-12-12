import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('release_gate', Path(__file__).with_name('verify_release.py'))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class EditionReleaseGate(unittest.TestCase):
    def test_artifact_edition_and_live_service_rotation_are_mandatory(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            artifact = root / 'birdesk-lite-test.exe'
            artifact.write_bytes(b'acceptance-fixture-not-a-binary')
            digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
            data = json.loads(Path(__file__).with_name('windows-lite-acceptance.example.json').read_text())
            data.update(artifact_sha256=digest, authenticode_status='Valid', tester='fixture', tested_at='2026-12-03T00:00:00Z')
            for check in data['checks'].values(): check.update(result='passed', evidence='fixture only')
            evidence = root / 'evidence.json'
            evidence.write_text(json.dumps(data))
            self.assertEqual(gate.verify(artifact, evidence), digest)
            for key in ('unattended_unique_password', 'password_rotates_gui_with_live_service'):
                data['checks'][key]['result'] = 'pending'
                evidence.write_text(json.dumps(data))
                with self.assertRaisesRegex(ValueError, key):
                    gate.verify(artifact, evidence)
                data['checks'][key]['result'] = 'passed'
            data['edition'] = 'technician'
            evidence.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, 'edition differ'): gate.verify(artifact, evidence)


if __name__ == '__main__': unittest.main()
