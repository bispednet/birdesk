# `birdesk-control` — Identity Broker, MFA, Sessions & Signed Release Catalog

`infra/control` (`birdesk-control`) implements the security broker embedded into the full `birdesk-server` monolith:

- **Native Authentication Broker (`auth.rs`)** — wraps loopback native API login, binds sessions to HTTP-only CSRF-protected cookies (`28,800s` TTL), and supports header-only WebView SSO handoff (`/birdesk/v1/auth/native-session`) without secrets in URLs.
- **Two-Factor Authentication (`mfa.rs`)** — RFC 6238 TOTP enrollment, libsodium secretbox-encrypted secret storage (XSalsa20-Poly1305), and 8 single-use recovery codes.
- **Signed Device Telemetry (`events.rs`)** — canonical `birdesk-event-v1` Ed25519 signature verification (`session_started`, `session_heartbeat`, `session_ended`) correlated against explicit authorization grants.
- **Public Support & Releases (`lib.rs`)** — rate-limited support ticket intake (`/birdesk/v1/public/requests`), public Lite/authenticated Technician signed release manifest verification (`BIRDESK_RELEASE_PUBLIC_KEY`).

## Build & Test

```sh
cargo test -p birdesk-control
```

## Hardened account and support workflows

`BIRDESK_REQUIRE_MFA=true` grants an unenrolled account only a setup session: it can view its identity, log out, change its password and enroll MFA. Private business APIs, the native API proxy, Technician downloads and remote admission are unavailable until enrollment and a second-factor login are complete. Login and `/auth/me` expose `mfa_enrollment_required` for the workspace.

- `POST /birdesk/v1/auth/password` takes `current_password` and `new_password`; successful rotation revokes all native and broker sessions and pending MFA challenges. The native authority uses bcrypt: new passwords must have at least 14 Unicode characters and no more than 72 UTF-8 bytes.
- `POST /birdesk/v1/mfa/recovery/regenerate` takes a current `code` and atomically replaces all eight recovery codes.
- Public support creation accepts an optional UUID `Idempotency-Key`. Identical retries return the original result for 24 hours; changed input returns HTTP 409. The saved response is encrypted because it includes a tracking bearer token.
- Prefer `POST /birdesk/v1/track` and `/birdesk/v1/track/comments` with `token` in the JSON body. Legacy path routes remain compatible.
- Ticket and audit lists accept `limit` (1–500) and `offset`, returning `total` and `has_more`. Tickets also accept `q` and `status` and return `open_count`; comments are loaded only by the detail endpoint.

Verification scope and platform limits are described in [COLLAUDO.md](../../docs/COLLAUDO.md).
