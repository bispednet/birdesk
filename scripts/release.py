#!/usr/bin/env python3
"""Sign a download manifest only after real Windows signature and acceptance checks.

This signing key authenticates the catalogue. It does not replace Authenticode.
Keep the private key offline; configure only its public half on the server.
"""

from __future__ import annotations

import argparse
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

ROOT = Path(__file__).resolve().parents[1]


def canonical(value: object) -> bytes:
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode()


def sha256_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


@contextmanager
def catalogue_lock(directory: Path):
    """One publisher owns the read-modify-write transaction, including artifact staging."""
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / ".publish.lock"
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    except FileExistsError as exc:
        raise ValueError(
            "Catalogue is locked by another publisher. If it crashed, verify that it has stopped before removing .publish.lock."
        ) from exc
    identity = os.fstat(fd)
    try:
        with os.fdopen(fd, "w") as stream:
            json.dump(
                {
                    "pid": os.getpid(),
                    "started_at": datetime.now(timezone.utc).isoformat(),
                },
                stream,
            )
            stream.flush()
            os.fsync(stream.fileno())
        yield
    finally:
        try:
            current = path.stat(follow_symlinks=False)
            if (current.st_dev, current.st_ino) == (identity.st_dev, identity.st_ino):
                path.unlink()
        except FileNotFoundError:
            pass


def exclusive_write(path: Path, content: bytes, mode: int = 0o600) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, mode)
    with os.fdopen(fd, "wb") as stream:
        stream.write(content)


def generate_key(path: Path) -> str:
    key = Ed25519PrivateKey.generate()
    raw = key.private_bytes(
        serialization.Encoding.Raw,
        serialization.PrivateFormat.Raw,
        serialization.NoEncryption(),
    )
    exclusive_write(path, base64.b64encode(raw) + b"\n")
    return base64.b64encode(
        key.public_key().public_bytes(
            serialization.Encoding.Raw, serialization.PublicFormat.Raw
        )
    ).decode()


def verify_authenticode(path: Path) -> dict:
    """Use the OS trust engine or osslsigncode, never a self-reported JSON flag."""
    if path.suffix.lower() not in {".exe", ".msi"}:
        raise ValueError(
            "Only signed Windows EXE/MSI packages are supported by this publisher"
        )
    if os.name == "nt":
        shell = shutil.which("pwsh") or shutil.which("powershell")
        if not shell:
            raise ValueError("PowerShell is required to verify Authenticode")
        # A fixed script and environment input avoid interpolating filenames into code.
        script = (
            "$s=Get-AuthenticodeSignature -LiteralPath $env:BIRDESK_VERIFY_ARTIFACT; "
            "@{status=$s.Status.ToString();thumbprint=$s.SignerCertificate.Thumbprint;"
            "subject=$s.SignerCertificate.Subject}|ConvertTo-Json -Compress"
        )
        env = dict(os.environ, BIRDESK_VERIFY_ARTIFACT=str(path.resolve()))
        result = subprocess.run(
            [shell, "-NoProfile", "-NonInteractive", "-Command", script],
            env=env,
            check=True,
            text=True,
            capture_output=True,
            timeout=90,
        )
        data = json.loads(result.stdout)
        if data.get("status") != "Valid" or not data.get("thumbprint"):
            raise ValueError("Authenticode signature is not Valid on this system")
        return data
    executable = shutil.which("osslsigncode")
    if not executable:
        raise ValueError(
            "Install osslsigncode with a current system CA store, or publish on Windows"
        )
    result = subprocess.run(
        [executable, "verify", "-in", str(path.resolve())],
        text=True,
        capture_output=True,
        timeout=90,
    )
    if result.returncode != 0:
        raise ValueError("Authenticode verification failed; catalogue was not changed")
    return {"status": "Valid", "verifier": "osslsigncode"}


