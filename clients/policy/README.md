# birdesk Desktop & Mobile Clients — Lite & Technician

`birdesk` compiles two distinct native editions from [`clients/native/`](../native/):

- **`birdesk Lite` (`birdesk-lite` Cargo feature)** — Customer incoming-only client. Outbound dialing, CLI `--connect`, URI launching, and side-switching are disabled natively in Rust (not merely hidden in Dart). Uses a 10-character temporary session password rotated cleanly; no unattended backdoor password is enabled by service installation.
- **`birdesk Technician`** — Full technician client supporting multi-window remote control, file transfer, UAC elevation, explicit unattended setup, and an embedded **SmartAssist** WebView connected to the shop Store (Standalone `127.0.0.1:8095` or LAN Server `http://<IP>:8095` / HTTPS).

Both editions feature unified bisped Dark/Light themes, live bilingual **Italiano / English** switching (`birdesk_i18n.dart`), and curated Options controls:
- **birdesk Lite**: Top-bar language (`IT/EN`), theme (`Dark/Light`), and **Options / Opzioni** dialog (language, theme, Start with Windows switch, and configured P2P/VPS relay inspection).
- **birdesk Technician (Desktop & Android)**: Top-bar `SmartAssist`, `IT/EN`, `Dark/Light`, plus **Settings -> SmartAssist**: quick language & theme chips, Standalone vs LAN Store mode, URL normalization, live **Test connection** (`/healthz` probe), **Clear WebView session**, and configured P2P/VPS Relay endpoint info.

## Edition Comparison

| Behavior | birdesk Lite (Customer) | birdesk Technician (Staff) |
|---|---|---|
| Screen layout & branding | Horizontal bisped layout with `LITE` badge | Desktop workspace with `TECHNICIAN` badge + top-bar `SmartAssist` |
| Outbound connections | Disabled in Rust core (GUI, CLI, URI, switch sides) | Multi-window simultaneous outbound control |
| Session password | Temporary 10-character code rotates on admission, regeneration and reopening. Minimizing keeps the code. A fixed password is optional. | Manual rotation and optional fixed password, subject to the selected authentication method |
| SmartAssist CRM | Not exposed | Native WebView (`Windows WebView2`, `Linux WebKitGTK`, `Android WebView`) |
| Architecture modes | Monolith API or minimal `relay-only` VPS (`BIRDESK_API_URL=""`) | `relay-only` VPS + local/LAN `smartassist-store` OR unified HTTPS monolith |

## Build Configuration

Required variables checked by `clients/policy/prepare.py`:

| Variable | Description |
|---|---|
| `BIRDESK_RENDEZVOUS_SERVER` | VPS or LAN rendezvous host (`host:21116`) |
| `BIRDESK_RELAY_SERVER` | Encrypted fallback relay host (`host:21117`) |
| `BIRDESK_PUBLIC_KEY` | Base64 Ed25519 public key (`id_ed25519.pub`) of the rendezvous/relay server |
| `BIRDESK_API_URL` | Optional HTTPS origin for monolith SSO/releases; leave empty (`""`) for **split relay-only** P2P + Local Store builds |
| `BIRDESK_TRANSPORT` | `native` (default) or `wss` through a verified HTTPS proxy serving `/ws/id` and `/ws/relay`; WSS requires DNS hostnames |
| `BIRDESK_SIGNING_PFX_BASE64` / `BIRDESK_SIGNING_PFX_PASSWORD` | Authenticode certificate/password (required for `Production` mode) |

```powershell
# Split relay-only Development builds (Windows x64)
./scripts/build-client.ps1 -Edition Lite -Mode Development
./scripts/build-client.ps1 -Edition Technician -Mode Development

# Signed Production candidates
./scripts/build-client.ps1 -Edition Lite -Mode Production
./scripts/build-client.ps1 -Edition Technician -Mode Production
```

Linux & Android builds are driven via `clients/policy/build-native.sh`.

## Acceptance & Telemetry Verification

- Navigation/URL/export policy suite: `dart clients/policy/management_policy_test.dart`
- Rust contract tests: `cargo test --manifest-path clients/policy/native-contract-check/Cargo.toml`
- Release acceptance templates & verification: `clients/policy/verify_release.py` (`windows-lite-acceptance.example.json`, `windows-technician-acceptance.example.json`)
- [Windows service, password changes, upgrades and acceptance checks](../../docs/BIRDESK-WINDOWS.md) (Italian)
- Related docs: [PLATFORM_MATRIX.md](PLATFORM_MATRIX.md), [DEVICE_EVENTS.md](DEVICE_EVENTS.md), [../../docs/BUILD.md](../../docs/BUILD.md)
