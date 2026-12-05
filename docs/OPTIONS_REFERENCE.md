# birdesk — Riferimento Completo Opzioni / Complete Options Reference

Questo documento elenca tutte le opzioni configurabili in **ogni modulo** di **birdesk** (interfaccia utente, client desktop/mobile, backend `smartassist-store`, `birdesk-server` e flag di compilazione).

---

## 1. SmartAssist Workspace (`smartassist/workspace`)

Accesso rapido dalla barra superiore (**`IT / EN`**, **Tema Dark/Light**, pulsante **`⚙ Opzioni`**) oppure dal pannello completo **Opzioni e impostazioni (`#security`)**:

| Sezione | Opzione / Chiave | Valori possibili | Persistenza & Effetto |
|---|---|---|---|
| **Preferenze UI** | Lingua interfaccia (`birdesk-lang`) | `it` (Italiano), `en` (English) | `localStorage` + barra in alto + login/setup/tracking; effetto immediato su tutte le tabelle e stampe A4 |
| **Preferenze UI** | Tema visivo (`bisped-theme`) | `dark` (Bisped Dark), `light` (Bisped Light) | `localStorage` (`theme.js`); cambia palette CSS e loghi duali instantaneamente |
| **Preferenze UI** | Interventi per pagina (`birdesk-page-size`) | `25` *(default)*, `50`, `100` | `localStorage` + selettore `#pageSizeSelect`; applicato all’apertura e al reset filtri |
| **Account & 2FA** | Secondo fattore TOTP | Attiva / Recovery Codes / Disattiva | Server DB (`/birdesk/v1/mfa/*`); 8 recovery code monouso mostrati una volta |
| **Laboratorio (Admin)** | Intestazione & WhatsApp (`#shopSettingsButton`) | Nome, Tagline, Indirizzo, P.IVA/C.F., Telefono, Email, Template SMS/WA | `/smartassist/api/meta` -> DB `shop_config`; aggiorna banner, ricevute A4 e bozze `wa.me` |
| **Store Mode (Admin)** | Modalità installazione negozio | `standalone` (`127.0.0.1:8095`) \| `network` (`0.0.0.0:8095`) | `POST /birdesk/v1/store/mode` -> `store.env` (richiede riavvio di `smartassist-store` per ri-bindare la porta) |
| **Store Mode (Admin)** | Indirizzo raggiungibile in rete | URL HTTP LAN o HTTPS (`http://192.168.1.50:8095`) | `BIRDESK_PUBLIC_URL` in `store.env`; calcola anche flag `cookie_secure` |
| **Sicurezza & Relay (Admin)** | Obbligo 2FA operatori (`require_mfa`) | `true` \| `false` | `POST /birdesk/v1/store/options` -> `store.env` + stato live |
| **Sicurezza & Relay (Admin)** | Server VPS Relay P2P (`vps_relay_server`) | Host/porta opzionale (`relay.bisped.net:21116`) | `POST /birdesk/v1/store/options` -> `store.env` |
| **Sicurezza & Relay (Admin)** | Chiave pubblica VPS (`vps_public_key`) | Chiave base64 opzionale | `POST /birdesk/v1/store/options` -> `store.env` |
| **Archivio .bsa (Admin)** | Esporta / Importa Archivio | Passphrase ≥ 8 char; opzione `replace_users` | AES-256-GCM AEAD; re-keying automatico di tutti i PIN |
| **Operatori (Admin)** | Account tecnici (`#adminUsers`) | Nome, Email, Ruolo (`admin`/`technician`), Stato (`Attivo`/`Disattivato`), Password min 14 char | `/birdesk/v1/users*` -> `store-auth.sqlite3` |

---

## 2. Portale Pubblico (`smartassist/portal`)

| Opzione | Posizione UI | Valori / Comportamento |
|---|---|---|
| **Lingua (`IT` / `EN`)** | Header mobile & desktop (`.lang-toggle`, `?lang=it\|en`) | Persistita in `localStorage['birdesk-lang']`; aggiorna `<html lang>`, titolo, descrizioni meta, testi pagina, errori API, date |
| **Tema (`Dark` / `Light`)** | Header mobile & desktop (`[data-theme-toggle]`) | Persistito in `localStorage['bisped-theme']` |

---

## 3. Client Desktop & Mobile (`birdesk Lite` e `birdesk Technician`)

### 3.1 birdesk Lite (`clients/native/flutter/lib/birdesk/lite_page.dart`)

| Opzione | Dove si trova | Valori / Comportamento |
|---|---|---|
| **Lingua (`IT` / `EN`)** | Header (`BispedLangToggleButton`) & Finestra **`Opzioni`** | Salva `kCommConfKeyLang` nel motore nativo e ricarica istantaneamente tutta l’UI |
| **Tema (`Dark` / `Light`)** | Header (`BispedThemeToggleButton`) & Finestra **`Opzioni`** | `ThemeMode.dark` / `ThemeMode.light` persistiti |
| **Servizio Windows (UAC)** | Colonna sinistra (`Installa servizio`) | Installazione nativa elevata per supporto su finestre UAC/login screen (senza abilitare accesso non presidiato permanente) |
| **Avvia con Windows** | Card servizio & Finestra **`Opzioni`** *(se installato)* | `bind.mainBirdeskSetAutostart` (`automatic` vs `manual`) |
| **Rete P2P / Relay VPS** | Finestra **`Opzioni`** (sola lettura) | Mostra `RENDEZVOUS_SERVER / RELAY_SERVER` configurati a compilazione (`birdesk-relay-server`) |

### 3.2 birdesk Technician — Desktop & Android (`desktop_setting_page.dart` & `mobile/pages/settings_page.dart`)

