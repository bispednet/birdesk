# birdesk Build, Configuration & Packaging Scripts (`scripts/`)

| Script | Language | Purpose |
|---|---|---|
| **`build-client.ps1`** | PowerShell | Prepares relay/API/public-key configuration via `clients/policy/prepare.py`, compiles Windows x64 `birdesk Lite` (`birdesk-lite`) or `birdesk Technician`, stages dependencies/WebView2 loader, and optionally signs with Authenticode (`Production`). Outputs to `dist/native/<edition>/`. |
| **`configure.py`** | Python 3 | Generates hardened production `.env` secrets and Caddyfile parameters for full monolith deployments (`infra/deploy/compose.yaml`). |
| **`release.py`** | Python 3 | Manages Ed25519 signing keys (`keygen`) and creates signed client release catalogs (`publish`) after verifying Authenticode signatures and acceptance JSON gates (`clients/policy/verify_release.py`). |
| **`package_source.py`** | Python 3 | Produces verified, secret-free source distribution bundles (`.zip`) and `SOURCE_MANIFEST.json`, validating every required source file and blocking private SQLite DB leakage. |
| **`dev_stack.mjs`** | Node.js | Local developer runner creating ephemeral dev state (`.dev-state/`) with Vite + Rust monolith hot testing. |
