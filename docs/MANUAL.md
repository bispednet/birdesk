# birdesk + SmartAssist — Manuale Onnicomprensivo / Comprehensive Manual

> **Lingua / Language:** Sezione I in **Italiano** · Section II in **English**  
> **Moduli / Modules:** `smartassist/{core,store,workspace,portal}`, `clients/{native,policy}`, `infra/{server,control,relay-engine,deploy}`

---

# SEZIONE I — ITALIANO

## 1. Architettura generale: perché P2P + VPS minimale + Archivio locale in negozio

**birdesk** separa nettamente la **connessione remota** dai **dati riservati del negozio**:

1. **Connessioni Peer-to-Peer (P2P) e Relay VPS minimale (`birdesk-server relay`)**
   - Quando due dispositivi riescono ad aprirsi un varco NAT diretto (hole-punching tramite UDP/TCP), audio/video/comandi viaggiano **direttamente tra cliente e tecnico** cifrati end-to-end.
   - Se un firewall aziendale o un NAT simmetrico blocca la connessione diretta, subentra il server **VPS Relay (`birdesk-server relay`)** sulle porte `21116` (Rendezvous) e `21117` (Relay TCP cifrato), instradando pacchetti già cifrati end-to-end.
   - **Database minimale sul VPS:** contiene esclusivamente gli ID dei dispositivi (`db_v2.sqlite3`) e concessioni temporanee di relay da 60 secondi (`relay-grants.sqlite3`). **Nessun cliente, nessuna riparazione, nessun PIN e nessuna password del negozio risiedono sul VPS.**

2. **Gestionale autonomo in negozio (`smartassist-store`)**
   - Tutto l’archivio CRM, le schede d’intervento, i PIN cifrati (`AES-256-GCM`), gli operatori locali, la stampa ricevute e la sicurezza 2FA girano localmente in negozio tramite il processo autonomo `smartassist-store`:
     - **Modalità `Standalone` (PC singolo):** ascolta solo su `127.0.0.1:8095`. Zero esposizione di rete, ideale per banco riparazioni a postazione singola.
     - **Modalità `Rete LAN` (Server multi-postazione):** ascolta su `0.0.0.0:8095` (o HTTPS `:8443` via Caddy) su un PC principale, mini-PC Linux o NAS. Più tecnici accedono contemporaneamente da Windows, Linux, macOS, Android o browser senza mai esporre file SQLite su condivisioni SMB/Windows (zero rischi di corruzione WAL).

3. **Monolite unificato (`birdesk-server`)**
   - In alternativa all’architettura separata, `birdesk-server` può girare in modalità completa su VPS/server Linux HTTPS con portale pubblico, SmartAssist, relay, telemetry ed esportazione Danea Easyfatt-XML nello stesso eseguibile.

---

## 2. Guida rapida all’installazione

### 2.1 VPS Minimale (Solo ID & Tunnel P2P/Relay)

Su server Linux/VPS (o via Docker in `infra/deploy/vps-relay/`):

```sh
# 1. Inizializza directory dati VPS (genera vps.env + coppia chiavi Ed25519)
./birdesk-server relay-init /var/lib/birdesk-vps relay.tuodominio.it

# 2. Annota la chiave pubblica (da inserire nella build dei client)
cat /var/lib/birdesk-vps/id_ed25519.pub

# 3. Avvia il demone relay minimale
BIRDESK_ENV_FILE=/var/lib/birdesk-vps/vps.env ./birdesk-server relay
```

Porte firewall da aprire sulla VPS:
- `21115/tcp` (verifica tipo NAT)
- `21116/tcp` e `21116/udp` (registrazione ID & NAT hole-punching P2P)
- `21117/tcp` (relay cifrato fallback)

### 2.2 Archivio Negozio (`smartassist-store`) — Standalone o Rete LAN

#### Avvio su singola postazione (Standalone)
```sh
smartassist-store init-standalone C:\birdesk\shop-store-data
smartassist-store run C:\birdesk\shop-store-data
```
Oppure semplicemente `smartassist-store` senza argomenti (auto-inizializza la cartella utente predefinita in modalità Standalone e apre `http://127.0.0.1:8095/smartassist/`). Al primo accesso browser/WebView compare la schermata guidata **Prima Configurazione** per creare l’account amministratore titolare.

#### Avvio su Server LAN / NAS Multi-Piattaforma (`infra/deploy/store-network/`)
```sh
smartassist-store init-network /var/lib/birdesk-store \
  --bind 0.0.0.0:8095 \
  --public-url http://192.168.1.50:8095
smartassist-store run /var/lib/birdesk-store
```
Sui client **birdesk Technician** (Windows, Linux, Android): apri **Impostazioni → SmartAssist**, seleziona **Server di Rete LAN**, imposta `http://192.168.1.50:8095/smartassist/` e premi **Test connessione** → **Salva**.

