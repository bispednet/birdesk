#!/usr/bin/env python3
"""Package public sources only. Private data is packaged separately by import_data.py.
SHA256 every member and verify ZIP CRCs.
"""

from __future__ import annotations
import argparse, hashlib, ipaddress, json, os, runpy, sqlite3, stat, tempfile, zipfile
from urllib.parse import urlparse
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text())["version"]
SKIP_DIRS = {
    ".git",
    "node_modules",
    "target",
    ".dev-state",
    ".qa",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".venv",
    "venv",
    ".dart_tool",
    ".gradle",
    ".cache",
    ".idea",
    "ephemeral",
    ".plugin_symlinks",
    "private-data",
    "dati-riservati",
    "previous-evidence",
}
SKIP_PREFIXES = {
    "private",
    "runtime",
    "dist",
    ".deployment",
    "distribution/bisped-downloads/private",
    "clients/native/flutter/build",
    "artifacts",
    "data",
    "backups",
    "upload",
}
SQL_FIXTURES = {"infra/relay-engine/db_v2.sqlite3"}
SQL_FIXTURE_HASHES = {
    "infra/relay-engine/db_v2.sqlite3": "fdf5c418a99a20d159ca35355e49ee33b94eae5db50b6b183a97d3dfa9963964"
}
# Reviewed upstream WebView loader dependencies are source-distribution inputs.
# Other compiled outputs produced on the Windows build machine stay excluded.
PUBLIC_NATIVE_DEPS = {
    "clients/native/flutter/packages/desktop_webview_window/windows/libs/x64/WebView2Loader.dll": "c4674acf95f0800793a4a6d61132adf5dfa694c218e482d86093494c4e84100a",
    "clients/native/flutter/packages/desktop_webview_window/windows/libs/x64/WebView2Loader.dll.lib": "61fefc3ed0e0f899fc6f9ad8903f45a5d1b8f568deea655975bdbca967e8f71b",
}
# These are public, synthetic TLS fixtures required by the Rust transport tests.
PUBLIC_TEST_CERTS = {
    f"{base}/tests/data/websocket-{kind}.pem": digest
    for base in ("infra/relay-engine/libs/hbb_common", "clients/native/libs/hbb_common")
    for kind, digest in (
        ("cert", "e2c710ddb4618e405ccb32392453c3bcb57e73f53ad0d1c39372bcaaacb61d38"),
        ("key", "893c77dc8297dbe03fc8bd0de304bbb539a260b5c5f17a2d8fccd3381d8e0199"),
    )
}
PUBLIC_TEST_CERTS.update(
    {
        "vendor/webrtc-dtls/examples/certificates/README.md": "c4ff92f1a475e1fc510bbd89c0c110317229e4e5f5fd0ff5b311ea7ff1cf2270",
        "vendor/webrtc-dtls/examples/certificates/client.csr": "cd1d83996c6a3fce5e7493fde22f87a55b5abdaf481c33ac1450a6d269cec375",
        "vendor/webrtc-dtls/examples/certificates/client.pem": "721d9b22ad8a0538eadd435ce7cdd8d99b8b6d44615612aad059552ef7aea678",
        "vendor/webrtc-dtls/examples/certificates/client.pem.private_key.pem": "94d4e2d34b99b278c70d2547a6be0e4d2d48e0b70261741f394da326f2dd9aaf",
        "vendor/webrtc-dtls/examples/certificates/client.pub.pem": "a2f54721dbb5009b9f11d5c5394164a3ab20434b613b8d271d50bf72649a74e5",
        "vendor/webrtc-dtls/examples/certificates/server.csr": "3f9645cd7f8ffe2d076d0a29969230e4587b4630633e9a61e42ee4dc3ca9fc84",
        "vendor/webrtc-dtls/examples/certificates/server.pem": "c2488a390bbbcc08cb9fae8f3d19dd660517927b44c4363eb235c3418e1c9b42",
        "vendor/webrtc-dtls/examples/certificates/server.pem.private_key.pem": "366bb5b065329fd39b2f7d9a92bc715ad4209f0fe0b834275a0d08f1c896dc82",
        "vendor/webrtc-dtls/examples/certificates/server.pub.pem": "b5ce2b0a773eb68983cf9fdb45f9d2a826aab287af8d964a5c1c6e239a2d34e4",
        "vendor/webrtc-dtls/src/crypto/crypto_test.rs": "0c3c7dabee217d3a25578102161a60030038bf8ffc8e461c0c157896ea8dd41e",
    }
)
REQUIRED = {
    "Cargo.toml",
    "rust-toolchain.toml",
    "build-support/embed_assets.rs",
    "infra/server/build.rs",
    "smartassist/store/build.rs",
    "clients/native/birdesk_build_policy.rs",
    "clients/native/Cargo.lock",
    "scripts/verify.py",
    "scripts/verify_build_support.py",
    "scripts/prepare_sodium.py",
    "scripts/dependencies/libsodium-msvc.json",
    "scripts/dependencies/libsodium.LICENSE",
    "scripts/dependencies/libsodium-1.0.22-msvc.zip.minisig",
    "vendor/webrtc-dtls/Cargo.toml",
    "vendor/webrtc-dtls/Cargo.lock",
    "vendor/webrtc-dtls/LICENSE-MIT",
    "vendor/webrtc-dtls/LICENSE-APACHE",
    "clients/policy/audio-contract-check/Cargo.lock",
    "Cargo.lock",
    "README.md",
    "LICENSE",
    "NOTICE",
    "infra/server/src/main.rs",
    "infra/control/src/lib.rs",
    "infra/control/src/auth.rs",
    "infra/control/src/events.rs",
    "smartassist/core/src/lib.rs",
    "smartassist/core/src/branding.rs",
    "smartassist/desktop-win/manual_workspace.h",
    "smartassist/core/src/migration.rs",
    "smartassist/core/schema/easyfatt-xml.xsd",
    "smartassist/workspace/index.html",
    "smartassist/workspace/workspace.js",
    "smartassist/workspace/shop-brand.js",
    "smartassist/portal/dist/index.html",
    "smartassist/portal/package-lock.json",
    "clients/native/Cargo.toml",
    "clients/native/src/main.rs",
    "clients/native/src/birdesk_relay.rs",
    "clients/native/flutter/lib/birdesk/relay_settings.dart",
    "clients/native/flutter/lib/birdesk/manual.dart",
    "clients/native/src/birdesk_events.rs",
    "clients/native/libs/hbb_common/src/lib.rs",
    "infra/relay-engine/Cargo.toml",
    "infra/relay-engine/src/birdesk_authz.rs",
    "infra/relay-engine/libs/hbb_common/src/lib.rs",
    "infra/relay-engine/db_v2.sqlite3",
    "clients/policy/PLATFORM_MATRIX.md",
    "branding/birdesk-wordmark.svg",
}
REQUIRED.update({
    "docs/INSTALLAZIONE.md", "docs/BUILD.md", "docs/MANUALE.md", "docs/MANUTENZIONE.md",
    "docs/LICENZE.md", "docs/COLLAUDO.md", "licenses/MIT.txt",
    "scripts/dependencies/PROVENANCE.md", "scripts/install_native.py", "scripts/import_data.py",
    "scripts/backup_native.py", "scripts/build-native-server.sh", "scripts/build-server.ps1",
    "scripts/build_native_server.py", "scripts/prepare_windows_service.py", "scripts/prepare_webview2.py",
    "scripts/dependencies/winsw.json", "scripts/dependencies/WinSW.LICENSE.txt",
    "scripts/dependencies/webview2.json", "scripts/dependencies/WebView2.LICENSE.txt",
    "smartassist/desktop-win/main.cpp",
    "infra/deploy/windows/store.iss", "infra/deploy/windows/server.iss",
    "infra/deploy/windows/setup-common.iss", "infra/deploy/windows/manage-native.ps1",
    "infra/deploy/windows/native-common.ps1", "infra/deploy/windows/open-workspace.ps1",
    "infra/deploy/windows/README.md", "infra/deploy/native/README.md",
    "distribution/bisped-downloads/README.md",
    "docs/RETAIL.md",
})
REQUIRED.update(PUBLIC_TEST_CERTS)


