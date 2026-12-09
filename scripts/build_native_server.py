#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Build a verified native Linux server bundle on its Debian/Ubuntu target host.

Run --check first as the unprivileged build user. This tool never installs OS
packages/toolchains, starts services, reads operational databases or deploys.
Cargo/npm may fetch their locked dependencies; --offline requires cached inputs.
"""

from __future__ import annotations

import argparse
from contextlib import contextmanager
import ctypes
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shlex
import shutil
import struct
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
RUST = "1.100.1"
ARCHITECTURES = {
    "x86_64": ("x86_64-unknown-linux-gnu", "amd64", 62),
    "aarch64": ("aarch64-unknown-linux-gnu", "arm64", 183),
}
BINARIES = {
    "birdesk-server": "birdesk-server",
    "smartassist-store": "smartassist-store",
    "smartassist-tool": "smartassist-core",
}
# Distribution backports of CVE-2025-69277, not upstream version guesses.
# https://lists.debian.org/debian-security-announce/2026/msg00002.html
# https://ubuntu.com/security/notices/USN-7949-1
# Ubuntu 26.04 imports Debian's 1.0.18-2 fix, recorded in its package changelog.
# https://ubuntu.com/security/CVE-2025-69277
SODIUM_MINIMUMS = {
    ("debian", "12"): "1.0.18-1+deb12u1",
    ("debian", "13"): "1.0.18-1+deb13u1",
    ("ubuntu", "22.04"): "1.0.18-1ubuntu0.22.04.1",
    ("ubuntu", "24.04"): "1.0.18-1ubuntu0.24.04.1",
    ("ubuntu", "25.04"): "1.0.18-1ubuntu0.25.04.1",
    ("ubuntu", "25.10"): "1.0.18-1ubuntu0.25.10.1",
    ("ubuntu", "26.04"): "1.0.18-2",
}
FIXTURE = "infra/relay-engine/db_v2.sqlite3"
FIXTURE_SHA256 = "fdf5c418a99a20d159ca35355e49ee33b94eae5db50b6b183a97d3dfa9963964"
CONFLICTING_ENV = (
    "SODIUM_LIB_DIR", "SODIUM_SHARED", "SODIUM_STATIC", "LIBSODIUM_STATIC",
    "PKG_CONFIG_ALL_STATIC", "PKG_CONFIG_PATH", "PKG_CONFIG_LIBDIR",
    "PKG_CONFIG_SYSROOT_DIR", "LD_PRELOAD", "LD_LIBRARY_PATH",
    "RUSTFLAGS", "CARGO_ENCODED_RUSTFLAGS", "CARGO_BUILD_RUSTFLAGS",
    "CARGO_BUILD_TARGET", "RUSTC_WRAPPER", "RUSTC_WORKSPACE_WRAPPER",
)


class BuildError(RuntimeError):
    pass


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for data in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(data)
    return digest.hexdigest()


def command(args, *, env=None, capture=True, timeout=60, cwd=ROOT) -> str:
    try:
        result = subprocess.run(
            [str(value) for value in args], cwd=cwd, env=env,
            stdout=subprocess.PIPE if capture else None,
            stderr=subprocess.STDOUT if capture else None,
            text=True, timeout=timeout, check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BuildError(f"Cannot run {args[0]}: {error}") from error
    if result.returncode:
        detail = (result.stdout or "").strip()[-4000:]
        raise BuildError(f"Command failed ({result.returncode}): {shlex.join(map(str, args))}\n{detail}")
    return (result.stdout or "").strip()


def os_release(path=Path("/etc/os-release")) -> dict:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        words = shlex.split(value, comments=False)
        values[key] = " ".join(words)
    if not values.get("ID") or not values.get("VERSION_ID"):
        raise BuildError("/etc/os-release must identify ID and VERSION_ID")
    return {"id": values["ID"], "version_id": values["VERSION_ID"]}


def dpkg_at_least(version: str, minimum: str) -> bool:
    result = subprocess.run(
        ["dpkg", "--compare-versions", version, "ge", minimum],
        stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True,
    )
    if result.returncode not in (0, 1):
        raise BuildError("Invalid Debian package version")
    return result.returncode == 0


def patched_sodium(distro: dict, package_version: str, upstream: str) -> str:
    if distro["id"] not in {"debian", "ubuntu"}:
        raise BuildError("Only Debian and Ubuntu package provenance is supported")
    if re.fullmatch(r"\d+\.\d+\.\d+", upstream) and dpkg_at_least(upstream, "1.0.21"):
        return "upstream >= 1.0.21"
    minimum = SODIUM_MINIMUMS.get((distro["id"], distro["version_id"]))
    if minimum and dpkg_at_least(package_version, minimum):
        return minimum
    raise BuildError(
        f"libsodium {package_version} ({upstream}) has no verified security floor for "
        f"{distro['id']} {distro['version_id']}; install the distribution security update"
    )


def package_record(name: str) -> dict:
    raw = command(["dpkg-query", "-W", "-f=${binary:Package}\t${Version}\t${Architecture}\t${db:Status-Abbrev}", name])
    columns = raw.split("\t")
    if len(columns) != 4 or not columns[3].startswith("ii"):
        raise BuildError(f"Required package is not installed: {name}")
    return {"package": columns[0], "version": columns[1], "architecture": columns[2]}


def package_owner(path: Path) -> dict:
    candidates = [path, path.resolve()]
    # dpkg metadata can retain pre-/usr-merge names for the same regular file.
    for candidate in list(candidates):
        text = str(candidate)
        if text.startswith(("/usr/lib/", "/usr/lib64/")):
            candidates.append(Path(text[4:]))
        elif text.startswith(("/lib/", "/lib64/")):
            candidates.append(Path("/usr" + text))
    for candidate in dict.fromkeys(candidates):
        try:
            raw = command(["dpkg-query", "-S", candidate])
        except BuildError:
            continue
        owners = {line.rsplit(": ", 1)[0] for line in raw.splitlines() if ": " in line}
        if len(owners) == 1:
            return package_record(owners.pop())
    raise BuildError(f"Linked file is not owned by one installed system package: {path}")


def verify_sodium(distro: dict, dpkg_arch: str) -> dict:
    dev = package_record(f"libsodium-dev:{dpkg_arch}")
    pc_directory = Path(command(["pkg-config", "--variable=pcfiledir", "libsodium"]))
    pc = pc_directory / "libsodium.pc"
    if package_owner(pc)["package"] != dev["package"]:
        raise BuildError("pkg-config libsodium.pc does not belong to system libsodium-dev")
    lib_directory = Path(command(["pkg-config", "--variable=libdir", "libsodium"]))
    library = (lib_directory / "libsodium.so").resolve(strict=True)
    runtime = package_owner(library)
    if runtime["architecture"] != dpkg_arch or runtime["version"] != dev["version"]:
        raise BuildError("libsodium development/runtime package version or architecture mismatch")
    if not runtime["package"].split(":")[0].startswith("libsodium"):
        raise BuildError("Unexpected system package owns libsodium.so")
    for package in (dev["package"], runtime["package"]):
        if command(["dpkg", "--verify", package]):
            raise BuildError(f"Installed package files differ from package metadata: {package}")
    upstream = command(["pkg-config", "--modversion", "libsodium"])
    loaded = ctypes.CDLL(str(library))
    loaded.sodium_version_string.argtypes = []
    loaded.sodium_version_string.restype = ctypes.c_char_p
    actual = loaded.sodium_version_string().decode("ascii")
    if actual != upstream:
        raise BuildError("Loaded libsodium version differs from pkg-config metadata")
    minimum = patched_sodium(distro, runtime["version"], actual)
    return {
        **runtime, "development_package": dev["package"], "upstream_version": actual,
        "security_floor": minimum, "path": str(library), "sha256": sha256_file(library),
        "pkg_config_file": str(pc.resolve()),
    }


def build_environment(root=ROOT) -> dict:
    env = {k: v for k, v in os.environ.items() if not k.startswith("BIRDESK_")}
    env.update({
        "LC_ALL": "C", "LANG": "C", "RUSTUP_TOOLCHAIN": RUST,
        "RUSTUP_AUTO_INSTALL": "0", "CARGO_TARGET_DIR": str(root / "target/native-server"),
        "SODIUM_USE_PKG_CONFIG": "1", "LIBSODIUM_DYNAMIC": "1", "SQLX_OFFLINE": "false",
        "DATABASE_URL": "sqlite://" + str(root / FIXTURE),
    })
    return env


def preflight(root=ROOT) -> dict:
    report = {"ok": False, "errors": [], "rust_toolchain": RUST}
    errors = report["errors"]
    if sys.version_info < (3, 11):
        errors.append("Python 3.11 or newer is required by the bundled import/backup helpers")
    if platform.system() != "Linux":
        errors.append("Run this builder on its Linux target host")
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        errors.append("Build as an unprivileged user, not root; install prerequisites separately")
    arch = platform.machine()
    report["architecture"] = arch
    if arch not in ARCHITECTURES:
        errors.append("Supported native architectures: x86_64 and aarch64")
    try:
        report["os"] = os_release()
        if report["os"]["id"] not in {"debian", "ubuntu"}:
            errors.append("This builder verifies packages on Debian/Ubuntu only")
    except (BuildError, OSError, ValueError) as error:
        errors.append(str(error))
    for name in CONFLICTING_ENV:
        if os.environ.get(name):
            errors.append(f"Unset conflicting build override {name}; system linkage must be verifiable")
    tools = ("git", "node", "npm", "rustup", "pkg-config", "cc", "c++", "make", "cmake", "clang", "readelf", "ldd", "dpkg", "dpkg-query")
    missing = [tool for tool in tools if shutil.which(tool) is None]
    if missing:
        errors.append("Missing commands: " + ", ".join(missing))
    if "node" not in missing:
        try:
            report["node"] = command(["node", "--version"])
            if not re.fullmatch(r"v24\.\d+\.\d+", report["node"]):
                errors.append("Use the Node 24 release line for this source distribution")
            report["npm"] = command(["npm", "--version"])
        except BuildError as error:
            errors.append(str(error))
    if "rustup" not in missing:
        try:
            env = build_environment(root)
            installed = command(["rustup", "toolchain", "list"], env=env)
            if not any(line.startswith(RUST + "-") or line.split()[0] == RUST for line in installed.splitlines() if line.strip()):
                raise BuildError(f"Install Rust explicitly: rustup toolchain install {RUST} --profile minimal")
            version = command(["rustup", "run", RUST, "rustc", "-vV"], env=env)
            report["rustc"] = version.splitlines()[0]
            if not re.search(rf"(?m)^release: {re.escape(RUST)}$", version):
                raise BuildError("Rust compiler version does not match the pinned toolchain")
            if arch in ARCHITECTURES:
                target = ARCHITECTURES[arch][0]
                report["target_triple"] = target
                if f"host: {target}" not in version.splitlines():
                    raise BuildError("Cross compilation is not supported; build natively for the selected GNU host")
            report["cargo"] = command(["rustup", "run", RUST, "cargo", "--version"], env=env)
        except BuildError as error:
            errors.append(str(error))
    if "pkg-config" not in missing:
        try:
            report["openssl"] = command(["pkg-config", "--modversion", "openssl"])
        except BuildError:
            errors.append("Install libssl-dev; pkg-config cannot locate OpenSSL")
    if arch in ARCHITECTURES and "os" in report and not any(tool in missing for tool in ("dpkg", "dpkg-query", "pkg-config")):
        try:
            report["sodium"] = verify_sodium(report["os"], ARCHITECTURES[arch][1])
        except (BuildError, OSError, ValueError) as error:
            errors.append("System libsodium check failed: " + str(error))
    required = ("Cargo.lock", "rust-toolchain.toml", "smartassist/portal/package-lock.json", FIXTURE)
    for name in required:
        if not (root / name).is_file() or (root / name).is_symlink():
            errors.append("Missing regular source file: " + name)
    if (root / FIXTURE).is_file() and sha256_file(root / FIXTURE) != FIXTURE_SHA256:
        errors.append("SQLx build fixture differs from the reviewed empty schema; restore the source fixture")
    report["prerequisite_hint"] = (
        "Install with the system administrator: build-essential git pkg-config libssl-dev "
        "libsodium-dev clang cmake binutils; install Node 24 and Rust 1.100.1 as the build user."
    )
    report["ok"] = not errors
    return report


def validate_elf(path: Path, architecture: str) -> None:
    with path.open("rb") as stream:
        header = stream.read(64)
    if len(header) < 64 or header[:6] != b"\x7fELF\x02\x01":
        raise BuildError(f"Expected a native ELF64 little-endian executable: {path.name}")
    kind, machine = struct.unpack_from("<HH", header, 16)
    if kind not in (2, 3) or machine != ARCHITECTURES[architecture][2]:
        raise BuildError(f"Executable architecture mismatch: {path.name}")


def parse_ldd(output: str) -> list[tuple[str, Path]]:
    found = []
    for line in output.splitlines():
        line = line.strip()
        if not line or line.startswith("linux-vdso"):
            continue
        if "not found" in line:
            raise BuildError("Unresolved runtime library: " + line)
        if "=>" in line:
            name, value = line.split("=>", 1)
            path = value.strip().split(" (", 1)[0]
            name = name.strip()
        else:
            path = line.split(" (", 1)[0]
            name = Path(path).name
        if not Path(path).is_absolute():
            raise BuildError("Unexpected ldd output: " + line)
        found.append((name, Path(path)))
    if not found:
        raise BuildError("No verified dynamic runtime dependencies found")
    return found


def inspect_binary(path: Path, architecture: str, sodium: dict, *, env=None) -> dict:
    validate_elf(path, architecture)
    dynamic = command(["readelf", "-d", path], env=env)
    if "(RPATH)" in dynamic or "(RUNPATH)" in dynamic:
        raise BuildError("Unreviewed embedded library search path in " + path.name)
    dependencies = []
    for name, linked in parse_ldd(command(["ldd", path], env=env)):
        real = linked.resolve(strict=True)
        owner = package_owner(real)
        dependencies.append({
            "soname": name, "path": str(real), "sha256": sha256_file(real),
            "package": owner["package"], "package_version": owner["version"],
        })
    if path.name in {"birdesk-server", "smartassist-store"}:
        matches = [dep for dep in dependencies if dep["soname"].startswith("libsodium.so")]
        if len(matches) != 1 or matches[0]["path"] != sodium["path"] or matches[0]["sha256"] != sodium["sha256"]:
            raise BuildError("Binary does not dynamically link the verified patched system libsodium: " + path.name)
    with tempfile.TemporaryDirectory(prefix="birdesk-native-help-") as temporary:
        command([path, "--help"], env=env, cwd=temporary, timeout=20)
    return {"path": "bin/" + path.name, "sha256": sha256_file(path), "linked_libraries": dependencies}


def copy_regular(source: Path, destination: Path, executable=False) -> None:
    if source.is_symlink() or not source.is_file():
        raise BuildError("Bundle inputs must be regular files: " + str(source))
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, destination)
    destination.chmod(0o755 if executable else 0o644)


def collect_service_sources(root=ROOT) -> list[tuple[Path, str]]:
    helpers = [root / "scripts" / name for name in ("install_native.py", "configure.py", "import_data.py", "backup_native.py")]
    templates = root / "infra/deploy/native"
    if any(not helper.is_file() or helper.is_symlink() for helper in helpers) or not templates.is_dir() or templates.is_symlink():
        raise BuildError("Native installer/import/backup helpers or templates are missing from the source distribution")
    sources = [(helper, "service-tools/" + helper.name) for helper in helpers]
    for path in sorted(templates.rglob("*")):
        if path.is_symlink():
            raise BuildError("Service template symlinks are not allowed")
        if path.is_dir():
            continue
        relative = path.relative_to(templates)
        # Include source templates/docs, never local environment or runtime state.
        if (
            not path.is_file() or any(part.startswith(".") for part in relative.parts)
            or not (path.suffix in {".service", ".md", ".conf", ".example"} or path.name.endswith(".caddy.in") or path.name.startswith("Caddyfile"))
        ):
            raise BuildError("Unexpected file in native service templates: " + str(relative))
        sources.append((path, "service-tools/native/" + relative.as_posix()))
    if len(sources) == len(helpers):
        raise BuildError("Native service template directory is empty")
    return sources


def publish_bundle(root: Path, binaries: dict, details: dict, report: dict, output: Path, inputs: dict) -> Path:
    output = output.absolute()
    if output.exists() or output.is_symlink():
        raise BuildError("Output already exists; choose a new bundle directory")
    sources = collect_service_sources(root)
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".birdesk-runtime-", dir=output.parent))
    try:
        for name, source in binaries.items():
            copy_regular(source, staging / "bin" / name, executable=True)
        for name in ("LICENSE", "NOTICE"):
            copy_regular(root / name, staging / name)
        copy_regular(root / "licenses/MIT.txt", staging / "licenses/MIT.txt")
        (staging / "README.md").write_text("""# Birdesk — pacchetto Linux nativo / Native Linux runtime

