# birdesk — guida amministratori e tecnici

Questa guida descrive l'area **SmartAssist + teleassistenza** del runtime Rust (`smartassist-store` in negozio o `birdesk-server` monolite). Il percorso principale è `/smartassist/`; `/console` reindirizza alla stessa area. Per la guida completa passo-passo e il catalogo di tutte le opzioni consultare [MANUAL.md](MANUAL.md) e [OPTIONS_REFERENCE.md](OPTIONS_REFERENCE.md).

## Primo accesso e account personali

Per inizializzare il server seguire `DEPLOYMENT.md`. Il comando `birdesk-server init DATA_DIR https://origine-assistenza` crea un file di configurazione protetto e credenziali iniziali casuali; leggerle localmente dal file generato. Non ci sono password pubbliche predefinite. Il bootstrap crea l'account solo su un database nativo nuovo: cambiare le variabili iniziali non reimposta un account già esistente.

Accedere all'area tecnici e aprire **Account e amministrazione**. Ogni tecnico deve usare il proprio account, perché l'autore delle sessioni e dei consuntivi viene ricavato dall'identità autenticata. L'amministratore può creare account, assegnare/togliere il ruolo amministratore e disattivarli; la creazione richiede password di almeno 14 caratteri. Il gruppo nativo usato dalla creazione è `Default`.

Attivare il secondo fattore con un'app TOTP, confermare il codice e conservare gli otto recovery code in un luogo protetto separato dal dispositivo assistito. I codici di recupero sono mostrati una sola volta e sono monouso. L'attivazione revoca le sessioni precedenti: rientrare con password e un nuovo codice TOTP o recovery. Il codice appena usato non va riutilizzato.

MFA è richiesta per default per avviare assistenza remota. L'accesso iniziale al gestionale consente di completarne l'attivazione. Lo stesso controllo vale per browser e client Technician; il client integrato trasferisce l'autenticazione al gestionale senza inserire credenziali nei collegamenti.

Tutti i tecnici della singola organizzazione BISPED vedono rubrica, schede laboratorio e richieste. Ognuno vede le proprie sessioni/report remoti; l'amministratore vede tutti, gestisce utenti, modifica la configurazione negozio, cancella schede e conferma i consuntivi. La disattivazione blocca nuove richieste e nuove autorizzazioni; una sessione remota già aperta richiede anche la disconnessione nel client.

## Preparare la postazione del tecnico

Usare l'edizione **birdesk Technician** pubblicata per l'ambiente bisped, autenticandosi con l'account personale. L'area gestionale è integrata nel client tramite WebView; è disponibile anche dal browser sullo stesso server. Lite è destinato ai clienti e non avvia connessioni in uscita.

Il pulsante **Connetti** invia al client soltanto l'ID mediante `birdesk://connection/new/<ID>`. Password del dispositivo e credenziali account non sono nel link. Se il browser non trova il programma, installare la release Technician prevista e riprovare; la creazione di una richiesta non significa che la finestra remota sia già aperta.

La build completa dei client non è stata collaudata su Windows/Linux/Android in questa consegna. Per distribuire un pacchetto ai tecnici o ai clienti seguire la matrice e l'accettazione in `clients/policy/README.md` e `clients/policy/PLATFORM_MATRIX.md`.

## Iniziare un intervento senza anagrafica

1. Il cliente apre `birdesk Lite` e comunica ID e password temporanea attraverso la conversazione di assistenza concordata.
2. In **Teleassistenza**, inserire l'ID. Lasciare **Nessuna anagrafica · intervento occasionale** e aggiungere, se utile, una breve descrizione del lavoro. Non inserire password nella descrizione.
3. Premere **Connetti**. Il server crea un'intenzione autenticata e apre il client Technician.
4. Completare il collegamento nella finestra nativa con la password/consenso del computer cliente.
5. La scheda nel gestionale diventa attiva quando arrivano osservazioni firmate attribuibili alla connessione. Prima rimane in attesa, con zero tempo verificato.