def excluded(relative: Path, directory=False):
    n = relative.name
    p = relative.as_posix()
    if any(part in SKIP_DIRS for part in relative.parts):
        return True
    if any(p == x or p.startswith(x + "/") for x in SKIP_PREFIXES):
        return True
    if directory:
        return False
    lower = n.casefold()
    # A relay export contains deployment-specific hosts and a public identity.
    # Keep copies out of source bundles even outside the runtime directory.
    if (lower in {"automatic-backup-epoch", "google-drive-desktop.json"}
        or lower.endswith((".sealed", ".bsa", ".birdesk.json", ".public-key.sha256.txt"))
        or (lower.startswith("birdesk-server.birdesk") and lower.endswith(".json"))
        or (lower.startswith("birdesk-server.public-key.sha256") and lower.endswith(".txt"))
        or (lower.startswith("client_secret_") and lower.endswith(".json"))
        or (lower.startswith(("smartassist-chiave-ripristino", "passphrase-archivio")) and lower.endswith(".txt"))):
        return True
    # Keep historical files in Git without bringing removed deployment/language
    # variants back into the public product source distribution.
    if "docker" in n.lower() or n in {"compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"}:
        return True
    if relative.parent.as_posix() == "clients/native/src/lang" and relative.suffix == ".rs" and relative.stem not in {"en", "it", "template"}:
        return True
    if n in {
        "SOURCE_MANIFEST.json",
        ".DS_Store",
        "credentials.json",
        "id_ed25519",
        "id_ed25519.pub",
        "secret_key.txt",
        "birdesk-release.key",
        "initial-admin.txt",
        ".publish.lock",
        "key.properties",
        "local.properties",
        ".flutter-plugins",
        ".flutter-plugins-dependencies",
        "data.bin",
    } or n.endswith(
        (
            ".pyc",
            ".pyo",
            ".log",
            ".part",
            ".pfx",
            ".p12",
            ".key",
            ".env",
            ".bsa",
            ".bak",
            ".backup",
            ".jks",
            ".keystore",
            ".zip",
            ".tar.gz",
        )
    ):
        return True
    if n.lower().endswith((".exe", ".dll", ".lib", ".pdb", ".exp", ".ilk", ".obj", ".o", ".a", ".so", ".dylib")) and p not in PUBLIC_NATIVE_DEPS:
        return True
    if n.endswith(".pem") and p not in PUBLIC_TEST_CERTS:
        return True
    if n.startswith(".env") and n not in {
        ".env.example",
        ".env.sample",
        ".env.template",
    }:
        return True
    if (
        ".sqlite" in n
        or n.endswith((".db", ".db-wal", ".db-shm", ".db-journal"))
        or ".pre-birdesk-" in n
    ) and p not in SQL_FIXTURES:
        return True
    return False


