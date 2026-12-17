# API birdesk — monolite Rust e SmartAssist

Contratti dei moduli `infra/control`, `smartassist/core`, `smartassist/store` e `infra/server`. Salvo indicazione diversa, le tabelle descrivono il **monolite**. Per la distribuzione rc.3 seguire [INSTALLAZIONE.md](INSTALLAZIONE.md); le verifiche eseguite sono in [COLLAUDO.md](COLLAUDO.md).

**Store autonomo:** espone autenticazione locale, MFA, utenti, ticket locali, archivio e API di dominio SmartAssist. Non implementa proxy di identità nativa, enrollment, endpoint di telemetria firmata o autorità di ammissione relay. Il riuso delle API `/birdesk/v2` per dati e contabilità non fornisce il collegamento al trasporto remoto. Le opzioni VPS sono metadati.

## Runtime, identità e convenzioni

`birdesk-server` ospita nello stesso processo HTTP, gestionale SmartAssist, identità, rendezvous e relay. Il frontend pubblico e l'area `/smartassist/` sono incorporati nell'eseguibile. L'API nativa account ascolta solo su loopback; il client accede attraverso il broker `/api/*`. Le chiamate HTTP gestionali non trasportano lo schermo remoto.

| Base | Responsabilità |
|---|---|
| `/birdesk/v1` | Login/MFA, utenti, richieste pubbliche, catalogo release, bridge interno, store options/mode/archive |
| `/birdesk/v1/store/*` | Solo `smartassist-store`: `GET /store/info`, `POST /store/mode`, `POST /store/options`, `POST /store/export`, `POST /store/import-archive` |
| `/smartassist/api` | Clienti, laboratorio, configurazione, tracking riparazioni |
| `/birdesk/v2` | Dispositivi, sessioni remote, tempi, consuntivi, export Danea |
| `/api/*` | Solo monolite: proxy nativo autenticato, con percorsi sensibili disabilitati |
| `/healthz`, `/readyz` | Salute e dipendenze del monolite |

Gli ID clienti e schede SmartAssist mantengono il formato originario: **non sono tutti UUID**. Gli ID delle sessioni `birdesk` sono UUID; `device_id` è l'ID del motore nativo. Date schede importate: stringhe originali; nuove schede: timestamp locale in Europe/Rome con eventuali frazioni di secondo; trattare `updated_at` come revisione opaca. Sessioni: RFC3339 UTC; timestamp della telemetria: secondi Unix. Importi SmartAssist in euro; tariffe remote in centesimi/ora; durate verificate in secondi, consuntivi in minuti.

Le liste SmartAssist e `/birdesk/v2/devices|sessions` sono array JSON. Gli elenchi control come utenti, ticket e release usano `{ "items": [...] }`; i ticket includono `total` riferito a tutti i record corrispondenti al filtro, `limit`, `offset`, `has_more` e `open_count`. Non presumere un unico wrapper o una paginazione comune a tutte le API.

Gli errori control hanno `{ "error": "codice", "message": "codice" }`; quelli di dominio SmartAssist `{ "error": "descrizione" }`. Stati principali: 400 input non valido, 401 sessione assente/revocata, 403 permesso/CSRF negato, 404 risorsa assente, 409 conflitto operativo, 429 limite richieste, 503 dipendenza non disponibile. Gli errori JSON dell'extractor possono avere il formato Axum. Non affidarsi al rifiuto generalizzato di campi sconosciuti: vengono usati i campi previsti da ciascun handler.

## Login, sessioni e MFA

| Metodo | Percorso | Accesso e comportamento |
|---|---|---|
| POST | `/birdesk/v1/auth/login` | Credenziali o continuazione challenge; identità nativa nel monolite, locale nello Store |
| POST | `/birdesk/v1/auth/setup` | Solo Store non inizializzato: primo amministratore via wizard |
| POST | `/birdesk/v1/auth/password` | `{current_password,new_password}`; revoca tutte le sessioni, risponde `{ok:true,reauthenticate:true}` |
| GET | `/birdesk/v1/auth/me` | Identità, CSRF e capabilities della sessione corrente |
| POST | `/birdesk/v1/auth/logout` | Revoca la sessione; nel monolite richiede anche il logout dell’identità nativa |
| POST | `/api/login` | Login nativo attraverso lo stesso broker MFA |
| GET | `/api/login-options` | Array vuoto: nessun provider OAuth/OIDC pubblicato |
| GET | `/birdesk/v1/auth/native-session` | Solo monolite: bearer in header → cookie e redirect 303 a `/smartassist/` |
| GET | `/birdesk/v1/mfa/status` | Stato TOTP, recovery rimanenti, obbligo MFA per remoto |
| POST | `/birdesk/v1/mfa/enroll/start` | Segreto TOTP/URI autenticatore; scadenza 600 s |
| POST | `/birdesk/v1/mfa/enroll/confirm` | `{ "code": "123456" }`; attiva MFA e restituisce 8 recovery una sola volta |
| POST | `/birdesk/v1/mfa/disable` | Richiede fattore valido; non consentita quando la policy richiede MFA; revoca le sessioni e richiede nuovo login |
| POST | `/birdesk/v1/mfa/recovery/regenerate` | `{code}` TOTP/recovery valido; sostituisce i precedenti otto codici e restituisce `{enabled:true,recovery_codes:[...]}` |

Login browser:

```json
{"username":"tecnico.personale","password":"password-account"}
```

Quando MFA è già attiva:

```json
{"mfa_required":true,"challenge":"valore-opaco"}
```

Continuare sullo stesso endpoint:

```json
{"challenge":"valore-opaco","code":"codice-TOTP-o-recovery"}
```

Nel monolite il login completo restituisce `user: {id,guid,name,email,is_admin}`, `csrf_token` e le capabilities. Store restituisce la propria identità locale e capabilities quali `local_users`, `store_mode` e `can_manage_archive`. Con MFA obbligatoria ancora da configurare compare `mfa_enrollment_required:true`: la sessione consente il percorso di iscrizione, non le operazioni gestionali. Il bearer nativo non viene restituito al portale; il client nativo riceve il contratto token previsto dal motore.