Questo pacchetto richiede la stessa distribuzione/versione e architettura indicate
in `runtime-manifest.json`, Python 3.11+, systemd e le librerie di sistema
aggiornate. L'installer verifica inventario SHA-256 e compatibilità. I file dati
riservati sono distribuiti separatamente e non sono inclusi qui.

## Installazione

Eseguire dalla directory del pacchetto. Sostituire il dominio e l'indirizzo email
con quelli della propria installazione. `--profile` accetta monolith, store, relay.

```sh
python3 service-tools/configure.py --profile monolith --domain assistenza.miodominio.it --email admin@miodominio.it --output /percorso/privato/monolith.env
sudo python3 service-tools/install_native.py install --profile monolith --bundle . --env-file /percorso/privato/monolith.env --plan
sudo python3 service-tools/install_native.py install --profile monolith --bundle . --env-file /percorso/privato/monolith.env
sudo python3 service-tools/install_native.py import-legacy --profile monolith --source-zip /percorso/privato/SmartAssist-Dati-Importazione.zip
sudo python3 service-tools/install_native.py start --profile monolith
```

Per un archivio inizialmente vuoto usare, al posto di import-legacy e start,
`sudo python3 service-tools/install_native.py start --profile monolith --initialize-empty`.
Il servizio resta fermo finché
la preparazione dei dati non è completata. Configurare il servizio Caddy nativo,
certificati, DNS e firewall seguendo `service-tools/native/README.md` prima di
esporre l'applicazione. I template Caddy sono inclusi, Caddy non è distribuito qui.