def files():
    for directory, children, names in os.walk(ROOT, followlinks=False):
        relative = Path(directory).relative_to(ROOT)
        children[:] = sorted(c for c in children if not excluded(relative / c, True))
        for c in children:
            if (Path(directory) / c).is_symlink():
                raise ValueError(
                    "Materialize directory symlink before packaging: "
                    + str(relative / c)
                )
        for n in sorted(names):
            p = Path(directory) / n
            rel = p.relative_to(ROOT)
            if excluded(rel):
                continue
            if p.is_symlink():
                target = p.resolve(strict=True)
                if not target.is_relative_to(ROOT) or excluded(
                    target.relative_to(ROOT)
                ):
                    raise ValueError("Unsafe source link")
            if p.is_file():
                yield rel, p


def build_time():
    raw = os.environ.get("SOURCE_DATE_EPOCH")
    return (
        datetime.fromtimestamp(int(raw), timezone.utc)
        if raw is not None
        else datetime.now(timezone.utc)
    )


def zinfo(name, mode=0o644):
    # ZIP metadata is deterministic; SOURCE_DATE_EPOCH also fixes manifest time.
    z = zipfile.ZipInfo(name, date_time=(2026, 12, 5, 0, 0, 0))
    z.create_system = 3
    z.external_attr = (stat.S_IFREG | mode) << 16
    z.compress_type = zipfile.ZIP_DEFLATED
    return z


def validate_member_name(name):
    if (
        not name
        or name.startswith("/")  # ZIP paths always use forward slashes, including on Windows.
        or Path(name).is_absolute()
        or ".." in Path(name).parts
        or "\\" in name
        or ":" in name
        or any(ord(c) < 32 for c in name)
    ):
        raise ValueError("Unsafe archive paths")


