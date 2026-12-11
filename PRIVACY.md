# Privacy Policy — Birdesk & SmartAssist

*English version followed by Italian translation / Versione inglese seguita dalla traduzione italiana.*

---

## English

> **Network Data Transfer Notice**
> This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

### 1. Overview & Data Controller
**Birdesk** (Birdesk Lite, Birdesk Technician) and **SmartAssist** are open-source software tools maintained by [`bispednet`](https://github.com/bispednet/birdesk) for consented remote desktop support and local repair-shop management.

Official pages:
- Repository: https://github.com/bispednet/birdesk
- Download & Portal: https://rd.bisped.net/
- Online Privacy Policy: https://rd.bisped.net/privacy.php?lang=en

### 2. Telemetry, Analytics & Tracking
- **Zero telemetry**: Birdesk Lite, Birdesk Technician, and SmartAssist contain no analytics, behavioral tracking, crash-reporting beacons, or advertising SDKs.
- **No silent background uploads**: The software does not scan or upload personal files, credentials, or databases without explicit user action.

### 3. Remote Desktop Sessions (Birdesk Lite & Birdesk Technician)
- **User-initiated connections only**: Remote desktop access requires the user to share their session ID and approve the connection explicitly via one-time password or interactive consent prompt. The local user can terminate the session at any time.
- **Transport & Relay**: Connection signaling and encrypted relay traffic travel exclusively through the configured rendezvous/relay server (default `rd.bisped.net` over TLS/WebSocket, or the user's self-hosted server). Payload encryption keys are negotiated peer-to-peer (`libsodium`); the relay does not inspect session screen contents, keystrokes, or transferred files.
- **Clipboard & File Transfer**: Files or clipboard contents are transmitted only when actively triggered during an approved remote support session.

### 4. Local Store Management (SmartAssist)
- **Local-first storage**: SmartAssist installs as a standalone local PC service or local LAN server for customer records, service tickets, and repairs. Official installers ship with zero preloaded customer records and initialize a fresh SQLite database on first run.
- **No external cloud sync**: Customer and repair records remain strictly on the operator's PC or local LAN and are never sent to external servers or `rd.bisped.net`.

### 5. Download Portal (`https://rd.bisped.net/`)
- The download website serves static HTML/CSS and verified release binaries without cookies, without JavaScript (`Content-Security-Policy: default-src 'none'`), and with `Referrer-Policy: no-referrer` and `Cache-Control: no-store, private`.
- Standard web server/reverse-proxy transport connections follow normal HTTPS operation; no tracking profiles are built.

### 6. Third-Party Open Source Components
Birdesk incorporates open-source libraries including the RustDesk-derived AGPL-3.0 remote desktop core, Flutter, `libsodium`, and WinSW. All promotional links and third-party telemetry endpoints are removed.

### 7. Contact
Questions or privacy requests regarding the open-source distribution can be submitted via the public repository: https://github.com/bispednet/birdesk

---

## Italiano

> **Informativa sul trasferimento dati in rete**
> Questo programma non trasferisce alcuna informazione ad altri sistemi in rete, se non su specifica richiesta dell'utente o della persona che lo installa o lo utilizza (*"This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it"*).

### 1. Panoramica e Titolare
**Birdesk** (Birdesk Lite, Birdesk Technician) e **SmartAssist** sono strumenti software open source mantenuti da [`bispednet`](https://github.com/bispednet/birdesk) per l'assistenza desktop remota autorizzata e la gestione locale di laboratori/negozi.

Pagine ufficiali:
- Repository: https://github.com/bispednet/birdesk
- Download e Portale: https://rd.bisped.net/
- Privacy online: https://rd.bisped.net/privacy.php

### 2. Telemetria, statistiche e tracciamento
- **Zero telemetria**: Birdesk Lite, Birdesk Technician e SmartAssist non includono sistemi di analisi, tracciamento comportamentale, beacon pubblicitari o invii automatici nascosti.
- **Nessun caricamento silenzioso**: il software non legge né invia file personali, credenziali o database senza un'azione esplicita dell'utente.

### 3. Sessioni di assistenza remota (Birdesk Lite e Birdesk Technician)
- **Solo su autorizzazione esplicita**: l'accesso remoto avviene unicamente quando l'utente comunica il proprio ID e approva la sessione tramite password monouso o conferma a schermo. L'utente può interrompere la sessione in qualsiasi momento.
- **Trasporto e cifratura**: la segnalazione e l'eventuale traffico cifrato passano solo dal server configurato (`rd.bisped.net` su TLS/WebSocket o server autonomo scelto dall'utente). Le chiavi di cifratura sono negoziate end-to-end (`libsodium`); il server relay non può leggere schermo, tastiera o file trasferiti.
- **File e appunti**: il trasferimento file o appunti avviene solo su comando esplicito durante una sessione attiva autorizzata.

### 4. Gestionale locale (SmartAssist)
- **Database solo locale**: SmartAssist si installa su singolo PC o rete locale LAN per clienti, ticketing e riparazioni. Gli installer ufficiali sono distribuiti senza dati precaricati e creano un database nuovo al primo avvio.
- **Nessuna sincronizzazione cloud esterna**: i dati di clienti e interventi restano esclusivamente sul PC o sulla rete locale dell'operatore e non vengono inviati a server esterni né a `rd.bisped.net`.

### 5. Sito dei download (`https://rd.bisped.net/`)
- La pagina download non usa cookie né JavaScript (`Content-Security-Policy: default-src 'none'`), imposta `Referrer-Policy: no-referrer` e `Cache-Control: no-store, private`, e distribuisce esclusivamente i binari verificati tramite SHA-256.

### 6. Componenti open source di terze parti
Birdesk utilizza componenti open source (motore derivato da RustDesk sotto licenza AGPL-3.0, Flutter, `libsodium`, WinSW) dai quali sono stati rimossi collegamenti promozionali e telemetrie verso terzi.

### 7. Contatti
Eventuali segnalazioni o richieste possono essere inviate tramite il repository pubblico: https://github.com/bispednet/birdesk
