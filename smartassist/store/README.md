# `smartassist-store` — autonomous native shop server

Store runs the SmartAssist CRM, repairs, tracking, local operator accounts, TOTP
MFA and authenticated encrypted `.bsa` archives. Its data belongs to the selected
shop installation. It does not expose native device enrollment, signed event
ingestion or relay admission authority; VPS metadata does not add the integrated
remote-session workflow supplied by the monolith.

## Operating modes

| Mode | HTTP listener | Intended use |
|---|---|---|
| `standalone` | Loopback, normally `127.0.0.1:8095` | One workstation running a Store executable built for its operating system |
| Managed LAN `store` | `127.0.0.1:8095`, behind native host Caddy HTTPS `8443` | Shared browser access to the shop server, with Secure cookies and mandatory MFA |

Keep SQLite on the local disk of the server running Store. Workstations access
the application, not database files shared over SMB/NFS.

## Managed Linux installation

From the source root, prepare the dependencies described in
[BUILD.md](../../docs/BUILD.md), then run as a regular user:

```sh
scripts/build-native-server.sh --check
scripts/build-native-server.sh --output dist/server/birdesk-native-local
python3 scripts/configure.py --profile store --domain smartassist.local \
  --tls internal --output .deployment/store.env
python3 scripts/install_native.py install --profile store \
  --bundle dist/server/birdesk-native-local --env-file .deployment/store.env --plan
```

Review the plan, perform the privileged installation and configure the native
Caddy ingress as described in [INSTALLAZIONE.md](../../docs/INSTALLAZIONE.md) and the
[runbook](../../docs/INSTALLAZIONE.md). Installation does not start a service.
Import an existing shop before first start, or explicitly create an empty one.
Resolve the hostname on each workstation and install the verified Caddy local CA
before opening `https://smartassist.local:8443/smartassist/`.

| Element | Managed path |
|---|---|
| Service/account | `birdesk-store.service` / `birdesk-store` |
| Environment | `/etc/birdesk/store.env` |
| Data | `/var/lib/birdesk/store` |
| Active binary | `/opt/birdesk/store/current/smartassist-store` |
| Caddy snippet | `/etc/caddy/birdesk/store.caddy` |

The process environment overrides `store.env` inside the data directory. Coordinate
managed network/security changes with the service configuration rather than
expecting a browser edit to overwrite the systemd environment.

## Data and first administrator

The data directory contains:

- `store.env`: persisted Store configuration, encryption key and optional relay metadata.
- `smartassist.sqlite3`: CRM, repairs, shop settings and domain records.
- `store-auth.sqlite3`: local users with Argon2id passwords, sessions, MFA and security history.
- `initial-admin.txt`: created by `init-*` when it creates a generated administrator; not emitted by the browser setup flow.

`run` on a new directory prepares the browser setup wizard. `init-standalone` or
`init-network` creates an administrator unless `--wizard-setup` is supplied.
Change a generated password in Account before deleting its private initial file.
Complete MFA before opening access to other users when required by policy.

PIN encryption covers the structured repair PIN. SQLite is not encrypted in its
entirety; preserved legacy JSON, other columns and free-text notes may still hold
plaintext credentials. Protect disk, snapshots, configuration and backups.

## Direct workstation CLI

These commands assume a Store executable built for the workstation and available
on PATH. They apply to manually administered instances; managed service commands
must load the same profile configuration and run as the service account through
the maintenance procedure in the runbook.

```sh
smartassist-store init-standalone <DATA_DIR> --wizard-setup
smartassist-store run <DATA_DIR>
```

For controlled headless initialization use `--admin USER --password-file FILE`;
keep the file private. The no-argument command bootstraps the normal workstation
data location in Standalone mode. Mode/origin changes preserve keys and require
a restart; an existing installation must not be reinitialized with a fresh key.

At service stop, direct offline maintenance retains these commands:

```sh
smartassist-store import-legacy <DATA_DIR> <SOURCE_SQLITE_DB>
smartassist-store export-archive <DATA_DIR> <OUT.bsa> --passphrase-file <PRIVATE_FILE>
smartassist-store import-archive <DATA_DIR> <IN.bsa> --passphrase-file <PRIVATE_FILE>
```

Add `--replace-users` only to replace the operator database records covered by
the archive import. Import replaces CRM data and is not a merge or a complete
backup/restore of all history and configuration. The backend verifies content,
re-keys structured PINs and preserves recovery snapshots and a durable journal.
Cross-key user imports invalidate old recovery codes; generate new ones after
logging in. See the runbook for full backup and recovery.

## API and security

- `/healthz` and `/readyz` expose local health/readiness.
- `/birdesk/v1/auth/me`, `/auth/setup`, `/auth/login`, `/auth/logout` provide local session flows.
- `POST /birdesk/v1/auth/password` requires the current password and revokes sessions after the change; new passwords require at least 14 Unicode characters and at most 72 UTF-8 bytes.
- `POST /birdesk/v1/mfa/recovery/regenerate` verifies a current TOTP/recovery code and replaces the eight recovery codes.
- `require_mfa=true` limits incomplete enrollment to account/MFA routes before business data becomes available.
- `/birdesk/v1/store/info`, `/store/mode` and `/store/options` expose the active Store configuration and permitted changes.
- `/birdesk/v1/store/export` and `/store/import-archive` provide AEAD-encrypted archives; they do not add a separate publisher signature or replace full-system backups.
- `BIRDESK_PUBLIC_URL` must match the browser origin. Arbitrary Host aliases are rejected; loopback health probes remain available.
- Only one process may own the data directory. Stop the service for CLI maintenance, or use the protected HTTP archive operations during a maintenance window.

## Verification

```sh
export SODIUM_USE_PKG_CONFIG=1
cargo test --locked -p smartassist-store
```

The native builder compiles and packages Store together with the monolith and
`smartassist-tool`. The source regression report and runtime manifest identify
what was verified; platform builds and target-host acceptance remain separate.