def inspect_source(rel, content):
    """Reject renamed runtime databases and raw private keys, not only known names."""
    name = rel.as_posix()
    if rel.parent.as_posix() == "clients/native/src/lang" and rel.suffix == ".rs" and rel.stem not in {"en", "it", "template"}:
        raise ValueError("Only English and Italian translation catalogs belong in this product")
    if "docker" in rel.name.lower() or rel.name in {"compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"}:
        raise ValueError("Container deployment files are not part of this source distribution")
    expected = PUBLIC_TEST_CERTS.get(name) or SQL_FIXTURE_HASHES.get(name) or PUBLIC_NATIVE_DEPS.get(name)
    if expected and hashlib.sha256(content).hexdigest() != expected:
        raise ValueError(
            "Public fixture changed: review and regenerate the explicit source hash: "
            + name
        )
    if (
        content.startswith(b"SQLite format 3\x00")
        and rel.as_posix() not in SQL_FIXTURES
    ):
        raise ValueError(
            "SQLite data hidden under a source filename: " + rel.as_posix()
        )
    if rel.as_posix() not in PUBLIC_TEST_CERTS and content.lstrip().startswith(
        (
            b"-----BEGIN PRIVATE KEY-----",
            b"-----BEGIN RSA PRIVATE KEY-----",
            b"-----BEGIN EC PRIVATE KEY-----",
            b"-----BEGIN OPENSSH PRIVATE KEY-----",
        )
    ):
        raise ValueError(
            "Private key hidden under a source filename: " + rel.as_posix()
        )


def verify(path):
    with zipfile.ZipFile(path) as a:
        bad = a.testzip()
        if bad:
            raise ValueError("CRC failed: " + bad)
        names = a.namelist()
        if len(set(names)) != len(names):
            raise ValueError("Duplicate archive paths")
        for n in names:
            validate_member_name(n)
        manifest = json.loads(a.read("birdesk/SOURCE_MANIFEST.json"))
        if manifest.get("private_input_files"):
            raise ValueError("Private input files must be distributed separately from source")
        if any(n != "LEGGIMI_PRIMA.txt" and not n.startswith("birdesk/") for n in names):
            raise ValueError("Unexpected content outside the public source directory")
        rows = manifest["files"]
        if len({r["path"] for r in rows}) != len(rows):
            raise ValueError("Duplicate manifest paths")
        if {r["path"] for r in rows} | {"birdesk/SOURCE_MANIFEST.json"} != set(names):
            raise ValueError("Unmanifested archive content")
        for r in rows:
            b = a.read(r["path"])
            if (
                len(b) != r["size_bytes"]
                or hashlib.sha256(b).hexdigest() != r["sha256"]
            ):
                raise ValueError("Hash mismatch: " + r["path"])
            if r["path"].startswith("birdesk/"):
                rel = Path(r["path"]).relative_to("birdesk")
                if excluded(rel):
                    raise ValueError("Excluded runtime file in archive: " + str(rel))
                inspect_source(rel, b)
        if not {"birdesk/" + p for p in REQUIRED}.issubset(names):
            raise ValueError("Missing required sources")
        if any(n.startswith("birdesk/dati-riservati/") for n in names):
            raise ValueError("Private data must be outside repository")
        return {
            "files": len(names),
            "uncompressed_bytes": sum(x.file_size for x in a.infolist()),
            "crc_verified": True,
            "manifest_verified": True,
            "private_input_files": manifest["private_input_files"],
        }


def public_client_settings(path):
    settings = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    allowed = {
        "BIRDESK_RENDEZVOUS_SERVER", "BIRDESK_RELAY_SERVER", "BIRDESK_API_URL",
        "BIRDESK_PUBLIC_KEY", "BIRDESK_VPS_MODE", "BIRDESK_TRANSPORT",
    }
    if not isinstance(settings, dict) or set(settings) - allowed or any(not isinstance(value, str) for value in settings.values()):
        raise ValueError("Build settings may contain only the public client deployment values")
    validate = runpy.run_path(str(ROOT / "clients/policy/prepare.py"))["deployment"]
    validated = validate(settings)
    for key in ("BIRDESK_RENDEZVOUS_SERVER", "BIRDESK_RELAY_SERVER", "BIRDESK_API_URL"):
        if not validated[key]:
            continue
        host = urlparse(validated[key] if key == "BIRDESK_API_URL" else "tcp://" + validated[key]).hostname
        try:
            ipaddress.ip_address(host)
        except ValueError:
            continue
        raise ValueError("Public build kits must use DNS hostnames, never operational IP addresses")
    validated["BIRDESK_VPS_MODE"] = "relay-only" if not validated["BIRDESK_API_URL"] else "full"
    return (json.dumps(validated, sort_keys=True, indent=2) + "\n").encode()


