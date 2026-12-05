# `birdesk-control` — Identity Broker, MFA, Sessions & Signed Release Catalog

`infra/control` (`birdesk-control`) implements the security broker embedded into the full `birdesk-server` monolith:

- **Native Authentication Broker (`auth.rs`)** — wraps loopback native API login, binds sessions to HTTP-only CSRF-protected cookies (`28,800s` TTL), and supports header-only WebView SSO handoff (`/birdesk/v1/auth/native-session`) without secrets in URLs.
- **Two-Factor Authentication (`mfa.rs`)** — RFC 6238 TOTP enrollment, AES-encrypted secret storage, and 8 single-use recovery codes.
- **Signed Device Telemetry (`events.rs`)** — canonical `birdesk-event-v1` Ed25519 signature verification (`session_started`, `session_heartbeat`, `session_ended`) correlated against explicit authorization grants.
- **Public Support & Releases (`lib.rs`)** — rate-limited support ticket intake (`/birdesk/v1/public/requests`), public Lite/authenticated Technician signed release manifest verification (`BIRDESK_RELEASE_PUBLIC_KEY`).

## Build & Test

```sh
cargo test -p birdesk-control
```
