# `smartassist-core` — Domain Library, Cryptography & Danea Easyfatt XML

`smartassist/core` provides the shared SQLite domain layer, Axum API routers, AES-256-GCM PIN encryption & re-keying, migration tooling, and Danea Easyfatt-XML exporter used by both `smartassist-store` and `birdesk-server`.

## Modules

- `src/lib.rs` — `SmartAssist` core handle (`open`, `open_read_only`, `pool`, `export_snapshot`, `data_proof`) and Axum private/public router wiring
- `src/crypto.rs` — `AES-256-GCM` PIN sealing/unsealing using ticket ID as Associated Data
- `src/migration.rs` — zero-loss SQLite migration (`import_legacy`), strict column/NULL/SHA-256 verification, and cross-store `rekey_database_file` / `rekey_encrypted_pins`
- `src/billing.rs` — Danea Easyfatt-XML generator validated against `schema/easyfatt-xml.xsd`
- `src/legacy.rs` — offline JSONL normalization/import helpers
- `src/bin/smartassist-tool.rs` — standalone CLI utility (`import-sqlite`, `snapshot`, `export-csv`, `proof`, `sync-jsonl`, `analyze-jsonl`)

## Build & Test

```sh
cargo test -p smartassist-core
cargo build -p smartassist-core --bin smartassist-tool
```

## Release audit

Verification scope and platform limits are described in [COLLAUDO.md](../../docs/COLLAUDO.md).
