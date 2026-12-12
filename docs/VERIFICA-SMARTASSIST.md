# SmartAssist · Esito delle verifiche del 12 dicembre 2026

**Destinazione consigliata: laboratorio.** La versione pubblica resta la 2.0.0-rc.9. La variante Windows x64 `audit.20261212.1` contiene le correzioni descritte qui. L’eseguibile desktop restituisce ancora 2.0.0-rc.9 con `--version`. Per distinguere la variante di prova usa il nome completo e lo SHA-256 nella distinta di build. Windows identifica il setup come `NotSigned`.

Questa verifica copre usabilità, comportamento atteso dei menu, controlli applicativi, trattamento dei dati e integrità del repository. Non comprende ricerca di vulnerabilità, test di intrusione, certificazione di sicurezza o verifica di tutti i sistemi di produzione. Tutte le prove gestionali usano dati sintetici.

## Cambiamenti osservabili al banco

| Problema | Comportamento della build di laboratorio | Come verificarlo |
| --- | --- | --- |
| «Mostra» occupava quasi tutta la riga | Campo esteso con occhio interno, separato per ciascun valore. Il generatore lascia la password coperta. | Nel primo avvio, nell’accesso e nell’account, attiva un occhio da tastiera e controlla che gli altri campi restino coperti. |
| Accesso automatico su una postazione condivisa | Scelta iniziale disattivata anche nel primo avvio. Un accesso già memorizzato su un PC esistente richiede attenzione separata. | Verifica la spunta su un profilo nuovo. Usa **Esci** al cambio turno. |
| Possibile confusione fra clienti con lo stesso recapito | La selezione esplicita determina lo storico. Il cambio di cliente pulisce i dati non forniti. | Prova due anagrafiche sintetiche con lo stesso telefono e indirizzi diversi. Riapri una scheda vuota. |
| PIN sulla metà laboratorio della ricevuta | La copia interna indica se consultare la scheda. Entrambe le metà omettono il valore del campo di sblocco. | Stampa e ristampa una scheda di prova. Evita di riportare il PIN nei campi liberi. |
| Scelta del dispositivo da una scheda | Nella rubrica integrata **Usa ID** mantiene scheda e nota per lo stesso cliente in una bozza. Chiede conferma prima di sostituirle cambiando cliente. | Prova **Annulla** e poi conferma. Verifica cliente, ID e scheda prima di aprire Technician. |
| Stampa vuota o riavvio involontario | Ctrl + P richiede un’anteprima aperta. Arresto e riavvio richiedono conferma. | Controlla la stampa con e senza ricevuta. Collauda le richieste Windows su una macchina dedicata. |

## Menu verificati

Le cinque schermate e le cinque sezioni delle opzioni sono state aperte da Edge sul vero eseguibile Store avviato su loopback. Le prove estese con risposte simulate coprono azioni aggiuntive, ruoli e casi d’errore. La colonna finale distingue le verifiche di integrazione ancora da eseguire.

| Sezione | Azioni controllate | Prova residua |
| --- | --- | --- |
| Interventi | Ingresso, doppio invio, storico, filtri, modifica, saldo, cancellazione di prova, ristampa e anteprima WhatsApp | Stampante fisica e passaggio a WhatsApp su una postazione di prova |
| Clienti | Ricerca, creazione, modifica, collegamento e storico | Verifica del flusso su due postazioni LAN |
| Richieste | Pagine e ricerca, stato, nota interna, risposta visibile simulata | Portale cliente collegato, senza invii a clienti reali |
| Report e ore | Periodi, righe vuote, attribuzione, tempo misurato e addebito, export CSV e XML | Confronto con una sessione reale autorizzata e import in un ambiente Easyfatt di prova |
| Teleassistenza | Contesto della scheda, ID, ritorno, rubrica, annullamento, riapertura di una richiesta, gestione dell’esito Windows simulato | Avvio di Technician installato e disconnessione su due PC di test |
| Generale e Laboratorio | Lingua, tema, paginazione e intestazione Unicode, anche dopo riavvio del processo | Scala Windows 125%, 150% e 200% in WebView2 |
| Utenti e Tecnici | Creazione e modifica simulate, nome utente Store in sola lettura dopo la creazione, funzioni visibili per ruolo | Approvazione delle mansioni degli operatori del negozio |
| Account e Sicurezza | Cambio password reale sullo Store di prova, rientro, uscita, percorso 2FA e recupero con dati sintetici | App di autenticazione su un dispositivo dedicato |
| Archivio, LAN e Servizio | Interfaccia di esportazione e ripristino simulata, controlli Rust sull’archivio cifrato, comandi del servizio simulati | Ripristino su installazione separata e verifica delle postazioni dopo l’aggiornamento |
| Registro Attività | Dati presenti, elenco vuoto, riprova e formato del server integrato | Confronto degli eventi generati nel collaudo LAN |

