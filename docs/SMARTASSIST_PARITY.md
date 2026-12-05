# birdesk / SmartAssist — porting Rust, parità e integrazione

Verifica: 3 dicembre 2026. Origine: archivio originale SmartAssist fornito da BISPED. Il sorgente originale e i database ricevuti restano inalterati. Il backend operativo è `smartassist/core`, libreria Rust collegata nello stesso processo del server `birdesk`; Go non è richiesto a runtime.

## Confine di responsabilità

`smartassist-core` gestisce anagrafiche, laboratorio, associazioni dispositivi, intenzioni di connessione, intervalli remoti verificati, consuntivi ed export. Il server ospitante gestisce login/MFA, sessioni, CSRF, limiti richieste e verifica Ed25519 degli eventi nativi; inserisce `Extension<Principal { id, name, is_admin }>` nelle richieste private. Nessun handler accetta identità da header controllati dall'utente. Il motore remoto nativo e il database rimangono integrati dal server ospitante: la libreria non apre un server web separato e non esegue un processo Go/Python.

L'API privata è montata sotto `/smartassist/api`; quella remota sotto `/birdesk/v2`. Solo `/smartassist/api/track` e `/smartassist/api/track/{code}` sono pubblici. Gli handler privati richiedono comunque `Principal` anche se il router venisse montato erroneamente senza middleware. Il server impone TLS, limiti di richiesta condivisi e `Cache-Control: no-store` sui dati amministrativi.

## Funzioni originali conservate

| Ambito originale | Implementazione Rust | Dettagli preservati |
|---|---|---|
| Dashboard | `GET /stats` | Schede totali, aperte, ricambi, pronte, chiuse nel mese, fatturato mese, clienti |
| Ricerca schede | `GET /repairs?q=&state=&limit=` | Numero, cliente, cellulare, email, modello, difetto, tracking; ordine anno/numero decrescente; default 150, massimo 500 |
| Nuova scheda | `POST /repairs` | Cliente, tipologia, contatti, categoria, marca, modello, seriale, accessori, PIN, difetto, dati da salvare, risoluzione, note restituzione, preventivo, acconto, totale |
| Dettaglio/modifica | `GET/PUT /repairs/{id}` | Tutti i campi; modifiche parziali preservano i campi assenti; ID/anno/numero/cliente originario/tracking non sovrascrivibili accidentalmente |
| Cambio stato | `POST /repairs/{id}/status` | Tutti gli 8 stati con etichette e colori originali |
| Eliminazione | `DELETE /repairs/{id}` | Conservata, limitata all'amministratore, evento audit; riferimento remoto alla scheda diventa NULL |
| Rubrica | `GET /customers` | Ricerca e priorità nomi con prefisso; default 25 risultati nella ricerca, 100 senza ricerca; nuova paginazione limit/offset |
| Duplicati | `GET /customers/check?mobile=&name=` | Cellulare esatto prima, nome esatto senza distinzione maiuscole poi; restituisce cliente e storico |
| Storico cliente | `GET /customers/{id}/repairs` | Schede, data, dispositivo, difetto, stato e importi, ordine originale |
| Suggerimenti | `GET /suggestions` | Tutte le liste originali Computer, Smartphone, Console e Tablet; marche, guasti, accessori, backup, tipi cliente |
| Metadati/configurazione | `GET/POST /meta` | Ragione sociale, slogan, indirizzo, P.IVA, telefono, email e testo SMS; scrittura amministratore |
| Stampa, ricevuta, etichette, SMS | Frontend SmartAssist conservato + `/meta`/dettaglio | Tutti i dati richiesti per le funzioni di stampa e contatto restano disponibili; il browser non riceve PIN nella lista, solo nel dettaglio autenticato |
| Tracking cliente | `GET /track` | Stato, date, dispositivo e importi; nuovi codici casuali e seconda verifica per codici storici |
| Snapshot/export | `smartassist-tool snapshot`, `export-csv` | Copia SQLite consistente, CSV clienti con ID fusi, CSV interventi con campi originari più telefono/note/data modifica |
| Sincronizzazione storica | `smartassist-tool sync-jsonl` | Normalizzazione, Union-Find, arricchimento Danea, associazione storico, estrazioni semantiche e inferenza dispositivi |
| Analisi semantica | `smartassist-tool analyze-jsonl` | Conteggi categorie/stati/PIN/backup/email; non mostra esempi contenenti segreti |

Il `month_revenue` originale somma gli importi delle schede chiuse **create nel mese corrente**, non i pagamenti incassati nel mese: questa semantica è mantenuta per non cambiare retroattivamente il cruscotto. I nuovi report di assistenza remota sono separati e usano intervalli osservati e consuntivi espliciti.

