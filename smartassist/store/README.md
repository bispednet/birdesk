# `smartassist-store` — Autonomous Shop Management Server

`smartassist-store` (`smartassist/store`) is the standalone, autonomous Rust server that runs the **SmartAssist** workshop CRM, repair tracking, local operator authentication, TOTP MFA, encrypted `.bsa` shop archive migration, and embedded Web UI directly inside your store—with zero cloud or VPS database dependency.

## Operating Modes

| Mode | Bind Address | Intended Use |
|---|---|---|
| **`standalone`** | `127.0.0.1:<port>` (default `8095`) | Single technician PC; loopback-only isolation |
| **`network`** | `0.0.0.0:<port>` (or specific LAN IP) | Multi-platform LAN server shared simultaneously across Windows, Linux, macOS, and Android stations (HTTP LAN or TLS via Caddy) |

> **Never share raw SQLite files over SMB/CIFS.** Always run `smartassist-store` on the host holding the database and connect client desks over HTTP/HTTPS.

## Data Directory Layout

Inside `<DATA_DIR>` (defaults to `%LOCALAPPDATA%\birdesk\SmartAssistStore` on Windows or `~/.local/share/birdesk-store` on Linux):

- `store.env` — mode, bind address, `BIRDESK_PUBLIC_URL`, `BIRDESK_SECRET_KEY` (256-bit AES-GCM key), `BIRDESK_REQUIRE_MFA`, optional `BIRDESK_VPS_RELAY_SERVER`, and `BIRDESK_VPS_PUBLIC_KEY`
- `smartassist.sqlite3` — customers, repair tickets, encrypted PIN fields (`AES-256-GCM` with ticket ID AAD), shop metadata, devices, sessions
- `store-auth.sqlite3` — local staff users (`Argon2id`), sessions, TOTP secrets, audit events
- `initial-admin.txt` — first-boot admin username/password notice created when bootstrapped headless

## CLI Commands

```sh
# Auto-bootstrap Standalone mode and start serving http://127.0.0.1:8095/smartassist/
smartassist-store

# Explicit Standalone initialization
smartassist-store init-standalone <DATA_DIR> [--admin <USER> --password <PASS>]

# Multi-platform LAN initialization
smartassist-store init-network <DATA_DIR> [--bind 0.0.0.0:8095 --public-url http://192.168.1.50:8095]

# Run configured store
smartassist-store run <DATA_DIR>

# Switch Standalone <-> Network mode while preserving encryption keys and VPS options
smartassist-store mode <DATA_DIR> <standalone|network> [--bind <IP:PORT>] [--public-url <URL>]

# Import an existing SmartAssist SQLite database and seal plaintext PINs
smartassist-store import-legacy <DATA_DIR> <SOURCE_SQLITE_DB>

# Export / Import encrypted portable shop bundle (.bsa) with PIN re-keying
smartassist-store export-archive <DATA_DIR> <OUT.bsa> --passphrase <PASSPHRASE>
smartassist-store import-archive <DATA_DIR> <IN.bsa> --passphrase <PASSPHRASE> [--replace-users]
```

## Store API Endpoints (`/birdesk/v1/store/*` & Auth)

- `GET /healthz`, `GET /readyz`
- `GET /birdesk/v1/auth/me`, `POST /birdesk/v1/auth/setup`, `POST /birdesk/v1/auth/login`, `POST /birdesk/v1/auth/logout`
- `GET /birdesk/v1/store/info` — current mode, bind, public URL, `require_mfa`, VPS relay metadata, counts
- `POST /birdesk/v1/store/mode` — admin mode toggle (`standalone` <-> `network`) persisted to `store.env`
- `POST /birdesk/v1/store/options` — admin live update of `require_mfa`, `vps_relay_server`, `vps_public_key` persisted to `store.env`
- `POST /birdesk/v1/store/export` — generate signed/encrypted `.bsa` archive
- `POST /birdesk/v1/store/import-archive` — verify AEAD `.bsa`, migrate DB, and re-key PINs to the target store's `BIRDESK_SECRET_KEY`

## Build & Test

```sh
cargo test -p smartassist-store
cargo build --release -p smartassist-store
```
