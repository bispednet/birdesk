#!/usr/bin/python3
# SPDX-License-Identifier: MIT
"""Install verified Linux runtime bundles without changing application data.

No shell, network download, package manager or implicit service startup is used.
--plan is read-only. --root stages files and never calls privileged host tools.
"""
from __future__ import annotations

import argparse
import base64
from contextlib import contextmanager
import fcntl
import grp
import hashlib
import importlib.util
import json
import os
from pathlib import Path, PurePosixPath
import platform
import pwd
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit
import uuid

PROFILES = {"monolith": "birdesk-server", "relay": "birdesk-server", "store": "smartassist-store"}
ARCHES = {"x86_64": 62, "aarch64": 183}
ASSETS = (
    "birdesk-monolith.service", "birdesk-relay.service", "birdesk-store.service",
    "monolith.caddy.in", "relay.caddy.in", "store.caddy.in", "Caddyfile.example", "README.md",
)
HEX = re.compile(r"[0-9a-f]{64}\Z")
SAFE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,79}\Z")
HELPER = "/usr/local/lib/birdesk/install_native.py"
HELPERS = ("install_native.py", "import_data.py", "backup_native.py")


class InstallError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise InstallError(message)


def digest(path):
    value = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(block)
    return value.hexdigest()


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def regular(path, limit=None):
    require(not path.is_symlink() and path.is_file(), f"Regular file required: {path}")
    if limit is not None:
        require(path.stat().st_size <= limit, f"File too large: {path}")
    return path


def relative_name(name):
    require(isinstance(name, str) and "\\" not in name and "\0" not in name,
            "Invalid bundle path")
    value = PurePosixPath(name)
    require(not value.is_absolute() and name == value.as_posix()
            and all(part not in ("", ".", "..") for part in value.parts), "Unsafe bundle path")
    return value


def host_os():
    values = {}
    for line in Path("/etc/os-release").read_text().splitlines():
        if "=" in line:
            key, value = line.split("=", 1)
            values[key] = value.strip('"\'')
    return {"id": values.get("ID", ""), "version_id": values.get("VERSION_ID", "")}


def verify_runtime_package(library, checked):
    package, minimum = library.get("package", ""), library.get("package_version", "")
    require(isinstance(package, str) and re.fullmatch(r"[a-z0-9][a-z0-9+.-]*(?::[a-z0-9]+)?", package), "Invalid runtime package name")
    require(isinstance(minimum, str) and re.fullmatch(r"[0-9][A-Za-z0-9.+:~_-]*", minimum), "Invalid runtime package version")
    if package not in checked:
        result = subprocess.run(["dpkg-query", "-W", "-f=${binary:Package}\t${Version}\t${db:Status-Abbrev}", package],
                                capture_output=True, text=True, check=False)
        columns = result.stdout.strip().split("\t")
        require(result.returncode == 0 and len(columns) == 3 and columns[0] == package
                and columns[2].startswith("ii"), f"Install the required system package: {package}")
        if package.split(":")[0].startswith("libsodium"):
            verified = subprocess.run(["dpkg", "--verify", package], capture_output=True, text=True, check=False)
            require(verified.returncode == 0 and not verified.stdout.strip(), "libsodium differs from installed package metadata; reinstall the security update")
        checked[package] = columns[1]
    compared = subprocess.run(["dpkg", "--compare-versions", checked[package], "ge", minimum],
                              capture_output=True, text=True, check=False)
    require(compared.returncode == 0, f"Update {package} to version {minimum} or newer before installation")
    path = library["path"]
    candidates = [path]
    if path.startswith(("/usr/lib/", "/usr/lib64/")):
        candidates.append(path[4:])
    elif path.startswith(("/lib/", "/lib64/")):
        candidates.append("/usr" + path)
    for candidate in candidates:
        owner = subprocess.run(["dpkg-query", "-S", candidate], capture_output=True, text=True, check=False)
        owners = {line.rsplit(": ", 1)[0] for line in owner.stdout.splitlines() if ": " in line}
        if owner.returncode == 0 and owners == {package}:
            return
    raise InstallError("Runtime library is not owned by its declared system package")