Non serve creare una finta scheda laboratorio o un cliente provvisorio per iniziare. L'ID deve però essere realmente registrato sul server nativo: il gestionale non crea un endpoint inesistente solo perché il numero è stato digitato.

## Collegare un cliente subito o dopo

Prima del collegamento si può cercare il cliente nella rubrica SmartAssist, selezionarlo e scegliere se conservare anche l'associazione sulla postazione. Senza selezione, la sessione resta senza anagrafica anche se il dispositivo era già associato: conta la scelta esplicita nella richiesta.

Durante o dopo l'intervento usare **Associa cliente** sulla sessione o nel dettaglio dei report. È possibile collegare un'anagrafica esistente oppure crearne una completa nella sezione **Clienti**, senza aprire un intervento di laboratorio. Il pulsante della rubrica dispositivi modifica l'associazione del dispositivo per il lavoro futuro; quello della sessione attribuisce quel singolo intervento.

Verificare il nominativo tramite recapiti e storico per evitare omonimie. Le schede laboratorio continuano a conservare i dati anagrafici storici della loro accettazione: modificare il cliente corrente non riscrive retroattivamente le vecchie ricevute.

Il consuntivo può restare senza anagrafica durante l'attività, ma prima della **conferma per fatturazione** occorre un cliente valido. Dopo conferma l'associazione della sessione è bloccata insieme al consuntivo.

## Rubrica e nuovi dispositivi

Una nuova registrazione nativa appare nella rubrica con ID, piattaforma/hostname disponibili e senza cliente. L'area avvisa degli ID appena arrivati e delle postazioni non associate. Nome visualizzato e note si possono modificare senza alterare l'identità nativa.

**Registrato · presenza da verificare** significa che il server conosce l'identità ma non ha ancora osservazioni firmate recenti. **Attività recente** indica un evento autenticato recente; non garantisce che una nuova connessione riesca. Il semplice refresh del database non rende fittiziamente online il dispositivo. Il comando Connetti resta utilizzabile per una postazione registrata.

L'ID e la chiave del dispositivo sono persistenti nella sua configurazione. Reinstallazioni pulite, cancellazione dei dati o clonazione di sistemi inizializzati richiedono attenzione alla reidentificazione. Un cambio inatteso di chiave viene rifiutato, non accettato automaticamente per riutilizzare l'ID.

## Più interventi contemporanei e chiusura

Aprire una richiesta per ciascuna postazione: ogni sessione ha la propria scheda, finestra e osservazioni. Il tecnico può passare tra più connessioni; il gestionale non pone un vincolo di una sola sessione totale per account. Evitare due intenzioni contemporanee dello stesso tecnico verso lo stesso target: l'attribuzione ambigua viene lasciata senza tempo fatturabile invece di indovinare.

Il conteggio mostrato è quello verificato dal server, aggiornato con heartbeat firmati. Se il browser viene chiuso, il timer non dipende da una pagina JavaScript rimasta aperta. Se si perdono gli eventi, i vuoti non vengono automaticamente considerati tempo lavorato; una sessione senza heartbeat viene chiusa al precedente evento verificato.

Per terminare il controllo del computer usare **Disconnetti** nella finestra nativa. **Chiudi registrazione** nel gestionale ferma solo la contabilità: non è un comando che interrompe il trasporto. Se lo si usa mentre il client è ancora connesso, disconnettere anche la finestra remota.

## Laboratorio SmartAssist

La sezione **Laboratorio** conserva ricerca, filtri, cruscotto, accettazione, modifica, avanzamento stato, storico, stampe e dati della configurazione negozio. Sono disponibili categoria, marca, modello, seriale, accessori, PIN, difetto, dati da salvare, risoluzione, note restituzione e importi preventivo/acconto/totale.

Il wizard propone clienti e storico per ridurre i duplicati, e mantiene suggerimenti distinti per Computer, Smartphone, Console e Tablet. Le anagrafiche nuove possono contenere città, indirizzo, CF e P.IVA. Il numero della scheda viene assegnato dal server in transazione; non va impostato manualmente per evitare collisioni.