def verify_acceptance(artifact: Path, evidence: Path) -> str:
    location = ROOT / "clients/policy/verify_release.py"
    spec = importlib.util.spec_from_file_location(
        "birdesk_native_release_gate", location
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.verify(artifact, evidence)


def publish(args: argparse.Namespace) -> dict:
    with catalogue_lock(args.output.resolve()):
        return _publish_locked(args)


def _publish_locked(args: argparse.Namespace) -> dict:
    artifact = args.artifact.resolve(strict=True)
    if (
        not artifact.is_file()
        or args.artifact.is_symlink()
        or artifact.stat().st_size == 0
    ):
        raise ValueError("Artifact must be a non-empty regular file")
    for label, value in (("release ID", args.id), ("version", args.version)):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}", value):
            raise ValueError(f"Invalid {label}")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,160}", artifact.name):
        raise ValueError("Use a safe ASCII artifact filename without spaces")
    initial_digest = sha256_file(artifact)
    signature = verify_authenticode(artifact)
    digest = verify_acceptance(artifact, args.acceptance)
    if digest != initial_digest or digest != sha256_file(artifact):
        raise ValueError("Artifact changed during verification")
    private = Ed25519PrivateKey.from_private_bytes(
        base64.b64decode(args.key.read_text().strip(), validate=True)
    )
    directory = args.output.resolve()
    directory.mkdir(parents=True, exist_ok=True)
    manifest_path = directory / "manifest.json"
    payload = {"schema": 1, "releases": []}
    if manifest_path.exists():
        envelope = json.loads(manifest_path.read_text())
        private.public_key().verify(
            base64.b64decode(envelope["signature"], validate=True),
            canonical(envelope["payload"]),
        )
        payload = envelope["payload"]
        if payload.get("schema") != 1 or not isinstance(payload.get("releases"), list):
            raise ValueError("Invalid existing manifest")
    if any(
        item.get("id") == args.id or item.get("file") == artifact.name
        for item in payload["releases"]
    ):
        raise ValueError(
            "This release ID or filename already exists; use a new versioned filename"
        )
    if len(payload["releases"]) >= 200:
        raise ValueError(
            "Catalogue limit reached; archive old releases before publishing"
        )
    target = directory / artifact.name
    if target.exists() and target.resolve() != artifact:
        raise ValueError("Refusing to overwrite an existing artifact")
    edition = json.loads(args.acceptance.read_text())["edition"].lower()
    if edition not in {"lite", "technician"}:
        raise ValueError("An explicit verified Lite or Technician edition is required")
    release = {
        "edition": edition,
        "id": args.id,
        "version": args.version,
        "platform": "windows",
        "architecture": args.architecture,
        "file": artifact.name,
        "sha256": digest,
        "size_bytes": artifact.stat().st_size,
        "published_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "code_signed": True,
    }
    if target.resolve() != artifact:
        fd, tmp_name = tempfile.mkstemp(prefix=".artifact-", dir=directory)
        try:
            with os.fdopen(fd, "wb") as dest, artifact.open("rb") as source:
                shutil.copyfileobj(source, dest)
                dest.flush()
                os.fsync(dest.fileno())
            if sha256_file(Path(tmp_name)) != digest:
                raise ValueError("Copied artifact failed integrity verification")
            os.replace(tmp_name, target)
            os.chmod(target, 0o644)
        finally:
            Path(tmp_name).unlink(missing_ok=True)
    payload["releases"].append(release)
    envelope = {
        "payload": payload,
        "signature": base64.b64encode(private.sign(canonical(payload))).decode(),
    }
    fd, tmp_name = tempfile.mkstemp(prefix=".manifest-", dir=directory)
    try:
        with os.fdopen(fd, "wb") as dest:
            dest.write(
                json.dumps(envelope, indent=2, ensure_ascii=False).encode() + b"\n"
            )
            dest.flush()
            os.fsync(dest.fileno())
        os.chmod(tmp_name, 0o644)
        os.replace(tmp_name, manifest_path)
    finally:
        Path(tmp_name).unlink(missing_ok=True)
    return {
        "manifest": str(manifest_path),
        "artifact": str(target),
        "sha256": digest,
        "authenticode": signature,
        "release": args.id,
    }


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__)
    commands = p.add_subparsers(dest="command", required=True)
    keygen = commands.add_parser(
        "keygen", help="Create an offline catalogue key; print only its public half"
    )
    keygen.add_argument("--key", type=Path, required=True)
    release = commands.add_parser(
        "publish", help="Verify, copy and sign a real release"
    )
    release.add_argument("--artifact", type=Path, required=True)
    release.add_argument("--acceptance", type=Path, required=True)
    release.add_argument("--key", type=Path, required=True)
    release.add_argument(
        "--output",
        type=Path,
        required=True,
        help="Server release directory or staging directory",
    )
    release.add_argument("--id", required=True)
    release.add_argument("--version", required=True)
    release.add_argument(
        "--architecture", choices=["x86_64", "aarch64", "x86"], default="x86_64"
    )
    args = p.parse_args()
    try:
        if args.command == "keygen":
            print("BIRDESK_RELEASE_PUBLIC_KEY=" + generate_key(args.key))
            print(
                "Private key created with owner-only permissions; keep it outside the source repository."
            )
        else:
            print(json.dumps(publish(args), indent=2))
    except Exception as exc:
        p.exit(1, f"Publication refused: {exc}\n")


if __name__ == "__main__":
    main()