def verify_bundle(directory, profile, staging=False):
    directory = Path(directory).absolute()
    require(directory.is_dir() and not directory.is_symlink(), "Bundle directory required")
    raw = regular(directory / "runtime-manifest.json", 2 * 1024 * 1024).read_bytes()
    manifest = json.loads(raw)
    require(isinstance(manifest, dict) and type(manifest.get("schema")) is int
            and manifest.get("schema") == 1 and manifest.get("type") == "birdesk-native-runtime",
            "Unsupported runtime manifest")
    arch = manifest.get("architecture")
    require(arch in ARCHES, "Only native Linux x86_64 and aarch64 are supported")
    version = manifest.get("source_version", "")
    require(isinstance(version, str) and SAFE_NAME.fullmatch(version), "Invalid source version")
    files = manifest.get("files")
    require(isinstance(files, dict) and 1 <= len(files) <= 500, "Invalid bundle inventory")
    actual = set()
    for file in directory.rglob("*"):
        require(not file.is_symlink(), "Bundle symlinks are forbidden")
        require(file.is_file() or file.is_dir(), "Special files are forbidden")
        if file.is_file() and file.relative_to(directory).as_posix() != "runtime-manifest.json":
            actual.add(file.relative_to(directory).as_posix())
    require(actual == set(files), "Bundle inventory does not match its files")
    for name, checksum in files.items():
        path = directory.joinpath(*relative_name(name).parts)
        require(isinstance(checksum, str) and HEX.fullmatch(checksum), "Invalid SHA-256")
        require(digest(regular(path)) == checksum, f"Bundle integrity check failed: {name}")
    binaries = manifest.get("binaries", {})
    require(isinstance(binaries, dict), "Invalid executable inventory")
    for name in (PROFILES[profile], "smartassist-tool"):
        info = binaries.get(name, {})
        require(isinstance(info, dict), "Invalid executable description")
        path = info.get("path", "")
        require(path == f"bin/{name}" and files.get(path) == info.get("sha256"),
                f"Missing or inconsistent executable: {name}")
        with (directory / path).open("rb") as stream:
            header = stream.read(64)
        require(len(header) == 64 and header[:6] == b"\x7fELF\x02\x01"
                and int.from_bytes(header[18:20], "little") == ARCHES[arch],
                f"Executable architecture mismatch: {name}")
    for name in (*(f"service-tools/{x}" for x in HELPERS), *(f"service-tools/native/{x}" for x in ASSETS)):
        require(name in files, f"Missing installation component: {name}")
    require("LICENSE" in files and "NOTICE" in files, "Runtime license and notice are required")
    if not staging:
        machine = {"amd64": "x86_64", "arm64": "aarch64"}.get(platform.machine(), platform.machine())
        require(sys.platform == "linux" and machine == arch, "Bundle architecture differs from this host")
        require(manifest.get("os") == host_os(),
                "Build and destination distribution ID/VERSION_ID differ; build on the destination distribution")
        checked_packages = {}
        for name in (PROFILES[profile], "smartassist-tool"):
            libraries = binaries[name].get("linked_libraries", [])
            require(isinstance(libraries, list), "Invalid runtime library inventory")
            for library in libraries:
                require(isinstance(library, dict), "Invalid runtime library description")
                path = library.get("path", "")
                require(isinstance(path, str) and path.startswith(("/lib/", "/lib64/", "/usr/lib/", "/usr/lib64/", "/usr/local/lib/"))
                        and Path(path).is_file(), "A recorded runtime library is unavailable on this host")
                verify_runtime_package(library, checked_packages)
    manifest["_release"] = f"{version}-{arch}-{hashlib.sha256(raw).hexdigest()[:12]}"
    manifest["_raw"] = raw
    return directory, manifest


