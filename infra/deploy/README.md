# birdesk Deployment Stacks (`infra/deploy/`)

This directory provides ready-to-run Docker Compose and environment configurations for all birdesk deployment topologies.

## Available Stacks

| Folder / File | Architecture Role | Data Stored | Guide |
|---|---|---|---|
| **`vps-relay/`** | Minimal zero-knowledge P2P rendezvous + encrypted relay VPS | Only device IDs (`db_v2.sqlite3`) and ephemeral 60s relay grants — **zero CRM/PIN/customer records** | [vps-relay/README.md](vps-relay/README.md) |
| **`store-network/`** | Multi-platform Shop **SmartAssist Store** (`network` mode `0.0.0.0:8095`) with optional Caddy TLS (`8443`) | Local `smartassist.sqlite3`, `store-auth.sqlite3`, encrypted `.bsa` migration support | [store-network/README.md](store-network/README.md) |
| **`compose.yaml`** (root here) | Full single-server HTTPS Monolith (`birdesk-server` + Caddy TLS) | Unified server volume (`birdesk-data`) hosting portal, relay, identity & SmartAssist | [../docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md) |

## Recommended Split Architecture (Shop Privacy + Easy Multi-Station Access)

1. Run **`infra/deploy/vps-relay`** on any inexpensive Linux VPS (only opens TCP `21115-21117` and UDP `21116`). Copy the generated `id_ed25519.pub` key when compiling client executables.
2. Run **`smartassist-store`** inside the repair shop:
   - Single PC (`Standalone`, `127.0.0.1:8095`) on the bench workstation, OR
   - Shop mini-PC / Linux server / NAS (`infra/deploy/store-network`, `0.0.0.0:8095`) shared concurrently by Windows, Linux, macOS, and Android desks.
3. Move safely between Standalone and LAN Server anytime using encrypted `.bsa` archives in SmartAssist **Options → Export/Import Archive (.bsa)**.
