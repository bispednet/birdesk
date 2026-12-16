# Birdesk & SmartAssist

Open-source Windows remote desktop support suite, ticketing workflow, and local repair-shop workspace engineered by **[BISPED](https://bisped.net/)** (`bisp&d s.r.l.`).

Originally built to unify real-world front-desk ticketing, customer management, and remote support across **20,000+ customer workflows**, the complete source code and Windows builds are released freely to the community under **AGPL-3.0** and **MIT** licenses.

- **Official Download Portal:** https://rd.bisped.net/
- **GitHub Releases (Fast Mirror):** https://github.com/bispednet/birdesk/releases
- **BISPED Website & Support Service:** https://bisped.net/ · https://bisped.net/teleassistenza
- **Privacy & Legal:** [PRIVACY.md](PRIVACY.md) · [Privacy Policy](https://rd.bisped.net/privacy.php?lang=en) · [Cookie Policy](https://rd.bisped.net/cookie-policy.php?lang=en) · [Terms of Use](https://rd.bisped.net/terms.php?lang=en)

---

## Products Included

| Product | Package | Purpose |
|---|---|---|
| **Birdesk Lite** | `birdesk-lite-<version>-windows-x64*.exe` | Lightweight incoming-only support client for end users; requires explicit one-time approval per session |
| **Birdesk Technician** | `birdesk-technician-<version>-windows-x64*.exe` | Operator desktop console with remote control, clipboard/file transfer, smart display auto-fit, and integrated SmartAssist access |
| **SmartAssist** | `SmartAssist-Setup-<version>-windows-x64*.exe` | Repair-shop management and ticketing with the complete Technician console in the coordinated Windows installer |
| **Birdesk Server** | `BirdeskServer-Setup-<version>-windows-x64*.exe` / Linux bundle | Optional self-hosted rendezvous, encrypted relay, and integrated portal backend |

> **Privacy by Design:** Zero analytics, zero behavioral telemetry, and no cloud customer database locks. Remote sessions are encrypted end-to-end (`libsodium`) and initiated only when the end user shares their session ID and temporary password.

---

## Quick Start (Building from Source)

Pre-built Windows installers and portable executables are available directly from [rd.bisped.net](https://rd.bisped.net/) and [GitHub Releases](https://github.com/bispednet/birdesk/releases). Development tools are only required when compiling from source.

### Windows x64 (All Downloadable Products)

From a Visual Studio 2022 **Developer PowerShell x64** prompt:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-downloads.ps1 -Check
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-downloads.ps1 -Mode Development -Jobs 4
```

To build only the Windows installers (`SmartAssist` and/or `BirdeskServer`):

```powershell
powershell -NoProfile -File scripts/build-server.ps1 -Mode Production -Product All
```

### Linux (Self-Hosted Server / Relay)

```sh
bash scripts/build-native-server.sh --check
bash scripts/build-native-server.sh --output dist/server/birdesk-native-local
```

See [docs/BUILD.md](docs/BUILD.md) for exact toolchain pins (Rust 1.100.1, Flutter 3.24.5, Node 24, Python 3.11+, LLVM 15, vcpkg, Inno Setup 6.3+).

---

## Code Signing & Security Policy

Check each Windows download for its signing status. `UNSIGNED-DEVELOPMENT` marks a test build. Compare its SHA-256 with the published digest and check the publisher separately in Windows.

Production builds use Windows Authenticode. The coordinated Windows previews use Microsoft Artifact Signing with RFC 3161 timestamps. The build scripts also support the Windows certificate store or a PFX supplied to the build process.

- **Signing Policy & Team Roles:** [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md)
- **Privacy Policy (EN / IT):** [PRIVACY.md](PRIVACY.md) · https://rd.bisped.net/privacy.php?lang=en

---

## Repository Structure

| Path | Contents |
|---|---|
| `smartassist/` | Repair-shop management core, ticketing API, web portal, and data tools |
| `infra/server/` | Integrated server combining management, identity, and remote relay |
| `infra/relay-engine/` | RustDesk-derived rendezvous and encrypted relay engine |
| `infra/deploy/` | Native Linux systemd deployment and Windows Inno Setup installers |
| `clients/native/` | Rust + Flutter native desktop clients (Birdesk Lite & Technician) |
| `distribution/bisped-downloads/` | Standalone PHP 8.2+ download catalog portal for `rd.bisped.net` |
| `scripts/` | Build orchestration, verification suites, backup, and packaging tools |
| `tests/`, `clients/policy/` | Automated unit, integration, and security policy test suites |
| `docs/` | Detailed technical, build, hosting, and Italian operator manuals |

Operational backups, customer data, TLS certificates, and build caches live strictly outside source control and public archives (`private/`, `runtime/`).

---

## Documentation Index

- [docs/BUILD.md](docs/BUILD.md) — Toolchain prerequisites and Windows/Linux build commands (IT)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Internal architecture, database separation, and security model (IT)
- [docs/INSTALLAZIONE.md](docs/INSTALLAZIONE.md) — Server & Windows shop installation guide (IT)
- [docs/MANUALE.md](docs/MANUALE.md) — Operator user guide for SmartAssist & Birdesk (IT)
- [docs/MANUTENZIONE.md](docs/MANUTENZIONE.md) — Upgrades, verified backups, and recovery (IT)
- [docs/COLLAUDO.md](docs/COLLAUDO.md) — Automated verification suites and manual acceptance checklist (IT)
- [docs/HOSTING.md](docs/HOSTING.md) — Public relay & download portal host reference (IT)
- [distribution/bisped-downloads/README.md](distribution/bisped-downloads/README.md) — PHP download catalog module documentation (IT/EN)

---

## Licenses

The remote desktop core derived from RustDesk and products incorporating it remain licensed under **AGPL-3.0** (see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE)). Independent tooling, installer wrappers, and the PHP download portal are **MIT**-licensed (see [`licenses/MIT.txt`](licenses/MIT.txt) and [`docs/LICENZE.md`](docs/LICENZE.md)). Promotional upstream links and external telemetry have been removed while preserving all required upstream attributions.