def verified_bytes(bundle, manifest, name):
    data = regular(bundle / name, 2 * 1024 * 1024).read_bytes()
    require(hashlib.sha256(data).hexdigest() == manifest["files"][name], "Bundle changed during installation")
    return data


def read_env(path, profile):
    raw = regular(path, 128 * 1024).read_text()
    values = {}
    for number, line in enumerate(raw.splitlines(), 1):
        if not line or line.startswith("#"):
            continue
        key, separator, value = line.partition("=")
        require(separator and re.fullmatch(r"[A-Z][A-Z0-9_]*", key)
                and key not in values, f"Invalid/duplicate environment key on line {number}")
        require(not any(c.isspace() for c in value) and not any(c in value for c in "\"'\\`$\0"),
                f"Unsupported environment quoting on line {number}; use the native configuration generator")
        values[key] = value
    data_key = "BIRDESK_STORE_DATA_DIR" if profile == "store" else "BIRDESK_DATA_DIR"
    require(values.get(data_key) == f"/var/lib/birdesk/{profile}", "Unexpected data directory")
    parsed = urlsplit(values.get("BIRDESK_PUBLIC_URL", ""))
    require(parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password
            and not parsed.query and not parsed.fragment and parsed.path in ("", "/"), "A canonical HTTPS origin is required")
    require(re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?", parsed.hostname)
            and all(0 < len(label) <= 63 for label in parsed.hostname.split(".")), "Invalid site hostname")
    require(parsed.port in (None, 443, 8443), "Only HTTPS ports 443 and 8443 are supported")
    tls = values.get("BIRDESK_CADDY_TLS", "")
    require(tls in ("internal", "public"), "BIRDESK_CADDY_TLS must be internal or public")
    if tls == "public":
        require(re.fullmatch(r"[A-Za-z0-9.!#$%&*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+", values.get("ACME_EMAIL", "")),
                "Public TLS requires a valid ACME_EMAIL")
    if profile != "relay":
        port = 8095 if profile == "store" else 8090
        require(values.get("BIRDESK_HTTP_BIND") == f"127.0.0.1:{port}", "HTTP must use the profile's loopback endpoint")
        require(values.get("BIRDESK_REQUIRE_MFA") == "true", "The native production profile requires MFA")
        secret = values.get("BIRDESK_SECRET_KEY", "")
        try:
            decoded = bytes.fromhex(secret) if profile == "store" else base64.b64decode(secret, validate=True)
        except ValueError:
            decoded = b""
        require(len(decoded) == 32 and any(decoded), "A valid nonzero 32-byte data key is required")
    if profile == "monolith":
        require(values.get("BIRDESK_ENV") == "production"
                and values.get("BIRDESK_NATIVE_API_URL") == "http://127.0.0.1:21114"
                and len(values.get("BIRDESK_BRIDGE_KEY", "")) >= 32,
                "Invalid monolith native authority configuration")
        require(14 <= len(values.get("BIRDESK_ADMIN_PASSWORD", "")) <= 72, "Invalid initial administrator password")
    if profile == "store":
        require(values.get("BIRDESK_STORE_MODE") == "network"
                and values.get("BIRDESK_COOKIE_SECURE") == "true", "Store requires network mode and secure cookies")
    if profile in ("monolith", "relay"):
        require(values.get("BIRDESK_RENDEZVOUS_PORT") == "21116", "The native relay profile uses port 21116")
        require(re.fullmatch(r"[A-Za-z0-9.-]+", values.get("BIRDESK_RELAY_HOST", "")), "Invalid relay host")
    if profile == "relay":
        require(values.get("BIRDESK_ENV") == "relay-only" and values.get("BIRDESK_RELAY_ONLY") == "1", "Invalid relay-only profile")
    return raw.encode(), values