def package(output, client_settings=None):
    output = output.resolve()
    allowed_outputs = (ROOT / "runtime/packages", ROOT / "runtime/tmp")
    if output.is_relative_to(ROOT) and not any(output.is_relative_to(path) for path in allowed_outputs):
        raise ValueError("Write output outside repository or inside excluded runtime/packages or runtime/tmp")
    entries = list(files())
    deployment = public_client_settings(client_settings) if client_settings else None
    deployment_name = "build-support/windows-deployment.json"
    if deployment is not None and any(rel.as_posix() == deployment_name for rel, _ in entries):
        raise ValueError("Public build settings already exist in source; refusing an ambiguous override")
    missing = REQUIRED - {r.as_posix() for r, _ in entries}
    if missing:
        raise ValueError("Missing required files: " + ", ".join(sorted(missing)))
    with sqlite3.connect(
        (ROOT / "infra/relay-engine/db_v2.sqlite3").resolve().as_uri() + "?mode=ro",
        uri=True,
    ) as db:
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("SQLx fixture integrity failed")
        for (table,) in db.execute(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall():
            quoted = '"' + table.replace('"', '""') + '"'
            if (
                table not in {"_sqlx_migrations", "team", "grp"}
                and db.execute("SELECT COUNT(*) FROM " + quoted).fetchone()[0]
            ):
                raise ValueError("SQLx fixture contains runtime data")
    output.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(
        prefix=".birdesk-bundle-", suffix=".part", dir=output.parent
    )
    os.close(fd)
    tmp = Path(tmp)
    rows = []

    def add(a, name, b, mode=0o644):
        a.writestr(zinfo(name, mode), b)
        rows.append(
            {
                "path": name,
                "size_bytes": len(b),
                "sha256": hashlib.sha256(b).hexdigest(),
            }
        )

    try:
        with zipfile.ZipFile(
            tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=7, allowZip64=True
        ) as a:
            for rel, p in entries:
                content = p.read_bytes()
                inspect_source(rel, content)
                add(
                    a,
                    "birdesk/" + rel.as_posix(),
                    content,
                    0o755
                    if p.stat().st_mode & 0o111
                    or (p.suffix in {".py", ".sh"} and content.startswith(b"#!"))
                    else 0o644,
                )
            if deployment is not None:
                add(a, "birdesk/" + deployment_name, deployment)
            add(
                a,
                "LEGGIMI_PRIMA.txt",
                (
                    f"Birdesk + SmartAssist — sorgenti {VERSION}\n\n"
                    "Aprire birdesk/README.md e birdesk/docs/INSTALLAZIONE.md.\n"
                    "Il progetto genera gli installer del gestionale e del server, oltre ai client Lite e Technician.\n"
                    "distribution/bisped-downloads contiene il modulo PHP per Assistenza su bisped.net.\n"
                    "Per la compilazione Windows: leggere birdesk/docs/BUILD.md e birdesk/docs/WINDOWS-BUILD-KIT.txt.\n"
                    "Questo archivio non contiene database operativi o dati clienti/interventi.\n"
                    "Questo archivio contiene sorgenti, non eseguibili Windows già compilati o firmati.\n"
                    "Le verifiche effettivamente eseguite sono descritte in docs/COLLAUDO.md.\n"
                ).encode(),
            )
            manifest = {
                "schema": 2,
                "product": "birdesk — bisped remote desktop + SmartAssist",
                "version": VERSION,
                "generated_at": build_time().isoformat(),
                "source_file_count": len(entries) + (deployment is not None),
                "private_input_files": [],
                "files": rows,
                "excluded": "Git internals, dependency/build caches, operational databases, secrets and signing keys. Public synthetic transport-test certificates are intentionally retained. Private customer data is never included; use import_data.py for the separate private archive.",
                "manifest_self_hash": "Archive SHA256 covers this manifest; no recursive self-hash.",
            }
            a.writestr(
                zinfo("birdesk/SOURCE_MANIFEST.json"),
                json.dumps(manifest, ensure_ascii=False, indent=2).encode() + b"\n",
            )
        result = verify(tmp)
        os.replace(tmp, output)
        return {
            "archive": str(output),
            "size_bytes": output.stat().st_size,
            "sha256": hashlib.sha256(output.read_bytes()).hexdigest(),
            **result,
        }
    finally:
        tmp.unlink(missing_ok=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--output",
        type=Path,
        default=ROOT.parent / f"birdesk_smartassist_source_v{VERSION}.zip",
    )
    p.add_argument("--verify", type=Path)
    p.add_argument("--client-settings", type=Path, help="Include validated public DNS/key settings for the Windows build kit; never secrets")
    args = p.parse_args()
    print(
        json.dumps(
            verify(args.verify)
            if args.verify
            else package(args.output, args.client_settings),
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
