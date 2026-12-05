# birdesk — funzioni e stato delle verifiche

Consegna sorgente del 3 dicembre 2026. Il backend operativo è Rust, con gestionale, HTTP, identità, rendezvous e relay nello stesso processo. Il codice delle funzioni native e una prova del protocollo non equivalgono a un collaudo del programma completo su Windows, Linux o Android.

## Funzioni realizzate

| Requisito BISPED | Implementazione corrente | Riscontro / limite |
|---|---|---|
| Un server monolitico | `birdesk-server`, librerie control/core/native nello stesso processo | Compilato e avviato su Linux; HTTP e autorità nativa reali |
| Client cliente semplice | `birdesk Lite`: ID, password, copia, nuova password, stato, installazione/startup | Sorgenti Flutter/Rust e controllo edizione nativo; client completo da compilare/collaudare |
| Solo connessioni ricevute | Feature Rust `birdesk-lite`, blocchi ai percorsi di avvio in uscita | Non dipende soltanto da controlli nascosti nella UI |
| Avvio senza installazione | Percorso portatile del motore e pacchetto Lite | Build e prova Windows non eseguite qui |
| Installazione/servizio Windows | Percorso installer/UAC nativo e controllo startup automatico/manuale | Da provare su sistema Windows reale |
| Password che cambia | Temporanea di 10 caratteri, rotazione all'apertura/riapertura e dopo accesso; ACK servizio | Codice e verifiche mirate; ciclo GUI+servizio da collaudare |
| ID stabile | ID e chiave Ed25519 persistiti nella configurazione; conservazione tramite percorsi installazione/upgrade | Nessuna promessa di immutabilità dopo reset, clonazione o perdita configurazione |
| Accesso non presidiato | Lite usa esclusivamente password temporanea; Technician mantiene configurazione esplicita per postazione | **Installare il servizio Lite non attiva accesso non presidiato** |
| Nuovo ID sul server | Registro nativo sincronizzato, evento audit, avviso UI nuovi dispositivi | Registro reale; il polling non finge stato online |
| Anagrafica opzionale | Intento/sessione con `customer_id:null`; associazione successiva | Provato via API e suite di dominio |
| Rubrica comune | Dispositivi con alias/note/cliente; stesse anagrafiche SmartAssist | Nessuna doppia anagrafica per laboratorio e remoto |
| Più connessioni tecniche | Sessioni distinte, più finestre native, schede nel gestionale | Tempi concorrenti testati; finestre desktop simultanee da collaudare |
| Gestionale dentro Technician | WebView dedicata, origine vincolata, SSO con header→cookie | Codice e test di policy/protocollo; WebView completa da provare sulle piattaforme |
| SmartAssist preservato | Schede, tutti i campi, 8 stati, duplicati, storico, suggerimenti, stampa/configurazione | Porting Rust + frontend originale adattato; inventario in `SMARTASSIST_PARITY.md` |
| Import dati senza perdita | Snapshot consistente, verifica colonne/NULL/hash, PIN cifrati | Due DB reali: 21.406 clienti, 5.747 interventi, 813 PIN, sorgenti invariate |
| Ore di assistenza | Start/heartbeat/end firmati dal receiver; distinzione intenzione/connessione | Test HTTP con firme sintetiche e test dominio; flusso desktop reale da provare |
| Report cliente/tecnico/totale | Secondi verificati, unione intervalli tecnico, minuti/importi confermati | Provati; filtri su data d'avvio in Europe/Rome |
| Consuntivi amministrativi | Bozza, motivazione arrotondamento, conferma admin, immutabilità dopo conferma | Nessuna fatturazione automatica da click o durata grezza |
| Export CSV | Solo addebiti confermati; protezione celle formula; ambito tecnico/admin | Report di lavorazione contabile, non tracciato documenti Danea |
| Export Danea Easyfatt | XML reale, documento per cliente, tipi G/L/I, IVA esplicita, ledger idempotente | Output Rust validato con XSD ufficiale; import in archivio BISPED da collaudare |
| Pubblico/assistenza | Portale, istruzioni, richiesta, tracking e commenti pubblici | API reale; nessun invio automatico email/SMS dichiarato |
| Login e MFA comuni | Autorità nativa, broker Rust, TOTP/recovery, revoca | Provati HTTP, native-login e SSO; vecchi token fuori broker rifiutati |
| Ruoli | Tecnici sulla rubrica BISPED; proprie sessioni/report; admin tutti, conferme e utenti | Modello singola organizzazione, non isolamento multi-tenant |
| Audit | Registro control e registro dominio SmartAssist, con identificatori di operazione | Nessuna pretesa di immutabilità contro amministratore host |
| Download separati | Lite pubblica; Technician autenticato; manifest Ed25519 e hash | Nessun client scaricabile finché un binario reale firmato/accettato non è pubblicato |
| Branding | `birdesk` / bisped, asset originali/derivati, font locali, portale e area tecnici | Sorgenti e asset inclusi |
| Snapshot/sync storici | CLI Rust per SQLite, CSV, prova hash, JSONL e analisi semantica | SQLite reale verificato; raw JSONL storici non ricevuti, fixture anonime |

