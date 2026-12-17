# SmartAssist per il negozio

[Manuale illustrato](https://rd.bisped.net/manuale/) · [PDF italiano RC28](https://rd.bisped.net/manuale/SmartAssist-Birdesk-RC28.pdf?v=cabaee3f48) · [English manual](https://rd.bisped.net/manual/)

## Aprire la guida mentre lavori

Per personalizzare l’insegna, il logo delle ricevute e i collegamenti del negozio, consulta la [configurazione per il laboratorio](RETAIL.md#personalizzare-lintestazione) nei sorgenti successivi alla RC28.

Nelle versioni successive alla RC28 premi **F1** oppure scegli **Aiuto → Manuale** nell’app Windows. Se usi SmartAssist nel browser, trovi **Aiuto** accanto a **Esci**. La guida si apre sulla funzione in uso, nella lingua del gestionale. La scheda su cui stavi lavorando rimane aperta.

Per esempio, durante la riconsegna seleziona il campo del pagamento Epson e premi **F1** per leggere [come indicare il pagamento](https://rd.bisped.net/manuale/#cash-payment). Per consultare un altro argomento usa **Cerca** nel manuale.

Se usi ancora la RC28, apri **Manuale** su [rd.bisped.net](https://rd.bisped.net/manuale/). Per lavorare senza rete, scarica prima il **PDF** dalla barra della guida.

Per una nuova installazione scegli **SmartAssist** nella [pagina dei download per Windows](https://rd.bisped.net/#downloads). Include Birdesk Technician. Se l’archivio esiste già, [aggiorna il PC che lo ospita](#aggiornare-smartassist-sul-pc-del-negozio) oppure [collega la nuova postazione in rete](#scegliere-la-postazione).

Per il PC del cliente basta [Birdesk Lite](BIRDESK-WINDOWS.md#ricevere-assistenza).

| Se devi… | Apri |
| --- | --- |
| Iniziare il turno o configurare la prima postazione | [Primo avvio e accesso](#primo-avvio-e-accesso) |
| Registrare un cliente o accettare un dispositivo | [Clienti](#clienti) e [Interventi](#interventi) |
| Trovare le schede da seguire o contattare il cliente | [Avvisi del banco](#avvisi-del-banco) e [Ritiri](#avvisare-il-cliente-e-controllare-i-ritiri) |
| Restituire un dispositivo, emettere uno scontrino o preparare una fattura | [Riconsegna](#riconsegnare-al-banco) e [configurazione di Epson e Danea](CASSA-EPSON.md) |
| Collegarti al PC di un cliente | [Teleassistenza](#teleassistenza) |
| Verificare ore e preparare addebiti | [Ore di teleassistenza](#ore-di-teleassistenza) |
| Analizzare ingressi, consegne e valore | [Report laboratorio](#report-laboratorio) |
| Gestire operatori, preferenze, archivio e rete | [Opzioni](#opzioni) e [Archivio e rete LAN](#archivio-e-rete-lan) |
| Salvare una copia dei dati | [Esportazione](#esportare-un-archivio) o [backup automatico e USB](BACKUP-SMARTASSIST.md) |
| Verificare il servizio o la versione | [Menu di Windows](#menu-di-windows) e [Problemi frequenti](#problemi-frequenti) |

## Primo avvio e accesso

### Scegliere la postazione

| Configurazione | Come si lavora | Teleassistenza |
| --- | --- | --- |
| **SmartAssist Standalone** | Apri SmartAssist sul PC che ospita l’archivio. | In **Teleassistenza** scegli **Apri Technician qui** per usare la console all’interno del gestionale. Accedi sul PC del tecnico per attivare il conteggio locale. |
| **SmartAssist in rete LAN** | Un solo PC ospita l’archivio. Sulle altre postazioni apri Technician, scegli **SmartAssist → Configura LAN** e inserisci l’indirizzo del gestionale. | SmartAssist Desktop include Technician. Se lavori nel browser ti serve Technician sul PC del tecnico. |
| **Birdesk Server integrato** | Apri il gestionale del server con il tuo account. | Consulta i dispositivi registrati, le richieste e i tempi di connessione confermati dal server. |

Il solo servizio di collegamento Birdesk, chiamato *relay*, trasporta le connessioni. Affiancarlo a SmartAssist locale lascia separati archivi e registrazione delle ore. In rete usa il gestionale del negozio. Evita di aprire il file del database da una cartella condivisa.

### Configurare una nuova installazione Store

1. Apri **SmartAssist** dal collegamento di Windows. Attendi che il servizio sia pronto. Su un archivio nuovo compare la configurazione iniziale. Se ti aspettavi dati già presenti, verifica con il sistemista di essere sul server giusto prima di creare un amministratore.
2. Nella sezione **Il negozio** inserisci il nome dell’attività. Espandi **Recapiti e dati per le ricevute** per aggiungere indirizzo, contatti e dati fiscali.
3. In **Account amministratore** scegli il nome utente e inserisci due volte la password. Servono almeno 10 caratteri e al massimo 72 byte UTF-8. Puoi anche premere **Genera password** per compilare entrambi i campi. Il pulsante con l’occhio mostra la password.
4. Conserva la password in modo sicuro e premi **Attiva gestionale SmartAssist**.
5. Controlla l’intestazione in **Opzioni → Laboratorio** e fai una prova di stampa prima di consegnare ricevute. Se compare l’avviso che l’account è stato creato ma i dati del negozio sono rimasti incompleti, salvali da questa sezione.
6. Crea un account personale per ciascun operatore in **Opzioni → Utenti**. Se il negozio ha già un amministratore, chiedi il tuo account a chi lo gestisce.

### Iniziare e terminare il turno

- Accedi con il tuo nome utente. Se richiesto, inserisci il codice dell’app di autenticazione o un codice di recupero monouso. Se compare solo la procedura di attivazione, completala in [Account e Sicurezza](#account-e-sicurezza).
- La casella per ricordare l’accesso è inizialmente deselezionata. Su una postazione condivisa lasciala vuota.
- Sul desktop Windows **Ricorda credenziali e accedi automaticamente all’avvio** permette all’app di recuperare le credenziali tramite Windows. Nel browser di Store **Resta connesso su questo dispositivo** prolunga la sessione. Sul server integrato la durata è stabilita dall’amministratore. L’eventuale richiesta del secondo fattore rimane valida.
- Per gestire la password o il secondo fattore, seleziona il tuo nome in alto a destra e scegli **Account e sicurezza**. Da tastiera apri il menu con **Invio**, spostati con le frecce e chiudilo con **Esc**.
- Per cambiare tecnico o finire il turno, salva le modifiche, termina le eventuali sessioni in Technician e scegli **Nome utente → Esci dall’account**. Puoi usare anche **Esci** nella barra di stato o **File → Esci dall’account** su Windows. Attendi la schermata di accesso. SmartAssist chiude la sessione e chiede a Windows di rimuovere l’accesso automatico su questo PC.
- Se il server non conferma l’uscita, ripristina la connessione e premi **Riprova disconnessione**. Se Windows segnala che le credenziali non sono state rimosse, controlla **Gestione credenziali** prima di lasciare il PC a un collega.
- **File → Chiudi SmartAssist**, la X e **Alt + F4** chiudono la finestra e mantengono la preferenza di accesso automatico.

## Clienti

Cerca per nominativo, codice, telefono, email, città, codice fiscale o partita IVA. Il riepilogo indica l’intervallo visibile e il totale dei clienti che soddisfano la ricerca. Puoi scegliere 25, 50 o 100 righe per pagina, usare **Precedente** e **Successiva** o indicare il numero della pagina e premere **Vai**.

**Filtri avanzati** combina tipo cliente, città, telefono, email, presenza di interventi e ID Birdesk. Il filtro **Gruppo da verificare** permette di confrontare le anagrafiche segnalate durante una revisione. Incolla il codice del gruppo indicato nel report riservato oppure digita `*` per vedere tutti i gruppi. Usa **Reset** per tornare all’elenco completo. Confronta i recapiti e lo storico apparati prima di considerare due persone come lo stesso cliente.

| Comando | Quando usarlo |
| --- | --- |
| **Nuovo cliente** | Scegli privato o azienda e inserisci i dati identificativi e di contatto. Aggiungi alle note solo le informazioni utili al laboratorio. |
| **Modifica** | Correggi l’anagrafica e premi **Salva anagrafica**. L’amministratore può collegare un codice cliente già verificato in Danea Easyfatt. Il campo vuoto conserva il collegamento esistente. |
| **Storico apparati** | Controlla le precedenti riparazioni e apri una ricevuta dalla relativa riga. |
| **Ore assistenza** | Apre il report con il cliente selezionato. Il tempo automatico dipende dalla configurazione del server. |
| **Teleassistenza** | Compare sotto il nome se esiste un PC associato. Per un cliente senza ID usa **Modifica → PC associati → Teleassistenza**. |

Se il salvataggio segnala un problema con il collegamento Danea, verifica prima l’anagrafica appena registrata. Puoi correggere il collegamento senza creare un secondo cliente.

## Interventi

La schermata iniziale mostra le schede più recenti e i riepiloghi di lavorazioni aperte, ricambi in attesa, apparati pronti e incasso mensile. Filtra per nome, telefono, categoria, stato e periodo. **Tutti i computer** comprende PC fissi, notebook e vecchie schede **Computer**. I filtri **PC fisso** e **Notebook** mostrano solo la categoria scelta. **Ricerca rapida** trova anche categoria, marca, modello, numero scheda, difetto, seriale e codice di tracciamento. Premi **Azzera filtri** per tornare all’elenco completo.

Con **Gestione multi-tecnico** attiva, **Le mie** mostra le schede assegnate al tuo account. **Tutte** torna all’elenco condiviso. I contatori degli avvisi riguardano il negozio intero, anche quando vedi solo le tue schede.

### Accettazione al banco

1. Scegli **Ingresso apparato** o premi **Alt + N**. Seleziona privato o azienda. Inizia a digitare il nominativo e seleziona l’eventuale anagrafica esistente. Controlla il cellulare.
2. Scegli **PC fisso**, **Notebook**, **Smartphone**, **Tablet**, **Console** o **Altro**. Marca e modello sono facoltativi. In **Marca** scegli un suggerimento per la categoria o digita un nome libero. Per un apparato già visto usa **Mostra Storico Apparati → Usa questo apparato**. Verifica il seriale e annota gli accessori consegnati oggi.
3. Descrivi il difetto segnalato e concorda quali dati salvare. Il campo **Dati da salvare** registra la richiesta del cliente. La copia dei dati rimane un’attività del laboratorio.
4. Se l’intervento richiede lo sblocco dell’apparato e il cliente lo autorizza, usa il campo dedicato. Evita di trascrivere il PIN nelle note, nei messaggi o nelle richieste pubbliche.
5. Registra preventivo e acconto. Premi **Salva e apri ricevuta** oppure, con la stampa rapida attiva, **Salva e stampa**. Se la stampa fallisce, recupera la scheda dall’elenco senza ripetere l’ingresso.

**Garanzia.** Per un rientro apri lo storico del cliente e premi **Rientro in garanzia** sulla scheda riconsegnata. Si apre un nuovo ingresso collegato all’originale, con categoria, marca, modello e seriale. Inserisci il difetto attuale e verifica accessori, PIN e importi. Se hai scelto la scheda sbagliata, premi **Scollega**. Per gli altri casi scegli **Prodotto venduto** o **Produttore** nel campo **Garanzia**. Verifica gli eventuali addebiti anche per gli interventi in garanzia.

**Zoom e schermo intero.** Apri **Opzioni → Postazione → Zoom interfaccia**. Sposta il cursore dall’80% al 150% a passi del 5%. Rilascia per applicare il valore. Su finestre molto strette il limite può scendere temporaneamente. **Ripristina 100%** torna alla dimensione originale. Per usare l’intero monitor scegli **Schermo intero** o premi **F11**. Premi **Esc** o di nuovo **F11** per uscire.

### Stampa A4

Per saltare l’anteprima attiva **Opzioni → Postazione → Stampa rapida A4**. La preferenza è locale e inizialmente disattivata. Vale per i nuovi ingressi e per **Stampa** nell’elenco. Nell’app Windows scegli **Stampante A4 di questo PC** per stampare direttamente. Nel browser resta la finestra di sistema. La stampa A4 è separata dalla cassa fiscale.

Per controllare il foglio apri la scheda e scegli **Anteprima A4**, anche con la stampa rapida attiva. Dopo l’invio diretto o alla chiusura del dialogo di stampa, anche se annulli, torni all’elenco. In caso di errore l’anteprima rimane aperta. Se l’invio è incerto, controlla la coda prima di riprovare. SmartAssist non reinvia il foglio automaticamente.

**Ricevuta doppia.** Stampa in A4 verticale al 100%, senza intestazioni del browser. Lo zoom dell’interfaccia non modifica il foglio. Prima della firma mostra al cliente le [condizioni di assistenza e ritiro](https://bisped.net/ritiro). Fai firmare il cliente a destra del codice a barre, sopra il taglio. Taglia lungo il tratteggio e conserva la parte superiore con la firma per accettazione, il campo di sblocco, le note a mano e gli importi. Consegna il tagliando inferiore al cliente. Riporta i termini di ritiro, il link alle condizioni e fino a tre righe del difetto dichiarato. Il testo completo rimane nella scheda digitale.

**Codice di tracciamento.** Le nuove ricevute riportano un codice di 15 caratteri. Cercalo in **Ricerca rapida** oppure leggi il codice a barre con lo scanner. I codici lunghi già stampati continuano a funzionare anche dopo una ristampa in formato breve. Le schede importate mantengono i codici originali e per la verifica sul portale richiedono anche il cellulare. Il solo numero progressivo non consente di consultare una scheda sul portale.

**Stampa PIN e password del dispositivo** è attiva per impostazione predefinita in **Opzioni → Postazione**. Il campo dedicato compare sulla scheda del laboratorio. Il difetto compare anche sulla copia cliente, comprese eventuali credenziali scritte nella descrizione. Disattiva la casella per nascondere il campo e oscurare le credenziali riconoscibili nei testi. Zoom e preferenza di stampa sono salvati per profilo su questa postazione. Controlla l’anteprima di entrambe le copie, perché importi e credenziali nel testo libero possono sfuggire ai filtri. Custodisci la scheda tecnica con l’apparato.

### Avvisi del banco

Apri **Interventi**. La fascia **Avvisi** indica le attività che richiedono attenzione in tutto l’archivio. Premi un contatore per vedere le schede corrispondenti e i recapiti. Puoi cercare un cliente nell’elenco e scorrere tutte le pagine. **Annulla filtro** toglie solo l’avviso selezionato. **Azzera filtri**, a destra, cancella anche la ricerca, le date, lo stato e la categoria e torna alla prima pagina con la dimensione preferita.

| Avviso | Quando compare | Cosa fare |
| --- | --- | --- |
| Da avviare | Dal terzo giorno in carico | Avvia la diagnosi. |
| Preventivi | Dal terzo giorno in attesa | Verifica la risposta del cliente. |
| In lavorazione | Dal giorno successivo all’avvio, al rientro o all’ultimo aggiornamento del lavoro | Apri **Aggiorna lavoro** e annota i progressi. |
| Da ordinare | Manca la conferma di un ordine | Controlla la fornitura prima di ordinare. |
| Ricambi | Dalla data di arrivo prevista o, se manca, dopo 15 giorni dall’ordine | Contatta il fornitore o registra l’arrivo. |
| Lab. esterno | Dalla data di rientro prevista | Verifica il rientro con il laboratorio. |
| Nuovo prodotto | Opportunità di vendita aperta su una scheda pronta o riconsegnata | Ricontatta il cliente e scegli **Completa opportunità** nella scheda. |
| Da avvisare | Appena pronto, senza avviso registrato | Controlla l’esito, avvisa il cliente e conferma l’invio. |
| Richiamo 48 h | Dopo 48 ore dal primo avviso, senza altri contatti registrati | Ricorda che l’apparato è disponibile. |
| Richiamo 10 gg | Dal giorno 10, se manca un contatto da quel giorno e sono passate almeno 48 ore dall’ultimo | Chiedi quando passerà il cliente. |
| Da sollecitare | Dal giorno 90 senza sollecito valido | Invia il sollecito e conferma solo dopo l’invio. |
| Da verificare | Dal giorno 120 con sollecito registrato dal giorno 90 | Controlla esito, accordi e comunicazioni con il responsabile. |

I giorni seguono il calendario italiano, con il giorno di partenza a zero. Le 48 ore sono effettive. Una data concordata sospende i primi due richiami fino a quel giorno incluso. I giorni 10, 90 e 120 si contano sempre dal primo avviso. Le scadenze aiutano a decidere chi contattare. Stato e invio restano in mano all’operatore.

**Mancato ritiro.** Quando l’apparato è disponibile, avvisa il cliente e registra l’invio. Conserva riscontro della comunicazione. SmartAssist conosce la data che hai confermato e non verifica la ricezione del messaggio.

1. Al 90° giorno controlla le schede pronte con **Ultimo sollecito da inviare**. Scegli **Invia sollecito**, verifica la bozza, inviala e conferma l’invio. Un sollecito precedente al giorno 90 non sostituisce quello finale.
2. Dal giorno 120, se risulta un sollecito registrato a partire dal giorno 90, trovi **Verifica pratica**. Se manca, resta l’invito al sollecito. Entrambe le soglie decorrono dal primo avviso. Il filtro **Non ritirati dal 90° giorno** mostra anche chi ha già ricevuto il sollecito.
3. Controlla le comunicazioni, gli accordi e l’esito effettivo della riparazione. Per i soli beni non riparati e non ritirati, verifica con il responsabile l’autorizzazione specifica del proprietario o altro titolo di legge e le modalità di gestione dei dati e dei RAEE. La scadenza e la firma di accettazione non autorizzano da sole lo smaltimento. Seleziona **Riconsegna** solo alla restituzione al cliente.

### Lavorazione e riconsegna

**Per consultare** fai clic sulla riga o premi Invio sul numero della scheda. Vedi difetto, dati da salvare, accessori, recapiti, importi e storico. **Mostra** rivela il PIN. Se cambi finestra si nasconde di nuovo. Il nome cliente apre lo storico dei suoi apparati. Con **Modifica** o la matita entri nella scheda modificabile.

**Per cambiare stato** usa il menu direttamente sulla riga. I passaggi ordinari, ad esempio in lavorazione, si salvano alla selezione. Nei passaggi che chiedono altri dati puoi annullare prima di salvare.

* Con **Gestione multi-tecnico** attiva, **Inizia lavorazione** assegna a te la scheda se è libera. Per passarla a un collega scegli il suo nome in **Tecnico**. Con **+ Attività** registra un avanzamento nello storico. Anche modificare il testo dei lavori eseguiti aggiorna l’ultima attività.
* **Attesa preventivo** mostra l’importo nella scheda. Premi **Accettato** per registrare il consenso e iniziare il lavoro. **Rifiutato** apre la preparazione al ritiro con l’esito già selezionato. Verifica gli eventuali costi concordati prima di salvare. Un semplice cambio di stato non documenta il consenso.
* **Attesa ricambi** richiede il nome del pezzo. Puoi indicare fornitore e arrivo previsto. Spunta **Già ordinato** oppure usa **Segna ordinato** quando effettui l’ordine. Il nome del pezzo apre i dati della fornitura. Con **Aggiungi ricambio** registri un altro pezzo. Premi **Ricevuto** per ogni arrivo e **Ricevuto · riprendi** per l’ultimo. Sulle vecchie schede controlla **Verifica ordine** prima di riordinare.
* **Laboratorio esterno** richiede il nome del laboratorio e la data di rientro prevista. Puoi aggiungere riferimento e costo interno. Al ritorno premi **Rientrato · riprendi** prima di preparare la consegna. L’addebito al cliente si decide separatamente.
* **Pronta per il ritiro** apre lavori e importi. Controlla **Esito** anche quando il prodotto è stato sostituito o il difetto non si è presentato. Se il cliente valuta un altro prodotto, spunta **Opportunità di vendita** per ricordarti di ricontattarlo. Scegli le voci dal listino o inseriscile a mano. La somma sostituisce il totale precedente. Per azzerare il conto togli le voci con × e scegli **Senza addebito**.
* **Chiusa / Riconsegnata** serve quando il cliente ha ritirato l’apparato. Dalla scheda pronta puoi passare direttamente a **Riconsegna**. Se per il cliente è previsto un documento, anche la chiusura dall’elenco o da **Modifica** apre il riepilogo di cassa. Annullando in questo punto conservi i lavori e la scheda resta pronta.

Se un collega ha già cambiato la scheda, il gestionale segnala il conflitto. Copia le modifiche della bozza, riapri la scheda e confrontale con i dati salvati. Lo storico parte dai nuovi aggiornamenti. I passaggi precedenti all’aggiornamento restano documentati nelle note esistenti, se presenti.

| Stato | Controllo dell’operatore |
| --- | --- |
| Aperta / In carico | Verifica apparato, difetto e richiesta di salvataggio dati. |
| Attesa preventivo | Registra importo e accordi presi con il cliente. |
| In lavorazione, Attesa ricambi, Laboratorio esterno | Registra progressi, forniture e rientri. |
| Pronta per ritiro | Controlla esito, importo totale, acconto e saldo prima di avvisare il cliente. |
| Chiusa / Riconsegnata | Registra l’intervento eseguito e le note di riconsegna. Verifica la restituzione degli accessori. |
| Annullata | Conserva la scheda dell’intervento annullato. **Elimina** richiede conferma e rimuove la scheda. |

Nel campo dell’importo totale inserisci il prezzo **prima** di sottrarre l’acconto. Un ripristino da 70 € e un backup da 35 € danno un totale di 105 €. Se il cliente ha anticipato 20 €, il saldo è 85 €. Quando l’acconto supera il totale, verifica la differenza in cassa.

**Listino del negozio.** L’amministratore apre **Opzioni → Laboratorio → Listino interventi**, modifica le voci e preme **Salva listino**. I prezzi iniziali proposti sono ripristino sistema operativo 70 €, rimozione virus 65 €, backup dati 35 €, installazione software 25 €, pulizia interna 40 €, montaggio ricambio 30 € e diagnosi 12 €. Le modifiche al listino valgono per le scelte successive. I lavori già salvati mantengono gli importi concordati.

### Avvisare il cliente e controllare i ritiri

1. In **Interventi** seleziona **Pronta per Ritiro** dalla riga. Controlla lavori, apparato e saldo. **Salva e avvisa** apre la bozza WhatsApp. Se preferisci avvisare il cliente più tardi scegli **Salva** e usa **Avvisa via WhatsApp** nella riga. Nel modulo di modifica il comando equivalente è **Salva e apri WhatsApp**.
2. Su Windows, con un cellulare valido, il gestionale apre la bozza in WhatsApp Desktop. Se l’app non è associata o Windows ne rifiuta l’avvio, usa il collegamento web. Nel browser o se manca il cellulare controlla l’anteprima, completa il numero e premi **Apri WhatsApp**. La correzione del numero vale solo per questo messaggio. L’amministratore può personalizzare il testo in **Opzioni → WhatsApp**.
3. Controlla destinatario e testo nella chat, premi **Invia** e torna in SmartAssist. Premi **Confermo l’invio**. Se hai annullato o WhatsApp non è partito, chiudi con **Annulla**. La scheda resta pronta e puoi riprovare.
4. Controlla **Primo avviso** sulla riga. L’ora è quella della conferma del tecnico. SmartAssist non verifica consegna o lettura su WhatsApp. Se la conferma è incerta, aggiorna l’elenco e verifica la data prima di inviare di nuovo il messaggio.

**Telefonata e data di ritiro.** Apri questa sezione nella scheda pronta. Premi **Avvisato per telefono** solo dopo aver parlato con il cliente. Puoi registrare insieme la data concordata. Dopo il primo contatto puoi anche scegliere una data da oggi in avanti e premere **Salva data** o annullare l’appuntamento con **Rimuovi data**. Lo storico mostra canale, operatore e orario. Dal giorno 90 la telefonata resta nello storico, ma serve comunque l’ultimo sollecito scritto.

In **Interventi → Stato** puoi scegliere due filtri.

| Filtro | Risultato |
| --- | --- |
| **Pronti da avvisare** | Apparati pronti senza una conferma registrata. Comprende quelli già pronti prima dell’aggiornamento. Verifica eventuali contatti precedenti prima di scrivere al cliente. |
| **Non ritirati dal 90° giorno** | Apparati ancora pronti dal giorno 90 incluso, ordinati dal primo avviso più vecchio. |

Per un secondo contatto scegli **Invia sollecito** e conferma dopo l’invio. Compare la data dell’ultimo sollecito. I 90 giorni continuano a decorrere dal primo avviso. Passando a **Chiusa / Riconsegnata** o a un altro stato la scheda esce dai filtri. Se torna pronta si apre un nuovo ciclo di avvisi. Gli avvisi precedenti restano nel registro delle operazioni. Il filtro agevola il controllo dei ritiri e non avvia alcuna procedura automatica.

### Rivedere una bozza WhatsApp

Per leggere il messaggio prima di aprire la chat, entra nella scheda e scegli **WhatsApp** o **Avvisa via WhatsApp**. La bozza locale tiene conto di preventivo, ricambi, esito e ritiro concordato. Controlla recapito, importi e testo. Puoi modificarla a mano.

Su SmartAssist per Windows, in **Opzioni → WhatsApp**, puoi salvare una chiave personale GemRouter. La chiave resta in Gestione credenziali per l’utente Windows di quel PC. Con **Rimuovi** cancelli la copia locale. Chi usa lo stesso profilo Windows condivide questa impostazione.

Nell’anteprima premi **Riformula** per chiedere una variante. GemRouter riceve la chiave per autenticare la richiesta, la lingua, la situazione generica e i nomi dei campi. SmartAssist inserisce i valori sul PC. Il testo che hai digitato resta locale. **Ripristina** recupera la bozza precedente. Se il testo riporta un appuntamento concordato, la bozza resta locale. Controlla sempre il risultato prima di aprire WhatsApp.

### Riconsegnare al banco

Su una scheda pronta premi **Riconsegna**. Verifica cliente, apparato e saldo. Il documento è proposto in base alla categoria. Cambialo se necessario. Con **Rivedi lavori e importi** puoi correggere le voci destinate al cliente.

| Scelta | Al banco |
| --- | --- |
| **Scontrino fiscale · Epson RT** | Dopo l’incasso premi **Contanti** oppure **Bancomat / carta**. Il pulsante indica l’importo ed emette lo scontrino. Attendi numero e conferma della Epson. La carta va addebitata sul POS separatamente. |
| **Fattura · Easyfatt** | Da Desktop scegli **Riconsegna e apri fattura**. Controlla intestatario e righe, premi **Importa** in Easyfatt e completa lì l’emissione. |
| **Vendita al banco · Easyfatt** | Importa l’XML scaricato e gestisci la vendita in Danea. |
| **Solo riconsegna** | Registra la consegna. Gestisci pagamento e documento in cassa. |

In **Opzioni → Cassa e fatture** l’amministratore sceglie i documenti per privati e aziende. Inserisci l’indirizzo della Epson e il numero operatore. A cassa libera premi **Leggi cassa**, controlla la matricola e scegli i due reparti e i codici di pagamento. Per Danea indica codice e aliquota IVA e abilita l’apertura da Desktop. Salva. Le nuove installazioni partono da **Solo riconsegna**. Segui la [guida di configurazione e verifica della cassa](CASSA-EPSON.md) prima di usare i documenti reali.

**Differenziazione beni / servizi vincolante** è attiva per impostazione predefinita. Se l’amministratore [disattiva la verifica](CASSA-EPSON.md#verifica-del-tipo-di-reparto), può inserire manualmente un reparto di tipo diverso. Alla riconsegna compare un avviso. La Epson continua a usare il tipo programmato in cassa.

Per passare da **Beni** a **Servizi** o viceversa usa [Configura reparti](CASSA-EPSON.md#cambiare-la-tipologia-di-un-reparto) dopo la chiusura giornaliera. La conferma cambia il reparto sulla Epson. Dopo la verifica rileggi la cassa, riattiva la spunta e salva gli abbinamenti.

**Epson.** SmartAssist separa manodopera e vendita nello stesso documento. Verifica la categoria di ogni riga. Se hai solo il totale inserisci il valore dei ricambi, il resto è assistenza. Riserva la stampante a una sola operazione per volta. In caso di risposta incerta evita un secondo invio. L’amministratore verifica l’operazione nel giornale Epson e registra l’esito in **Opzioni → Cassa e fatture**. Dopo il ripristino di un archivio controlla anche le operazioni successive al backup prima di riattivare la stampa. Per acconti, più aliquote, pagamenti misti o contanti che richiedono arrotondamento gestisci il documento in cassa.

**Danea.** Verifica nome e codice cliente Easyfatt oppure partita IVA o codice fiscale nell’anagrafica. La bozza usa importi IVA inclusa. Un errore di preparazione lascia la scheda pronta. Una volta preparata, la scheda viene riconsegnata anche se Danea non si apre. Controlla gli import già effettuati e recupera il file originale con **Scarica XML** dalla riga. In Easyfatt usa **Utilità → Importa documenti Easyfatt-Xml**. L’invio allo SdI resta in Danea. Consulta la [procedura Danea](https://help.danea.it/easyfatt/Importazione_dei_documenti.htm).

### Consultazione dello stato della riparazione

Apri **Opzioni → Account e sicurezza → Apri tracciamento clienti**. Nell’app desktop il collegamento compare solo se usi HTTPS. Prima di comunicarlo al cliente, verifica con il sistemista che la pagina sia raggiungibile dall’esterno.

Inserisci il codice completo della ricevuta. Le ricevute precedenti possono richiedere anche il cellulare registrato. Al termine scegli **Nascondi dati ed esci**.

## Teleassistenza

Premi **Ctrl+K** per aprire la [Rubrica negozio](RUBRICA-NEGOZIO.md). Cerca per cliente, nome del PC o ID e avvia Technician. I tecnici che usano lo stesso archivio condividono la rubrica del negozio. Le rubriche personali rimangono separate.

### Dalla postazione completa alla scheda

- **Dal gestionale.** In SmartAssist Desktop entra in **Teleassistenza** per vedere il modulo di collegamento e le ore. Scegli **Apri Technician qui** o premi **Alt + R** per aprire la postazione Technician con le sue funzioni, comprese rubrica, recenti, preferiti, trasferimento file e impostazioni. Per passare a un secondo monitor scegli **Apri in finestra separata**. Le finestre delle sessioni restano indipendenti.
- **Rientro.** Scegli **Torna a SmartAssist** nella barra sopra Technician oppure premi **SmartAssist** nella console. Ritrovi il gestionale e il modulo da cui sei partito. Cambiare finestra non interrompe le sessioni.
- **Da Technician autonomo.** Premi **SmartAssist**. Se il programma è installato su questo PC, si apre la stessa applicazione. Se manca, **Scarica SmartAssist** apre il sito. Esegui il setup, poi premi **Riprova**. Se in negozio avete già un server, usa **Configura LAN** e inserisci l’indirizzo del gestionale condiviso. Un indirizzo di rete scelto esplicitamente ha precedenza su una diversa installazione locale.
- **Nel browser.** La pagina resta un punto di collegamento al programma della postazione. Per la console incorporata usa l’app SmartAssist Desktop. La rubrica e i report del server integrato restano separati dalle cronologie locali del tecnico.

### Associare e scollegare un PC

1. Apri **Clienti → Modifica** e verifica di essere sull’anagrafica corretta. Per un cliente nuovo salva prima la scheda.
2. In **PC associati** inserisci l’ID e scegli **Associa ID**. Il collegamento viene salvato subito. Puoi fare lo stesso dalla scheda **Teleassistenza** dopo aver scelto il cliente. La sola digitazione dell’ID e il pulsante di connessione consentono un intervento occasionale senza memorizzare il collegamento.
3. Per un solo PC il modulo può già proporre l’ID. Se i PC sono più di uno, scegli quello da usare. Sul server integrato il dispositivo deve essere già registrato. Su Store puoi memorizzare un ID manualmente anche prima del collegamento. L’associazione non attesta che il PC sia acceso o raggiungibile.
4. Usa **Scollega** e conferma per rimuovere un’associazione. Se l’ID appartiene già a un altro cliente, verifica il proprietario prima di confermare lo spostamento. Lo storico delle sessioni rimane con il cliente originario. Inserisci sempre l’eventuale password nella finestra di Technician.

### Collegarsi da una scheda cliente o intervento

1. Concorda l’intervento con il cliente. Chiedigli di aprire Birdesk Lite e leggerti l’ID. Il cliente può scaricare Lite dalla [pagina dei download](https://rd.bisped.net/#downloads).
2. Se il cliente ha un ID, in **Interventi** o **Clienti** scegli **Teleassistenza** sotto il nome. Altrimenti entra nella scheda cliente. Controlla il cliente e l’eventuale numero scheda. Per una chiamata occasionale usa la sezione **Teleassistenza** o **Alt + R**.
3. Nel campo **ID Birdesk del PC** inserisci l’ID. In Store sono previste da 6 a 16 cifre. Puoi incollare il messaggio standard copiato da Lite. Il modulo ne trattiene solo l’ID.
4. Premi **Connetti con ID** oppure scegli **Apri Technician qui** per cercare il dispositivo in rubrica. Nel browser il pulsante rapido è **Apri Technician**. Nel browser conferma, se richiesto, l’apertura dell’applicazione esterna. Completa l’accesso nella finestra di Technician e inserisci lì l’eventuale password. Il messaggio che Windows ha ricevuto la richiesta conferma solo il passaggio a Windows. Verifica in Technician che il desktop remoto sia effettivamente aperto.
5. Usa **Torna agli interventi** o **Torna ai clienti** per ritrovare la riga di partenza. Se la riga non è più visibile, ritrovala con la ricerca. In LAN annota attività e durata nella scheda. **Nuovo collegamento** azzera il modulo e il riferimento alla scheda.
6. Per assistere un altro PC avvia un nuovo collegamento e controlla l’ID nella rispettiva finestra. Per terminare l’assistenza **disconnettiti in Technician**. Tornare all’elenco, azzerare il modulo o chiudere SmartAssist lascia aperti i desktop remoti.

Per la gestione del servizio Birdesk, dell’icona di Windows e delle password fisse consulta la [guida ai client Windows](BIRDESK-WINDOWS.md).

### Registrare le ore su questo PC

1. Apri **SmartAssist Desktop** in modalità Standalone e accedi con il tuo utente. In **Teleassistenza** verifica la dicitura **Technician associato su questo PC**. Per altri turni o account Windows ripeti l’accesso con l’utente corretto.
2. Usa la console inclusa oppure avvia **Birdesk Technician** con lo stesso profilo Windows. Puoi chiudere la finestra del gestionale. Lascia attivo il servizio SmartAssist locale sulla porta standard 8095. L’accesso dura fino a 12 ore, oppure fino a 30 giorni con l’opzione per ricordarlo. **Esci** interrompe l’associazione per i nuovi collegamenti.
3. Il tempo inizia quando riesce l’accesso al desktop con ID Birdesk numerico. L’attesa, le password rifiutate e i trasferimenti di file aperti da soli sono esclusi. La rubrica assegna il cliente in quel momento. Se manca un collegamento in rubrica, dal report puoi associare la singola sessione anche più tardi.
4. Ogni sessione aggiorna la propria durata ogni 10 secondi. Alla disconnessione Technician invia la durata finale, in secondi. Una riconnessione apre una nuova riga. Due collegamenti da 20 minuti sovrapposti per 5 valgono 40 minuti sui PC e 35 minuti del tecnico.
5. Se Technician termina in modo anomalo, dopo circa due minuti di silenzio il servizio chiude la riga all’ultima conferma ricevuta. Verifica le righe interrotte prima di addebitarle. Se il servizio è fermo durante un collegamento la registrazione può mancare o essere incompleta. Il relay non conserva una copia da recuperare.

### Quando il server integrato registra le sessioni

Sul server integrato il dispositivo deve essere già registrato. Nella **Rubrica dispositivi** cerca la postazione e premi **Usa ID** per compilare il modulo. **Attività recente** indica l’ultima presenza rilevata. Il pulsante **⋯** apre nome e note del dispositivo.

Se scegli un dispositivo dello stesso cliente, **Usa ID** conserva scheda e motivo. Per un altro cliente o una postazione senza associazione, **Annulla** mantiene il modulo. Se confermi, riparti dai dati della rubrica e perdi il collegamento e la nota nel modulo. La scheda originale rimane nell’archivio.

- Verifica l’anagrafica e aggiungi il motivo dell’intervento. Per salvare il PC sulla scheda usa **Associa ID**.
- La registrazione della richiesta precede il passaggio a Technician. **In apertura** indica attesa. Il tempo si aggiorna con gli eventi di connessione confermati dal server. Se la registrazione fallisce, controlla il messaggio e la presenza del dispositivo in rubrica.
- **Riapri Technician** permette al tecnico assegnato di riprendere la richiesta dello stesso PC. In caso di dati diversi controlla cliente, scheda e nota già presenti. Evita di creare una seconda richiesta per lo stesso collegamento.
- **Chiudi registrazione** conclude il conteggio amministrativo. Per interrompere il controllo del PC devi anche disconnetterti in Technician.

### Ore di teleassistenza

In **Teleassistenza**, sotto il modulo con l’ID del PC, **Ore di teleassistenza** mostra le sessioni registrate nel periodo. Il conteggio locale richiede l’associazione sul PC del tecnico. La sola modalità LAN non registra i collegamenti diretti. Sul server integrato il tecnico consulta le proprie attività e l’amministratore può verificare i totali della squadra.

1. Imposta **Dal**, **Al** ed eventualmente **Cliente**. Premi **Aggiorna report**. Controlla il riepilogo per cliente e per tecnico.
2. Distingui il **tempo verificato** dalle connessioni, il **tempo di calendario senza sovrapposizioni** e i **minuti da addebitare**. Due collegamenti simultanei possono dare un totale di sessione superiore al tempo di calendario.
3. Nel dettaglio completa gli interventi **Senza anagrafica** con **Associa cliente**. Per una sessione chiusa con tempo verificato apri **Addebito**, inserisci minuti, tariffa oraria e nota, poi salva la bozza.
4. L’amministratore controlla l’importo e usa **Conferma** prima dell’esportazione. Il file **CSV addebiti** contiene le voci confermate del periodo e dei filtri scelti.
5. Per **Danea Easyfatt** l’amministratore seleziona le righe confermate ancora da esportare. Scegli **Rapporto di intervento**, **Pro forma** o **Fattura**. Controlla data, codice e aliquota IVA e verifica se le tariffe comprendono l’IVA. Includi le note solo se destinate al cliente. **Genera XML Easyfatt** prepara un documento per cliente. Per recuperare un file già generato usa **Scarica XML** dalla riga esportata. Verifica i documenti nel gestionale contabile.

## Report laboratorio

Apri **Tempi e risultati** per confrontare le schede riconsegnate nel periodo. Per ogni scheda il report somma i passaggi misurabili nella stessa fase, poi calcola la media tra le schede che l’hanno attraversata. **In lavorazione**, **In attesa di ricambi** e **In laboratorio esterno** comprendono anche le ore di chiusura del negozio. **Dall’avviso al ritiro** parte dal primo avviso registrato.

La **Media interventi a pagamento** esclude i totali a zero. I preventivi accettati si confrontano con quelli che hanno avuto risposta. Le garanzie distinguono gli interventi gratuiti e i rientri collegati a un lavoro precedente. **Da incassare ora** somma i saldi positivi degli apparati pronti, indipendentemente dal periodo selezionato.

Scegli **Anno**, **Mese** o **Giorno**. Le colonne del grafico mostrano rispettivamente i mesi, i giorni o le ore. Le frecce cambiano il periodo. Con **Periodo corrente** torni a oggi. Puoi confrontare il numero di schede, il valore, la media per consegna e la permanenza media, aprire **Dati del grafico** per consultare i numeri e scorrere fino al dettaglio per tipo di apparato.

Con **Confronta anni** scegli anno e riferimento. Le due serie mensili usano la stessa scala. I riepiloghi mostrano differenza e variazione percentuale. Se scegli l’anno in corso, entrambe le serie si fermano al giorno corrispondente a oggi. In assenza di una base utile la percentuale non è calcolabile.

- Il **valore medio** divide il valore consegnato per tutte le consegne del periodo, comprese quelle gratuite. Un trattino indica che mancano consegne da cui calcolare la media.
- Gli **ingressi** seguono la data di presa in carico. Le **consegne** seguono la data di chiusura. Una scheda accettata a gennaio e consegnata a febbraio compare nei rispettivi mesi.
- Il **valore consegnato** somma gli importi finali delle schede consegnate. Gli acconti fanno già parte del totale. Per l’incasso effettivo consulta la contabilità.
- La **permanenza media** usa il tempo trascorso fra ingresso e consegna per le schede con entrambe le date attendibili. Comprende le ore di chiusura del negozio.
- Le schede segnate come storico durante la migrazione restano consultabili e sono escluse dai nuovi conteggi. La loro riapertura registra una nuova presa in carico senza riscrivere la data di ingresso originale.

## Opzioni

Nella RC28 il tecnico vede le prime tre voci su Windows. Nel browser vede solo **Postazione** e **Account e sicurezza**. L’amministratore gestisce anche le impostazioni del negozio. Se è richiesto il secondo fattore, completa prima l’attivazione.

| Sezione | Cosa puoi fare |
| --- | --- |
| **Postazione** | Scegli tema, lingua, zoom e 25, 50 o 100 interventi per pagina. Configura [stampa A4 e PIN](#stampa-a4). Su Windows verifica gli [aggiornamenti](#aggiornare-smartassist-sul-pc-del-negozio). |
| **WhatsApp** | Su Windows configura l’[assistente personale](#rivedere-una-bozza-whatsapp). Solo l’amministratore modifica i testi condivisi. |
| **Account e sicurezza** | Cambia password, gestisci il secondo fattore e apri il tracciamento clienti quando disponibile. |
| **Laboratorio** | Modifica i dati del negozio, la gestione multi-tecnico e il listino interventi. |
| **Cassa e fatture** | Scegli il documento per privati e aziende. Configura [Epson e Danea](CASSA-EPSON.md). |
| **Utenti** | Crea account, modifica email, ruolo e stato, reimposta le password. In Store il nome di accesso resta fisso. Non puoi cambiare il tuo ruolo o stato. |
| **Archivio e servizio** | In Store gestisci [backup, ripristino e rete LAN](#archivio-e-rete-lan). Nell’app desktop accedi al servizio Windows. |
| **Registro attività** | Consulta accessi, modifiche agli account ed esportazioni. Premi **Aggiorna** per gli ultimi eventi. |

**Gestione multi-tecnico.** Solo l’amministratore può attivarla o disattivarla in **Opzioni → Laboratorio** per tutto il negozio. Finché non sceglie, Store la attiva automaticamente con almeno due utenti abilitati. Se è disattivata, le assegnazioni e il filtro **Le mie** spariscono. Lo storico e le assegnazioni precedenti restano salvati.

**Testi WhatsApp.** Il primo avviso riconosce `[NOME]`, `[ID_RPR_NO]`, `[MODEL]`, `[DUE]` e `[SHOP]`. Nei vecchi modelli `[SHOP_FISCAL_DESCR1]` equivale a `[SHOP]`. In **Altri messaggi WhatsApp** lascia vuoto un testo per usare la bozza automatica. Inserisci `[QUOTE]` nel preventivo e `[DATE]` nel ritiro concordato. Nei testi aggiuntivi gli importi includono il simbolo dell’euro. Premi **Salva messaggi** per aggiornare i testi del negozio.

### Account e sicurezza

1. Premi **Attiva secondo fattore**. Inserisci la chiave visualizzata nell’app di autenticazione e conferma con il codice a sei cifre entro il tempo indicato.
2. Scegli **Verifica e attiva**, conserva i codici di recupero in un luogo protetto e premi **Ho salvato i codici · accedi di nuovo**. Ogni codice di recupero è monouso.
3. Quando rigeneri i codici conserva il nuovo elenco e scarta quello vecchio. La possibilità di disattivare il secondo fattore dipende dalle regole del negozio.
4. Per cambiare la password personale inserisci quella attuale e due volte quella nuova. **Cambia password ed esci** disconnette l’account da tutti i dispositivi. Aggiorna gli eventuali accessi ricordati al successivo ingresso.

## Archivio e rete LAN

Dalla RC23 puoi configurare il [backup automatico e la copia USB](BACKUP-SMARTASSIST.md). Per la RC22 usa l'esportazione manuale descritta sotto.

Queste procedure riguardano il servizio SmartAssist Store e richiedono un amministratore. Per il backup completo del server consulta [Manutenzione](MANUTENZIONE.md).

### Esportare un archivio

In **Opzioni → Archivio e servizio**, scegli una frase di cifratura di almeno 8 caratteri e premi **Scarica archivio (.bsa)**. Verifica che il file sia stato salvato. Custodisci file e frase in luoghi separati. L’archivio include dati del laboratorio, PIN cifrati e account locali.

### Ripristinare un archivio

**Il ripristino sostituisce clienti e interventi correnti.** Concorda una pausa con gli operatori, esporta prima una copia dello stato attuale e verifica con il sistemista origine e data del file. Il ripristino non va usato per unire due negozi o trasferire la cronologia delle richieste del portale.

1. In **Importa / Ripristina Archivio (.bsa)** seleziona il file e inserisci la sua frase di cifratura. Il limite dell’interfaccia è 90 MiB. Per archivi più grandi coinvolgi il sistemista.
2. Lascia deselezionato **Sostituisci anche gli utenti operatori locali** per conservare gli account della destinazione. Prima di selezionarlo verifica che un amministratore dell’archivio possa accedere con il proprio secondo fattore.
3. Premi **Importa archivio**, rileggi la conferma e attendi l’esito. Store prepara una copia di recupero prima della sostituzione. Controlla i conteggi restituiti e apri alcune schede per verificare il ripristino.
4. Se hai sostituito gli utenti, accedi con l’account importato. Se il programma indica che i codici di recupero precedenti sono stati invalidati, usa l’app di autenticazione e rigenerali in **Account e sicurezza**.

### Cambiare modalità di rete

Con il sistemista scegli **Standalone** oppure **Server di Rete**. Imposta l’indirizzo del negozio raggiungibile dalle postazioni, salva la modalità e pianifica il riavvio del servizio. Verifica poi l’accesso da una seconda postazione. Le opzioni di obbligo del secondo fattore e i dati facoltativi del relay sono separati dalla modalità di rete.

## Menu di Windows

Questa barra appartiene all’app **SmartAssist Desktop**. Chi lavora nel browser usa le sezioni della pagina.

| Menu | Comandi |
| --- | --- |
| **File** | **Nuovo ingresso apparato**, **Stampa ricevuta aperta** (Ctrl + P), **Ricarica**, **Esci dall’account** e **Chiudi SmartAssist**. Salva prima di ricaricare o uscire. Per usare Ctrl + P apri **Anteprima A4** dalla scheda. |
| **Gestionale** | **Interventi**, **Clienti**, **Teleassistenza**, **Report laboratorio**. |
| **Opzioni** | Apre le [sezioni consentite al tuo account](#opzioni). |
| **Servizio** | **Stato e Gestione Servizio**, **Riavvia servizio SmartAssist**, **Apri cartella dati**. La finestra di gestione mostra stato, modalità, indirizzo e cartella. Permette di aggiornare lo stato, avviare, fermare o riavviare il servizio. |
| **Aiuto** | **Manuale** apre la guida contestuale. **Informazioni su SmartAssist** mostra la versione. **Verifica aggiornamenti** cerca una versione firmata e permette di scaricarla direttamente dal gestionale. |

Arrestare o riavviare il servizio SmartAssist interrompe il lavoro di tutte le postazioni LAN. Prima di confermare, avvisa i colleghi e fai salvare le schede aperte. Windows può chiedere l’autorizzazione. I collegamenti remoti usano il servizio separato di Birdesk.

### Aggiornare SmartAssist sul PC del negozio

1. Sul PC che ospita i dati controlla gli aggiornamenti in **Opzioni → Postazione** o scegli **Aiuto → Verifica aggiornamenti**. Se trovi una nuova versione, premi **Scarica**. Puoi continuare a lavorare durante il download.
2. Avvisa i colleghi. Assicurati che tutti abbiano salvato le schede aperte e terminato le sessioni di teleassistenza. Verifica di avere un [backup aggiornato](#esportare-un-archivio).
3. Premi **Installa aggiornamento**, conferma la versione e segui le indicazioni di Windows. Se il programma di installazione non riconosce l’archivio esistente, fermati e controlla la postazione.
4. Controlla la versione in **Aiuto → Informazioni su SmartAssist** e riapri una scheda. Sulle postazioni che usano il browser ricarica la pagina.

SmartAssist Desktop cerca aggiornamenti all’avvio e ogni sei ore. Se scegli **Più tardi**, puoi riprendere dal menu **Aiuto**. Le versioni stabili ricevono solo aggiornamenti stabili. Le anteprime possono ricevere anche anteprime firmate.

**Se manca il comando di aggiornamento** (RC20 o precedente), scarica **SmartAssist** dal [sito ufficiale](https://rd.bisped.net/#downloads). Se il download non parte, prova **Mirror** nella stessa scheda, quando disponibile. Dopo il punto 2 chiudi SmartAssist ed esegui il file scaricato sulla stessa installazione. Poi verifica i dati come al punto 4.

## Problemi frequenti

| Cosa succede | Cosa controllare |
| --- | --- |
| SmartAssist attende il servizio | Sul PC che lo ospita scegli **Avvia servizio SmartAssist** e conferma la richiesta di Windows se sei autorizzato. Il gestionale verifica la connessione dopo l'avvio. **Riprova connessione** controlla solo se il servizio risponde. **Gestione servizio Windows** apre i comandi e lo stato. |
| Il pulsante **Avvia** rimane disabilitato | Apri **Servizio → Stato e Gestione Servizio → Avvia servizio**. Se usi ancora la RC10, [aggiorna SmartAssist](#aggiornare-smartassist-sul-pc-del-negozio) sul PC che ospita i dati. |
| Compare la prima configurazione su una postazione già usata | Verifica indirizzo, modalità e installazione con il sistemista. Evita di inizializzare un secondo archivio. |
| La ricerca non restituisce una scheda | In **Interventi** premi **Azzera filtri** e cerca per numero di scheda o telefono. |
| Un collega ha modificato la scheda | Conserva le modifiche della bozza ancora aperta. Riapri la scheda, confronta le versioni e salva solo le variazioni necessarie. |
| La connessione cade durante un salvataggio | Alla riconnessione verifica se la scheda o la modifica esiste già, prima di reinviare. Se l’uscita non è confermata riprova la disconnessione. |
| Technician non si apre | Se è aperto Lite o un client precedente, termina le sessioni prima di chiuderlo e riprova. Controlla la versione installata in **Aiuto**. Per la postazione web controlla l’associazione con Technician sul PC del tecnico. |
| Il desktop è visibile ma il report è vuoto | Controlla modalità del negozio, periodo e account. Su Standalone verifica versione di Technician, servizio attivo e associazione in Teleassistenza prima della connessione. In LAN la registrazione locale non è disponibile. |
| Il programma propone un aggiornamento | Confronta la versione installata con quella pubblicata. Se usi una build di laboratorio, chiedi al sistemista quale pacchetto adottare prima di sostituirla. |

Per segnalare un problema annota versione, modalità, sezione, ora e messaggio. Ometti dati dei clienti, codici di accesso e immagini di schede o ricevute. Per preparare una postazione nuova consulta [Installazione](INSTALLAZIONE.md).