La scritta del vecchio frontend che suggeriva ricerca per PIN non corrispondeva alla query Go: il campo `pin` non era incluso nella ricerca. I PIN non vengono aggiunti alle query URL. Rimangono disponibili nel dettaglio autenticato; un'eventuale ricerca futura per segreto dovrà essere un POST con indice HMAC dedicato e audit.

## Dati e migrazione

Lo schema originale contiene `customers`, `repairs` e `shop_config`. Sono preservati anche `customers.merged_ids`, tracking storici, note di restituzione, valori NULL, campi sconosciuti aggiunti da versioni future e tipi numerici SQLite. Il porting non ricostruisce le anagrafiche a partire dai soli CSV e non rinumera gli interventi esistenti.

Il comando `import-sqlite SOURCE.db NEW_DESTINATION.db`:

1. Rifiuta una destinazione già esistente e apre la sorgente in sola lettura.
2. Verifica `PRAGMA integrity_check` e `foreign_key_check`.
3. Crea una copia SQLite consistente con `VACUUM INTO` in staging.
4. Conserva una copia precedente alla migrazione; aggiunge solo le tabelle `birdesk`.
5. Cifra i PIN non vuoti con AES-256-GCM, nonce casuale e ID scheda come associated data; una chiave errata fa fallire l'apertura. `secure_delete`, VACUUM e checkpoint/troncamento WAL eliminano i residui precedenti alla cifratura dalla copia operativa.
6. Confronta SHA-256 logici di **tutte le colonne originali e tutte le righe**, inclusi NULL, campi aggiuntivi, `merged_ids` e PIN decifrati. Il dato logico prima/dopo deve essere identico.
7. Confronta SHA-256 del file sorgente prima/dopo e pubblica il database solo a verifica completata, senza sovrascritture concorrenti.
8. Scrive un manifesto di conteggi/hash senza nomi, recapiti o segreti.

`docs/SMARTASSIST_DATA_PROOF.json` contiene la prova eseguita sui due database forniti. I database risultanti di verifica e la chiave temporanea non fanno parte del codice pubblico.

I file SQLite e gli export locali sono creati con permessi 0600 su Unix; l'account di servizio e i backup richiedono protezione equivalente su Windows. **La cifratura riguarda il campo PIN strutturato**: difetti, risoluzioni e note storiche restano nei testi originali per evitare perdita di informazioni e non sono pubblicati nel tracking. Il volume dati e i backup richiedono accesso ristretto/cifratura del disco.

Le 227 schede storiche prive di cellulare nel database ricevuto rimangono modificabili; l'obbligo del cellulare vale per la creazione, come nell'originale. Nuovi ID cliente usano UUID e il numero annuale viene assegnato in transazione con contatore SQLite: creazioni simultanee non si sovrappongono.

## Tracking e sicurezza dei dati

I nuovi codici sono `BTR-` seguito da 256 bit casuali codificati Base64url. Il vecchio endpoint Go consentiva anche la ricerca pubblica con un numero progressivo; questa enumerazione è rimossa. I codici storici rimangono nel database e sulle ricevute, ma per consultarli occorre anche il cellulare completo registrato. Risposte errate non distinguono codice inesistente da recapito errato. Il server ospitante deve limitare per IP e per endpoint i tentativi.

Il risultato pubblico esclude nome, recapiti, PIN, seriale, accessori, note di restituzione e tutti i testi liberi (`defect`, `backup_data`, `resolution` restano chiavi vuote per compatibilità frontend). Le informazioni complete restano negli endpoint autenticati e nelle stampe dei tecnici. Le URL di tracking non autorizzano operazioni sul computer.

## Nuova operatività remota

| Funzione | API / comportamento |
|---|---|
| Nuovo dispositivo | `register_device(NativeDevice)` dal server nativo; evento audit `new_device` |
| Rubrica dispositivi | `GET /birdesk/v2/devices?q=`; alias, hostname, piattaforma, cliente, ultimo evento verificato |
| Associazione a cliente | `PUT /devices/{id}/customer`; NULL esplicito consentito |
| Scheda dispositivo | `PATCH /devices/{id}` per alias/note |
| Intento di connessione | `POST /sessions` autenticato; stato iniziale `requested`, zero secondi verificati |
| Connessioni concorrenti | Una riga per intento/sessione; nessun limite artificiale a una sola connessione per tecnico |
| Avvio effettivo | Evento firmato dal dispositivo, verificato dal server, associato a un solo intento recente del tecnico autenticato |
| Heartbeat | Eventi firmati ogni 30 secondi; intervalli verificati persistenti |
| Interruzione anomala | `expire_stale_sessions()` chiude dopo 120 secondi senza heartbeat; fine al precedente evento verificato |
| Connessione senza anagrafica | `customer_id:null`, anche se il dispositivo è già in rubrica; associazione successiva possibile |
| Associazione sessione | `PUT /sessions/{id}/customer`; invalida l'eventuale scheda laboratorio non più coerente |
| Stop contabile | `POST /sessions/{id}/stop` o `/close`; chiude il consuntivo, **non** invia una disconnessione al trasporto |
| Consuntivo | `PUT /sessions/{id}/billing`; minuti, tariffa in centesimi/ora, motivazione |
| Conferma | `POST /sessions/{id}/billing/confirm`, amministratore, solo sessione nativa verificata/chiusa/con cliente |
| Report | `GET /reports?from=&to=&customer_id=&technician_id=`; tecnico vede le proprie sessioni, amministratore tutte |

