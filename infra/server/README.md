# `birdesk-server` — P2P Relay Server & Full birdesk Monolith

`infra/server` builds the unified `birdesk-server` binary. It supports two distinct runtime profiles:

1. **Minimal Zero-Knowledge P2P/Relay VPS (`relay` mode — recommended with `smartassist-store`)**
   Runs **only** rendezvous / NAT hole-punching (`21116/tcp+udp`, `21115/tcp`) and encrypted fallback TCP relay (`21117/tcp`). Holds minimal device IDs (`db_v2.sqlite3`) and ephemeral relay grants (`relay-grants.sqlite3`); stores **zero** shop customers, repair tickets, PINs, or operator credentials.
2. **Unified Monolith (full mode)**
   Embeds the public portal (`smartassist/portal/dist`), SmartAssist workspace (`smartassist/workspace`), native authentication broker (`birdesk-control`), `smartassist-core`, rendezvous/relay engine (`birdesk-relay-engine`), and loopback `birdesk-identity-api` inside a single process.

## Commands

### Minimal VPS Relay Only

```sh
# Initialize minimal VPS config (vps.env + Ed25519 keypair id_ed25519 / id_ed25519.pub)
birdesk-server relay-init <VPS_DATA_DIR> [PUBLIC_HOST_OR_IP]

# Start relay-only runtime
BIRDESK_ENV_FILE=<VPS_DATA_DIR>/vps.env birdesk-server relay
```

### Full Monolith

```sh
# Initialize full monolith environment and random admin secret
birdesk-server init <DATA_DIR> https://support.example.com

# Run full monolith HTTP + API + Rendezvous + Relay
BIRDESK_ENV_FILE=<DATA_DIR>/birdesk.env birdesk-server

# Maintenance utilities (while stopped)
BIRDESK_ENV_FILE=<DATA_DIR>/birdesk.env birdesk-server import-smartassist <SOURCE_DB>
BIRDESK_ENV_FILE=<DATA_DIR>/birdesk.env birdesk-server snapshot <OUTPUT_DIR>
BIRDESK_ENV_FILE=<DATA_DIR>/birdesk.env birdesk-server proof
```

## Build Prerequisites

```sh
export DATABASE_URL="sqlite://$(pwd)/infra/relay-engine/db_v2.sqlite3"
npm --prefix smartassist/portal run build
cargo build --locked -p birdesk-server
```
