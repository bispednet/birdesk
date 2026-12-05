# birdesk / SmartAssist — parità funzionale dell’interfaccia

## Origine e criteri

La base dell’interfaccia è lo snapshot SmartAssist fornito originariamente; i flussi di laboratorio sono mantenuti in `smartassist/workspace/app.js` e il foglio originale delle ricevute in `style.css`. I nuovi moduli sono aggiunti intorno a questi flussi, con la stessa anagrafica e le API del server Rust.

La produzione non contiene dati di esempio, credenziali dimostrative o un’autenticazione alternativa. L’ambiente di verifica visuale con record fittizi è esterno al repository, non viene incluso nell’archivio e non viene incorporato dal server.

## Mappa delle funzioni SmartAssist

| Funzione nello snapshot | Interfaccia birdesk | Conservazione / intervento |
|---|---|---|
| Statistiche laboratorio | Riparazioni: aperte, ricambi, pronte, incasso mese | Stesse chiavi `GET /smartassist/api/stats`. I valori provengono dal database. |
| Ricerca schede | Ricerca testo, filtro stato, reset | Numero, nome, recapito, modello, difetto e tracking. Il backend Go originario non cercava il PIN, sebbene il vecchio placeholder lo dichiarasse: il testo ora è corretto. |
| Stati di avanzamento | Selettore nella gestione scheda e filtro elenco | Restano 100, 200, 300, 400, 500, 600, 700 e 900. |
| Accettazione rapida | Ingresso apparato | Mantiene tutte le sezioni, categorie, campi obbligatori, suggerimenti e salvataggio con apertura ricevuta. |
| Privato / Azienda | Toggle nel wizard, selettore in modifica | Nominativo o ragione sociale, P.IVA, contatti e anagrafica unica. |
| Autocompletamento nominativo | Ricerca durante l’inserimento | Dati selezionati trasferiti ai campi e ID cliente esplicito, non ricostruito dal nome visualizzato. |
| Rilevamento cliente esistente | Ricerca da telefono/nominativo | Alert, storico degli ultimi apparati e selezione diretta dell’apparato precedente. Le risposte di ricerche superate non sovrascrivono quella attuale. |
| Categorie dispositivo | Computer, Smartphone, Console, Tablet | Stessi pulsanti e campi; suggerimenti marca/difetto/accessori specifici per categoria. |
| Suggerimenti rapidi | Chip marca, accessori, PIN, difetto, backup | Restano tutti. I valori sono dati, mai codice in attributi HTML. I nuovi chip dinamici sono pulsanti accessibili da tastiera. |
| PIN / password dispositivo | Campo nella scheda con Mostra/Nascondi, copia banco nella ricevuta | Campo mascherato di default. In elenco compare soltanto «Presente» da `pin_present`, senza password nel DOM della tabella. Il dettaglio autenticato e la stampa conservano la funzione. |
| Dati da salvare / backup | Wizard, scheda, tabella e ricevuta | Conservati. |
| Marca, modello, seriale, accessori | Wizard e gestione scheda | Conservati; aggiunti campi espliciti per il seriale, accessori e telefono anche nella modifica. |
| Preventivo, acconto, totale, saldo | Wizard, gestione scheda, elenco e ricevuta | Conservati con input al centesimo. Il preventivo è ora modificabile senza ricreare la scheda. |
| Note tecniche e riconsegna | Gestione scheda | Risoluzione conservata, note di riconsegna rese esplicite nel modulo. |
| Modifica scheda | Dialog Gestione scheda | Mantiene i campi originali e propaga i valori non modificati del record. |
| Eliminazione scheda | Gestione scheda | Conferma esplicita, richiesta DELETE autenticata con CSRF. |
| Ricevuta doppia A4 | Stampa / apertura dopo accettazione | Copia cliente, copia laboratorio, contatti, apparato, difetto, backup, importi, firma, spazio note e codice tracking. Stili di stampa originali conservati e isolamento stampa migliorato. |
| Barcode sulla ricevuta | Generatore locale | Il generatore precedente disegnava barre arbitrarie. Ora usa Code 39 per codici compatibili. I token moderni sensibili a maiuscole/minuscole vengono stampati esattamente come testo, senza trasformarli né produrre un barcode fuorviante. Verifica fisica scanner non eseguita. |
| Testo condizioni ricevuta | Ricevuta copia cliente | Il testo rinvia all’informativa e alle condizioni consegnate dal laboratorio. Non riproduce l’affermazione automatica di abbandono dopo 60 giorni contenuta nel vecchio template. |
| Storico apparati cliente | Clienti / clic sul nominativo | Storico completo, importi e apertura ricevuta della singola scheda. |
| Anagrafica clienti | Clienti | Ricerca, codici preesistenti, contatti, città, numero apparati e storico preservati. Nuove azioni: anagrafica completa, ore di assistenza e cliente nuovo anche senza aprire una riparazione. |
| City e P.IVA nel wizard | Creazione scheda | Corretto un difetto dello snapshot: i campi esistevano nel modulo ma non erano inviati nel payload. Ora vengono inviati con l’ID selezionato. |
| Messaggio WhatsApp | Dialog anteprima modificabile | Placeholder nome, numero scheda, modello, saldo e laboratorio conservati. Apre una bozza su WhatsApp; nessun invio automatico. Finestra senza opener. |
| Configurazione laboratorio | Account → Impostazioni laboratorio | Nome, tagline, indirizzo, P.IVA, telefono e template WhatsApp mantenuti; email resa modificabile. Modifica riservata all’amministratore dal server. |
| Tracciamento pubblico | `/smartassist/track.html` | Codice, stato, fasi e importi mantenuti. I vecchi codici richiedono anche il cellulare registrato; codice nuovo opaco. Dati di sblocco e note riservate non sono presenti nella risposta pubblica. |
| Export e strumenti snapshot | CLI Rust / modulo migrazione | Lo snapshot originale li forniva come strumenti Go, non come schermate frontend. La portabilità e la verifica dei dati sono descritte dalla documentazione del backend. |

