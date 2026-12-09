import importlib.util
from pathlib import Path
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location(
    "publisher", Path(__file__).resolve().parents[1] / "release.py"
)
publisher = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(publisher)


class ReleasePublication(unittest.TestCase):
    def test_concurrent_publication_is_refused_and_lock_is_released(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with publisher.catalogue_lock(root):
                self.assertTrue((root / ".publish.lock").exists())
                with self.assertRaisesRegex(ValueError, "locked by another publisher"):
                    with publisher.catalogue_lock(root):
                        self.fail("second publisher entered transaction")
            self.assertFalse((root / ".publish.lock").exists())
            with publisher.catalogue_lock(root):
                pass

    def test_failed_publication_does_not_leave_a_lock(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with self.assertRaisesRegex(RuntimeError, "fixture failure"):
                with publisher.catalogue_lock(root):
                    raise RuntimeError("fixture failure")
            self.assertFalse((root / ".publish.lock").exists())

    def test_streaming_artifact_hash_matches_reference(self):
        with tempfile.TemporaryDirectory() as directory:
            artifact = Path(directory) / "fixture.exe"
            data = b"acceptance fixture\x00" * 1024
            artifact.write_bytes(data)
            self.assertEqual(
                publisher.sha256_file(artifact),
                publisher.hashlib.sha256(data).hexdigest(),
            )


if __name__ == "__main__":
    unittest.main()
