# Birdesk & SmartAssist

[Scarica per Windows](https://rd.bisped.net/#downloads) · [Manuale per il negozio](docs/MANUALE.md) · [Assistenza BISPED](https://bisped.net/teleassistenza)

Birdesk connects technicians to Windows PCs. SmartAssist helps repair shops manage customers, repairs and remote sessions. Both are open source and developed by [BISPED](https://bisped.net/).

## Windows downloads

[Download for Windows x64](https://rd.bisped.net/?lang=en#downloads) · [All releases](https://github.com/bispednet/birdesk/releases) · [Changelog (IT)](CHANGELOG.md)

| What you need | Choose | First step |
|---|---|---|
| Get remote support | **Birdesk Lite** | Open the file without installing it. Share your ID and one-time password only with the technician you contacted. |
| Assist a customer | **Birdesk Technician** | Enter the customer's ID to connect. The console also supports file transfer and an address book. |
| Manage a repair shop | **SmartAssist** | Install it on the PC that hosts the shop's data. It includes Technician. For a shop already on your network, connect to its server through Technician. |

If a download fails, choose **Mirror** under the same product when available. It provides the same file. Before updating SmartAssist, [back up the shop archive](docs/MANUALE.md#esportare-un-archivio).

For self-hosting, [Birdesk Server](docs/INSTALLAZIONE.md) provides the connection service, relay and integrated portal on Windows or Linux.

## Build from source

See [build prerequisites](docs/BUILD.md) for the toolchain versions and signing configuration.

### Windows x64

Run these commands in Visual Studio 2022 Developer PowerShell x64 to build Lite, Technician and the SmartAssist installer with Technician included.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-downloads.ps1 -Check
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-downloads.ps1 -Mode Development -Jobs 4
```

For separate SmartAssist and Birdesk Server installers, use the server build. It requires a signing configuration in Production mode. To bundle Technician, provide the matching executable and SHA-256 or use the coordinated build above.

```powershell
powershell -NoProfile -File scripts/build-server.ps1 -Mode Production -Product All
```

### Linux server and relay

```bash
source scripts/host-env.sh
bash scripts/build-native-server.sh --check
bash scripts/build-native-server.sh --output dist/server/birdesk-native-local
```

## Verify a download

Check the publisher and signature status under **Properties → Digital Signatures** in Windows. Compare the file's SHA-256 with the value under **Details** for the same product and version on the download page. Files marked `UNSIGNED-DEVELOPMENT` are for testing.

Production builds use Windows Authenticode. The coordinated Windows previews use Microsoft Artifact Signing with RFC 3161 timestamps. The build scripts also support the Windows certificate store or a PFX supplied to the build process.

[Signing policy](CODE_SIGNING_POLICY.md) · [Data handling](PRIVACY.md) · [Privacy](https://rd.bisped.net/privacy.php?lang=en) · [Cookies](https://rd.bisped.net/cookie-policy.php?lang=en) · [Terms of use](https://rd.bisped.net/terms.php?lang=en)

## Repository structure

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
| `docs/` | Build, hosting and operator guides in Italian |

Operational backups, customer data, TLS certificates, and build caches live strictly outside source control and public archives (`private/`, `runtime/`).

## Documentazione in italiano

- **Guida illustrata** · [Manuale online](https://rd.bisped.net/manuale/) · [PDF italiano RC28](https://rd.bisped.net/manuale/SmartAssist-Birdesk-RC28.pdf?v=cabaee3f48) · [English manual](https://rd.bisped.net/manual/)
- [Logo, dati del laboratorio e server di teleassistenza dedicato](docs/RETAIL.md) · Sorgenti successivi alla RC28
- **Banco** · [Manuale SmartAssist](docs/MANUALE.md) · [Epson e Danea](docs/CASSA-EPSON.md) · [Backup e copie USB](docs/BACKUP-SMARTASSIST.md)
- **Teleassistenza** · [Birdesk su Windows](docs/BIRDESK-WINDOWS.md) · [Rubrica del negozio](docs/RUBRICA-NEGOZIO.md)
- **Sistemi** · [Installazione](docs/INSTALLAZIONE.md) · [Manutenzione e ripristino](docs/MANUTENZIONE.md) · [Hosting](docs/HOSTING.md) · [Sito download](distribution/bisped-downloads/README.md)
- **Sviluppo** · [Architettura](docs/ARCHITECTURE.md) · [Compilazione](docs/BUILD.md) · [Collaudo](docs/COLLAUDO.md)

## Licenses

The RustDesk-derived remote desktop core and products incorporating it are licensed under **AGPL-3.0**. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Independent tooling, installer wrappers and the PHP download site use the [MIT license](licenses/MIT.txt). See [component licenses](docs/LICENZE.md) for details.