Il cookie `birdesk_session` è HttpOnly, SameSite=Lax, `Path=/`, Secure su HTTPS, durata massima corrente 8 ore nel monolite e 12 ore nello Store. Il database conserva un digest del cookie; il monolite cifra anche il token upstream. Le password Store usano Argon2id, quelle del servizio identità nativo/control bcrypt. Le mutazioni con cookie richiedono `X-CSRF-Token` e controllo dell'origine. Dopo ricaricamento recuperare il token CSRF con `/auth/me`; non salvare bearer in localStorage e non inserirli nelle URL. Lo scambio SSO nativo usa esclusivamente l'header Authorization.

Nel monolite ogni richiesta autorizzata ricontrolla l’identità attiva presso l’autorità nativa e il token registrato dal broker; Store verifica sessione, scadenza e utente nel proprio archivio locale. Un bearer ottenuto aggirando il broker non è accettato. L'attivazione/disattivazione MFA revoca le sessioni precedenti; TOTP e recovery sono monouso. Con `BIRDESK_REQUIRE_MFA=true`, predefinito nel profilo monolitico di distribuzione, la connessione remota richiede un token ottenuto dopo verifica MFA; un primo login senza MFA consente di completare l'attivazione.

## Account e audit control

Tutti questi endpoint richiedono sessione e ruolo amministratore:

| Metodo | Percorso | Contratto |
|---|---|---|
| GET | `/birdesk/v1/users` | `{items:[{id,guid,name,email,is_admin,status}]}` |
| POST | `/birdesk/v1/users` | `{name,password,email?,is_admin?}`; nome 3–100, password ≥14 caratteri e ≤72 byte UTF-8; gruppo nativo `Default` nel monolite |
| PATCH | `/birdesk/v1/users/{id}` | Campi consentiti `name,email,status,is_admin`; revoca token e cookie dell'account modificato |
| GET | `/birdesk/v1/audit` | Monolite: paginazione `limit`/`offset`, massimo 500 per pagina, `items,total,limit,offset,has_more` |
| GET | `/birdesk/v1/audit-events` | Store: ultimi 200 eventi locali; contratto distinto da `/audit` |

Non è consentito togliersi il ruolo amministratore o disattivare il proprio account tramite questa API. La gestione clienti non usa gli scope per-cliente del vecchio servizio Python: tutti i tecnici BISPED autenticati lavorano sulla rubrica e sulle schede della stessa organizzazione; sessioni e report remoti sono limitati al tecnico proprietario, mentre l'admin vede tutti. Non presentare questo modello come segregazione multi-tenant.

Il dominio SmartAssist mantiene un audit separato nella tabella `birdesk_audit`, incluso nei backup. L'endpoint `/birdesk/v1/audit` espone il registro control, non un'aggregazione di entrambi. Nel server Rust corrente non è dichiarata una catena hash né un archivio immutabile esterno.

## API SmartAssist privata

Base `/smartassist/api`. Tutte le rotte della tabella richiedono un tecnico autenticato; le eccezioni admin sono indicate.