### Barra dei menu Windows

Verificati nei sorgenti i collegamenti di **19 comandi**. Il test esegue in Edge i passaggi verso le schermate e il gestore JavaScript della stampa. La barra nativa richiede ancora il collaudo interattivo in Windows.

| Menu | Comandi da provare nell’app installata |
| --- | --- |
| File (4) | Nuovo ingresso, stampa ricevuta aperta, ricarica, esci |
| Gestionale (5) | Interventi, clienti, richieste, report e ore, teleassistenza |
| Opzioni (5) | Generale, utenti, account, archivio e rete, registro |
| Servizio (3) | Stato e gestione, riavvio, cartella dati. Provare anche annullamento e rifiuto dell’elevazione. |
| Aiuto (2) | Informazioni e verifica aggiornamenti. Verificare che il controllo non installi nulla da solo. |

## Esiti riproducibili

- **Interfaccia.** Controlli di sintassi, 43 test Node e 33 scenari Edge superati. Nessuna eccezione JavaScript rilevata. Login verificato a 320, 390, 768, 851, 1024, 1298 e 1622 pixel CSS. Verificati anche configurazione iniziale, conferma e cambio password a più larghezze. Vedi [istruzioni di prova](../smartassist/workspace/README.md).
- **Integrazione con Store.** Prova aggiuntiva con `tests/store-browser.cjs` e l’eseguibile del pacchetto. Primo avvio, intestazione con accenti, scheda sintetica, due copie su una pagina A4 in memoria, menu, cambio password, uscita e rientro riusciti. Dopo il riavvio del processo, intestazione e scheda erano disponibili e la ristampa occupava ancora una pagina. Il processo è stato chiuso e l’archivio di prova rimosso.
- **Controlli applicativi.** 16 test Rust di Store superati, compresi cambio password con chiusura delle sessioni, secondo fattore obbligatorio, durata della sessione, separazione degli archivi, recupero da import interrotto e conservazione dei dati in caso di backup fallito. Il fascicolo del cliente, le chiavi e i log di produzione restano fuori dalle prove.
- **Repository e distribuzione.** Controllate connettività degli oggetti Git ed esclusione delle cartelle operative dalla revisione. Superati 48 test degli strumenti, 26 di installazione e backup Linux e 7 delle regole dei client. Passato il controllo Windows su architettura e contenuto ammesso nel pacchetto. Verificati i 14 file del runtime, la corrispondenza delle sette risorse UI modificate con quelle incorporate e l’hash del setup.
- **Sito.** Superati 29 test PHP e 13 HTTP con dati di prova. Controllate le pagine pubbliche italiana e inglese, il catalogo e la risposta HTTP con dimensione attesa dei tre download. Il sito indica lo stato di firma di ciascun eseguibile secondo il catalogo. I binari pubblici sono rimasti invariati.

## Prima della distribuzione

1. **Verifica la versione effettivamente aperta.** Lo Store incorpora la pagina. Aggiorna l’host di prova e riapri la finestra o la pagina LAN. Per Birdesk Server integrato serve una build del relativo server. Come miglioramento, mostra insieme versione del servizio e versione desktop in **Aiuto**, così il tecnico può individuare una postazione rimasta indietro.
2. **Prova il ciclo di aggiornamento.** Su una macchina dedicata esegui installazione pulita, aggiornamento sopra rc.9 con archivio sintetico e backup, riavvio Windows, disinstallazione e reinstallazione. Verifica anagrafiche, utenti, intestazione e possibilità di ripristino. Mantieni separati gli archivi di prova. Vedi [collaudo](COLLAUDO.md) e [installazione](INSTALLAZIONE.md).
3. **Prova il passaggio a Technician.** Verifica i casi programma assente, cliente corretto, ritorno alla scheda, interruzione e presenza di due interventi distinti. Nel monolite confronta ore e addebiti con gli eventi confermati. Un passaggio riuscito a Windows da solo non prova l’apertura del desktop.
4. **Prima di una release stabile**, completa il collaudo della variante firmata con il relativo hash. Consulta la [politica di firma](../CODE_SIGNING_POLICY.md). Lascia il download pubblico corrente finché il nuovo pacchetto non è accettato.

Per l’uso quotidiano consulta il [manuale del negozio](MANUALE.md).
