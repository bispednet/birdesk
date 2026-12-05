# Verifiche della consegna — birdesk + SmartAssist

**Versione: 2.0.0-rc.1. Data: 3 dicembre 2026. Ambiente: Linux x86_64.**

La consegna è un monorepo di sorgenti integrati. Il monolite Rust è stato compilato in modalità release ed eseguito; la migrazione è stata verificata sui due database Bisped ricevuti. I client completi Windows, Linux e Android non sono stati compilati né provati su dispositivi reali. Questa distinzione vale per tutta la documentazione: le verifiche di policy e dei moduli client non certificano la GUI o il servizio Windows.

## Esiti osservati

| Area | Verifica | Esito |
|---|---|---|
| Monolite Rust | `cargo build --locked --release -p birdesk-server`, Rust 1.100.1 | **Compilato** con frontend incorporati |
| Integrazione HTTP | Processo reale, autorità utenti nativa, database temporanei | **66 controlli superati** |
| Dominio SmartAssist | Migrazione, CRUD, NULL, numerazione concorrente, sincronizzazione, sessioni e contabilità | **8 test di integrazione superati** |
| Control Rust | Vettori TOTP e formato canonico degli eventi | **2 test superati** |
| Libreria server remoto | Key exchange, grant relay, autorizzazione e database | **13 test superati** |
| Console tecnici | Stato, ruoli, moduli, API, report e protezioni dei flussi UI | **24 test Node superati** |
| Portale pubblico | URI nativi e URL dei download | **3 test Node superati** |
| Build web | TypeScript + Vite 8.4.1 | **Superata** |
| Preflight e gate client | Configurazione ed evidenze delle edizioni | **3 test Python superati** |
| Moduli client reali | Policy/config/eventi Rust contro il vero `hbb_common` del client | **2 test Lite + 2 Technician superati** |
| Policy native e Dart | Blocco uscite, URL fidati, percorsi export e parsing sorgenti | **Superate**, limiti nel rapporto client |
| Migrazione Bisped | Confronto di tutte le colonne originali su entrambi i database | **Valori conservati e sorgenti invariate** |
| Danea | XML sintetico prodotto dal codice Rust e validato con XSD ufficiale | **Validazione strutturale superata** |
| Console nel browser | Verifica visiva con dati interamente fittizi | **Layout principali verificati** |

I conteggi sono per suite e si sovrappongono: non rappresentano altrettante funzionalità indipendenti. I warning del codice upstream non hanno impedito la build; non viene dichiarata una compilazione priva di warning.

## Che cosa prova l'integrazione reale

`tests/integration/monolith_http.py` avvia **il binario Rust di questa consegna**, con porte e directory temporanee. Le richieste HTTP passano dall'autenticazione e dal database utenti nativi reali. Il rapporto `verification/monolith-http.json` registra i 66 controlli, la data e il digest del binario.

Sono verificati:

- frontend incorporati, disponibilità del gestionale, alias del tracking e rifiuto delle API sconosciute;
- login, cookie HttpOnly, CSRF, origine delle richieste, enrollment MFA, recupero monouso e rifiuto del replay;
- login nativo a due fasi e ingresso nella WebView tramite header/cookie, senza credenziali nell'URL;
- creazione di un tecnico, GUID reale, ruoli, modifica parziale senza perdita di nome/email, disabilitazione e revoca delle sessioni già aperte;
- rifiuto di token ottenuti direttamente dall'autorità interna senza passare dal broker MFA;
- rifiuto, **sulla porta UDP nativa**, del tentativo di sostituire la chiave di un ID esistente con UUID e indirizzo di origine uguali;
- connessione richiesta senza anagrafica, autorizzazione del tecnico, firme Ed25519, replay idempotente e intervalli derivati dagli eventi;
- rifiuto di 181 firme invalide senza esaurire la quota degli heartbeat legittimi;
- richieste pubbliche, tracking senza recapiti esposti e persistenza dei commenti;
- catalogo pubblico limitato a Lite, protezione del download Technician, firma del manifest, integrità e streaming dei byte, rifiuto di file o manifest alterati;
- arresto con SIGTERM senza terminazione forzata.

Gli eventi di sessione della prova sono **fixture firmate sintetiche**, con istanti controllati: non vengono presentati come una sessione desktop Windows realmente durata un minuto. Analogamente, i file del test dei download sono piccoli contenuti non eseguibili: provano firma del catalogo, controllo degli accessi e integrità, non Authenticode.

La struttura del programma avvia API, rendezvous e relay come componenti dello stesso processo. Il controllo facoltativo del file `/proc/.../children` non era disponibile nell'ambiente gestito e non è incluso tra i controlli superati; non viene attribuita a quella prova un'ispezione del sistema operativo che non ha effettuato.

## Conservazione del gestionale e dei dati

