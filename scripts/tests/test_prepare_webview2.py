"""Pin, archive validation, license, and traversal checks for prepare_webview2.py."""

import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import tempfile
import unittest
import zipfile

LOCATION = Path(__file__).resolve().parents[1] / "prepare_webview2.py"
SPEC = importlib.util.spec_from_file_location("prepare_webview2", LOCATION)
prepare_webview2 = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(prepare_webview2)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class WebView2PreparationTests(unittest.TestCase):
    def _build_fixture(self, root: Path, *, symlink_lib: bool = False):
        lic_data = b"Synthetic WebView2 License\n"
        hdr_data = b"// synthetic WebView2.h\n"
        lib_data = b"!<arch>\nsynthetic WebView2LoaderStatic.lib\n"

        lic_file = root / "WebView2.LICENSE.txt"
        lic_file.write_bytes(lic_data)

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("LICENSE.txt", lic_data)
            zf.writestr("build/native/include/WebView2.h", hdr_data)
            info = zipfile.ZipInfo("build/native/x64/WebView2LoaderStatic.lib")
            if symlink_lib:
                info.external_attr = (stat.S_IFLNK | 0o777) << 16
            else:
                info.external_attr = (stat.S_IFREG | 0o644) << 16
            zf.writestr(info, lib_data)
        nupkg_bytes = buf.getvalue()
        nupkg_path = root / "webview2.nupkg"
        nupkg_path.write_bytes(nupkg_bytes)

        spec = {
            "schema": 1,
            "name": "Microsoft.Web.WebView2",
            "version": "1.0.4370.26",
            "target": "x86_64-pc-windows-msvc",
            "crt": "MT_StaticRelease",
            "url": "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4370.26/microsoft.web.webview2.1.0.4370.26.nupkg",
            "size_bytes": len(nupkg_bytes),
            "sha256": sha(nupkg_bytes),
            "header": {
                "path": "build/native/include/WebView2.h",
                "size_bytes": len(hdr_data),
                "sha256": sha(hdr_data),
            },
            "library": {
                "path": "build/native/x64/WebView2LoaderStatic.lib",
                "size_bytes": len(lib_data),
                "sha256": sha(lib_data),
            },
            "license": {
                "path": "WebView2.LICENSE.txt",
                "archive_path": "LICENSE.txt",
                "sha256": sha(lic_data),
            },
        }
        spec_path = root / "webview2.json"
        spec_path.write_text(json.dumps(spec), encoding="utf-8")
        return nupkg_path, spec_path, spec

    def test_extracts_verified_header_and_static_library(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            nupkg_path, spec_path, spec = self._build_fixture(root)
            rec = prepare_webview2.prepare(root / "cache", supplied=nupkg_path, spec_path=spec_path)
            self.assertEqual(rec["version"], "1.0.4370.26")
            self.assertEqual(rec["library_sha256"], spec["library"]["sha256"])
            self.assertTrue((Path(rec["include_dir"]) / "WebView2.h").is_file())
            self.assertTrue((Path(rec["lib_dir"]) / "WebView2LoaderStatic.lib").is_file())

    def test_rejects_hash_mismatch_and_license_tampering(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            nupkg_path, spec_path, _ = self._build_fixture(root)
            bad = root / "bad.nupkg"
            bad.write_bytes(nupkg_path.read_bytes() + b"\x00")
            with self.assertRaises(ValueError):
                prepare_webview2.prepare(root / "cache1", supplied=bad, spec_path=spec_path)

            (root / "WebView2.LICENSE.txt").write_text("tampered", encoding="utf-8")
            with self.assertRaises(ValueError):
                prepare_webview2.prepare(root / "cache2", supplied=nupkg_path, spec_path=spec_path)

    def test_rejects_symlink_member(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            nupkg_path, spec_path, _ = self._build_fixture(root, symlink_lib=True)
            with self.assertRaises(ValueError):
                prepare_webview2.prepare(root / "cache", supplied=nupkg_path, spec_path=spec_path)


if __name__ == "__main__":
    unittest.main()