Una rilettura del database rendezvous non dimostra che un dispositivo sia online: `register_device` non aggiorna `last_seen_at`. Un nuovo dispositivo risulta registrato, e `online` diventa vero solo dopo eventi firmati recenti. Questo indicatore è recente attività autenticata, non una garanzia che il computer accetti una nuova connessione in quel momento.

Il server ospitante verifica la firma Ed25519 sul formato canonico concordato, la finestra temporale e il grant di accesso del tecnico. `record_session_event` non prende l'identità dell'operatore da un nome fornito dal client. Se manca un grant, due intenzioni sono ambigue o la chiave cambia, non viene attribuito tempo fatturabile. Correlazione e limiti del grant sono documentati anche nell'integrazione nativa; un semplice click sul pulsante Connetti non certifica alcuna assistenza.

Gli eventi sono idempotenti per UUID. I progressi temporali non possono tornare indietro. Intervalli senza heartbeat oltre 90 secondi non sono conteggiati integralmente: il vuoto viene escluso. I report espongono sia `actual_seconds` (somma delle connessioni) sia `technician_clock_seconds` (unione degli intervalli per tecnico). Due connessioni parallele di un'ora danno due ore di connessione e un'ora di presenza del tecnico; la scelta dei minuti fatturabili rimane esplicita.

I filtri data includono sessioni **iniziate** nel periodo in Europe/Rome, estremi di giorno inclusivi. Una sessione iniziata prima della mezzanotte rimane nel giorno d'avvio; gli intervalli non vengono ripartiti automaticamente tra giornate. Il report rifiuta selezioni di almeno 50.000 righe chiedendo un periodo più ristretto, evitando totali silenziosamente troncati.

## Danea Easyfatt e fatturazione

Implementazione basata su fonti ufficiali verificate il 3 dicembre 2026:

