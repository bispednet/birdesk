# birdesk build, installation and release scripts

The server distribution runs native Rust binaries, with host systemd services
and Caddy. Start with the [production runbook](../docs/INSTALLAZIONE.md).

| Script | Runtime | Purpose |
|---|---|---|
| `build-native-server.sh` / `build_native_server.py` | POSIX shell + Python 3.11+ | Checks the native Linux toolchain/system libraries, builds locked frontend/Rust sources and produces a runtime bundle with hashes and dependency metadata. `--check` is a read-only preflight; `--output DIR`, `--jobs N` and `--offline` control the build. |
| `install_native.py` | Python 3.11+ | Plans, stages and installs the `monolith`, `store` or `relay` profile; validates the bundle and separates binaries, configuration and data. Installation does not start the service. First start and maintenance use explicit subcommands; see `--help` and the runbook. |
| `configure.py` | Python 3.11+ | Creates a private environment file for `monolith`, `store` or `relay`, with explicit hostname, TLS mode and fixed native service paths. Existing configuration is not silently replaced. |
| `verify.py` | Python 3 + toolchains under test | Runs source regression gates and saves an honest result/log per gate; `--quick` is a reduced scope, `--browser` adds Chromium flows. |
| `verify_build_support.py` | Python 3 + Rust | Exercises build configuration and runtime asset allowlist boundaries. |
| `build-server.ps1` | PowerShell | Builds the SmartAssist and Birdesk Server Windows installers. |
| `import_data.py` | Python 3.11+ | Builds and verifies the separate private customer/repair import ZIP. |
| `backup_native.py` | Python 3.11+ | Offline full-profile backup and verified restore into a new directory. |
| `build-client.ps1` | PowerShell | Prepares endpoint/key configuration and compiles Windows Lite or Technician, including Authenticode signing in Production mode. Outputs to `dist/native/<edition>/`. |
| `prepare_sodium.py` | Python 3.11+ | Prepares the pinned Windows libsodium dependency with provenance and integrity checks for the native client build. |
| `release.py` | Python 3.11+ | Creates Ed25519 catalog keys and publishes client packages only after Authenticode and exact-artifact acceptance checks. |
| `package_source.py` | Python 3.11+ | Builds source ZIPs and `SOURCE_MANIFEST.json`, excludes operational data/secrets and validates required files and fixtures. |
| `dev_stack.mjs` | Node.js | Starts a local Rust/Vite development workspace with temporary state; not a production service. |

## Native build and installation plan

Run the build as a regular user after preparing system prerequisites:

```sh
scripts/build-native-server.sh --check
scripts/build-native-server.sh --output dist/server/birdesk-native-local
python3 scripts/configure.py --profile monolith \
  --domain assistenza.tuodominio.it --email amministrazione@tuodominio.it \
  --output .deployment/monolith.env
python3 scripts/install_native.py install --profile monolith \
  --bundle dist/server/birdesk-native-local \
  --env-file .deployment/monolith.env --plan
```

Review the plan before the privileged install. Native service files live under
`infra/deploy/native/`; the installed profile uses `/etc/birdesk/PROFILE.env`,
`/var/lib/birdesk/PROFILE` and `/opt/birdesk/PROFILE/current/`. Import existing
CRM data before the first start, or explicitly initialize an empty installation.
Follow the runbook for TLS, startup, updates and restore operations. Never place
production environment files, private keys or customer databases in the source
or runtime bundle.
