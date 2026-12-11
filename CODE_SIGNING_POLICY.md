# Code Signing Policy — Birdesk & SmartAssist

*English version followed by Italian translation / Versione inglese seguita dalla traduzione italiana.*

---

## English

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

This policy governs the Authenticode code signing of official Windows binaries published for **Birdesk** and **SmartAssist** from the public repository [`bispednet/birdesk`](https://github.com/bispednet/birdesk), maintained by **BISPED** (Piombino, Italy).

### Team Roles and Members

| Role | GitHub Account / Member | Responsibilities |
|---|---|---|
| **Maintainers / Committers** | `bispednet` | Author, review, and merge source changes; maintain CI build workflows. |
| **Reviewers** | `bispednet` | Verify commit cleanliness, source packaging checks, and automated test results. |
| **Approvers** | `bispednet` | Sole account authorized to approve official code signing requests and publish releases. |

### Privacy Policy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

Please read the full privacy policy at [PRIVACY.md](PRIVACY.md) and online at https://rd.bisped.net/privacy.php?lang=en.

### Signed Artifacts

When signed releases are published, Windows Authenticode signatures apply exclusively to binaries compiled directly from clean commits in `bispednet/birdesk`:

- `birdesk-lite-<version>-windows-x64*.exe`
- `birdesk-technician-<version>-windows-x64*.exe`
- `SmartAssist-Setup-<version>-windows-x64*.exe`
- `BirdeskServer-Setup-<version>-windows-x64*.exe`
- First-party DLL and PowerShell helper payloads bundled inside the official release pipeline

Development preview builds produced without a verified signing certificate are explicitly labeled `UNSIGNED-DEVELOPMENT` in both filenames and build manifests.

### Build Provenance & Signing Workflows

1. **SignPath Foundation (Open Source Program)**:
   Official GitHub Actions builds submit immutable artifacts directly from verified repository commits, subject to manual maintainer approval before signing.
2. **Certum Open Source / SimplySign Cloud Token**:
   Local operator builds using `BIRDESK_SIGNING_THUMBPRINT` with SHA-256 and RFC 3161 timestamping (`http://time.certum.pl`, overridable via `BIRDESK_TIMESTAMP_URL`).
3. **Ephemeral PFX Secret**:
   Process-scoped `BIRDESK_SIGNING_PFX_BASE64` and `BIRDESK_SIGNING_PFX_PASSWORD` cleared from child build processes before compiling third-party dependencies.

---

## Italiano

Firma gratuita del codice fornita da [SignPath.io](https://signpath.io), certificato emesso da [SignPath Foundation](https://signpath.org).

Questa policy disciplina la firma Authenticode dei file eseguibili Windows ufficiali di **Birdesk** e **SmartAssist** generati dal repository pubblico [`bispednet/birdesk`](https://github.com/bispednet/birdesk).

### Ruoli del team e membri

| Ruolo | Account GitHub / Membro | Responsabilità |
|---|---|---|
| **Maintainer / Committer** | `bispednet` | Sviluppo, revisione e aggiornamento dei sorgenti e delle pipeline CI. |
| **Reviewer** | `bispednet` | Verifica integrità del codice, controllo assenza dati privati ed esito test automatici. |
| **Approver** | `bispednet` | Unico responsabile autorizzato ad approvare le richieste di firma e pubblicare le release. |

### Informativa sulla privacy

Questo programma non trasferisce alcuna informazione ad altri sistemi in rete, se non su specifica richiesta dell'utente o della persona che lo installa o lo utilizza (*"This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it"*).

L'informativa completa è disponibile in [PRIVACY.md](PRIVACY.md) e online su https://rd.bisped.net/privacy.php.

### File coperti da firma digitale

Le firme Authenticode ufficiali si applicano esclusivamente ai binari compilati da commit puliti di `bispednet/birdesk`:

- `birdesk-lite-<version>-windows-x64*.exe`
- `birdesk-technician-<version>-windows-x64*.exe`
- `SmartAssist-Setup-<version>-windows-x64*.exe`
- `BirdeskServer-Setup-<version>-windows-x64*.exe`
- Librerie DLL e script PowerShell di prima parte inclusi nel pacchetto ufficiale

Le build di anteprima non firmate riportano esplicitamente il suffisso `UNSIGNED-DEVELOPMENT` nel nome del file e nei manifest.

### Flussi di compilazione e firma supportati

1. **SignPath Foundation (Programma Open Source)**: compilazione automatica su GitHub Actions da commit verificati, con approvazione manuale del maintainer.
2. **Certum Open Source / SimplySign**: firma locale tramite `BIRDESK_SIGNING_THUMBPRINT` con SHA-256 e marca temporale RFC 3161 (`http://time.certum.pl`).
3. **Certificato PFX effimero**: variabili di processo `BIRDESK_SIGNING_PFX_BASE64` e `BIRDESK_SIGNING_PFX_PASSWORD` rimosse dall'ambiente prima di compilare le dipendenze.
