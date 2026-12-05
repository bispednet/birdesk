<div align="center">

<img src="branding/birdesk-wordmark.svg" alt="birdesk — bisped remote desktop" width="380" />

<h3>Piattaforma unificata di teleassistenza cifrata &amp; gestionale laboratorio SmartAssist</h3>

[![Rust](https://img.shields.io/badge/Rust-1.100.1-000000?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![Flutter](https://img.shields.io/badge/Flutter_%2F_Dart-3.24-02569B?style=for-the-badge&logo=flutter&logoColor=white)](https://flutter.dev/)
[![SQLite](https://img.shields.io/badge/SQLite-WAL_%2B_AES--256--GCM-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![License](https://img.shields.io/badge/License-AGPL--3.0-C9000A?style=for-the-badge)](LICENSE)

</div>

---

**birdesk** (`bisped remote desktop`) è una suite integrata a **quattro sottosistemi** che unisce il **gestionale assistenza tecnica (SmartAssist)** con il **desktop remoto cifrato (birdesk Technician &amp; birdesk Lite)** e la **relativa infrastruttura di rete e identità**.

Progettata attorno al principio di **minima esposizione dei dati**: il trasporto remoto può funzionare in modalità **Zero-Knowledge** su una VPS minimale, mentre anagrafiche clienti, schede di riparazione, PIN dei dispositivi e fatturazione XML restano esclusivamente nella rete locale o nella postazione del negozio.

<div align="center">
  <img src="docs/assets/repo-topology.svg" alt="Struttura modulare del monorepo birdesk" width="900" />
</div>

---

## I Quattro Componenti del Prodotto

| Sottosistema | Directory | Ruolo | Componenti Principali |
|---|---|---|---|
| **1. Gestionale Assistenza** | [`smartassist/`](smartassist/) | CRM riparazioni, accettazione, consuntivi, ricevute A4, portale tracciamento, portale clienti | [`core`](smartassist/core/) (`smartassist-core`), [`store`](smartassist/store/) (`smartassist-store`), [`workspace`](smartassist/workspace/), [`portal`](smartassist/portal/) |
| **2. Client Teleassistenza Completo** | [`clients/native/`](clients/native/) | Client staff multipiattaforma (Windows, Linux, Android): controllo multi-finestra, trasferimento file, elevazione UAC, WebView SmartAssist integrata | Motore nativo + UI Flutter (`birdesk Technician`) |
| **3. Client Cliente Solo Ricezione** | [`clients/native/`](clients/native/) + [`clients/policy/`](clients/policy/) | Client leggero per ricevere supporto in sicurezza con password temporanea a rotazione e blocco compilativo delle connessioni in uscita | Feature Cargo `birdesk-lite` (`birdesk Lite`) + controlli [`policy`](clients/policy/) |
| **4. Infrastruttura &amp; Server** | [`infra/`](infra/) | Motore P2P Rendezvous (`21116`) &amp; Relay cifrato (`21117`), broker autenticazione/MFA, telemetria firmata e stack Docker/Caddy | [`server`](infra/server/) (`birdesk-server`), [`control`](infra/control/) (`birdesk-control`), [`relay-engine`](infra/relay-engine/), [`deploy`](infra/deploy/) |

---

## Architettura di Funzionamento

<div align="center">
  <img src="docs/assets/architecture-overview.svg" alt="Topologie operative: Split Zero-Knowledge e Monolite HTTPS" width="900" />
</div>

### Profilo 1 — Architettura Separata Zero-Knowledge *(Consigliata per negozi e laboratori)*

1. **VPS Minimale P2P/Relay (`birdesk-server relay`)**: gestisce esclusivamente NAT hole-punching (`21116/tcp+udp`, `21115/tcp`) e relay cifrato di fallback (`21117/tcp`) con chiavi `id_ed25519` e grant effimeri da 60 secondi. **Sulla VPS non risiedono anagrafiche clienti, schede di riparazione, PIN o password degli operatori.**
2. **SmartAssist Store locale (`smartassist-store`)**: gira dentro il laboratorio o negozio:
   - **`standalone`** (`127.0.0.1:8095`): postazione singola di banco senza configurazioni esterne.
   - **`network`** (`0.0.0.0:8095` o TLS `:8443` tramite [`infra/deploy/store-network`](infra/deploy/store-network/README.md)): server LAN condiviso in sicurezza fra più postazioni Windows, Linux, macOS e Android (evitando di esporre SQLite WAL su cartelle SMB/NAS).
   - **Migrazione `.bsa`**: archivi portatili cifrati e autenticati per trasferire database e PIN tra postazione singola e server LAN con ri-cifratura automatica sulla chiave del server di destinazione.

### Profilo 2 — Monolite HTTPS Unificato (`birdesk-server`)

Un singolo binario Rust dietro [`Caddy TLS`](infra/deploy/Caddyfile) che integra nello stesso processo: portale pubblico clienti (`/`), gestionale `/smartassist/`, broker identità `birdesk-control`, dominio `smartassist-core`, motore rendezvous/relay e API loopback interna (`127.0.0.1:21114`).

---

## Precauzioni e Garanzie di Sicurezza

<div align="center">
  <img src="docs/assets/security-flow.svg" alt="Livelli di sicurezza defense-in-depth in birdesk" width="900" />
</div>

- **Separazione compilativa `birdesk Lite` vs `Technician`**: con `--features birdesk-lite` il core Rust rifiuta connessioni in uscita da UI, CLI (`--connect`, `--file-transfer`, ecc.), URI (`birdesk://`) e cambio lato. La password di sessione è temporanea e ruota alla riapertura del servizio; l'installazione come servizio non attiva password fisse non presidiate.
- **Identità di rete compilata e Peer Pinning**: `clients/policy/prepare.py` e `clients/native/build.rs` rifiutano placeholder, domini esterni o server pubblici di test. Il motore rendezvous rifiuta sostituzioni di chiave pubblica Ed25519 su un ID già registrato, anche a parità di IP/NAT.
- **Ammissione Relay e Blocco Tunnel API**: i tunnel relay richiedono grant effimeri (`60 s`) rilasciati solo tramite `X-Birdesk-Bridge-Key` verso l'autorità interna (`/birdesk/v1/internal/authorize`). Il proxy HTTP sul protocollo nativo risponde sempre `403` per impedire l'aggiramento del broker MFA.
- **Isolamento WebView e Zero Token in URL/JS**: `birdesk Technician` confina la WebView integrata (`WebView2` / `WebKitGTK` / `Android WebView`) al solo origin HTTPS configurato, disabilita bridge JS/popup/fotocamera/file locali, scambia la sessione tramite header singolo su `GET /birdesk/v1/auth/native-session` e limita i download alle sole route CSV/XML (`<= 25 MiB`).
- **Autenticazione, MFA e Protezione Web**: password con `Argon2id`, 2FA TOTP RFC 6238 con 8 codici di recupero monouso, cookie `HttpOnly` con verifica `Origin` e `X-CSRF-Token`, limitazione dei tentativi su login, challenge MFA e ticket pubblici (scadenza 90 giorni), CSP rigorosa (`script-src 'self'`) su portale e workspace.
- **Cifratura PIN &amp; Telemetria Firmata**: i codici/PIN dei dispositivi in riparazione sono cifrati a riposo con `AES-256-GCM` e Associated Data legata all'ID intervento (`birdesk:aes256gcm:v1:...`) e omessi dalle tabelle di elenco. Le durate fatturabili derivano esclusivamente da eventi firmati Ed25519 dal ricevente (`birdesk-event-v1`).
- **Verifica Release a Doppia Firma &amp; Igiene Segreti**: `scripts/release.py` richiede firma Windows **Authenticode** valida + evidenze di accettazione + firma offline **Ed25519** del catalogo (`BIRDESK_RELEASE_PUBLIC_KEY`). Database operativi, `dati-riservati/`, `.env` e chiavi `id_ed25519` restano rigorosamente esclusi da `.gitignore`.

Approfondimento completo in **[`docs/SECURITY.md`](docs/SECURITY.md)**.

---

## Struttura del Repository &amp; Moduli

| Directory / File | Descrizione | Documentazione |
|---|---|---|
| [`smartassist/core/`](smartassist/core/) | Dominio SQLite CRM, cifratura `AES-256-GCM`, migrazione senza perdite, Danea Easyfatt XML, CLI `smartassist-tool` | [README](smartassist/core/README.md) |
| [`smartassist/store/`](smartassist/store/) | Server autonomo negozio (`Standalone` / `LAN`), opzioni live, export/import `.bsa` | [README](smartassist/store/README.md) |
| [`smartassist/workspace/`](smartassist/workspace/) | Gestionale tecnici IT/EN, tema Chiaro/Scuro, ricevute A4, nessuna logica inline | [README](smartassist/workspace/README.md) |
| [`smartassist/portal/`](smartassist/portal/) | Portale pubblico clienti React 19 + TypeScript + Vite (`/` / `/download` / `/support` / `/track` / `/privacy`) | [README](smartassist/portal/README.md) |
| [`clients/native/`](clients/native/) | Sorgenti client nativi Rust + Flutter per `birdesk Technician` e `birdesk Lite` | [PLATFORM_MATRIX](clients/policy/PLATFORM_MATRIX.md) |
| [`clients/policy/`](clients/policy/) | Policy edizioni, preflight `prepare.py`, contratto Rust/Dart, test URI &amp; accettazione | [README](clients/policy/README.md) |
| [`infra/server/`](infra/server/) | Binario unificato `birdesk-server` (`relay` minimale e monolite completo) | [README](infra/server/README.md) |
| [`infra/control/`](infra/control/) | Broker identità, TOTP 2FA, telemetria Ed25519, verifica manifest release | [README](infra/control/README.md) |
| [`infra/relay-engine/`](infra/relay-engine/) | Motore ablativo Rendezvous/Relay P2P + API identità loopback | [src/lib.rs](infra/relay-engine/src/lib.rs) |
| [`infra/deploy/`](infra/deploy/) | Dockerfile multi-stage, Docker Compose (VPS Relay, Store LAN, Monolite) &amp; Caddyfile | [README](infra/deploy/README.md) |
| [`branding/`](branding/) | Wordmark vettoriale `birdesk` minuscolo (chiaro/scuro), icone, loader PNG &amp; design token bisped | [README](branding/README.md) |
| [`scripts/`](scripts/) | `build-client.ps1`, `configure.py`, `release.py`, `package_source.py`, `dev_stack.mjs` | [README](scripts/README.md) |
| [`docs/`](docs/) | Manuale operativo IT/EN, riferimento opzioni, API HTTP, guida build Windows e sicurezza | [MANUAL](docs/MANUAL.md) |

---

## Avvio Rapido &amp; Verifica Locale

### 1. Portale &amp; Workspace Frontend

```sh
npm --prefix smartassist/portal ci --ignore-scripts
npm --prefix smartassist/portal test
npm --prefix smartassist/portal run build

npm --prefix smartassist/workspace run check
npm --prefix smartassist/workspace test
```

### 2. Test Backend Rust &amp; Contratto Client

```sh
# Imposta il fixture SQLite vuoto per le verifiche SQLx compile-time:
export DATABASE_URL="sqlite://$(pwd)/infra/relay-engine/db_v2.sqlite3"

cargo test -p smartassist-store
cargo test -p smartassist-core
cargo test -p birdesk-control
cargo test --no-default-features -p birdesk-relay-engine --lib
cargo check -p birdesk-server

# Verifica entrambe le edizioni native (Technician & Lite) e telemetria Ed25519:
BIRDESK_RENDEZVOUS_SERVER=127.0.0.1:21116 \
BIRDESK_RELAY_SERVER=127.0.0.1:21117 \
BIRDESK_PUBLIC_KEY=test-public-key \
  cargo test --manifest-path clients/policy/native-contract-check/Cargo.toml
BIRDESK_RENDEZVOUS_SERVER=127.0.0.1:21116 \
BIRDESK_RELAY_SERVER=127.0.0.1:21117 \
BIRDESK_PUBLIC_KEY=test-public-key \
  cargo test --manifest-path clients/policy/native-contract-check/Cargo.toml --features birdesk-lite
```

*(Su Windows PowerShell impostare le variabili con `$env:DATABASE_URL="sqlite://C:/percorso/infra/relay-engine/db_v2.sqlite3"`).*

---

## Documentazione Operativa (`docs/`)

- **[Architettura Sicurezza &amp; Precauzioni (`docs/SECURITY.md`)](docs/SECURITY.md)** — Analisi dettagliata dei confini di sicurezza, crittografia e mitigazioni
- **[Manuale Operativo Completo (`docs/MANUAL.md`)](docs/MANUAL.md)** — Setup VPS Relay, Store Standalone/LAN, migrazioni `.bsa` e uso quotidiano (IT + EN)
- **[Riferimento Opzioni (`docs/OPTIONS_REFERENCE.md`)](docs/OPTIONS_REFERENCE.md)** — Tutte le variabili, UI toggles e parametri di configurazione (IT + EN)
- **[Architettura Sistema (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md)** · **[Deployment (`docs/DEPLOYMENT.md`)](docs/DEPLOYMENT.md)** · **[Riferimento API HTTP (`docs/API.md`)](docs/API.md)**
- **[Guida Cliente Lite (`docs/USER_GUIDE.md`)](docs/USER_GUIDE.md)** · **[Guida Tecnici (`docs/ADMIN_GUIDE.md`)](docs/ADMIN_GUIDE.md)** · **[Matrice Funzioni (`docs/FEATURES.md`)](docs/FEATURES.md)**
- **[Build &amp; Firma Windows (`docs/WINDOWS.md`)](docs/WINDOWS.md)** · **[Sviluppo &amp; Test (`docs/DEVELOPMENT.md`)](docs/DEVELOPMENT.md)** · **[Rapporto Verifiche (`docs/VERIFICATION.md`)](docs/VERIFICATION.md)**

---

## Licenza

Distribuito sotto licenza **GNU Affero General Public License v3.0** ([`LICENSE`](LICENSE)). Vedere [`NOTICE`](NOTICE) per i dettagli di attribuzione dei moduli nativi e di rete derivati.
