# `birdesk-server` — native integrated server and relay

`infra/server` builds one Rust executable, with two distinct runtime profiles:

| Profile | Runtime |
|---|---|
| `monolith` | Public portal, SmartAssist, operator identity, MFA broker, device enrollment, signed session accounting, rendezvous and relay in one process |
| `relay` | Rendezvous/NAT traversal and encrypted fallback transport, without the Store CRM database or the integrated management broker |

A separate Store and relay do not provide the monolith’s enrollment, admission
and signed telemetry integration. Relay infrastructure can observe peer addresses
and connection metadata even when session content is encrypted. The local Store
has its own authentication authority.

## Build and install directly on Linux

Use the native builder from the source root, as a regular user after preparing
the system prerequisites in [BUILD.md](../../docs/BUILD.md):

```sh
scripts/build-native-server.sh --check
scripts/build-native-server.sh --output dist/server/birdesk-native-local
```

The builder uses locked Rust/frontend dependencies and patched system libsodium.
The runtime bundle records its binaries, hashes, architecture, distribution and
linked libraries. Install only on a compatible target.

Generate the configuration, inspect the plan, then perform the explicit
privileged installation described in [INSTALLAZIONE.md](../../docs/INSTALLAZIONE.md)
and the [production runbook](../../docs/INSTALLAZIONE.md). Service profiles
have independent paths:

| Profile | Environment | Data | Active executable | Service |
|---|---|---|---|---|
| `monolith` | `/etc/birdesk/monolith.env` | `/var/lib/birdesk/monolith` | `/opt/birdesk/monolith/current/birdesk-server` | `birdesk-monolith.service` |
| `relay` | `/etc/birdesk/relay.env` | `/var/lib/birdesk/relay` | `/opt/birdesk/relay/current/birdesk-server` | `birdesk-relay.service` |

Caddy runs as a native host service. The installer writes a profile snippet for
review and import into the host Caddyfile; it does not overwrite that file or
start the ingress implicitly. The monolith’s HTTP listener remains on loopback.
Monolith and relay cannot share the same transport ports on one host.

## First start and maintenance

Installation does not start the service. Import an existing SmartAssist archive
before the first start, or explicitly initialize an empty installation:

```sh
sudo python3 scripts/install_native.py start --profile monolith --initialize-empty
```

Use that flag only for an intentional empty database. After a successful import,
start without it. The installer/runbook maintenance path preserves the configured
service account and environment; do not run an independent process against the
managed data directory with different keys or file ownership.

For manually administered development instances outside the managed service,
the executable retains its native CLI:

```sh
birdesk-server init <DATA_DIR> https://assistenza.tuodominio.it
BIRDESK_ENV_FILE=<DATA_DIR>/birdesk.env birdesk-server

birdesk-server relay-init <RELAY_DATA_DIR> relay.tuodominio.it
BIRDESK_ENV_FILE=<RELAY_DATA_DIR>/vps.env birdesk-server relay
```

`import-smartassist`, `snapshot` and `proof` are offline commands using the same
configuration and data owner. `snapshot` covers the SmartAssist domain, not the
whole installation. Complete recovery needs all identity/control/CRM databases,
configuration, keys and any published release files.

## Lifecycle and assets

Each running server or offline maintenance command holds an OS lock in its data
directory. Stop the service before offline administration. Malformed or unreadable
Ed25519 identity keys stop startup instead of being silently replaced.

Unexpected exit of a native component terminates the monolith so the supervisor
can restart a complete application. Shutdown drains HTTP and stops the component
runtimes. Expired authentication/rate-limit state is pruned separately from
business records and audit history.

Frontend assets are staged through an allowlist and embedded into the executable;
development dependencies, tests and private configuration are excluded. Mutable
assets use ETag revalidation; content-hashed assets use immutable caching.
Frontend changes therefore require a new server build.

The legacy command console on native traffic ports is disabled by default.
`BIRDESK_ENABLE_LEGACY_RELAY_CONSOLE=1` is for intentional local diagnostics only.
WebSocket transport belongs behind the WSS ingress. Validate service startup,
firewall, TLS, backups and remote transport on the target host; source regression
results do not substitute for deployment acceptance.