## Nuova area tecnica unificata

### Teleassistenza

- Un solo modulo per ID remoto, cliente facoltativo e motivo dell’intervento.
- `customer_id: null` significa davvero **senza anagrafica**, anche se il dispositivo è già in rubrica. La scelta del cliente viene precompilata quando il tecnico sceglie una postazione registrata.
- La casella «Ricorda l’associazione in rubrica» rende esplicita la distinzione tra cliente di questo intervento e associazione stabile della postazione.
- `POST /birdesk/v2/sessions` crea una **richiesta**. Solo dopo si apre `birdesk://connection/new/<ID>`. L’URI non contiene password o token.
- «In apertura» resta tale fino a un evento di trasporto accettato dal server. La pagina non considera l’apertura del link una connessione riuscita.
- Le sessioni concorrenti sono schede separate. Il tempo mostrato è `actual_seconds`, restituito dal server e aggiornato periodicamente; non esiste un cronometro browser usato per la fatturazione.
- La rubrica usa `online` e `last_seen_at` provenienti dal server. Mostra «Attività recente» quando esiste una prova recente, «Registrato · presenza da verificare» quando manca; non promette raggiungibilità dal semplice inventario. Connetti resta disponibile.
- Le postazioni appena registrate producono un avviso con l’ID. Il badge delle postazioni non associate si aggiorna anche durante il lavoro sulle riparazioni.
- «Chiudi registrazione» chiude il consuntivo. Il dialog avvisa di chiudere anche la finestra remota per interrompere il collegamento. Non viene promesso un comando remoto di disconnessione dal browser.

### Richieste del portale

Elenco richieste vere, filtri aperte/tutte/chiuse, dettaglio, cambio stato, note interne e risposta visibile al cliente. Ogni nuova composizione parte come nota interna. L’interfaccia cambia il pulsante in «Pubblica risposta al cliente» quando il tecnico sceglie esplicitamente la visibilità esterna.

### Report e fatturazione

Il periodo e il cliente filtrano i dati restituiti dal server. Il tecnico vede la propria attività; l’amministratore vede tutti i tecnici. Le tabelle distinguono ore di connessione, minuti confermati, importi e tempo di calendario per tecnico senza sovrapposizioni (`technician_clock_seconds`). Quest’ultimo non sostituisce le durate delle singole sessioni per cliente.