La parità funzionale è tracciata in `SMARTASSIST_PARITY.md` e `SMARTASSIST_UI_PARITY.md`. Sono state verificate **21.406 anagrafiche, 5.747 interventi e una configurazione** in ciascuno dei due database ricevuti. I dati logici dei due input coincidono.

La prova confronta ogni colonna originale, inclusi ID, codici di tracciamento, NULL, colonne sconosciute e PIN decifrati dopo la migrazione. Esegue `integrity_check` e `foreign_key_check`, confronta i digest logici e ricontrolla il digest del file sorgente. Il rapporto `SMARTASSIST_DATA_PROOF.json` contiene conteggi e hash, senza esportare i contenuti dei clienti.

Gli **813 PIN nel campo strutturato** vengono cifrati nella copia operativa. Questo non significa che l'intero database sia cifrato: eventuali password nelle note o nei difetti storici restano nei testi originali, preservati per evitare perdita di informazioni. I database originali, quando inclusi nello ZIP, rimangono byte per byte quelli ricevuti e sono nella cartella riservata esterna al repository.

I 227 interventi storici privi di cellulare rimangono modificabili; non è stato introdotto un vincolo retroattivo che li renda inutilizzabili. Il tracking di vecchi codici richiede il numero completo corrispondente; i nuovi codici usano entropia crittografica.

L'XML Danea segue lo schema ufficiale incluso. Non è stato eseguito l'import nella specifica installazione Easyfatt Bisped: codici cliente, IVA, tipo documento e numerazione devono essere verificati in quell'archivio prima dell'emissione reale. I report non diventano fatture automaticamente.

## Verifica visiva

È stata aperta nel browser una copia dei file di produzione della console, servita da un harness QA esterno al repository. I dati erano fittizi e la schermata lo indicava. Sono stati controllati teleassistenza, elenco riparazioni, dialog di modifica, wizard di accettazione, report e navigazione.

Sono stati corretti etichette ambigue, stati tecnici non tradotti e azioni di fatturazione visibili su sessioni ancora attive o non verificate. Il rapporto è `verification/browser-qa-v2.json`. Non viene dichiarato un collaudo di tutti i moduli su ogni dispositivo, né un login manuale nel browser contro account reali. Il flusso autenticato è verificato separatamente dal test HTTP reale.

## Client e piattaforme: verifiche ancora da eseguire

Il rapporto completo delle policy client è `../clients/policy/PLATFORM_MATRIX.md`. Le prove effettuate compilano i moduli Rust reali aggiunti al client ed esercitano le policy, ma non l'intera applicazione Rust/Flutter.

Restano da eseguire:

1. Generazione del bridge Flutter, risoluzione completa delle dipendenze e build delle applicazioni Windows, Linux e Android. Il lock Flutter preesistente non è dichiarato come già validato con i nuovi plugin.
2. Esecuzione reale di Lite portatile/installato, servizio Windows, UAC, apertura dal tray, rotazione password, avvio automatico sì/no, riavvio e conservazione dell'ID dopo aggiornamento.
3. Sessioni desktop su due reti reali, tasti speciali, file, appunti, multimonitor, connessioni contemporanee e gestione di crash o interruzioni.
4. WebView nativa, SSO, logout, navigazione ed esportazioni sui sistemi di destinazione; permessi di cattura e salvataggio Android.
5. Firma Windows Authenticode, firma Android e accettazione dell'esatto hash del pacchetto da pubblicare. Nessun EXE firmato è incluso implicitamente nello ZIP sorgenti.
6. Esecuzione Docker/Caddy, DNS/TLS pubblico, carico, ripristino completo del servizio e audit indipendente. Nessun server Bisped esterno è stato modificato.

La variante Lite conserva solo password temporanee: l'installazione del servizio non abilita automaticamente l'accesso non presidiato. Non è stata dichiarata equivalenza completa con tutte le funzioni dei prodotti commerciali citati.

## Riproduzione e provenienza

Comandi e prerequisiti sono in [DEVELOPMENT.md](DEVELOPMENT.md), [DEPLOYMENT.md](DEPLOYMENT.md), [WINDOWS.md](WINDOWS.md), [MANUAL.md](MANUAL.md) e nei workflow inclusi. `verification/build-and-tests.json` e `verification/monolith-http.json` riepilogano le verifiche di base eseguite sul monolite; le suite `smartassist-store`, `@birdesk/web` e `@birdesk/smartassist-workspace` coprono inoltre modalità Standalone/LAN, opzioni store, re-keying `.bsa`, bilinguismo IT/EN e sicurezza DOM.

Le attribuzioni e i testi di licenza applicabili sono raccolti in [LICENSE](../LICENSE) e [NOTICE](../NOTICE). Cache, metadati Git, dati operativi delle prove e chiavi private non appartengono ai pacchetti distribuiti.