| Sezione | Opzione | Valori / Azione |
|---|---|---|
| **Header Barra superiore** | Pulsante **`SmartAssist`**, **`IT / EN`**, **Tema Dark/Light**, **Impostazioni** | Accesso immediato a WebView SmartAssist, cambio lingua/tema globale |
| **Impostazioni → SmartAssist** | Lingua rapida / Tema grafico | ChoiceChips `Italiano` / `English`, `Scuro` / `Chiaro` |
| **Impostazioni → SmartAssist** | Modalità Store (`standalone` vs `network`) | Radio selector; Standalone imposta `http://127.0.0.1:8095/smartassist/` |
| **Impostazioni → SmartAssist** | Indirizzo gestionale (`birdesk-smartassist-url`) | Normalizzato automaticamente con `/smartassist/`; validato da `BirdeskManagementPolicy` (consente `http://` solo su loopback/RFC1918 LAN/`.local`, altrimenti HTTPS) |
| **Impostazioni → SmartAssist** | **Test connessione** (`probeSmartAssistEndpoint`) | Interroga `/healthz` del negozio e mostra esito OK o porta/firewall bloccata |
| **Impostazioni → SmartAssist** | **Pulisci sessione WebView** (`clearBirdeskWebViewSession`) | Chiude finestra WebView e rimuove cache/cookie locali `SmartAssist-WebView` |
| **Impostazioni → SmartAssist** | **Modalità P2P / Relay VPS** | Mostra in sola lettura `Rendezvous / Relay` attivi (`birdesk-relay-server`) |
| **Android Settings** | **SmartAssist & Relay VPS** | Dialog indirizzo Store LAN + tasto **Testa** (`/healthz`) + lettura endpoint Relay |

---

## 4. Variabili Ambiente Backend (`smartassist/store` & `infra/server`)

### 4.1 `smartassist-store` (`store.env`)

| Variabile | Default / Formato | Descrizione |
|---|---|---|
| `BIRDESK_STORE_DATA_DIR` | OS AppData / XDG dir | Override directory dati (`store.env`, `.sqlite3`) |
| `BIRDESK_STORE_MODE` | `standalone` \| `network` | Profilo operativo (`standalone` forza IP loopback al bind) |
| `BIRDESK_HTTP_BIND` | `127.0.0.1:8095` \| `0.0.0.0:8095` | Socket TCP di ascolto Axum |
| `BIRDESK_PUBLIC_URL` | `http://127.0.0.1:8095` | Origine usata per validazione header `Origin`/CSRF e `Secure` cookie (`https://`) |
| `BIRDESK_SECRET_KEY` | 64 hex chars (32 byte) | Chiave `AES-256-GCM` locale per PIN riparazioni & firma sessioni |
| `BIRDESK_COOKIE_SECURE` | `true` \| `false` | Derivato automaticamente se `PUBLIC_URL` inizia con `https://` |
| `BIRDESK_REQUIRE_MFA` | `false` \| `true` | Richiede TOTP 2FA obbligatoria agli operatori configurati |
| `BIRDESK_VPS_RELAY_SERVER` | Opzionale (`host:21116`) | Metadato opzionale del VPS relay associato al negozio |
| `BIRDESK_VPS_PUBLIC_KEY` | Opzionale (Base64 key) | Chiave pubblica Ed25519 opzionale del VPS relay |

### 4.2 `birdesk-server` (`vps.env` o `birdesk.env`)

| Variabile | Profilo | Descrizione |
|---|---|---|
| `BIRDESK_ENV` | `relay-only` \| `production` \| `development` | `relay-only` avvia solo Rendezvous/Relay P2P senza portale né DB negozio |
| `BIRDESK_DATA_DIR` | Percorso directory dati | Contiene `id_ed25519*`, `db_v2.sqlite3`, `relay-grants.sqlite3` (e in monolite `smartassist.sqlite3` + `birdesk-control.sqlite3`) |
| `BIRDESK_RELAY_HOST` | Hostname / IP pubblico | Annunciato per connessione relay `21117/tcp` |
| `BIRDESK_RENDEZVOUS_PORT` | `21116` | Porta primaria ID/NAT hole-punching (`udp` + `tcp`) |
| `BIRDESK_PUBLIC_URL` | `https://...` *(Monolite)* | Origine pubblica HTTP/HTTPS |
| `BIRDESK_HTTP_BIND` | `127.0.0.1:8090` *(Monolite)* | Socket HTTP dietro Caddy TLS |
| `BIRDESK_REQUIRE_MFA` | `true` *(Monolite)* | Obbligo 2FA prima dell’accesso remoto dal monolite |
| `BIRDESK_RELEASE_PUBLIC_KEY` | Chiave Ed25519 *(Monolite)* | Verifica catalogo download pubblicati |

---

## 5. Parametri Build Client Windows (`scripts/build-client.ps1`)

| Parametro / Variabile | Valori | Effetto |
|---|---|---|
| `-Edition` | `Lite` \| `Technician` | Abilita/disabilita feature Cargo `birdesk-lite` a compile-time |
| `-Mode` | `Development` \| `Production` | `Development` compila `.exe` non firmato; `Production` richiede PFX Authenticode |
| `BIRDESK_RENDEZVOUS_SERVER` | `host:21116` | Compilato nel binario client |
| `BIRDESK_RELAY_SERVER` | `host:21117` | Compilato nel binario client |
| `BIRDESK_API_URL` | `""` *(Split Relay)* \| `https://...` *(Monolite)* | Se vuoto, imposta `birdesk-vps-relay-only = true` disabilitando il login sul VPS |
| `BIRDESK_PUBLIC_KEY` | Stringa Ed25519 | Chiave pubblica attesa dal client per autenticare il VPS server |
