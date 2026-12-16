# Privacy Policy — Birdesk & SmartAssist

*English version followed by Italian translation / Versione inglese seguita dalla traduzione italiana.*

---

## English

> **Network Data Transfer Notice**
> This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

### 1. Overview & Data Controller
**Birdesk** (Birdesk Lite, Birdesk Technician) and **SmartAssist** are open-source software tools maintained by [`bispednet`](https://github.com/bispednet/birdesk) and distributed by **bisp&d s.r.l.** (Registered Office: Piazza della Costituzione 68, 57025 Piombino (LI), Italy · REA LI-138175 · Share capital EUR 100,000 · PEC `bisped@pec.it` · Email `negozio@bisped.net`).

Official pages:
- Repository: https://github.com/bispednet/birdesk
- Download Portal: https://rd.bisped.net/
- Online Privacy Policy (GDPR Art. 13): https://rd.bisped.net/privacy.php?lang=en
- Cookie Policy: https://rd.bisped.net/cookie-policy.php?lang=en
- Terms of Use: https://rd.bisped.net/terms.php?lang=en

### 2. Telemetry, Analytics & Tracking
- **Zero telemetry**: Birdesk Lite, Birdesk Technician, and SmartAssist contain no analytics, behavioral tracking, crash-reporting beacons, or advertising SDKs.
- **No silent background uploads**: The software does not scan or upload personal files, credentials, or databases without explicit user action.

### 3. Remote Desktop Sessions (Birdesk Lite & Birdesk Technician)
- **User-initiated connections only**: Remote desktop access requires the user to share their session ID and approve the connection explicitly via one-time password or interactive consent prompt. The local user can terminate the session at any time.
- **Transport & Relay**: Connection signaling and encrypted relay traffic travel exclusively through the configured rendezvous/relay server (default `rd.bisped.net` over TLS/WebSocket, or the user's self-hosted server). Payload encryption keys are negotiated peer-to-peer (`libsodium`); the relay does not inspect session screen contents, keystrokes, or transferred files.
- **Clipboard & File Transfer**: Files or clipboard contents are transmitted only when actively triggered during an approved remote support session.

### 4. Local Store Management (SmartAssist)
- **Local-first storage**: SmartAssist installs as a standalone local PC service or local LAN server for customer records, service tickets, and repairs. Official installers ship with zero preloaded customer records and initialize a fresh SQLite database on first run.
- When enabled, checkout sends priced work descriptions, amounts and payment type to the local Epson. Easyfatt invoice drafts include customer details and are stored with the repair. SmartAssist Desktop clears temporary handoff files older than 24 hours on its next startup or handoff. Manually downloaded documents remain under the operator’s control.
- Automatic backups in RC23 stay on the Store computer by default. A local administrator can pair a removable volume for encrypted copies. Backup files and recovery keys are not sent to `rd.bisped.net`. The optional Drive integration requires separate configuration, consent and confirmation of the destination account. Only the encrypted archive is uploaded.

### 5. Download Portal (`https://rd.bisped.net/`), Optional Account & Legal Bases (GDPR)
- Legal bases: execution of remote support sessions and optional Address Book synchronization requested by the user (Art. 6(1)(b) GDPR), and strictly technical network/DDoS protection logs (Art. 6(1)(f) GDPR). Data subjects may exercise GDPR Articles 15–22 rights via `negozio@bisped.net` or `bisped@pec.it`, or delete their account directly inside the web portal (`Art. 17`).
- When users sign up for an optional Birdesk Account (email/password or Google OAuth `openid email profile`), saved Address Book device passwords are encrypted at rest with XChaCha20-Poly1305 AEAD keys private to the server. No customer/repair data from SmartAssist is stored on `rd.bisped.net`.
- The main download portal serves HTML/CSS with strictly essential technical cookies only (`birdesk_consent`, `birdesk_theme`, and `birdesk_session` only when signed in — zero analytics or advertising cookies).

### 6. Third-Party Open Source Components
Birdesk incorporates open-source libraries including the RustDesk-derived AGPL-3.0 remote desktop core, Flutter, `libsodium`, and WinSW. All promotional links and third-party telemetry endpoints are removed.

### 7. Contact
Questions or privacy requests regarding the open-source distribution can be submitted via the public repository: https://github.com/bispednet/birdesk

---

## Italiano

> **Informativa sul trasferimento dati in rete**
> Questo programma non trasferisce alcuna informazione ad altri sistemi in rete, se non su specifica richiesta dell'utente o della persona che lo installa o lo utilizza (*"This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it"*).

### 1. Panoramica e Titolare del trattamento
**Birdesk** (Birdesk Lite, Birdesk Technician) e **SmartAssist** sono software open source mantenuti da [`bispednet`](https://github.com/bispednet/birdesk) e distribuiti da **bisp&d s.r.l.** (Sede legale: Piazza della Costituzione 68, 57025 Piombino (LI), Italia · REA LI-138175 · Capitale sociale 100.000 € i.v. · PEC `bisped@pec.it` · Email `negozio@bisped.net`).

Pagine ufficiali:
- Repository: https://github.com/bispednet/birdesk
- Portale Download: https://rd.bisped.net/
- Privacy online (Art. 13 GDPR): https://rd.bisped.net/privacy.php
- Cookie Policy: https://rd.bisped.net/cookie-policy.php
- Termini d'uso: https://rd.bisped.net/terms.php

### 2. Telemetria, statistiche e tracciamento
- **Ore di teleassistenza in locale**. Su Windows Standalone, l’accesso a SmartAssist Desktop associa il profilo Windows all’operatore. Technician comunica al servizio locale l’ID Birdesk del PC assistito, un identificativo casuale del collegamento, inizio e durata. L’archivio del negozio conserva i tempi per operatore e l’eventuale collegamento con il cliente. La registrazione funziona anche con la finestra del gestionale chiusa. Usa Esci al cambio turno. Questa funzione non trasmette le ore al relay e non registra schermate o password.

- **Zero telemetria**: Birdesk Lite, Birdesk Technician e SmartAssist non includono sistemi di analisi, tracciamento comportamentale, beacon pubblicitari o invii automatici nascosti.
- **Nessun caricamento silenzioso**: il software non legge né invia file personali, credenziali o database senza un'azione esplicita dell'utente.

### 3. Sessioni di assistenza remota (Birdesk Lite e Birdesk Technician)
- **Solo su autorizzazione esplicita**: l'accesso remoto avviene unicamente quando l'utente comunica il proprio ID e approva la sessione tramite password monouso o conferma a schermo. L'utente può interrompere la sessione in qualsiasi momento.
- **Trasporto e cifratura**: la segnalazione e l'eventuale traffico cifrato passano solo dal server configurato (`rd.bisped.net` su TLS/WebSocket o server autonomo scelto dall'utente). Le chiavi di cifratura sono negoziate end-to-end (`libsodium`); il server relay non può leggere schermo, tastiera o file trasferiti.
- **File e appunti**: il trasferimento file o appunti avviene solo su comando esplicito durante una sessione attiva autorizzata.

### 4. Gestionale locale (SmartAssist)
- **Database solo locale**: SmartAssist si installa su singolo PC o rete locale LAN per clienti, ticketing e riparazioni. Gli installer ufficiali sono distribuiti senza dati precaricati e creano un database nuovo al primo avvio.
- Se abilitata, la cassa invia alla Epson locale descrizioni dei lavori, importi e tipo di pagamento. Le bozze Easyfatt includono i dati del cliente e restano associate alla scheda. SmartAssist Desktop elimina le copie temporanee più vecchie di 24 ore al successivo avvio o passaggio a Easyfatt. I file scaricati manualmente restano sotto il controllo dell’operatore.
- Dalla RC23 il servizio conserva per impostazione iniziale i backup sul PC del negozio. Un amministratore locale può associare un supporto rimovibile per le copie cifrate. Archivi e chiavi di ripristino non vengono inviati a `rd.bisped.net`. L'integrazione opzionale con Drive richiede configurazione separata, consenso e conferma dell'account di destinazione. Viene caricato soltanto l'archivio cifrato.

### 5. Sito dei download (`https://rd.bisped.net/`) e Account facoltativo
- Il portale download impiega esclusivamente cookie tecnici essenziali (`birdesk_consent`, `birdesk_theme`, e `birdesk_session` solo per chi effettua l'accesso all'Area Account), senza cookie di profilazione né analisi pubblicitarie.
- Chi sceglie di creare un account facoltativo per sincronizzare la Rubrica di Birdesk Technician può modificare le notifiche email o cancellare definitivamente l'account e tutti i contatti salvati in qualsiasi momento dalla pagina `account.php` (Art. 17 GDPR). Le eventuali password dei contatti salvate in Rubrica sono cifrate lato server con XChaCha20-Poly1305.

### 6. Componenti open source di terze parti
Birdesk utilizza componenti open source (motore derivato da RustDesk sotto licenza AGPL-3.0, Flutter, `libsodium`, WinSW) dai quali sono stati rimossi collegamenti promozionali e telemetrie verso terzi.

### 7. Contatti
Eventuali segnalazioni o richieste possono essere inviate tramite il repository pubblico: https://github.com/bispednet/birdesk
