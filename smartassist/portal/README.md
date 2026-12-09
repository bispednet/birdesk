# birdesk Public Portal (`smartassist/portal`, `@birdesk/web`)

Static React + Vite frontend embedded into `birdesk-server` for the customer-facing portal (`/`), client downloads (`/download`), support ticket intake (`/support`), ticket conversation tracking (`/track`), and privacy policy (`/privacy`). Operator routes (`/console`, `/smartassist`) redirect automatically to `/smartassist/`.

## Features

- **Bilingual IT / EN UI (`src/i18n.tsx`)**: Instant Italian / English switcher (`birdesk-lang` localStorage, `?lang=` override, OS fallback) translating all headings, forms, FAQs, statuses, API error messages, and Edition guidance cards.
- **Dark / Light Theme (`src/ui.tsx`)**: Synced with `theme-init.js` and `bisped-theme`.
- **Editions & Architecture Clarity**: Documents both `birdesk Lite` (portable immediate assistance) and `birdesk Technician` (full desktop app + local `Standalone`/`LAN` SmartAssist Store integration + P2P / VPS zero-knowledge relay).
- **Strict Build Verification**: Compiled cleanly with TypeScript 7 + Vite 8 and unit-tested for safe `birdesk://` URIs, download URL sanitization, SHA-256 verification gates, and language normalization.

## Commands

```sh
npm --prefix smartassist/portal ci --ignore-scripts
npm --prefix smartassist/portal run build
npm --prefix smartassist/portal test
```

## Reliability and privacy

The support form generates an idempotency UUID per payload and retains it in memory for manual retries while the same form remains open. Mutations are never retried automatically. Tracking lookup and replies send private tokens in JSON bodies, and changing the tracking code immediately hides the previous ticket. Fetch requests reject redirects and malformed successful JSON. Token and customer data are not persisted to browser storage.

Verification scope and platform limits are described in [COLLAUDO.md](../../docs/COLLAUDO.md).