La lista indica soltanto se esiste un PIN, senza restituirne il contenuto. Aprire il dettaglio autenticato per consultarlo. I tracking nuovi sono casuali; per quelli storici la pagina cliente richiede anche il cellulare completo. I testi liberi del laboratorio non sono pubblicati nel tracking, perché possono contenere informazioni riservate.

Il vecchio KPI “fatturato mese” mantiene la semantica SmartAssist sulle schede chiuse create nel mese, non sui pagamenti ricevuti. Per l'assistenza remota usare la sezione **Report** e i consuntivi dedicati.

## Richieste del portale

In **Richieste** il personale trova i messaggi inviati dal modulo pubblico. Aprire la richiesta, leggere i recapiti, cambiare lo stato e rispondere. Scegliere in modo esplicito tra commento pubblico e nota interna: il pubblico è consultabile da chi possiede il link di tracking; l'interno resta nell'area personale.

Stati disponibili: nuovo, in lavorazione, in attesa del cliente, risolto, chiuso. L'implementazione corrente modifica stato e commenti; non attribuisce automaticamente ticket a tecnico/contratto e non cambia lo stato solo perché il cliente risponde. La creazione di una richiesta non autorizza il desktop.

Email e SMS non vengono inviati automaticamente. Il cliente deve conservare il collegamento restituito dopo l'invio; BISPED coordina la comunicazione attraverso i propri canali. Non inserire password né nei commenti pubblici né nelle note operative.

## Consuntivi e report

Aprire **Report**, scegliere periodo e cliente. L'amministratore ottiene la vista complessiva e la ripartizione per cliente e tecnico; un tecnico vede il proprio perimetro. I giorni sono Europe/Rome e selezionano sessioni iniziate nel periodo.

I numeri hanno significati distinti:

| Campo | Significato |
|---|---|
| Tempo verificato | Somma degli intervalli delle connessioni osservate |
| Tempo di calendario senza sovrapposizioni | Unione degli intervalli di ciascun tecnico |
| Tempo confermato | Minuti approvati per fatturazione |
| Addebiti confermati | Minuti confermati × tariffa, con arrotondamento ai centesimi |
| Senza anagrafica | Tempo ancora da attribuire prima della conferma |

Due collegamenti contemporanei di un'ora danno due ore di connessione e un'ora di presenza del tecnico. Questi dati non scelgono automaticamente quanto addebitare al cliente.

Dopo la chiusura, aprire **Addebito**, inserire minuti fatturabili, tariffa oraria e descrizione/motivazione. Se i minuti superano il tempo verificato arrotondato al minuto, la motivazione è obbligatoria. Salvare crea una bozza; l'amministratore rivede cliente, tempo, importo e nota, quindi sceglie **Conferma**.

La conferma è disponibile solo per sessioni native verificate, chiuse, con tempo positivo e cliente associato. È idempotente: un doppio clic non produce un secondo addebito. Dopo conferma cliente, minuti e tariffa non sono modificabili in place. Le rettifiche vanno gestite amministrativamente; non correggere i conti cancellando righe SQL.

## Export CSV e Danea

**CSV** scarica i consuntivi confermati secondo i filtri. È utile per controllo e lavorazione amministrativa; non viene dichiarato come formato di importazione documenti Easyfatt.

Per Easyfatt selezionare le sessioni confermate non ancora esportate e scegliere **Danea**:

1. Indicare data e tipo documento: rapporto d'intervento `G` è il predefinito; pro-forma `L` o fattura `I` richiedono scelta esplicita.
2. Inserire un codice IVA realmente presente nell'archivio Easyfatt e la relativa aliquota; indicare se le tariffe comprendono IVA.
3. Decidere se includere le note del consuntivo nel documento cliente. Lasciarle escluse quando contengono motivazioni interne o dati che non devono comparire sul documento.
4. Generare e scaricare l'XML. Il server crea un documento per cliente, una riga di servizio per sessione e conserva il registro dell'export.
5. Importare in Easyfatt con la funzione Easyfatt-Xml, rivedere anagrafiche, IVA, numerazione e importi prima dell'emissione.

