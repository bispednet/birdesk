"""Native bundle boundaries, linkage checks and distribution security floors."""

import hashlib
import importlib.util
import json
from pathlib import Path
import struct
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("native_builder", Path(__file__).resolve().parents[1] / "build_native_server.py")
builder = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(builder)


def executable(path, machine=62):
    raw = bytearray(64)
    raw[:6] = b"\x7fELF\x02\x01"
    struct.pack_into("<HH", raw, 16, 3, machine)
    path.write_bytes(raw)
    return path


class NativeBuild(unittest.TestCase):
    def test_security_floors_are_distribution_specific(self):
        cases = [
            ({"id": "debian", "version_id": "12"}, "1.0.18-1+deb12u1"),
            ({"id": "debian", "version_id": "13"}, "1.0.18-1+deb13u1"),
            ({"id": "ubuntu", "version_id": "24.04"}, "1.0.18-1ubuntu0.24.04.1"),
            ({"id": "ubuntu", "version_id": "22.04"}, "1.0.18-1ubuntu0.22.04.1"),
            ({"id": "ubuntu", "version_id": "26.04"}, "1.0.18-2"),
        ]
        for distro, fixed in cases:
            with self.subTest(distro=distro):
                self.assertEqual(builder.patched_sodium(distro, fixed, "1.0.18"), fixed)
                with self.assertRaises(builder.BuildError):
                    builder.patched_sodium(distro, "1.0.18-1", "1.0.18")
        with self.assertRaises(builder.BuildError):
            builder.patched_sodium({"id": "debian", "version_id": "13"}, "1.0.18-1+deb12u1", "1.0.18")
        self.assertEqual(builder.patched_sodium({"id": "ubuntu", "version_id": "26.04"}, "1.0.22-1", "1.0.22"), "upstream >= 1.0.21")

    def test_unknown_distribution_and_unreviewed_old_release_fail(self):
        for distro, version in [("arch", "rolling"), ("debian", "99")]:
            with self.assertRaises(builder.BuildError):
                builder.patched_sodium({"id": distro, "version_id": version}, "1.0.18-20", "1.0.18")

    def test_elf_architecture_must_match_native_target(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = executable(Path(temporary) / "server")
            builder.validate_elf(path, "x86_64")
            with self.assertRaises(builder.BuildError):
                builder.validate_elf(path, "aarch64")
            executable(path, 183)
            builder.validate_elf(path, "aarch64")
            path.write_bytes(b"not an executable")
            with self.assertRaises(builder.BuildError):
                builder.validate_elf(path, "x86_64")

    def test_unresolved_or_relative_runtime_dependencies_fail(self):
        expected = [("libc.so.6", Path("/lib/libc.so.6")), ("ld-linux.so", Path("/lib/ld-linux.so"))]
        self.assertEqual(builder.parse_ldd("linux-vdso.so.1 (0x123)\nlibc.so.6 => /lib/libc.so.6 (0x123)\n/lib/ld-linux.so (0x456)"), expected)
        for output in ("libsodium.so.23 => not found", "libc.so.6 => ./unsafe.so", "statically linked", ""):
            with self.assertRaises(builder.BuildError):
                builder.parse_ldd(output)

    def test_linked_sodium_must_match_preflight_bytes(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            binary = executable(root / "birdesk-server")
            sodium = root / "libsodium.so.23"
            sodium.write_bytes(b"package-owned sodium fixture")
            verified = {"path": str(sodium), "sha256": builder.sha256_file(sodium)}
            def command(args, **kwargs):
                return f"libsodium.so.23 => {sodium} (0x123)" if args[0] == "ldd" else ""
            with patch.object(builder, "command", side_effect=command), patch.object(builder, "package_owner", return_value={"package": "libsodium23", "version": "patched"}):
                details = builder.inspect_binary(binary, "x86_64", verified)
                self.assertEqual(details["linked_libraries"][0]["sha256"], verified["sha256"])
                sodium.write_bytes(b"replaced library")
                with self.assertRaisesRegex(builder.BuildError, "verified patched"):
                    builder.inspect_binary(binary, "x86_64", verified)

    def test_preflight_is_read_only_and_reports_missing_tools_together(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            for name in ("Cargo.lock", "rust-toolchain.toml", "smartassist/portal/package-lock.json", builder.FIXTURE):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"fixture")
            before = set(root.rglob("*"))
            with patch.object(builder.shutil, "which", return_value=None), patch.object(builder.os, "geteuid", return_value=0), patch.object(builder, "FIXTURE_SHA256", hashlib.sha256(b"fixture").hexdigest()):
                report = builder.preflight(root)
            self.assertFalse(report["ok"])
            self.assertTrue(any("not root" in error for error in report["errors"]))
            self.assertTrue(any("rustup" in error and "clang" in error for error in report["errors"]))
            self.assertEqual(set(root.rglob("*")), before)

    def test_service_sources_reject_real_config_and_symlinks(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "scripts").mkdir()
            for helper in ("install_native.py", "configure.py", "import_data.py", "backup_native.py"):
                (root / "scripts" / helper).write_text("# service helper")
            native = root / "infra/deploy/native"
            native.mkdir(parents=True)
            (native / "birdesk.service").write_text("[Service]")
            self.assertEqual(len(builder.collect_service_sources(root)), 5)
            (native / "production.env").write_text("private")
            with self.assertRaisesRegex(builder.BuildError, "Unexpected"):
                builder.collect_service_sources(root)
            (native / "production.env").unlink()
            (native / "linked.service").symlink_to(native / "birdesk.service")
            with self.assertRaisesRegex(builder.BuildError, "symlinks"):
                builder.collect_service_sources(root)

    def test_manifest_has_exact_inventory_no_recursion_and_never_overwrites(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            (root / "scripts").mkdir()
            for helper in ("install_native.py", "configure.py", "import_data.py", "backup_native.py"):
                (root / "scripts" / helper).write_text("# service helper")
            native = root / "infra/deploy/native"
            native.mkdir(parents=True)
            (native / "birdesk.service").write_text("[Service]")
            for name in ("LICENSE", "NOTICE"):
                (root / name).write_text(name)
            (root / "licenses").mkdir()
            (root / "licenses/MIT.txt").write_text("MIT fixture")
            (root / "package.json").write_text('{"version":"test"}')
            binary = executable(root / "birdesk-server")
            details = {"birdesk-server": {"path": "bin/birdesk-server", "sha256": builder.sha256_file(binary), "linked_libraries": []}}
            report = {key: "test" for key in ("target_triple", "rust_toolchain", "rustc", "cargo", "node", "npm")}
            report.update(os={"id": "debian", "version_id": "13"}, architecture="x86_64", sodium={})
            output = root / "dist/server/bundle"
            builder.publish_bundle(root, {"birdesk-server": binary}, details, report, output, {})
            manifest = json.loads((output / "runtime-manifest.json").read_text())
            actual = {p.relative_to(output).as_posix() for p in output.rglob("*") if p.is_file()}
            self.assertEqual(actual, set(manifest["files"]) | {"runtime-manifest.json"})
            self.assertEqual(manifest["type"], "birdesk-native-runtime")
            self.assertNotIn("runtime-manifest.json", manifest["files"])
            original = (output / "runtime-manifest.json").read_bytes()
            with self.assertRaisesRegex(builder.BuildError, "already exists"):
                builder.publish_bundle(root, {"birdesk-server": binary}, details, report, output, {})
            self.assertEqual((output / "runtime-manifest.json").read_bytes(), original)


if __name__ == "__main__":
    unittest.main()