Dati: `/var/lib/birdesk/PROFILO`; configurazione privata:
`/etc/birdesk/PROFILO.env`; servizio: `birdesk-PROFILO.service`.
Le operazioni amministrative richiedono privilegi; la compilazione non li richiede.

## Manutenzione / Maintenance

```sh
python3 service-tools/install_native.py --help
python3 service-tools/backup_native.py --help
python3 service-tools/import_data.py --help
```

Use the matching source release to rebuild or review this package. Follow the
licenses in LICENSE, NOTICE and licenses/MIT.txt. Keep configuration/encryption
keys with protected backups. Uninstall preserves data. A successful build is not
a completed production acceptance test: verify TLS, login/MFA, import, backup,
restore, restart and remote connections on the actual deployment.
""", encoding="utf-8")
        for source, relative in sources:
            copy_regular(source, staging / relative, executable=source.suffix == ".py")
        files = {path.relative_to(staging).as_posix(): sha256_file(path) for path in sorted(staging.rglob("*")) if path.is_file()}
        for name, detail in details.items():
            if files[detail["path"]] != detail["sha256"]:
                raise BuildError("Binary changed while assembling the runtime bundle: " + name)
        manifest = {
            "schema": 1, "type": "birdesk-native-runtime",
            "source_version": json.loads((root / "package.json").read_text())["version"],
            "built_at": datetime.now(timezone.utc).isoformat(),
            "os": report["os"], "architecture": report["architecture"],
            "target_triple": report["target_triple"],
            "toolchain": {key: report[key] for key in ("rust_toolchain", "rustc", "cargo", "node", "npm")},
            "sodium": report["sodium"], "build_inputs": inputs,
            "binaries": details, "files": files,
            "compatibility": "Build and install on the same distribution ID/VERSION_ID and architecture; system libraries are not bundled.",
            "validation": {"elf_architecture": True, "dynamic_dependencies_resolved": True, "help_commands": True, "production_acceptance": "pending"},
        }
        # Deliberately exclude the manifest itself from its inventory: no recursive hash.
        (staging / "runtime-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        if output.exists() or output.is_symlink():
            raise BuildError("Output appeared during bundle creation; refusing replacement")
        staging.rename(output)
        return output
    finally:
        if staging.exists():
            shutil.rmtree(staging)


@contextmanager
def build_lock(root=ROOT):
    import fcntl

    path = root / "target/native-server/builder.lock"
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a+b") as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise BuildError("Another native build is using this source tree") from error
        yield


def build(report: dict, output: Path, jobs: int, offline: bool, root=ROOT) -> Path:
    env = build_environment(root)
    target = report["target_triple"]
    tracked = ("Cargo.lock", "rust-toolchain.toml", "smartassist/portal/package-lock.json")
    inputs = {name: sha256_file(root / name) for name in tracked}
    collect_service_sources(root)  # Fail before an expensive build if the package is incomplete.
    if output.exists() or output.is_symlink():
        raise BuildError("Output already exists; choose a new bundle directory")
    with build_lock(root):
        npm = ["npm", "--prefix", "smartassist/portal", "ci", "--ignore-scripts"]
        if offline:
            npm.append("--offline")
        command(npm, env=env, capture=False, timeout=None, cwd=root)
        command(["npm", "--prefix", "smartassist/portal", "run", "build"], env=env, capture=False, timeout=None, cwd=root)
        base = ["rustup", "run", RUST, "cargo"]
        flags = ["--locked"] + (["--offline"] if offline else [])
        # Portal assets are embedded. Invalidate this crate even when include_dir!
        # changes are not observed by an older Cargo/build-script cache.
        command(base + ["clean", "-p", "birdesk-server", "--release", "--target", target] + flags, env=env, capture=False, timeout=None, cwd=root)
        args = base + ["build", "--release", "--target", target, "--jobs", str(jobs), "--bins"] + flags
        for package in dict.fromkeys(BINARIES.values()):
            args += ["-p", package]
        command(args, env=env, capture=False, timeout=None, cwd=root)
        for name, before in inputs.items():
            if sha256_file(root / name) != before:
                raise BuildError("Locked build input changed during build: " + name)
        binaries = {name: Path(env["CARGO_TARGET_DIR"]) / target / "release" / name for name in BINARIES}
        details = {name: inspect_binary(path, report["architecture"], report["sodium"], env=env) for name, path in binaries.items()}
        return publish_bundle(root, binaries, details, report, output, inputs)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Read-only preflight; report every missing prerequisite")
    parser.add_argument("--output", type=Path, help="New directory for the verified runtime bundle")
    parser.add_argument("--jobs", type=int, default=min(os.cpu_count() or 1, 4))
    parser.add_argument("--offline", action="store_true", help="Require Cargo/npm dependencies already cached")
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    try:
        report = preflight()
        if args.check:
            print(json.dumps(report, indent=2))
            return 0 if report["ok"] else 1
        if not report["ok"]:
            raise BuildError("Preflight failed:\n- " + "\n- ".join(report["errors"]) + "\n" + report["prerequisite_hint"])
        version = json.loads((ROOT / "package.json").read_text())["version"]
        output = args.output or ROOT / "dist/server" / f"birdesk-native-{version}-linux-{report['architecture']}"
        prepared = build(report, output, args.jobs, args.offline)
        print("Native runtime bundle prepared: " + str(prepared))
        print("Manifest SHA-256: " + sha256_file(prepared / "runtime-manifest.json"))
        print("No service was installed or started. Run the bundle's installer on a matching host.")
        return 0
    except (BuildError, OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
