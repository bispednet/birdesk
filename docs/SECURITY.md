# Architettura di Sicurezza e Precauzioni Operative — birdesk

Questo documento descrive le misure tecniche implementate in **birdesk** (`smartassist/`, `clients/`, `infra/`) e le precauzioni operative richieste in produzione.

<div align="center">
  <img src="assets/security-flow.svg" alt="Livelli di difesa in birdesk" width="880" />
</div>

---

## 1. Confine tra Client Nativo (`clients/native`) e WebView (`clients/policy`)

- **Edizione Cliente (`birdesk Lite`, feature `birdesk-lite`)**:
  - Tutte le azioni in uscita (chiamata verso peer, `--connect`, `--file-transfer`, `--rdp`, lanci tramite URL `birdesk://`, switch sides) sono bloccate in Rust tramite `crate::birdesk_policy::outbound_allowed()`, non solo nascoste nella UI Flutter (`clients/native/src/birdesk_policy.rs`, `clients/native/src/core_main.rs`).
  - La password di sessione è temporanea a 10 caratteri e viene ruotata alla riapertura del client con servizio attivo; installare il servizio Windows SCM non abilita alcuna password permanente predefinita.
- **Edizione Tecnico (`birdesk Technician`)**:
  - `clients/policy/prepare.py` e `clients/native/build.rs` impongono in compilazione la presenza di server dedicati e chiave pubblica Ed25519 esplicita (`BIRDESK_PUBLIC_KEY`), rifiutando placeholder (`CHANGE_ME`, `.invalid`) o server pubblici esterni.
  - Il lancio tramite deep link accetta esclusivamente `birdesk://connection/new/<ID>` (6–16 cifre). Qualsiasi query string (`?password=`), userinfo (`user@`) o frammento (`#token`) viene respinto prima dell'avvio nativo (`management_policy.dart`, `core_main.rs`).
- **Isolamento WebView**:
  - La finestra/widget integrato (`WebView2` su Windows, `WebKitGTK` su Linux, `WebView` su Android) consente la navigazione esclusivamente sull'origin HTTPS configurato (schema + host + porta esatti).
  - Lo scambio sessione SSO avviene tramite header `Authorization: Bearer ...` sul solo caricamento iniziale di `GET /birdesk/v1/auth/native-session` che emette un cookie `HttpOnly` con redirect `303` a `/smartassist/`. Nessun token bearer viene esposto a `window`, `localStorage` o parametri URL.
  - Fotocamera, microfono, oggetti bridge JavaScript su Windows, popup e accesso `file://` restano disabilitati.
  - I download dal gestionale sono ristretti alle sole route concordate (`/birdesk/v2/reports/export.csv` e `/birdesk/v2/billing/exports/{id}/xml`), senza seguire redirect HTTP, con tetto di `25 MiB` e salvataggio su finestra di sistema / Android SAF con nomi file fissi lato client (`birdesk-assistenza.csv`, `birdesk-danea-<id>.xml`).

---

## 2. Sicurezza Rete, Rendezvous e Relay (`infra/relay-engine`, `infra/control`)

- **Crittografia End-to-End &amp; Pinning Ed25519**:
  - I client autenticano il rendezvous/relay mediante `BIRDESK_PUBLIC_KEY` (`id_ed25519.pub`); le connessioni che non completano il key exchange autenticato falliscono esplicitamente.
  - Il database `db_v2.sqlite3` fissa (`pin`) l'ID dispositivo alla sua prima chiave pubblica Ed25519: un tentativo UDP di sostituire la chiave pubblica dallo stesso NAT o con lo stesso UUID viene respinto (`infra/relay-engine/src/rendezvous_server.rs`, verificato in `tests/integration/monolith_http.py`).
- **Ammissione Relay a Grant Effimeri (`infra/relay-engine/src/birdesk_authz.rs`)**:
  - Il server rendezvous/relay non si fida mai del solo bearer inviato dal client sul socket di trasporto: prima di concedere il tunnel verifica l'autorizzazione presso `/birdesk/v1/internal/authorize` autenticandosi con il segreto locale `X-Birdesk-Bridge-Key` (`BIRDESK_BRIDGE_KEY`).
  - L'eventuale richiesta `HttpProxyRequest` sul protocollo nativo viene sempre rifiutata con `HTTP 403` per impedire il bypass del broker 2FA.
  - I reverse proxy esterni (`infra/deploy/Caddyfile`) bloccano con `404` ogni accesso pubblico a `/birdesk/v1/internal/*`.
- **Loopback Isolation (`infra/server/src/main.rs`)**:
  - Nel monolite l'API interna di identità (`birdesk-identity-api`) ascolta solo su `127.0.0.1` con un segreto di processo effimero generato in memoria; tutte le richieste esterne passano attraverso `birdesk-control` e i relativi controlli MFA.
  - Le comunicazioni in modalità `relay` sulla VPS ospitano esclusivamente chiavi pubbliche dei peer e grant da 60 secondi (`relay-grants.sqlite3`), senza alcun database clienti o credenziale di laboratorio.

---

## 3. Autenticazione Operatori, MFA, Rate-Limit &amp; Anti-XSS (`infra/control`, `smartassist/`)