class Installer:
    def __init__(self, profile, root="/", plan=False):
        self.profile = profile
        self.root = Path(os.path.abspath(root))
        self.staging = self.root != Path("/")
        self.plan = plan
        self.name = f"birdesk-{profile}"
        self.home = f"/opt/birdesk/{profile}"
        self.data = f"/var/lib/birdesk/{profile}"
        self.env = f"/etc/birdesk/{profile}.env"
        self.unit = f"/etc/systemd/system/{self.name}.service"
        self.caddy = f"/etc/caddy/birdesk/{profile}.caddy"

    def path(self, logical, leaf_link=False):
        path = self.root / str(logical).lstrip("/")
        require(path.is_relative_to(self.root), "Destination escapes staging root")
        checked = path.parent if leaf_link else path
        while checked != self.root.parent:
            require(not checked.is_symlink(), f"Destination symlink refused: {checked}")
            if checked == self.root:
                break
            checked = checked.parent
        return path

    def state(self):
        path = self.path(f"{self.home}/installation.json")
        value = json.loads(regular(path, 128 * 1024).read_text()) if path.exists() else {}
        require(isinstance(value, dict), "Invalid installation metadata")
        return value

    def write(self, logical, content, mode=0o644):
        path = self.path(logical)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(prefix=".birdesk-", dir=path.parent)
        try:
            with os.fdopen(fd, "wb") as stream:
                os.fchmod(stream.fileno(), mode)
                stream.write(content)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(name, path)
            sync_directory(path.parent)
        finally:
            Path(name).unlink(missing_ok=True)

    def save_state(self, value):
        self.write(f"{self.home}/installation.json", (json.dumps(value, indent=2) + "\n").encode())

    @contextmanager
    def lock(self):
        require(self.staging or os.geteuid() == 0, "Use sudo for host installation, or --root/--plan")
        path = self.path("/opt/birdesk/installer.lock")
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise InstallError("Another native installation operation is running")
            yield
        finally:
            os.close(fd)

    def inactive(self):
        if not self.staging and not self.plan:
            active = subprocess.run(["systemctl", "is-active", "--quiet", self.name], check=False)
            require(active.returncode in (3, 4), "Stop the service before offline maintenance/update")

    def account(self):
        if self.staging:
            return None
        try:
            entry = pwd.getpwnam(self.name)
        except KeyError:
            subprocess.run(["useradd", "--system", "--user-group", "--home-dir", self.data,
                            "--no-create-home", "--shell", "/usr/sbin/nologin", self.name], check=True)
            entry = pwd.getpwnam(self.name)
        require(entry.pw_uid != 0 and entry.pw_dir == self.data
                and entry.pw_shell in ("/usr/sbin/nologin", "/sbin/nologin", "/bin/false"),
                "Existing account is not the expected restricted service account")
        require(grp.getgrnam(self.name).gr_gid == entry.pw_gid,
                "Existing account does not use its dedicated service group")
        return entry

    def link(self, name, release):
        require(SAFE_NAME.fullmatch(release) or re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,140}", release), "Invalid release name")
        path = self.path(f"{self.home}/{name}", leaf_link=True)
        require(not path.exists() or path.is_symlink(), "Release selector is not a symlink")
        tmp = path.with_name(f".{name}-{uuid.uuid4().hex}")
        tmp.symlink_to(f"releases/{release}")
        os.replace(tmp, path)
        sync_directory(path.parent)

    def selected(self, name):
        path = self.path(f"{self.home}/{name}", leaf_link=True)
        if not path.is_symlink():
            require(not path.exists(), "Release selector is not a symlink")
            return None
        value = os.readlink(path)
        require(re.fullmatch(r"releases/[A-Za-z0-9][A-Za-z0-9._+-]{0,140}", value), "Unsafe release selector")
        self.path(f"{self.home}/{value}")
        return value.split("/", 1)[1]

    def install(self, bundle, env_file=None, update=False):
        bundle, manifest = verify_bundle(bundle, self.profile, self.staging)
        existing = self.path(self.env)
        source = existing if existing.exists() else Path(env_file or "")
        require(source.is_file(), "First installation requires --env-file from configure.py")
        raw, env = read_env(source, self.profile)
        release = manifest["_release"]
        current = self.selected("current")
        require(update or current in (None, release), "Use update to switch an existing installation")
        result = {"action": "update" if update else "install", "profile": self.profile,
                  "mode": "plan" if self.plan else "staged" if self.staging else "installed",
                  "release": release, "configuration_preserved": existing.exists(), "started": False,
                  "environment_file": self.env, "data_directory": self.data,
                  "caddy_include": "import /etc/caddy/birdesk/*.caddy"}
        if self.plan:
            return result
        with self.lock():
            current = self.selected("current")
            require(update or current in (None, release), "Installation changed concurrently; use update to select another release")
            self.inactive()
            account = self.account()
            data = self.path(self.data)
            data.mkdir(parents=True, exist_ok=True, mode=0o700)
            os.chmod(data, 0o700)
            if account:
                for item in (data, *data.rglob("*")):
                    require(not item.is_symlink() and (item.is_dir() or item.is_file()), "Unsafe file in existing data directory")
                    os.chown(item, account.pw_uid, account.pw_gid)
                    os.chmod(item, 0o700 if item.is_dir() else 0o600)
            if existing.exists():
                raw, env = read_env(existing, self.profile)
            else:
                self.write(self.env, raw, 0o600)
            os.chmod(existing, 0o600)
            destination = self.path(f"{self.home}/releases/{release}")
            selected = (PROFILES[self.profile], "smartassist-tool")
            destination.parent.mkdir(parents=True, exist_ok=True)
            if not destination.exists():
                stage = Path(tempfile.mkdtemp(prefix=".release-", dir=destination.parent))
                try:
                    for name in selected:
                        shutil.copyfile(bundle / "bin" / name, stage / name)
                        os.chmod(stage / name, 0o755)
                        require(digest(stage / name) == manifest["binaries"][name]["sha256"], "Bundle changed during copy")
                    (stage / "runtime-manifest.json").write_bytes(manifest["_raw"])
                    for name in ("LICENSE", "NOTICE"):
                        if name in manifest["files"]:
                            (stage / name).write_bytes(verified_bytes(bundle, manifest, name))
                    for file in stage.iterdir():
                        with file.open("rb") as stream:
                            os.fsync(stream.fileno())
                    sync_directory(stage)
                    os.chmod(stage, 0o755)
                    os.replace(stage, destination)
                    sync_directory(destination.parent)
                finally:
                    if stage.exists():
                        shutil.rmtree(stage)
            else:
                for name in selected:
                    require(digest(regular(destination / name)) == manifest["binaries"][name]["sha256"], "Installed release is damaged")
            for helper in HELPERS:
                self.write(f"/usr/local/lib/birdesk/{helper}", verified_bytes(bundle, manifest, f"service-tools/{helper}"), 0o755)
            for asset in ASSETS:
                self.write(f"/usr/local/lib/birdesk/native/{asset}", verified_bytes(bundle, manifest, f"service-tools/native/{asset}"))
            self.write(self.unit, verified_bytes(bundle, manifest, f"service-tools/native/{self.name}.service"))
            template = verified_bytes(bundle, manifest, f"service-tools/native/{self.profile}.caddy.in").decode()
            tls = "internal" if env["BIRDESK_CADDY_TLS"] == "internal" else env["ACME_EMAIL"]
            caddy = template.replace("@ORIGIN@", env["BIRDESK_PUBLIC_URL"].rstrip("/")).replace("@TLS@", tls)
            self.write(self.caddy, caddy.encode())
            current = self.selected("current")
            if current and current != release:
                self.link("previous", current)
            self.link("current", release)
            state = self.state()
            state.update(schema=1, profile=self.profile, release=release,
                         data_authorized=state.get("data_authorized", False), uninstalled=False)
            self.save_state(state)
            if not self.staging:
                subprocess.run(["systemctl", "daemon-reload"], check=True)
        return result

    def guard_start(self):
        require(self.selected("current") is not None, "No current installation")
        require(self.state().get("data_authorized") is True,
                "Initial startup is blocked: import-legacy first, or explicitly start --initialize-empty")
        return {"profile": self.profile, "startup_authorized": True}

    def startup_state(self, initialize_empty=False, use_existing_data=False):
        require(self.selected("current") is not None, "Install the runtime first")
        state = self.state()
        if not state.get("data_authorized"):
            contents = [p for p in self.path(self.data).iterdir() if p.name not in ("birdesk.instance.lock", "store.instance.lock")]
            require(initialize_empty or use_existing_data,
                    "Run import-legacy before startup, or pass --initialize-empty / --use-existing-data explicitly")
            require(not initialize_empty or not contents, "--initialize-empty refuses an existing data directory")
            require(not use_existing_data or bool(contents), "--use-existing-data requires restored/existing data")
        return state

    def start(self, initialize_empty=False, use_existing_data=False):
        self.startup_state(initialize_empty, use_existing_data)
        if self.plan:
            return {"action": "start", "profile": self.profile, "mode": "plan", "started": False}
        require(not self.staging, "Staging never executes services; use --plan to inspect startup")
        with self.lock():
            state = self.startup_state(initialize_empty, use_existing_data)
            if self.profile in ("monolith", "relay"):
                other = "relay" if self.profile == "monolith" else "monolith"
                result = subprocess.run(["systemctl", "is-active", "--quiet", f"birdesk-{other}"], check=False)
                require(result.returncode in (3, 4), "Stop the alternative relay/monolith profile explicitly before starting")
            state["data_authorized"] = True
            self.save_state(state)
            subprocess.run(["systemctl", "enable", "--now", self.name], check=True)
        return {"action": "start", "profile": self.profile, "started": True}

    def import_archive(self, archive):
        path = Path(__file__).with_name("import_data.py")
        spec = importlib.util.spec_from_file_location("birdesk_import_data", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with module.verified_import(archive) as (source, _manifest):
            result = self.import_legacy(source)
            result.pop("source", None)
            result["source_archive"] = str(Path(archive).absolute())
            return result

    def import_legacy(self, source):
        require(self.profile in ("monolith", "store"), "The relay profile has no CRM database")
        release = self.selected("current")
        require(release is not None, "Install the runtime first")
        source = regular(Path(source).absolute())
        require(not self.path(f"{self.data}/smartassist.sqlite3").exists(), "Import requires an absent destination database")
        require(not self.state().get("data_authorized"), "Use a fresh destination before importing")
        if self.plan:
            return {"action": "import-legacy", "profile": self.profile, "mode": "plan", "source": str(source)}
        require(not self.staging, "Staging never runs application binaries")
        with self.lock():
            self.inactive()
            require(not self.path(f"{self.data}/smartassist.sqlite3").exists()
                    and not self.state().get("data_authorized"), "Destination changed concurrently; import requires a fresh installation")
            account = self.account()
            _, env = read_env(self.path(self.env), self.profile)
            fd, snapshot = tempfile.mkstemp(prefix=".import-", suffix=".sqlite3", dir=self.path(self.data))
            os.close(fd)
            try:
                with sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as src:
                    with sqlite3.connect(snapshot) as dst:
                        src.backup(dst)
                os.chmod(snapshot, 0o600)
                os.chown(snapshot, account.pw_uid, account.pw_gid)
                binary = f"{self.home}/releases/{release}/{PROFILES[self.profile]}"
                command = [binary, "import-smartassist", snapshot] if self.profile == "monolith" else [binary, "import-legacy", self.data, snapshot]
                subprocess.run(command, env={"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", **env},
                               cwd=self.data, user=account.pw_uid, group=account.pw_gid,
                               extra_groups=[], umask=0o077, check=True)
                state = self.state()
                state["data_authorized"] = True
                self.save_state(state)
            finally:
                Path(snapshot).unlink(missing_ok=True)
        return {"action": "import-legacy", "profile": self.profile, "imported": True, "started": False}

    def rollback(self, acknowledged=False):
        require(acknowledged, "Rollback changes binaries only; pass --acknowledge-database-compatibility after reviewing migrations/backups")
        current, previous = self.selected("current"), self.selected("previous")
        require(current and previous and current != previous, "No previous release is available")
        manifest = json.loads(regular(self.path(f"{self.home}/releases/{previous}/runtime-manifest.json"), 2 * 1024 * 1024).read_text())
        for name in (PROFILES[self.profile], "smartassist-tool"):
            path = regular(self.path(f"{self.home}/releases/{previous}/{name}"))
            require(digest(path) == manifest["binaries"][name]["sha256"], "Previous release integrity check failed")
        if not self.plan:
            with self.lock():
                self.inactive()
                require(self.selected("current") == current and self.selected("previous") == previous,
                        "Release selection changed concurrently; inspect and retry rollback")
                self.link("current", previous)
                self.link("previous", current)
                state = self.state()
                state["release"] = previous
                self.save_state(state)
        return {"action": "rollback", "profile": self.profile, "release": previous, "started": False, "data_changed": False}

    def uninstall(self):
        if not self.plan:
            with self.lock():
                if not self.staging:
                    subprocess.run(["systemctl", "disable", "--now", self.name], check=True)
                self.path(self.unit).unlink(missing_ok=True)
                self.path(self.caddy).unlink(missing_ok=True)
                self.path(f"{self.home}/current", leaf_link=True).unlink(missing_ok=True)
                state = self.state()
                state["uninstalled"] = True
                self.save_state(state)
                if not self.staging:
                    subprocess.run(["systemctl", "daemon-reload"], check=True)
        return {"action": "uninstall", "profile": self.profile,
                "preserved": [self.data, self.env, f"{self.home}/releases"], "caddy_reload_required": True}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for action in ("install", "update", "start", "import-legacy", "rollback", "uninstall", "guard-start"):
        sub = commands.add_parser(action)
        sub.add_argument("--profile", choices=PROFILES, required=True)
        sub.add_argument("--root", default="/", help="Stage under this directory; never execute host commands")
        sub.add_argument("--plan", action="store_true", help="Read-only validation and plan")
        if action in ("install", "update"):
            sub.add_argument("--bundle", required=True)
            sub.add_argument("--env-file")
        if action == "start":
            choice = sub.add_mutually_exclusive_group()
            choice.add_argument("--initialize-empty", action="store_true")
            choice.add_argument("--use-existing-data", action="store_true")
        if action == "import-legacy":
            source = sub.add_mutually_exclusive_group(required=True)
            source.add_argument("--source-db")
            source.add_argument("--source-zip")
        if action == "rollback":
            sub.add_argument("--acknowledge-database-compatibility", action="store_true")
    args = parser.parse_args(argv)
    installer = Installer(args.profile, args.root, args.plan)
    try:
        if args.action in ("install", "update"):
            result = installer.install(args.bundle, args.env_file, args.action == "update")
        elif args.action == "start":
            result = installer.start(args.initialize_empty, args.use_existing_data)
        elif args.action == "import-legacy":
            result = installer.import_archive(args.source_zip) if args.source_zip else installer.import_legacy(args.source_db)
        elif args.action == "rollback":
            result = installer.rollback(args.acknowledge_database_compatibility)
        elif args.action == "guard-start":
            result = installer.guard_start()
        else:
            result = installer.uninstall()
        print(json.dumps(result, indent=2))
        return 0
    except (InstallError, OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        # Never include environment values or subprocess environment in errors.
        print(f"Native installation failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