Un export identico restituisce lo stesso documento. Una sessione già esportata offre **Scarica XML**, non viene inclusa in un secondo export. Non vengono inviati documenti allo SDI né incassati addebiti dal server `birdesk`.

I riferimenti `DAN-*` storici non sono necessariamente codici cliente Easyfatt. Nella scheda cliente l'amministratore può registrare il codice Danea verificato; in sua assenza l'XML contiene i dati fiscali/anagrafici e Easyfatt applica la propria identificazione con revisione operatore. Il tracciato è stato validato contro lo XSD ufficiale, ma l'importazione nel gestionale BISPED deve essere collaudata prima dei documenti reali.

## Configurazione, importazione e copie di sicurezza

La configurazione del negozio in **Account e amministrazione** aggiorna i dati delle schede, stampe e testo SMS di SmartAssist. I recapiti pubblici del portale dipendono da `BIRDESK_SUPPORT_EMAIL` e `BIRDESK_SUPPORT_PHONE`; non presumere che salvare la configurazione del laboratorio modifichi anche le variabili del server. Il testo SMS è un modello operativo, non un servizio di invio.

Importare l'archivio SmartAssist in una destinazione nuova prima del primo avvio operativo, seguendo `DEPLOYMENT.md`. Il comando rifiuta una destinazione esistente e conserva l'originale. Le prove ricevute sono documentate in `SMARTASSIST_DATA_PROOF.json`: 21.406 clienti e 5.747 interventi conservati, con hash logici verificati.

Il monolite offre comandi locali:

```sh
BIRDESK_ENV_FILE=/percorso/protetto/birdesk.env birdesk-server snapshot /backup/oggi
BIRDESK_ENV_FILE=/percorso/protetto/birdesk.env birdesk-server proof
```

Lo snapshot riguarda **il database SmartAssist**. Un backup completo del servizio deve includere anche configurazione/chiavi, identità e peer nativi, control/MFA, catalogo e artefatti pubblicati. Per una copia coerente di tutti i database fermare il servizio secondo la procedura di deployment, copiare il DATA_DIR completo con accessi ristretti e verificare un ripristino in ambiente isolato. Non copiare soltanto un file SQLite ignorando un WAL attivo.

Per operazioni offline più specifiche è disponibile `smartassist-tool`: import, snapshot, CSV, prova hash, sync JSONL e analisi. I suoi comandi di lettura aprono la sorgente in sola lettura. `BIRDESK_DATA_KEY_FILE` deve contenere gli stessi 32 byte della chiave dati configurata nel server, in binario o Base64; non generare una nuova chiave per aprire un database già cifrato. L'opzione locale `export-csv --include-secrets` produce PIN decifrati e non è una funzione web ordinaria.

**La cifratura del PIN strutturato non cifra le vecchie password dentro le note.** I testi storici vengono mantenuti senza perdita; proteggere quindi volume, backup, CSV e archivio originale. Salvare la chiave separatamente con accesso ristretto: perderla impedisce la decifratura dei PIN. Evitare di condividere insieme un export riservato e le sue credenziali di protezione.

## Download, aggiornamento e diagnosi operativa

Il portale pubblico propone solo Lite pubblicato; Technician è disponibile dopo autenticazione. Il catalogo richiede manifest firmato, file presente, hash e dimensione coerenti. La pipeline di pubblicazione controlla firma Windows e accettazione del pacchetto esatto. Un catalogo vuoto è uno stato reale: non correggerlo aggiungendo link fittizi o attestazioni manuali di firma.

L'aggiornamento automatico degli endpoint non è attivo. Pubblicare nuove versioni dopo prova di upgrade, persistenza ID/chiave e riavvio del servizio. Le modalità di firma e rilascio sono descritte in `clients/policy/README.md`, `WINDOWS.md` e nello strumento `scripts/release.py`.

In caso di errore verificare prima stato servizio, `/healthz`, `/readyz`, identità/MFA e registrazione dispositivo. Non esporre la porta nativa 21114 per aggirare un errore del broker. Un server pronto non prova che UAC, cattura schermo o WAN siano già collaudati. Consultare `VERIFICATION.md` per distinguere una prova eseguita da una ancora necessaria.