- **Credenziali e Sessioni**:
  - Password degli operatori sottoposte ad hashing `Argon2id`; lunghezza minima applicata lato creazione utenti amministrativi.
  - Cookie di sessione `HttpOnly` con percorso `Path=/` e durata limitata (`28.800 s` nel monolite); su connessioni HTTPS è impostato il flag `Secure`.
  - Tutte le mutazioni autenticate richiedono header `X-CSRF-Token` corrispondente alla sessione attiva e rifiutano richieste con header `Origin` estraneo all'origin del server (`HTTP 403`).
  - La disabilitazione di un utente o la modifica del suo stato TOTP revoca immediatamente tutte le sessioni e i token esistenti.
- **2FA TOTP (RFC 6238)**:
  - I segreti TOTP sono cifrati a riposo nel database tramite la chiave server (`BIRDESK_SECRET_KEY`).
  - L'attivazione rilascia 8 codici di recupero monouso; il riutilizzo di un challenge MFA o codice di recupero già consumato viene rifiutato.
- **Protezione Portale Pubblico e Tracking**:
  - Il portale e `/smartassist/` servono intestazioni CSP restrittive (`script-src 'self'`), senza `eval`, senza handler inline `on*=`, e nessuna memorizzazione di token o credenziali in `localStorage`.
  - Le richieste pubbliche di assistenza e i tentativi di login sono protetti da rate-limiter persistenti; le pagine pubbliche di tracking non espongono né indirizzi email/telefono né note interne del laboratorio e scadono dopo 90 giorni.

---

## 4. Cifratura a Riposo, Migrazioni `.bsa` e Supply Chain (`smartassist/core`, `store`, `scripts/`)

- **Sigillatura PIN (`smartassist/core/src/crypto.rs`)**:
  - Ogni PIN di sblocco associato a una riparazione è cifrato con **`AES-256-GCM`** usando l'ID univoco dell'intervento come **Associated Data (AAD)** (`birdesk:aes256gcm:v1:...`), impedendo lo spostamento fraudolento di un valore cifrato tra schede diverse.
  - Le tabelle di elenco del gestionale non trasmettono il PIN in chiaro nel markup HTML di riepilogo.
- **Archivi Portatili `.bsa` (`smartassist/store/src/archive.rs`, `smartassist/core/src/migration.rs`)**:
  - Durante l'esportazione `.bsa`, l'archivio viene cifrato con passphrase operativa (>= 8 caratteri). Al momento dell'importazione su un nuovo host (`Standalone` -> `LAN`), `rekey_encrypted_pins` decifra i PIN con la chiave d'origine dell'archivio e li ri-cifra con la `BIRDESK_SECRET_KEY` del server di destinazione, verificando integrità e conservazione delle colonne.
- **Telemetria Fatturabile Firmata (`birdesk-event-v1`)**:
  - I tempi remoti verificati (`actual_seconds`) provengono da eventi `session_started`, `session_heartbeat`, `session_ended` firmati con la chiave privata Ed25519 del dispositivo controllato e verificati contro la sua chiave pubblica registrata.
  - Le firme invalide vengono respinte (`401`) prima del conteggio della quota heartbeat di sessione per prevenire attacchi DoS contro sessioni attive legittime.
- **Verifica Release (`scripts/release.py`, `clients/policy/verify_release.py`)**:
  - Il server distribuisce pacchetti solo se presenti nel `manifest.json` firmato offline con la chiave privata Ed25519 corrispondente a `BIRDESK_RELEASE_PUBLIC_KEY` e se il digest `SHA-256` su disco corrisponde byte-per-byte.
  - In assenza di firma valida (o se il file su disco è stato alterato), il catalogo pubblico nasconde la release e l'endpoint `/birdesk/v1/downloads/{id}` rifiuta il download.
  - `birdesk Technician` richiede autenticazione sul catalogo privato; solo `birdesk Lite` è scaricabile dal catalogo pubblico verificato.

---

## 5. Checklist Precauzioni Operative per l'Amministratore

1. **Mai condividere SQLite su cartelle di rete SMB/NFS/NAS**: eseguire sempre `smartassist-store` localmente sull'host che possiede `smartassist.sqlite3` ed esporre soltanto la porta HTTP/TLS applicativa verso le postazioni client.
2. **Separare le chiavi**: tenere su macchine/archivi distinti la chiave privata del catalogo release (`birdesk-release.key`, sempre offline), il certificato **Authenticode**, `BIRDESK_SECRET_KEY` e la chiave `id_ed25519` della VPS Relay.
3. **Backup completi di chiavi e `.env`**: un backup di `smartassist.sqlite3` senza la corrispondente `BIRDESK_SECRET_KEY` (o senza export `.bsa` con passphrase nota) impedisce la decifratura dei PIN salvati.
4. **Esclusione Git / Segreti**: verificare sempre prima di ogni `git commit` o archivio sorgente che non vengano inclusi `.env`, `dati-riservati/`, `*.sqlite3` operativi (a eccezione del solo schema vuoto `infra/relay-engine/db_v2.sqlite3`), `*.key` o `.pfx`.
5. **Ruotare la password iniziale**: al primo bootstrap di `birdesk-server` o `smartassist-store`, eliminare `initial-admin.txt` dopo l'accesso, attivare subito la **2FA TOTP** sull'account amministratore e conservare gli 8 codici recovery offline.