### 2.3 Importazione database SmartAssist esistente

Per importare anagrafiche e interventi storici da SQLite cifrando automaticamente i PIN:
```sh
smartassist-store import-legacy <DATA_DIR> <PERCORSO_SQLITE_ORIGINALE>
```

### 2.4 Trasferimento sicuro tra postazioni (`.bsa` + re-keying automatico dei PIN)

Per spostare l’archivio da un PC **Standalone** a un **Server di Rete LAN** (o verso un nuovo computer):
1. Nella vecchia postazione: **Opzioni (⚙) → Esporta Archivio Cifrato (.bsa)** (imposta una passphrase ≥ 8 caratteri) oppure da CLI `smartassist-store export-archive <DIR> backup.bsa --passphrase "..."`.
2. Nel nuovo server: **Opzioni (⚙) → Importa / Ripristina Archivio (.bsa)**, carica il file, inserisci la passphrase e scegli se importare anche gli operatori locali (`Sostituisci anche gli utenti operatori locali`).
3. Il server verifica il tag AEAD AES-256-GCM e **ri-cifra ogni PIN riparazione con la propria chiave `BIRDESK_SECRET_KEY`** senza esporre mai i segreti in chiaro.

---

## 3. Utilizzo quotidiano del gestionale e dei client

### 3.1 birdesk Lite (Client per il cliente)
- Design orizzontale pulito coerente con il brand bisped (`Dark` / `Light` e lingua **`IT` / `EN`** direttamente nella barra superiore).
- Mostra subito **ID Dispositivo** e **Password monouso** a 10 caratteri (ruotata automaticamente al riavvio/ritorno in primo piano; mai accesso non presidiato permanente).
- **Finestra Opzioni (`⚙ Opzioni`)**: cambio lingua `Italiano`/`English`, tema `Scuro`/`Chiaro`, switch **Avvia con Windows** (se installato) e consultazione dell’endpoint **Rete P2P / Relay VPS** configurato.
- Tutte le connessioni in uscita dal client Lite sono bloccate nativamente in Rust (`birdesk-lite`).

### 3.2 birdesk Technician (Client operatore Windows / Linux / Android)
- Barra superiore unificata con pulsante **SmartAssist**, selettore lingua **`IT / EN`**, tema **Dark / Light** e **Impostazioni**.
- **Connessione remota:** inserisci l’ID comunicato dal cliente in **Controlla desktop remoto** e la password monouso nella finestra di connessione.
- **Scheda Impostazioni → SmartAssist / Account:**
  - Scelta rapida **Lingua** (`Italiano`/`English`) e **Tema** (`Scuro`/`Chiaro`)
  - Selettore **Standalone** (`127.0.0.1:8095`) ↔ **Server di Rete LAN** (`http://<IP>:8095/smartassist/`)
  - **Test connessione** in tempo reale su `/healthz`
  - **Pulisci sessione WebView** (azzera cookie/cache dell’area gestionale integrata)
  - Riquadro informativo **Modalità P2P / Relay VPS** con indirizzo Rendezvous / Relay attivo

### 3.3 SmartAssist (`smartassist/workspace`)
- **Pagina predefinita:** all’accesso si apre subito su **Interventi** ordinati dalla scheda più recente alla più vecchia (**Teleassistenza** è l’ultima tab a destra).
- **Paginazione & Filtri:** 25 interventi per pagina di default (selezionabile `25` / `50` / `100` in tabella o come preferenza fissa in **Opzioni**), con filtri immediati per **Nome cliente**, **Numero di telefono**, ricerca globale, categoria, stato e intervallo date.
- **Accettazione rapida (`＋ Ingresso apparato`):** riconoscimento cliente esistente anti-duplicato, macrocategorie con suggerimenti rapidi, campo **PIN / Password cifrato AES-256-GCM** (nascosto in tabella, visibile nel dettaglio), note backup, preventivo/acconto e stampa **Ricevuta Doppia A4** (Copia Cliente + Scheda Tecnica Banco con codice a barre Code 39).
- **WhatsApp rapido & Tracking pubblico:** bozza WhatsApp precompilata (apertura esplicita `wa.me` senza invio automatico) e stato avanzamento pubblico su `/smartassist/track.html` (con tutela della privacy per PIN e note interne).
- **Hub Opzioni (`⚙ Opzioni`):** lingua `IT`/`EN`, tema, default riga pagina (`25`/`50`/`100`), gestione 2FA TOTP + 8 recovery code, intestazione laboratorio + template WhatsApp, modalità `Standalone` ↔ `Rete LAN`, opzioni server `require_mfa` e metadati VPS Relay (`POST /birdesk/v1/store/options`), export/import `.bsa` e gestione account tecnici (Admin).