| Metodo | Percorso | Input / risultato |
|---|---|---|
| GET | `/stats` | `multi_technician`, KPI laboratorio, chiusure/ricavi per mese di chiusura, numero clienti e conteggi globali `alerts`. Se presente, `next_alert_in_ms` indica quando aggiornare i richiami a 48 ore |
| GET | `/repairs` | Query `q`, `name`, `phone`, `category`, `mine`, `state`, `pickup`, `alert`, `from`, `to`, `limit` (default 25, max 500), `offset`. Array schede e header `X-Total-Count` |
| POST | `/repairs` | Scheda; risposta 201 con ID/numero/tracking assegnati dal server |
| GET | `/repairs/{id}` | Scheda completa, PIN decifrato per uso autorizzato, `work_items` correnti e `history`, `workflow` e `pickup_history` |
| GET | `/repairs/{id}/work` | Solo `updated_at` e `work_items` per il riepilogo al banco |
| PUT | `/repairs/{id}` | Modifica parziale dei campi ammessi. Quelli omessi restano intatti. La risposta omette il valore del PIN quando la richiesta non lo modifica. |
| GET | `/repair-prices` | Listino condiviso con `revision` e `items` |
| PUT | `/repair-prices` | Solo amministratori. Invia la revisione letta e da 1 a 64 voci con nomi distinti. Restituisce la nuova revisione e le voci salvate. |
| POST | `/repairs/{id}/status` | `{state_id:600}` → `{success:true,state_id:600}` |
| POST | `/repairs/{id}/pickup-notice` | `pickup_token`, `channel` e, quando previsto, `agreed_on`. Vedi [contatti di ritiro](#avvisi-e-contatti-di-ritiro). |
| POST | `/repairs/{id}/handover` | Riconsegna, eventuale bozza Easyfatt o vendita Epson sul servizio di negozio. |
| POST | `/epson/check` | Legge matricola, stato, reparti e tasti di pagamento senza emettere documenti. Solo amministratori del negozio. |
| POST | `/epson/resolve` | Registra la verifica del giornale su una vendita sospesa. Solo amministratori del negozio. |
| GET | `/repairs/{id}/handover-document` | Recupera il documento Easyfatt originale, 404 se assente. |
| POST | `/handover-settings` | Salva le preferenze di riconsegna del negozio. Solo amministratori. |
| DELETE | `/repairs/{id}` | Admin; `{deleted:true}` |
| GET | `/customers` | Elenco paginato con totale filtrato in `X-Total-Count`. Parametri `q`, `limit`, `offset`, `customer_type`, `city`, `phone`, `email`, `has_repairs`, `has_remote`, `duplicate_group` (D seguito da tre cifre oppure `*`) e `sort` (`name`, `recent` o `repairs`). |
| POST | `/customers` | Nuova anagrafica, risposta 201 |
| GET | `/customers/{id}` | Anagrafica e numero interventi |
| PUT | `/customers/{id}` | Modifica parziale anagrafica |
| GET | `/customers/check` | `mobile`, `name` → `{exists,customer?,history?}` |
| GET | `/customers/{id}/repairs` | Storico ordinato per anno/numero |
| GET | `/suggestions` | Categorie e suggerimenti per marca, difetti e accessori |
| GET | `/meta` | `{shop,states,suggestions,handover,operators,multi_technician}` |
| PUT | `/workshop-options` | Solo amministratori. Riceve e restituisce `{"multi_technician":true}` oppure `{"multi_technician":false}`. |
| POST | `/meta` | Admin; salva configurazione negozio → `{updated:true}` |

### Lavorazione RC28 in sviluppo

`GET /meta` e `GET /stats` restituiscono il valore effettivo di `multi_technician`. Senza una scelta esplicita, Store lo attiva da due utenti abilitati. Gli host privi di elenco operatori lo attivano per impostazione predefinita. La scelta salvata con `PUT /workshop-options` vale per tutto il negozio e resta valida se cambia il numero di utenti.

Con la gestione attiva, `GET /meta` restituisce `operators`, elenco di coppie `id` e `name`. `GET /repairs?mine=true` filtra per tecnico assegnato prima della paginazione usando l’identità della sessione. I contatori di `GET /stats` restano globali.

Con la gestione disattivata, `operators` è vuoto e il servizio ignora `mine`. Non assegna automaticamente le nuove lavorazioni e rifiuta con 409 i cambi di assegnatario. Le assegnazioni precedenti e lo storico restano invariati.

La scheda espone `workflow`. Per modificare la lavorazione inviare `PUT /repairs/{id}` con `updated_at` e i soli campi modificati dentro `workflow`. Includere `state_id` al livello principale per le transizioni. Il servizio registra attività, operatore e revisione nella stessa transazione. Una revisione superata restituisce 409. Solo il dettaglio espone gli eventi di lavorazione e lo storico dei contatti.

| Campo in `workflow` | Regola |
| --- | --- |
| `assignee_id` | ID del tecnico o stringa vuota per liberare la scheda. Con la gestione attiva, entrando in 300 senza assegnatario né scelta esplicita, il servizio assegna chi avvia la lavorazione. |
| `activity` | Nota interna da 1 a 1.200 caratteri negli stati 300 e 500. Aggiorna `last_activity_at`, come l’ingresso nello stato o la modifica di `resolution` con un valore non vuoto. |
| `warranty`, `parent_id` | Garanzia `none`, `shop`, `product` o `manufacturer`. In creazione il riferimento facoltativo deve indicare una scheda in 700 dello stesso cliente e richiede una garanzia. Il server ricava numero e anno. La scheda originale collegata è protetta da eliminazione. |
| `quote_decision` | `accepted` o `declined`. Il rifiuto richiede l’esito `declined`. Il passaggio in lavorazione da solo non registra l’accettazione. Rientrare in 200 apre una nuova decisione. |
| `part` | In 400 inviare `name` per aggiungere il pezzo, `id` per aggiornarlo. `supplier` e `expected_on` sono facoltativi. Gli stati sono `needed`, `ordered` e `received`. La ricezione riguarda un pezzo esistente. Per riprendere contestualmente in 300 devono risultare ricevuti tutti i pezzi. Il server assegna ID e date effettive. In lettura usare `parts`. |
| `external` | Entrando in 450 richiede `name` e `due_on`. Accetta anche `reference` e `cost_cents`. Le date previste sono `YYYY-MM-DD`. Il rientro passa da 450 a 300. Il costo resta interno. |
| `outcome` | In 600 o 700 scegliere `repaired`, `unrepaired`, `irreparable`, `declined`, `uneconomical`, `no_fault` o `replaced`. Il valore predefinito al primo passaggio è `repaired`. |
| `opportunity` | In 600 o 700 ammette `none`, `open` o `done`. Su una scheda 700 già fiscalizzata è ammesso solo chiudere un’opportunità aperta con `updated_at` e `workflow: {"opportunity":"done"}`. Un’operazione fiscale in sospeso mantiene il blocco. |

**Lavorazioni.** Il client invia sempre `updated_at` della riga insieme a `state_id`. Un conflitto di versione restituisce 409. In 400 resta compatibile `part_name` per aggiungere un ricambio da verificare. Negli stati 600 e 700 può inviare `work_items` con 1–40 voci. Ogni voce di scheda o listino contiene `name` (1–128 caratteri) e `amount_cents` (centesimi interi non negativi). Il campo facoltativo `kind` distingue `service` e `part`. Il servizio calcola la somma e controlla che corrisponda a `total_amount` in euro se fornito. Per eliminare la suddivisione esistente e tornare al totale manuale inviare `work_items: []` con `total_amount`. La revisione è obbligatoria per registrare ricambi o voci. Le modifiche allo stato e alle voci vengono salvate con il relativo evento nella stessa transazione. Lo storico interno conserva operatore, ora, stato precedente e successivo, ricambio, voci confermate e totale in centesimi. Non viene incluso nella lista o nel tracciamento del cliente.

**Riconsegna.** `GET /meta` restituisce `handover`. I campi `private_document` e `business_document` accettano `none` (predefinito), `B` (vendita al banco) o `I` (fattura). Per Easyfatt servono `vat_code` e `vat_percent`. Solo il servizio di negozio accetta `E` per i privati. Il router ospitato non dispone dell’estensione `LocalCheckout`.

Con BirdeskStore, `POST /handover-settings` richiede a un amministratore di specificare anche `revision`, `easyfatt_open` e `epson` con `enabled`, `host`, `serial`, `operator` (1–12), `department` per servizi e `parts_department` per beni (distinti, 1–99), `cash_index` (0 fisso, 1–5 programmabili, `null` se non configurato) e `card_index` (1–10). L’abilitazione deve coincidere con la scelta `E`. Il servizio supporta la configurazione precedente quando la Epson è disattivata. Il tecnico riceve host e matricola vuoti. Dopo un ripristino `restore_review` segnala la necessità di controllo. La riattivazione richiede `restore_confirmed: true`. Il servizio blocca un ripristino se l’archivio corrente ha una vendita in sospeso.

Il tecnico invia `updated_at`, `document_type` e la `revision` delle opzioni. Per `none`, `B` e `I` la transizione 600 → 700 e l’eventuale preparazione XML sono atomiche. Un documento già preparato si recupera dalla scheda tramite `handover-document`. La risposta contiene il tipo e, per XML, `filename` e `xml`. Le descrizioni e gli importi derivano dalle lavorazioni a pagamento o dal totale manuale. L’XML segue il [tracciato Danea](https://www.danea.it/software/easyfatt/xml/documenti/). Il client Windows può aprire l’importazione di una fattura. La conferma e l’emissione sono esterne al servizio.

Con `E` sono obbligatori anche `total_cents` e `payment` (`cash` o `card` già incassati). Per le voci dettagliate invia `line_kinds` con `service` o `part` per ogni riga positiva, nello stesso ordine della scheda. Per il solo totale invia invece `parts_cents` compreso tra 0 e totale. Il servizio controlla anagrafica privata, stato, acconto nullo e totale. Registra una richiesta persistente prima di comunicare con la Epson. L’esito confermato restituisce `receipt` con `number`, `z_number`, `date`, `time`, `serial` e `total_cents`. Una risposta incerta non viene ritentata. La scheda rimane pronta, `epson_pending` è vero e le nuove emissioni sono bloccate. Se la risposta HTTP viene persa, rileggi scheda e `meta.handover.pending` prima di procedere. Una vendita confermata espone `epson_receipt` e protegge la scheda da modifiche, riapertura o cancellazione.

`POST /epson/check` accetta `host` e il primo reparto facoltativo `department_start` (1, 11, …, 91). Restituisce `ready`, `message`, `serial`, `departments`, `next_department`, `read_warning` e sulla prima pagina `cash_methods` e `card_methods`. Ogni reparto espone numero, descrizione, tipo, gruppo IVA e aliquota in centesimi di punto se disponibile. L’indirizzo deve essere IPv4 privato. Percorso, porta e comandi di verifica sono fissi. `POST /epson/resolve` richiede `attempt_id`, `issued`, `note` e i tre campi `number`, `z_number` e `date`. Questi ultimi valgono stringa vuota per mancata emissione, altrimenti numeri del giornale e data YYYY-MM-DD. La verifica manuale registra operatore ed esito senza contattare la Epson. Entrambe le operazioni richiedono amministratore e servizio di negozio. Vedi la [guida alla cassa](CASSA-EPSON.md).

### Tipologia dei reparti Epson

`POST /handover-settings` accetta il booleano `epson.enforce_department_kind`. Il valore predefinito è `true` anche se il campo è omesso, alla migrazione da RC25 o precedenti e dopo un ripristino `.bsa`. `GET /meta` restituisce il valore in `handover.epson.enforce_department_kind`.

Con `false` il servizio salta soltanto il confronto fra la categoria della riga e il tipo del reparto. I due reparti devono restare distinti. Prima dell’emissione ogni reparto utilizzato deve essere leggibile e avere un gruppo IVA supportato. La Epson usa il tipo programmato sul registratore. L’opzione non invia comandi di programmazione.

Solo per amministratori di BirdeskStore con stampante abilitata e matricola salvata. Gli indirizzi sono relativi a `/smartassist/api`. L’host e la matricola provengono dalle opzioni salvate.

- `POST /epson/departments` accetta `revision` e `department_start` (1, 11, …, 91). Restituisce una pagina con `serial`, `ready`, `message`, `departments`, `next_department` e `read_warning`. Solo le righe con `fingerprint` e senza `issue` possono essere modificate quando la pagina è completa e la giornata risulta chiusa.
- `POST /epson/departments/change` richiede `revision`, `department`, `kind` (`service` oppure `part`), la `fingerprint` del reparto e `confirmed: true`. La risposta positiva contiene `verified: true`, `serial`, `department` e `kind`. Il servizio salva nel database privato l’originale e l’atteso prima di inviare la nuova tipologia, verifica nuovamente lo stato e confronta la rilettura completa. Le opzioni SmartAssist restano invariate.
- Se la verifica fallisce, ripetere esclusivamente la lettura. Una modifica in sospeso impedisce nuove emissioni, configurazioni e ripristini. L’apertura della pagina controlla l’esito senza ripetere la scrittura. Nessun parametro di reparto proveniente dal browser viene inoltrato come comando libero.

### Avvisi e contatti di ritiro

**Avvisi.** Le chiavi di `stats.alerts` sono i valori del filtro `alert`. Il servizio filtra prima della paginazione. Ogni scheda espone `alert` (gruppo oppure stringa vuota), `state_since` (data locale YYYY-MM-DD se nota), `state_since_approximate`, `state_days` e `pickup_days`. Il calcolo usa le date di calendario di Europe/Rome. Un normale salvataggio senza cambio di stato conserva la data d’ingresso. Ogni scheda espone un avviso principale. Il filtro e i conteggi includono anche `opportunity` e `parts` quando coesistono con un altro avviso.

| Gruppo | Quando compare |
| --- | --- |
| `start`, `quote` | Stato 100 o 200 rispettivamente, dal giorno 3 |
| `work` | Stato 300 o 500 dal giorno dopo l’ultima attività o l’ingresso nello stato, se più recente |
| `order` | Stato 400 con almeno un pezzo `needed`, inclusi i precedenti da verificare |
| `parts` | Stato 400 dalla data prevista per un pezzo ordinato o, senza data, dal giorno 15 dall’ordine. In assenza di righe si usano i 15 giorni nello stato. |
| `external` | Stato 450 dalla data di rientro prevista |
| `opportunity` | Scheda 600 o 700 con opportunità aperta |
| `pending` | Stato 600 senza primo avviso |
| `followup` | Stato 600 dopo 48 ore effettive dal primo avviso, senza altri contatti |
| `second` | Stato 600 dal giorno 10, se l’ultimo avviso precede il giorno 10 ed è trascorso da almeno 48 ore |
| `reminder` | Stato 600 dal giorno 90 senza sollecito scritto registrato da quel giorno |
| `review` | Stato 600 dal giorno 120 con sollecito scritto registrato dal giorno 90 |

Le soglie di ritiro partono dal primo avviso. Il servizio mostra solo l’ultimo richiamo dovuto. Un appuntamento valido oggi o in futuro sospende `followup` e `second`. Il filtro `pickup=pending` seleziona i pronti da avvisare. `pickup=overdue` include tutti i pronti dal giorno 90, ordinati per primo avviso crescente.

**Contatto.** In stato 600 leggere `pickup_token` dal dettaglio. Inviare `POST /repairs/{id}/pickup-notice` con quel token e uno dei seguenti canali. Il servizio non riceve testo o numero di telefono e non invia messaggi.

- `whatsapp` è il canale predefinito. Inviare solo dopo conferma dell’operatore, senza `agreed_on`.
- `phone` registra una telefonata, anche come primo avviso. Può includere `agreed_on`. Dal giorno 90 la chiamata rimane nello storico e non sostituisce il sollecito scritto.
- `plan` richiede un contatto precedente e `agreed_on` in formato `YYYY-MM-DD` da oggi in avanti, oppure `""` per rimuovere l’appuntamento. Un cambio di data lascia invariati gli avvisi.

La risposta comprende `pickup_notified_at` e `pickup_last_notified_at` in UTC RFC 3339, `pickup_agreed_on`, `pickup_overdue`, `pickup_days`, `alert` e un nuovo `pickup_token`. Ogni conferma o variazione di appuntamento consuma il token. Il riuso dopo un aggiornamento o un cambio di stato restituisce 409. Rileggere la scheda e controllare `pickup_history` prima di riprovare. Uscire da 600 chiude il ciclo.

Campi cliente: `id,name,customer_type,mobile,phone,email,city,address,fiscal_code,vat_no,notes,merged_ids,created_at,total_repairs`. Creazione e modifica espongono i dati anagrafici; ID, ID fusi, data creazione e conteggi sono gestiti/preservati dal server. Tipologie: `Privato`, `Azienda`.

La scheda espone `id,year,number,created_at,updated_at,state_id,state_name,state_color,customer_id,customer_name,customer_type,mobile,phone,email,device_category,brand,model,serial,accessories,pin,pin_present,defect,backup_data,resolution,return_notes,quote_amount,advance_amount,total_amount,due_amount,tracking_code`.

`POST /repairs` richiede `customer_name` e `mobile`. Accetta anche `city,address,fiscal_code,vat_no` per l’anagrafica. `brand` e `model` sono stringhe libere facoltative. In `PUT /repairs/{id}` omettere il campo conserva il valore, inviare `""` lo cancella. Le vecchie schede incomplete restano modificabili. Includere `updated_at` ricevuto dal dettaglio. Una revisione obsoleta restituisce 409 e il client deve conservare la bozza per il confronto.

`GET /suggestions` e `suggestions` in `GET /meta` espongono `device_types` con `PC fisso`, `Notebook`, `Smartphone`, `Tablet`, `Console` e `Altro`. Le mappe `brands`, `defects` e `accessories` contengono liste per categoria, inclusa `Computer` per lo storico. Se `device_category` manca o è vuota alla creazione, resta il valore compatibile `Computer`.

`GET /repairs?category=Computer` include `Computer`, `PC fisso` e `Notebook`. Gli altri valori di `category` filtrano la singola categoria. La ricerca `q` trova per categoria e marca anche le schede senza modello.

Le liste non decifrano il PIN. `pin` è vuoto e `pin_present` indica la presenza. La cifratura copre solo il campo PIN strutturato. Copie preesistenti in JSON `data`, altre colonne o note possono restare in chiaro.

Gli stati sono 100 aperta, 200 attesa preventivo, 300 in lavorazione, 400 attesa ricambi, 450 laboratorio esterno, 500 rientrata da laboratorio, 600 pronta al ritiro, 700 chiusa o riconsegnata e 900 annullata. `due_amount = max(total_amount - advance_amount, 0)`. I riepiloghi mensili usano la data di chiusura in `repair_lifecycle`. Per i dati storici mancanti la stima deriva da `updated_at` o, in mancanza, `created_at`.

### Modelli di messaggio condivisi

L’amministratore può includere in `POST /smartassist/api/meta` la mappa `whatsapp_templates`. Ometterla mantiene le personalizzazioni, inviare `{}` ripristina le bozze automatiche. Il primo avviso usa ancora `sms_text`. Ogni testo ammette 480 caratteri e i campi `[NOME]`, `[MODEL]`, `[ID_RPR_NO]` e `[SHOP]`. Per `estimate` serve anche `[QUOTE]`. Le chiavi `parts` e `update` usano solo i campi comuni. Per `followup`, `second`, `reminder`, `final_reminder`, `unrepaired` e `appointment` è disponibile anche `[DUE]`. Per `appointment` serve `[DATE]`.

### Bozze WhatsApp su Windows

L’applicazione Windows espone `window.__smartassistWA` e gestisce i messaggi WebView2 `smartassist-wa` solo nella pagina gestionale configurata con sessione attiva. Le azioni `status`, `save` e `remove` riguardano una chiave dedicata in Gestione credenziali dell’utente Windows. La risposta indica se è configurata senza restituire la chiave. Il servizio Store non partecipa alla richiesta.

Su comando **Riformula**, `draft` accetta lingua `it` o `en`, uno scenario fra `ready`, `reminder`, `final_reminder`, `estimate`, `parts`, `update`, `unrepaired` e i soli nomi `NOME`, `ID_RPR_NO`, `MODEL`, `DUE`, `QUOTE`, `SHOP`. L’host compone la richiesta HTTPS a GemRouter per il modello `gemini-4-hydrogen`. Esclude i valori della scheda e il testo libero. Accetta solo una bozza fino a 360 caratteri con i campi richiesti presenti una sola volta. Il gestionale inserisce i valori sul PC. Se manca una risposta valida resta la bozza locale.

## Tracking laboratorio pubblico

`POST /smartassist/api/track` con `{code,phone?}` è il percorso usato dal frontend corrente. Le route precedenti `GET /smartassist/api/track?code=...&phone=...` e `GET /smartassist/api/track/{code}?phone=...` restano compatibili. La risposta espone soltanto stato, date, categoria/marca/modello e importi. I testi liberi `defect`, `backup_data`, `resolution` sono vuoti nella risposta pubblica; contatti, nome, PIN, seriale e note riservate sono esclusi.

Da RC18, per le schede native il campo `tracking_code` dell’elenco e del dettaglio contiene un codice casuale di 15 caratteri (75 bit, alfabeto `A-HJ-NP-Z2-9`). La migrazione lo assegna una volta anche alle schede con token `BTR-...` di 47 caratteri. Il codice breve accetta anche le minuscole. Il token originale resta valido con la sua grafia esatta. La ricerca operativa accetta entrambi. Proteggere i due codici come dati riservati e includere `repair_tracking_aliases` nel backup completo.

Per il portale conta l’associazione registrata nel database, non il solo formato. I codici importati continuano a richiedere il cellulare completo registrato anche se lunghi 15 caratteri. Il solo progressivo della scheda non è accettato. Un errore non rivela se il codice esiste. Il server limita i tentativi. Usare POST con codice e telefono nel corpo, `no-store` e `no-referrer`. Oscurare i codici nei log HTTP delle vecchie route GET.

## Dispositivi e sessioni remote

Base `/birdesk/v2`, sessione autenticata. Il flusso descritto di sincronizzazione dei dispositivi, ammissione ed eventi firmati richiede il monolite; Store può consultare dati di dominio già presenti ma non li alimenta attraverso un bridge nativo.

| Metodo | Percorso | Input / risultato |
|---|---|---|
| GET | `/devices?q=` | Array dispositivi reali registrati, fino a 2.000 |
| GET | `/devices/{id}` | Dispositivo con alias, piattaforma, hostname, cliente e ultima attività |
| PATCH | `/devices/{id}` | `{alias?,notes?}` |
| GET | `/customers/{id}/devices` | PC collegati all’anagrafica, con relativa revisione. |
| PUT | `/devices/{id}/customer` | Per la prima associazione inviare `customer_id`. Per spostare o scollegare inviare anche `expected_revision` della riga verificata. Per scollegare usare `customer_id: null`. In caso di conflitto ricaricare il dispositivo e chiedere conferma. |
| GET | `/reports/lab` | `period` obbligatorio nei formati AAAA, AAAA-MM oppure AAAA-MM-GG. Con due anni distinti `compare=AAAA` aggiunge `comparison` e la data limite `through` per ogni serie. `average_cents` è nullo in assenza di consegne. Totali, serie temporale, categorie e conteggio storico escluso. Valori in centesimi e tempi in secondi. |
| GET | `/sessions` | Query `state,customer_id,technician_id,from,to`; array, limite 50.000 |
| POST | `/sessions` | `{device_id,customer_id:null,repair_id:null,note:"..."}` → 201, stato `requested` |
| GET | `/sessions/{id}` | Sessione del tecnico oppure qualunque sessione per admin |
| PUT | `/sessions/{id}/customer` | Associazione/rimozione cliente finché il consuntivo non è confermato |
| POST | `/sessions/{id}/stop` | Chiude la registrazione contabile; non interrompe il trasporto |
| POST | `/sessions/{id}/close` | Alias di `/stop` |
| PUT | `/sessions/{id}/billing` | `{billable_minutes,hourly_rate_cents,note}` → bozza |
| POST | `/sessions/{id}/billing/confirm` | Admin, conferma idempotente del consuntivo |
| GET | `/reports` | Aggregati e dettaglio, stessi filtri temporali/cliente/tecnico |
| GET | `/reports/export.csv` | CSV dei soli consuntivi confermati, stesso perimetro del report |

**Tempi e risultati del laboratorio.** `GET /reports/lab` espone `outstanding_cents`, somma dei saldi positivi delle schede pronte al momento della lettura, indipendente dal periodo. Ogni serie, compresa `comparison`, ha un oggetto `insights` sulle riconsegne del periodo. I valori medi senza misure sono `null`.

- `work_seconds`, `parts_seconds` e `external_seconds` sono medie per scheda degli intervalli misurabili negli stati 300, 400 e 450. Più intervalli nello stesso stato si sommano prima della media. `pickup_seconds` va dal primo avviso alla riconsegna.
- `paid_average_cents` usa solo i totali positivi. `warranty` conta le garanzie, `free_warranty` quelle gratuite e `returns` i rientri `shop` collegati a un lavoro precedente.
- `accepted` e `orders` contano rispettivamente preventivi accettati e decisioni esplicite. `unrepaired` e `outcomes` contano rispettivamente le mancate riparazioni (`unrepaired`, `irreparable`, `declined`, `uneconomical`) e il totale degli esiti registrati.

`customer_id:null` significa esplicitamente senza anagrafica, anche per un dispositivo già associato. Una eventuale `repair_id` deve appartenere al cliente selezionato. Nessun dispositivo fittizio viene creato per accettare un ID: il server sincronizza i peer nativi anche prima della creazione dell'intento.

### Conteggio sul PC Windows Standalone

- `POST /birdesk/v1/local-time/pair` richiede accesso all’area gestionale, CSRF, modalità Standalone e connessione locale. Restituisce una chiave separata per gli eventi, valida per la sessione operatore. Il desktop la sostituisce nel profilo Windows. Il servizio mantiene solo il digest.
- `POST /birdesk/v1/local-time/events` accetta sul loopback la sola autorizzazione Bearer dedicata e il corpo JSON con `device_id` numerico, `session_id` UUID per collegamento, `kind` tra `start`, `heartbeat` ed `end`, `started_at` Unix in secondi ed `elapsed_ms` monotono. Su successo restituisce 204. Il servizio determina operatore e cliente. I duplicati non aggiungono tempo e una riga chiusa non si riapre.
- Nel servizio locale, `native` identifica una misura di Technician per il profilo associato. È un dato operativo del PC, privo dell’attestazione crittografica del dispositivo remoto prevista dal monolite. Un programma con accesso allo stesso profilo Windows può inviare eventi. Verificare sempre i tempi prima della conferma. La chiave degli eventi non consente letture né addebiti.
- Aggiornamento ogni 10 secondi. Dopo 120 secondi senza conferme, chiusura all’ultimo aggiornamento, con controllo periodico ogni 15 secondi. Dopo l’uscita, i collegamenti già aperti possono concludersi con la chiave iniziale per un massimo di 24 ore oltre la scadenza prevista.

### Sessioni e report

Una sessione restituisce `id,device_id,technician_id,technician_name,customer_id,customer_name,repair_id,state,verification,requested_at,started_at,ended_at,last_heartbeat_at,actual_seconds,billable_minutes,hourly_rate_cents,billing_status,billing_note,note,close_reason,billing_confirmed_at,export_id`.

Stati connessione: `requested`, `active`, `closed`; verifica: `pending`, `native` (il modello riserva `manual`, ma non esiste una rotta pubblica per dichiarare osservazioni manuali native); fatturazione: `unreviewed`, `draft`, `confirmed`. Il browser non può chiamare un endpoint “avvia timer verificato” o inviare heartbeat validi per sostituire il receiver.

`last_seen_at` vuoto indica registrazione senza osservazioni firmate. `online` significa attività autenticata negli ultimi 90 secondi, non prova di disponibilità corrente. Il polling del registro non aggiorna questo timestamp.

Il report contiene `summary`, `by_customer`, `by_technician`, `entries`, `accounting_basis`. `summary` espone `sessions,actual_seconds,billable_minutes,billable_amount_cents,confirmed_sessions,unassociated_seconds,technician_clock_seconds`. Il tempo verificato somma le connessioni; il tempo di calendario unisce gli intervalli per tecnico, evitando sovrapposizioni. I minuti/importi aggregati fatturabili comprendono solo consuntivi confermati.

`from` e `to` sono giorni `YYYY-MM-DD` in Europe/Rome, estremi inclusivi; il filtro seleziona sessioni iniziate nel periodo. `customer_id=__unassociated__` seleziona quelle senza anagrafica. Un report di almeno 50.000 righe viene rifiutato con richiesta di restringere il periodo, invece di fornire totali incompleti.

La bozza richiede sessione chiusa. Arrotondamenti/tempo aggiuntivo oltre i secondi verificati richiedono una nota. La conferma richiede admin, sessione nativa verificata, tempo positivo e cliente associato. Dopo conferma minuti/tariffa/cliente sono immutabili. Non sono emesse fatture automaticamente.

## Easyfatt-Xml

| Metodo | Percorso | Accesso |
|---|---|---|
| POST | `/birdesk/v2/billing/exports/danea` | Admin; crea o restituisce export identico |
| GET | `/birdesk/v2/billing/exports/{id}/xml` | Admin; scarica XML già registrato |
| PUT | `/birdesk/v2/customers/{id}/external/danea` | Admin; `{code:"codice-cliente-verificato"}` |

```json
{
  "session_ids":["UUID-sessione-confermata"],
  "document_date":"2026-12-03",
  "document_type":"G",
  "vat_code":"22",
  "vat_percent":22,
  "prices_include_vat":false,
  "include_billing_notes":false
}
```

Tipi ammessi: `G` rapporto d'intervento, predefinito; `L` pro-forma; `I` fattura. Il codice IVA deve esistere nell'archivio Easyfatt. Risposta: `{id,created_at,format,document_count,session_count,download_url,xml}`. Una richiesta identica restituisce lo stesso export; una sessione già esportata non può essere inserita accidentalmente in un'altra esportazione. Per correggere un documento confermato serve una procedura amministrativa esplicita, non un update SQL.

I codici sorgente `DAN-*` non vengono interpretati come `CustomerCode`. Senza mapping esplicito, l'XML contiene i dati anagrafici e Easyfatt applica la propria identificazione/revisione. L'XML generato è stato validato con lo [XSD incluso](../smartassist/core/schema/easyfatt-xml.xsd); tracciato e tipi documento Easyfatt. Il CSV è un report amministrativo, non un formato documenti Danea dichiarato. Il collaudo nell'archivio Easyfatt BISPED resta distinto dalla validazione strutturale.

## Richieste pubbliche e conversazioni

| Metodo | Percorso | Accesso |
|---|---|---|
| GET | `/birdesk/v1/public/settings` | Pubblico; branding/contatti/origin; alias GET `/birdesk/v1/settings` |
| POST | `/birdesk/v1/public/requests` | Pubblico; alias POST `/birdesk/v1/support-request` |
| POST | `/birdesk/v1/track` | `{token}` nel body; token casuale di conversazione, scadenza 90 giorni |
| POST | `/birdesk/v1/track/comments` | `{token,body}`; sempre commento pubblico, ticket non chiuso |
| GET | `/birdesk/v1/track/{token}` | Compatibilità legacy; preferire il body POST |
| POST | `/birdesk/v1/track/{token}/comments` | Compatibilità legacy con `{body}`; preferire `/track/comments` |
| GET | `/birdesk/v1/tickets` | Personale autenticato; `q,status,limit,offset`, risposta `items,total,limit,offset,has_more,open_count` |
| GET | `/birdesk/v1/tickets/{id}` | Personale; dettagli e commenti pubblici/interni |
| PATCH | `/birdesk/v1/tickets/{id}` | Personale; `{status}` |
| POST | `/birdesk/v1/tickets/{id}/comments` | Personale; `{body,internal:false}` |

Richiesta: `{name,email,phone?,subject,description,device_id?,consent:true,website:""}`. Email obbligatoria; nome 2–200, oggetto 3–200, descrizione 10–12.000 caratteri. Non inserire password. `website` è il campo antispam e deve restare vuoto. La risposta restituisce `id,number,tracking_token,tracking_url`; l'URL pubblico usa `/support/track#TOKEN`. L’indice di tracking conserva il digest del token. Se si usa `Idempotency-Key`, il replay della risposta conserva temporaneamente anche il token, cifrato insieme alla risposta. Il servizio non invia email/SMS automatici: conservare il collegamento restituito.

La creazione pubblica nel monolite accetta `Idempotency-Key` UUID: lo stesso contenuto normalizzato restituisce la risposta precedente per 24 ore; un contenuto diverso con la stessa chiave restituisce 409. La UI riutilizza la chiave al tentativo manuale dopo una risposta incerta, senza reinvii automatici.

I ticket supportano ricerca e stato, compresi i gruppi `open`/`closed`. Control accetta `limit` da 1 a 500 (default 500); Store usa default 50 e limita la pagina a 100. Gli elenchi restituiscono `comment_count` e `comments:[]`; leggere il dettaglio per la conversazione completa.

Stati: `new,in_progress,waiting_customer,resolved,closed`. Il PATCH corrente cambia solo lo stato: assegnatario, priorità modificabile, associazione del ticket a cliente e contratti della versione Python non sono API operative in questo monolite. Il payload mantiene `priority:"normal"` per compatibilità del frontend. Il tracking esclude contatti e note interne; mostra testo della richiesta e risposte pubbliche. Una risposta cliente aggiorna la conversazione, senza transizioni automatiche di stato.

Limiti correnti: richieste 60/ora globali e 5/ora per email; letture tracking 600/minuto globali; commenti 20/ora per token. Sono contatori condivisi nel database control, non una protezione completa contro campagne distribuite.

## Bridge nativo e telemetria — solo monolite

`POST /birdesk/v1/internal/authorize` richiede bearer registrato e `X-Birdesk-Bridge-Key`, body `{device_id}`. Solo HTTP 200 con `allowed:true` autorizza il nuovo collegamento. Tutti i tecnici attivi possono lavorare anche senza anagrafica; MFA è richiesta per default. Il gate non sostituisce la password temporanea/consenso del computer ricevente e non termina da solo sessioni già aperte. La concessione recente viene usata per attribuire gli eventi all'account corretto.

`POST /birdesk/v2/device-events` è autenticato dalla firma del dispositivo, non dal cookie. Campi:

```json
{
  "device_id":"123456789",
  "event_id":"UUID-univoco-evento",
  "session_id":"UUID-sessione-receiver",
  "event_type":"session_started",
  "timestamp":1796310000,
  "technician_id":"ID-nativo-tecnico",
  "connection_id":"ID-connessione",
  "signature":"firma-Ed25519-base64"
}
```

Tipi: `session_started`, `session_heartbeat`, `session_ended`. Firma sul testo UTF-8 costituito da `birdesk-event-v1`, device, event, session, event_type, timestamp, technician_id, connection_id, separati da LF, senza LF finale. Non sono firmati nomi visualizzati come identità autorevole. Finestra timestamp ±300 s; chiave pubblica fissata nella registrazione nativa; replay evento idempotente; heartbeat ogni 30 s. Risposta `{ok:true,attributed:true|false}` o `{ok:true,duplicate:true}`.

Lo start deve corrispondere a un grant recente univoco e a un solo intento del tecnico/target. Ambiguità o assenza di grant non producono ore attribuite. Intervalli senza osservazioni oltre la tolleranza non sono conteggiati integralmente. Queste API non certificano la produttività del lavoro svolto: il consuntivo richiede verifica umana.

## Proxy nativo — solo monolite

`/api/{*path}` verifica sempre token/sessione e inoltra solo verso l'autorità loopback. Backup/restore, OAuth/OIDC, TFA alternativi e server-config sono disabilitati; percorsi con traversal/encoding anomalo sono rifiutati. Le famiglie native user/peers/device/group/strategie rubrica richiedono admin; rubriche e tag mantengono anche i controlli upstream. L'inventario operativo dei tecnici è `/birdesk/v2/devices`.

## Release e download

| Metodo | Percorso | Comportamento |
|---|---|---|
| GET | `/birdesk/v1/public/releases` | Solo edizione Lite verificata; alias GET `/birdesk/v1/releases` |
| GET | `/birdesk/v1/releases/all` | Account autenticato; Lite e Technician verificate |
| GET | `/birdesk/v1/downloads/{id}` | Lite pubblica; Technician richiede identità autenticata |

Il catalogo risiede in `$BIRDESK_DATA_DIR/releases/manifest.json`, busta `{payload,signature}`. `payload.schema=1`, array `releases` con `id,edition,version,platform,architecture,file,sha256,size_bytes,published_at,code_signed`. Edizioni ammesse `lite`, `technician`. Firma Ed25519 su JSON canonico del payload, chiave pubblica `BIRDESK_RELEASE_PUBLIC_KEY`; il publisher usa chiave privata separata.

Il server verifica firma, nome file, assenza symlink, dimensione, SHA-256, data non futura e attestazione `code_signed:true`; il publisher controlla Authenticode e accettazione del binario esatto. Il manifest non sostituisce Authenticode. Un catalogo mancante/non valido produce un elenco vuoto. Nessun installer fittizio o redirect a un client upstream viene pubblicato.

## Configurazione e verifiche

Variabili principali del monolite: `BIRDESK_DATA_DIR`, `BIRDESK_PUBLIC_URL`, `BIRDESK_NATIVE_API_URL` (solo loopback), `BIRDESK_SECRET_KEY` (32 byte casuali Base64), `BIRDESK_BRIDGE_KEY`, `BIRDESK_REQUIRE_MFA`, `BIRDESK_ENV`, `BIRDESK_HTTP_BIND`, `BIRDESK_RENDEZVOUS_PORT`, `BIRDESK_RELAY_HOST`, `BIRDESK_RELEASE_PUBLIC_KEY`, `BIRDESK_SUPPORT_EMAIL`, `BIRDESK_SUPPORT_PHONE`. Durata sessione corrente 8 ore; non esiste un parametro operativo `BIRDESK_SESSION_SECONDS` in questa versione. Per inizializzazione e rete seguire [INSTALLAZIONE.md](INSTALLAZIONE.md). Store usa configurazione e autenticazione autonome descritte in [INSTALLAZIONE.md](INSTALLAZIONE.md).

`GET /healthz` identifica il runtime Rust; `/readyz` verifica i database control/SmartAssist e la porta dell'identità nativa. Non costituisce una prova completa di cattura schermo o relay WAN.

Per le verifiche e il relativo perimetro consultare [COLLAUDO.md](COLLAUDO.md).
Le prove HTTP con eventi sintetici firmati non attestano una sessione desktop
Windows; i contratti dipendono dal profilo esplicitato sopra.
