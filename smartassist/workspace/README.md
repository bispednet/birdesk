# SmartAssist Technician Workspace (`smartassist/workspace`)

Static, security-hardened management UI embedded directly into both `smartassist-store` and `birdesk-server` and served at `/smartassist/` (with public repair tracking at `/smartassist/track.html`).

## Key Features

- **Bilingual IT / EN Switching (`i18n.js`)**: Instant UI language switching across the navigation, interventions list, filters, modals, printable dual A4 receipts, customer tracking portal, and login/setup screens, persisted in `birdesk-lang`.
- **bisped Dark / Light Theme (`theme.js`)**: Unified CSS palette with SVG dual wordmarks persisted in `bisped-theme`.
- **Default Interventions View**: Opens on **Interventi / Interventions** sorted newest-first (`Remote / Teleassistenza` intentionally last), with default `25` rows/page (`50` and `100` selectable or configurable globally in **Opzioni / Options** via `birdesk-page-size`).
- **Curated Options & Shop Admin Hub (`#security`)**:
  - Interface Language (`IT` / `EN`), Theme (`Dark` / `Light`), Default interventions per page (`25`/`50`/`100`)
  - Two-Factor TOTP enrollment & recovery codes
  - Shop header & WhatsApp template modal (`shopModal`)
  - Autonomous Store controls (`Standalone` `127.0.0.1` <-> `LAN Server` `0.0.0.0`, `require_mfa`, optional `vps_relay_server` / `vps_public_key`, and encrypted `.bsa` Archive Export / Import with PIN re-keying)
  - Operator management (`adminUsers`)
- **Zero-Inline Security Policy**: Enforced via unit tests—no inline scripts, no inline `on*=` attributes, no `eval`, and zero persistent storage access inside `auth.js`.

## Verification

```sh
npm --prefix smartassist/workspace run check
npm --prefix smartassist/workspace test
```