---

# SECTION II — ENGLISH

## 1. Architecture Overview: P2P + Zero-Knowledge VPS Relay + Local Shop Store

**birdesk** cleanly separates **remote desktop transport** from **sensitive shop data**:

1. **Peer-to-Peer (P2P) & Minimal VPS Relay (`birdesk-server relay`)**
   - Whenever NAT traversal succeeds, video, audio, keyboard, and file traffic flow **directly peer-to-peer** with end-to-end encryption.
   - Across strict firewalls/symmetric NATs, **`birdesk-server relay`** forwards encrypted packets on `21116` (Rendezvous) and `21117` (Relay TCP).
   - **Minimal VPS footprint:** stores only device IDs/public keys (`db_v2.sqlite3`) and 60s relay grants (`relay-grants.sqlite3`). **Zero customer records, repair tickets, PINs, or technician logins live on the VPS.**

2. **Autonomous Local Shop Store (`smartassist-store`)**
   - Customer CRM, repair tickets, AES-256-GCM encrypted PINs, staff logins, dual receipts, and 2FA run locally on shop hardware:
     - **`Standalone` mode:** listens exclusively on `127.0.0.1:8095` for single-station use.
     - **`LAN Network` mode:** listens on `0.0.0.0:8095` (or TLS `:8443` via Caddy) so Windows, Linux, macOS, and Android workstations work concurrently over HTTP/HTTPS—without exposing SQLite files over SMB.

3. **Unified Monolith (`birdesk-server`)**
   - Single-process Linux deployment embedding public portal (`/`), SmartAssist (`/smartassist/`), auth broker, TOTP MFA, rendezvous/relay, and Danea Easyfatt-XML invoicing.

---

## 2. Quick Deployment Summary

- **VPS Relay:**
  ```sh
  ./birdesk-server relay-init /var/lib/birdesk-vps relay.yourdomain.com
  BIRDESK_ENV_FILE=/var/lib/birdesk-vps/vps.env ./birdesk-server relay
  ```
- **Local Standalone Store (single PC):**
  ```sh
  smartassist-store init-standalone <DATA_DIR>
  smartassist-store run <DATA_DIR>
  ```
- **LAN Multi-Station Store:**
  ```sh
  smartassist-store init-network <DATA_DIR> --bind 0.0.0.0:8095 --public-url http://192.168.1.50:8095
  smartassist-store run <DATA_DIR>
  ```
- **Cross-Machine `.bsa` Archive Migration:**
  Export from **Options → Export Encrypted Archive (.bsa)** on PC A and import on PC B/LAN Server via **Import / Restore Archive (.bsa)**; PINs are verified under AES-256-GCM and automatically re-keyed for the destination server.

---

## 3. Modules & Bilingual Operations

- **Every UI surface supports instant Italiano / English (`IT`/`EN`) switching and bisped Dark / Light themes:**
  - **`smartassist/workspace`**: Top bar `IT/EN` + Theme toggle + **`Options`** (`birdesk-lang`, `bisped-theme`, `birdesk-page-size` `25`/`50`/`100`, 2FA, Shop settings, Standalone/LAN mode, `require_mfa` & VPS relay options via `/birdesk/v1/store/options`, `.bsa` archive export/import, Staff management).
  - **`smartassist/portal`**: Top nav `IT/EN` + Theme toggle + FAQ & Downloads comparing Lite vs Technician & P2P/LAN architecture.
  - **`birdesk Lite`**: Incoming-only client (`birdesk-lite` enforced in Rust), header `IT/EN` + Theme + **Options** dialog (language, theme, Start with Windows, P2P/VPS relay endpoint readout).
  - **`birdesk Technician`** (Desktop & Android): Top bar `SmartAssist` + `IT/EN` + Theme; **Settings → SmartAssist** provides language/theme chips, Standalone vs LAN Network selector, live **Test connection** probe, **Clear WebView session**, and configured P2P/VPS relay endpoint display.

---

## 4. Security & Backup Checklist

1. Never store `BIRDESK_SECRET_KEY`, `store.env`, `vps.env`, `id_ed25519` private key, or production `.sqlite3` files inside version control.
2. When moving `smartassist-store` between machines, prefer encrypted `.bsa` archives or stop the process before copying `<DATA_DIR>` so WAL journals flush cleanly.
3. For internet-exposed SmartAssist deployments (monolith or remote LAN reverse proxy), always terminate TLS with HTTPS so cookies stay marked `Secure`.