## Cosa è stato provato

Il monolite è stato compilato e avviato nell'ambiente Linux di sviluppo. Le verifiche HTTP registrate in `verification/monolith-http.json` comprendono identità nativa reale, login/MFA, CSRF/origine, token fuori broker respinti, SSO, registrazione chiavi, intento senza anagrafica, eventi firmati sintetici, richieste pubbliche, tracking e download non firmati negati. La documentazione di verifica completa e le eventuali evidenze successive sono in `VERIFICATION.md`.

Le suite di `smartassist-core` verificano preservazione dati, NULL/campi futuri, PIN/chiavi errate, numerazione concorrente, modifica parziale, ruoli, privacy tracking, replay/ambiguità, intervalli concorrenti, consuntivi e idempotenza export. `SMARTASSIST_DATA_PROOF.json` registra la migrazione effettiva dei database ricevuti senza divulgarne i contenuti. Le due copie originali hanno hash logici identici.

## Da collaudare prima della distribuzione operativa

| Area | Prova ancora necessaria |
|---|---|
| Eseguibili client | Build complete, firma, installazione, esecuzione e disinstallazione sulle piattaforme dichiarate |
| Windows | UAC, secure desktop, login, servizio automatico/manuale, riapertura da tray, password precedente rifiutata, upgrade che preserva ID/chiave |
| Trasporto remoto | Schermo, file, appunti, tasti speciali, multimonitor, reconnect, reti/NAT/WAN e interruzioni |
| Client Technician | Sessioni contemporanee reali, WebView2/WebKitGTK/Android, SSO/logout e salvataggio export |
| Android | Consenso cattura e accessibilità, limitazioni della piattaforma; nessun accesso silenzioso alle schermate protette |
| Danea | Codici IVA, identificazione clienti, numerazione e importazione documenti nell'archivio BISPED |
| Deployment pubblico | Dominio, certificato TLS, reverse proxy, firewall, backup/ripristino e capacità sul carico previsto |

Le build Windows/Linux/Android complete non sono state eseguite in questa consegna. L'avvio del monolite e le prove API non attestano una sessione di teleassistenza desktop end-to-end. Nessun servizio BISPED pubblico viene considerato distribuito da questi sorgenti.

## Limiti funzionali dichiarati

L'ID è persistente, non un'impronta hardware immutabile. La coppia ID/chiave/configurazione va conservata; clonare un sistema già inizializzato richiede reidentificazione. Non sostituire una chiave registrata per risolvere una collisione senza una procedura amministrativa.

La revoca blocca le successive richieste e nuove autorizzazioni; non promette la terminazione immediata di una sessione già attiva. **Chiudi registrazione** nel gestionale ferma la contabilità; per fermare il controllo remoto usare la disconnessione nel client.

I PIN strutturati sono cifrati, ma le vecchie password dentro difetti/risoluzioni/note restano in quei testi storici. Non compaiono nel tracking pubblico; occorre comunque proteggere database, volume, backup e archivio originale. Non è dichiarata cifratura completa di ogni campo.

Il portale non realizza un desktop remoto interamente nel browser: apre l'app nativa. Sono assenti un sistema RMM unificato, patch management, distribuzione silenziosa generalizzata, registrazione centralizzata obbligatoria delle sessioni, alta disponibilità e aggiornamenti automatici endpoint collaudati. OAuth/OIDC resta disabilitato sulle rotte pubbliche; l'SSO implementato è quello del client `birdesk` già autenticato verso il gestionale.

La versione 2 conserva il gestionale SmartAssist fornito, supporta architettura separata (VPS relay minimale + `smartassist-store` locale Standalone/LAN con esportazione/re-keying `.bsa`), offre UI bilingue IT/EN e tema Dark/Light unificato Bisped across tutti i moduli, e introduce consuntivi remoti verificati ed export Easyfatt-Xml. Per la guida completa consultare [MANUAL.md](MANUAL.md) e [OPTIONS_REFERENCE.md](OPTIONS_REFERENCE.md).