Una sessione deve essere chiusa, verificata dal dispositivo e avere tempo misurato prima che compaia l’azione Addebito. La conferma richiede anche il cliente e il ruolo amministratore. Il server applica le stesse condizioni indipendentemente dai pulsanti.

- **CSV addebiti:** prospetto degli interventi confermati; filtro coerente con il report.
- **Danea Easyfatt XML:** selezione esplicita degli interventi confermati non già esportati. Data, codice IVA esistente, aliquota, prezzi IVA inclusa/esclusa e tipo documento. Il valore iniziale è Rapporto di intervento; Pro forma e Fattura richiedono una scelta.
- Le note del consuntivo sono escluse dal documento cliente per impostazione iniziale. La casella dedicata permette di includerle dopo averne controllato il contenuto.
- L’ID SmartAssist non viene presentato come codice cliente Danea. Un amministratore può associare un codice Easyfatt verificato nel modulo cliente.
- L’XML già prodotto si può riscaricare dalla riga esportata; non è proposta una seconda esportazione della stessa sessione.
- I download sono URL HTTPS dello stesso server con cookie HttpOnly per il browser. La WebView nativa intercetta gli stessi percorsi. Nessun `blob:` e nessun token nell’URL.

### Account e permessi

La stessa sessione protegge SmartAssist e il lavoro remoto. La sezione Account elenca le release firmate del client tecnico rese disponibili dal server; in assenza di release non propone download fittizi. Se il server richiede MFA per le connessioni, il pulsante Connetti guida prima all’attivazione del secondo fattore. La pagina supporta login, secondo fattore TOTP, codici di recupero, attivazione/disattivazione MFA e logout. L’amministratore può creare account con password iniziale di almeno 14 caratteri, modificarli, assegnare il ruolo e disattivarli. La rimozione del proprio accesso amministrativo è bloccata dal server e non viene proposta nei controlli del proprio account.

## Sicurezza e comportamento della pagina

- Script esterni locali: nessun `eval`, `new Function`, script inline o gestore `onclick=` dinamico. La CSP può usare `script-src 'self'`.
- Il layout e le ricevute conservano stili inline; la policy degli stili deve tenerne conto.
- Token CSRF soltanto nella memoria JavaScript; cookie di sessione gestito dal server. Nessun localStorage o sessionStorage per credenziali.
- Richieste mutanti con `X-CSRF-Token`, `credentials: same-origin`, `cache: no-store`.
- L’errore 401 nasconde l’area di lavoro, svuota i dati sensibili e riapre il login. Le risposte tardive di una sessione precedente vengono scartate.
- Campi e nomi provenienti dalle API vengono escapati. Colori stato limitati a esadecimale a sei cifre. Nessun oggetto cliente serializzato viene eseguito come codice.
- Inter e asset Bisped sono locali; non vengono caricati font o script da CDN.
- Accessibilità: focus visibile, nomi campo specifici, Escape per chiudere, contenimento del focus nei dialog, ritorno al controllo precedente e link per saltare la navigazione.
- Scorciatoie: `Alt+R` connessione, `Alt+N` ingresso apparato, `Ctrl/Cmd+K` ricerca nella sezione corrente.

## Verifica

`npm test` in `smartassist/workspace` esegue test Node senza dipendenze aggiuntive, con dati esclusivamente fittizi. Copre conservazione dei campi/flussi, payload create/edit, prevenzione XSS, esattezza dell’identità cliente, PIN mascherato, conferma eliminazione, bozza WhatsApp, tracciamento, CSRF/cookie, MFA a due passaggi, scadenza sessione, risposte tardive, regole dei consuntivi e regressioni dei nomi accessibili dei campi.

`npm run check` verifica la sintassi di tutti gli script consegnati. La verifica visuale gestita del 3 dicembre 2026 ha coperto Teleassistenza, Riparazioni, dettaglio scheda, wizard e Report su dati fittizi. Ha individuato e corretto etichette del wizard e azioni non pertinenti alle sessioni in corso. La prova visuale non è un test del trasporto remoto.

Le prove end-to-end con eseguibili Windows/Linux/Android, stampante/scanner fisici e un’installazione Easyfatt rimangono prove di piattaforma, distinte dai test di interfaccia e dei contratti HTTP.
