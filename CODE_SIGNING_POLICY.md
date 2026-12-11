# Code Signing Policy

This policy governs the Authenticode code signing of official Windows binaries published for **Birdesk** and **SmartAssist** from the public repository [`bispednet/birdesk`](https://github.com/bispednet/birdesk).

## Signed Artifacts

When signed releases are published, Windows Authenticode signatures apply exclusively to build outputs compiled directly from clean commits in `bispednet/birdesk`:

- `birdesk-lite-<version>-windows-x64*.exe`
- `birdesk-technician-<version>-windows-x64*.exe`
- `SmartAssist-Setup-<version>-windows-x64*.exe`
- `BirdeskServer-Setup-<version>-windows-x64*.exe`
- First-party DLL and PowerShell helper payloads bundled inside the official release pipeline

Development preview builds produced without a verified code-signing token or certificate are explicitly labeled `UNSIGNED-DEVELOPMENT` in both filenames and build manifests.

## Roles and Responsibilities

- **Maintainers (`bispednet`)**: Review all source changes, manage release tags, trigger official release builds, and publish verified release artifacts.
- **Approvers**: Only authorized repository maintainers (`bispednet`) can approve signing requests or release promotions for public distribution binaries.
- **Privacy & Security**: This project does not transfer personal data, credentials, or shop/customer databases outside the user's explicit remote desktop or local store workflow. Private operational deployments and database backups remain excluded from public source archives and Windows installers (`data_included: false`).

## Supported Signing Workflows

1. **Certum Open Source / SimplySign Cloud Token**:
   Set `BIRDESK_SIGNING_THUMBPRINT` to the SHA-1 certificate thumbprint and sign in to SimplySign Desktop before invoking `scripts/build-windows-downloads.ps1 -Mode Production`. Signatures use SHA-256 and RFC 3161 timestamping (`http://time.certum.pl`, overridable via `BIRDESK_TIMESTAMP_URL`).
2. **SignPath Foundation (Open Source Program)**:
   For automated CI-signed releases on GitHub Actions using the SignPath Foundation program: *Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org)*.
3. **Ephemeral PFX Secret (CI/Release Pipeline)**:
   Process-scoped `BIRDESK_SIGNING_PFX_BASE64` and `BIRDESK_SIGNING_PFX_PASSWORD` cleared from child build processes before compiling dependencies.