- [Tracciato XML documenti e codici tipo](https://www.danea.it/software/easyfatt/xml/documenti/).
- [Schema XSD ufficiale](https://www.danea.it/public/easyfatt-xml.xsd), copia in `smartassist/core/schema/easyfatt-xml.xsd`.
- [Importazione/esportazione Easyfatt-Xml](https://help.danea.it/easyfatt/Trasferire_documenti_in_formato_Easyfatt-Xml.htm).
- [Identificazione clienti e revisione importazione](https://help.danea.it/easyfatt/Importazione_dei_documenti.htm).

`GET /reports/export.csv` produce una tabella UTF-8 BOM separata da punto e virgola, con i soli consuntivi confermati. È un report di revisione e lavorazione amministrativa, non un formato di importazione documenti Danea dichiarato. Le celle testuali pericolose per fogli elettronici sono neutralizzate.

`POST /billing/exports/danea` produce invece il formato Easyfatt-Xml reale:

```json
{
  "session_ids": ["uuid-sessione-confermata"],
  "document_date": "2026-12-03",
  "document_type": "G",
  "vat_code": "22",
  "vat_percent": 22,
  "prices_include_vat": false,
  "include_billing_notes": false
}
```

Il codice IVA è richiesto: deve corrispondere a una categoria esistente nell'archivio Easyfatt. Il tipo predefinito `G` è un rapporto d'intervento; `L` è una pro-forma, `I` una fattura selezionata esplicitamente dall'amministratore. Il file non viene inviato allo SDI e non genera un addebito. L'importazione va verificata e completata dentro Easyfatt.

Il sistema genera un documento per cliente e una riga di servizio per sessione, quantità 1 e prezzo già calcolato in centesimi, evitando divergenze su ore decimali periodiche. Minuti, tempo verificato, tecnico e riferimento sessione restano nel documento. Le note del consuntivo vengono incluse solo se l'amministratore attiva `include_billing_notes`; possono contenere motivazioni interne che non devono comparire automaticamente nei documenti cliente.

I codici `DAN-*` dentro `merged_ids` sono chiavi sorgente, non necessariamente il codice cliente Easyfatt. Non vengono usati automaticamente come `CustomerCode`. Una corrispondenza esplicita può essere registrata da admin con `PUT /customers/{id}/external/danea` e `{"code":"codice-verificato"}`. In assenza di mapping il file riporta i dati anagrafici e Easyfatt applica la propria identificazione su codice fiscale/P.IVA/email, con revisione dell'operatore.

Ogni export è registrato in `billing_exports`. Richieste identiche restituiscono lo stesso XML; `billing_export_sessions` impedisce di includere accidentalmente una sessione in un secondo export. Per riscaricare si usa `GET /billing/exports/{id}/xml`. Un consuntivo confermato non è modificabile in place: eventuali rettifiche contabili vanno gestite come procedura amministrativa esplicita, non cancellando il registro.

**Validazione svolta:** XML sintetico prodotto dal vero codice Rust e validato con lo XSD ufficiale. Non è stata eseguita un'importazione interattiva su un'installazione Easyfatt BISPED: la compatibilità strutturale è verificata, il collaudo operativo con codici IVA/anagrafiche e numerazioni dell'archivio BISPED resta necessario prima dell'emissione di documenti reali.

## Strumenti di sincronizzazione JSONL

Il modulo `legacy.rs` di `smartassist-core` accetta i file JSONL storici (`raw_customers.jsonl`, `danea_customers.jsonl`, `raw_repairs.jsonl` e `initial_data.json` per `shop`), mantenendo normalizzazione, enrichment Danea e tracciamento deterministico.

Sono mantenuti: pulizia +39/0039 e telefoni fittizi, separazione cellulare/fisso, normalizzazione email/CF/P.IVA, correzioni città, formattazione nomi con sigle aziendali, classificazione Privato/Azienda, matching CF/P.IVA, cellulare con parola nome condivisa, email condivise al massimo 4 volte, nome+telefono+città e nome+indirizzo+città. Gli ID SmartAssist hanno precedenza; i dati Danea arricchiscono contatti/fisco/indirizzo; `merged_ids` conserva tutte le origini. Associazione interventi per ID sorgente, cellulare, CF, email, nome; PIN/backup/email estratti in modo additivo; inferenza marca/modello/categoria compresa la correzione console.

Il sync conserva inoltre ogni campo raw originale cifrato nella tabella `legacy_raw_records`. JSON non valido e ID intervento duplicati fanno fallire l'intero import invece di saltare silenziosamente le righe. Le destinazioni non vengono mai sovrascritte. L'algoritmo è deterministico nell'ordine degli input.

Le migrazioni schema precedenti sono già consolidate nei database moderni; `smartassist-tool` e `smartassist-store` espongono unicamente import SQLite senza perdita, archivi cifrati `.bsa` con re-keying PIN e analisi semantica.

## Comandi di verifica e amministrazione

```sh
cargo test -p smartassist-core
cargo build -p smartassist-core --bin smartassist-tool
# La chiave dati è un file separato, 32 byte casuali o Base64 dei 32 byte.
export BIRDESK_DATA_KEY_FILE=/percorso/protetto/birdesk-data.key
smartassist-tool import-sqlite /backup/smartassist.db /dati/nuovo-smartassist.db
smartassist-tool snapshot /dati/nuovo-smartassist.db /backup/oggi
smartassist-tool export-csv /dati/nuovo-smartassist.db /export/oggi
smartassist-tool proof /dati/nuovo-smartassist.db
smartassist-tool sync-jsonl /origine/jsonl /dati/nuovo-import.db
smartassist-tool analyze-jsonl /origine/jsonl/raw_repairs.jsonl
```

I comandi `proof`, `snapshot` ed `export-csv` aprono la sorgente in sola lettura e non la migrano né riscrivono. L'opzione locale `export-csv --include-secrets` include PIN decifrati ed è volutamente assente dalle API web. Lo snapshot SQLite mantiene PIN cifrati; la chiave resta separata e va salvata con una procedura di backup dedicata. I CSV senza PIN possono comunque contenere dati personali e testi storici riservati.

## Test che costituiscono il riscontro di parità

Le suite di integrazione usano solo fixture anonime e verificano: conservazione totale della migrazione con NULL/campi futuri/ID fusi/PIN, rifiuto chiave errata e destinazione esistente, CRUD e modifica parziale, mobile storico vuoto, duplicati e arricchimento, riservatezza tracking, numerazione annuale concorrente, obbligo Principal, isolamento tra tecnici, mancata attribuzione per eventi ambigui, immutabilità della chiave dispositivo, replay idempotente, tempi verificati distinti dal timer browser, sovrapposizione sessioni, conferma fatturazione, export idempotente, XML Danea, sync semantico e rollback su input errato.

Restano collaudi di distribuzione del prodotto complessivo: Windows/UAC/servizio, client compilati, flusso nativo completo da due macchine reali, certificati/firma eseguibili, comportamento antivirus e importazione su Easyfatt BISPED. Il superamento dei test di questa libreria non equivale a certificare tali componenti esterni.
