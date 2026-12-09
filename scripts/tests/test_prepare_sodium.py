"""Exercise dependency pin enforcement and safe, offline MSVC preparation."""

import copy
from io import BytesIO
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile

SCRIPT = Path(__file__).resolve().parents[1] / "prepare_sodium.py"
MODULE_SPEC = importlib.util.spec_from_file_location("prepare_sodium", SCRIPT)
sodium = importlib.util.module_from_spec(MODULE_SPEC)
MODULE_SPEC.loader.exec_module(sodium)


def fixture(
    directory, *, crt=b' /DEFAULTLIB:"LIBCMT" ', extra=(), wrong_inner_hash=False
):
    spec = copy.deepcopy(sodium.load_spec())
    library = b"!<arch>\n" + b"synthetic COFF fixture; not a usable binary" + crt
    header = b'#define SODIUM_VERSION_STRING "1.0.22"\n'
    output = BytesIO()
    with zipfile.ZipFile(output, "w") as archive:
        for role, data in (("library", library), ("version_header", header)):
            spec[role]["size_bytes"] = len(data)
            spec[role]["sha256"] = sodium.sha256(data)
            archive.writestr(spec[role]["path"], data)
        for name, data in extra:
            archive.writestr(name, data)
    if wrong_inner_hash:
        spec["library"]["sha256"] = "0" * 64
    data = output.getvalue()
    spec["size_bytes"] = len(data)
    spec["sha256"] = sodium.sha256(data)
    path = Path(directory) / "fixture.zip"
    path.write_bytes(data)
    return path, spec, library


class SodiumPreparation(unittest.TestCase):
    def test_offline_preparation_extracts_only_pinned_files_and_repairs_cached_output(
        self,
    ):
        with tempfile.TemporaryDirectory() as temporary:
            archive, spec, library = fixture(
                temporary,
                extra=[("libsodium/x64/Release/v143/dynamic/libsodium.dll", b"unused")],
            )
            cache = Path(temporary) / "cache"
            with patch.object(sodium, "urlopen", side_effect=AssertionError("offline")):
                result = sodium.prepare(cache, archive, spec)
                lib = Path(result["lib_dir"]) / "libsodium.lib"
                self.assertEqual(lib.read_bytes(), library)
                self.assertEqual(list(cache.rglob("*.dll")), [])
                self.assertEqual(len([p for p in cache.rglob("*") if p.is_file()]), 2)
                lib.write_bytes(b"corrupt existing build cache")
                repeated = sodium.prepare(cache, archive, spec)
                self.assertEqual(repeated["lib_dir"], result["lib_dir"])
                self.assertEqual(lib.read_bytes(), library)

    def test_corrupt_archive_fails_before_extraction(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive, spec, _ = fixture(temporary)
            data = bytearray(archive.read_bytes())
            data[-1] ^= 1
            archive.write_bytes(data)
            cache = Path(temporary) / "cache"
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                sodium.prepare(cache, archive, spec)
            self.assertEqual(list(cache.rglob("*.lib")), [])

    def test_outer_digest_does_not_replace_member_verification(self):
        with tempfile.TemporaryDirectory() as temporary:
            archive, spec, _ = fixture(temporary, wrong_inner_hash=True)
            with self.assertRaisesRegex(ValueError, "library SHA-256 mismatch"):
                sodium.validate_archive(archive, spec)

    def test_dynamic_or_debug_crt_is_rejected(self):
        for crt in [b' /DEFAULTLIB:"MSVCRT" ', b' /DEFAULTLIB:"LIBCMTD" ']:
            with self.subTest(crt=crt), tempfile.TemporaryDirectory() as temporary:
                archive, spec, _ = fixture(temporary, crt=crt)
                with self.assertRaisesRegex(ValueError, "release static /MT"):
                    sodium.validate_archive(archive, spec)

    def test_unsafe_or_duplicate_members_are_rejected(self):
        library_name = sodium.load_spec()["library"]["path"]
        for name in [
            "../escape.lib",
            "/escape.lib",
            "C:/escape.lib",
            "..\\escape.lib",
            library_name,
        ]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as temporary:
                import warnings

                with warnings.catch_warnings():
                    warnings.simplefilter("ignore", UserWarning)
                    archive, spec, _ = fixture(temporary, extra=[(name, b"untrusted")])
                with self.assertRaisesRegex(ValueError, "Unsafe or duplicated"):
                    sodium.validate_archive(archive, spec)

    def test_corrupt_download_cache_never_falls_back_to_network_or_bundled_library(
        self,
    ):
        with tempfile.TemporaryDirectory() as temporary:
            archive, spec, _ = fixture(temporary)
            cache = Path(temporary) / "cache"
            cache.mkdir()
            cached = (
                cache / f"libsodium-{spec['version']}-msvc-{spec['sha256'][:16]}.zip"
            )
            cached.write_bytes(b"x" * spec["size_bytes"])
            with patch.object(
                sodium, "urlopen", side_effect=AssertionError("must not retry")
            ):
                with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                    sodium.prepare(cache, None, spec)
            self.assertEqual(list(cache.rglob("*.lib")), [])

    def test_download_checks_origin_and_pin_before_persisting(self):
        class Response(BytesIO):
            def __init__(self, data, url):
                super().__init__(data)
                self.url = url

            def geturl(self):
                return self.url

        with tempfile.TemporaryDirectory() as temporary:
            archive, spec, _ = fixture(temporary)
            for content, url, message in [
                (archive.read_bytes(), "http://download.libsodium.org/file", "origin"),
                (archive.read_bytes(), "https://unrelated.invalid/file", "origin"),
                (b"x" * spec["size_bytes"], spec["url"], "reviewed pin"),
            ]:
                with self.subTest(url=url, message=message):
                    cache = Path(temporary) / "cache"
                    cache.mkdir(exist_ok=True)
                    with patch.object(
                        sodium, "urlopen", return_value=Response(content, url)
                    ):
                        with self.assertRaisesRegex(ValueError, message):
                            sodium.fetch_archive(cache, spec)
                    self.assertEqual(list(cache.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
