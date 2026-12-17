# Birdesk su Windows

## Manuale e tasto F1

Per usare una rete di teleassistenza dedicata, vedi [Installare il server](RETAIL.md#installare-il-server-su-windows) e [Collegare i due PC](RETAIL.md#collegare-i-due-pc). Le istruzioni per l’importazione del profilo si riferiscono ai sorgenti successivi alla RC28.

Apri la guida per [chi riceve assistenza](https://rd.bisped.net/manuale/#rd-lite), [chi si collega da Technician](https://rd.bisped.net/manuale/#rd-connect) o [chi usa SmartAssist](https://rd.bisped.net/manuale/#rd-console). Nella barra del manuale trovi anche il PDF italiano per la consultazione senza rete.

Nelle versioni successive alla RC28 premi **F1** o scegli **Aiuto → Manuale** nella finestra locale di Lite o Technician. Se la finestra è stretta, cerca **?**. La guida si apre sulla funzione in uso.

Quando controlli il desktop del cliente, **F1** resta disponibile per il suo programma. Per leggere la guida sul tuo PC, nella barra della sessione scegli **Azioni controllo → Manuale**.

## Ricevere assistenza

1. Vai alla [pagina dei download](https://rd.bisped.net/#downloads) e scegli **Birdesk Lite**. Apri il file scaricato. Per un intervento occasionale puoi usarlo senza installarlo.
2. Comunica l’ID e la password monouso solo al tecnico che hai contattato. Se ricevi una richiesta inattesa, verifica chi ti sta chiamando prima di condividere i codici.
3. Al termine, chiudi la connessione in Birdesk. Se hai configurato l’accesso non presidiato, [controlla anche il servizio e la password fissa](#cosa-vede-il-cliente).

Se il download non parte, scegli **Mirror** sotto lo stesso prodotto, quando disponibile. Scarichi lo stesso file.

## Quale download scegliere

| Postazione | Programma | Come iniziare |
| --- | --- | --- |
| Cliente | **Birdesk Lite** | Apri il file sul PC da assistere. |
| Tecnico | **Birdesk Technician** | Inserisci l’ID del cliente e scegli **Connetti**. |
| Banco del negozio | **SmartAssist** | Il programma include Technician. Apri **Teleassistenza** o avvia la connessione dalla scheda del cliente o dell’intervento. |

In Technician, **SmartAssist** apre il gestionale già installato o ne propone l’installazione. Se il negozio ha già un archivio su un altro PC, scegli **Configura LAN** e inserisci il suo indirizzo. Vedi il [manuale del negozio](MANUALE.md#teleassistenza).

Per l’**accesso non presidiato**, concorda prima la modalità con il cliente. Installa Lite, verifica il servizio Windows e imposta la password fissa nella copia installata solo se necessaria.

## Cosa vede il cliente

- **Il codice monouso di Lite** ha 10 caratteri. Il ricevitore lo cambia quando autorizza una connessione, anche se il tecnico si è collegato con la password fissa. Lo cambia anche su richiesta con **Rigenera**, all’apertura dell’assistenza e dopo 10 tentativi errati consecutivi del tipo conteggiato dal ricevitore. Ridurre a icona mantiene il codice. Alla chiusura della finestra Lite chiede la rotazione al ricevitore e nasconde subito il codice. Alla riapertura richiede un nuovo codice confermato.
- **La password fissa** resta impostata finché viene cambiata o rimossa. Rigenerare il codice monouso non la modifica. Per controllarla usare **Opzioni → Accesso non presidiato** in Lite o **Impostazioni → Sicurezza** in Technician. In Technician verificare anche il metodo di autenticazione selezionato. Il pannello segnala se il metodo limita l’uso della password salvata.
- **Il servizio** è separato dalla password. Quando è attivo, chiudere la finestra può lasciare Birdesk raggiungibile. Un clic sull’icona nell’area di notifica riapre l’edizione installata. Se l’icona non è visibile, controllare le icone nascoste di Windows e aprire la copia installata dal menu Start. Il menu dell’icona consente di rimuovere il servizio con conferma.
- **Avvio manuale** lascia in esecuzione un servizio già partito. All’apertura di Lite installato, Windows può chiedere il permesso di avviarlo. La funzione di riparazione lo avvia e imposta l’avvio automatico.
- **Rimuovere la password** riguarda i nuovi accessi. Chiudere separatamente le sessioni già attive. Verificare anche eventuali dispositivi autorizzati in Technician. Una password fissa assente non implica che siano disattivati tutti i metodi di assistenza.

## Quando il servizio non conferma

1. Verificare da quale copia è aperta la finestra. Se è il file appena scaricato e il PC ha già Birdesk, chiuderlo e aprire l’app installata. Lite e Technician condividono il nome Windows `birdesk`, lo stesso servizio e il percorso di installazione. L’icona apre una sola edizione.
2. Leggere separatamente **stato del servizio**, **password** e **avvio con Windows**. Se il servizio è fermo o mancante e il cliente vuole riattivarlo, scegliere **Avvia e ripara con avvio automatico**. Controllare l’esito della richiesta di amministratore e aggiornare lo stato. Il ricevitore può impiegare qualche secondo in più del servizio.
3. **Password non verificata** significa che manca una risposta attendibile. Non dedurre che la password sia stata rimossa. Se il ricevitore conferma la modifica ma la sincronizzazione del profilo locale fallisce, usare **Riprova sincronizzazione**. Questa operazione rilegge la configurazione senza reinviare la password. L’avviso è mantenuto nel processo corrente.
4. Se l’esito rimane incerto, non dichiarare revocato l’accesso. Annotare edizione, versione, stato mostrato, azione, orario e messaggio. Evitare screenshot dei codici, credenziali, indirizzi pubblici e copie dei profili. Verificare il risultato da una nuova sessione autorizzata sul PC di prova.
5. Per rimuovere tutto il programma usare **Disinstalla da App installate**, cercare Birdesk in Windows e confermare la disinstallazione. Il programma registra già un disinstallatore. Nuove installazioni e copie portatili possono riutilizzare i profili conservati. Prima della rimozione revocare la password, attendere la sincronizzazione e controllare il risultato.

## Quali file vengono sostituiti

| Operazione | Programma e servizio | Profili e impostazioni |
| --- | --- | --- |
| Primo avvio portatile | Estrae i file di lavoro nella cache locale. Nessuna installazione automatica dalla nuova finestra di aggiornamento. | Utilizza il profilo dell’utente. Una copia portatile può ritrovare impostazioni di un uso precedente. |
| Installazione da Lite | Apre il setup completo. Crea i collegamenti previsti e il servizio Windows. | L’importazione iniziale dipende dalla presenza di identità e chiavi e dalle date dei file. Controllare ID e password nella copia installata. |
| Aggiornamento installato | Il nuovo pacchetto con `--update` sovrascrive i file nella directory registrata. Ferma il servizio per la copia e ne richiede il riavvio se era attivo. Mantiene il tipo di avvio. | Non esegue l’importazione iniziale. I profili restano separati dai binari. Le opzioni imposte dalla nuova edizione possono cambiare il comportamento effettivo. |
| Passaggio da rc.9 | La vecchia interfaccia invoca `--silent-install`. Con l’opzione singola e una copia già installata, il nuovo pacchetto usa il percorso di aggiornamento. | Verificare a parte il primo passaggio, compreso il rilancio anticipato che può richiedere la vecchia interfaccia. |
| Portatile aggiornato | Salva il nuovo eseguibile in `%LOCALAPPDATA%\Birdesk-Downloads` e attende la chiusura della vecchia interfaccia. Un file scaricato altrove, per esempio sul desktop, resta alla versione precedente. | La cache di estrazione è separata dai nuovi download. La preferenza di controllo automatico resta in `birdesk-updater.json`. |
| Lite → Technician installato | Sostituisce l’edizione installata. Lo stesso PC ha un’unica installazione registrata. | Verificare ID, password e metodo di autenticazione dopo il cambio di edizione. |
| Riparazione e disinstallazione | La riparazione modifica il servizio sul posto e ripristina il collegamento della tray. La disinstallazione elimina programma, servizio e collegamenti. | La riparazione non reimporta il profilo utente. La disinstallazione conserva le configurazioni. |

Il controllo automatico cerca una nuova versione su BISPED. Dalla RC24 il download usa GitHub se la copia è verificata. Se il trasferimento fallisce, riparte da BISPED. Download e avvio del pacchetto richiedono conferma. Terminare le sessioni e i trasferimenti prima di aggiornare. L’aggiornamento controlla dimensione e SHA-256 del download. Questi controlli non certificano la firma dell’editore. La copia sul posto può lasciare file obsoleti e non offre un ripristino automatico della versione precedente in caso di interruzione.

## Perché la rc.9 poteva dare indicazioni errate

- Il salvataggio poteva richiamare la procedura di avvio automatico anche sul servizio già funzionante. La procedura rimuoveva il servizio e tentava una nuova importazione. I comandi ora sono separati.
- Un errore di sincronizzazione successivo alla conferma del ricevitore poteva produrre lo stesso messaggio di un rifiuto. Viceversa una scrittura su disco fallita poteva non arrivare all’interfaccia. Ora la scrittura deve riuscire, la risposta deve essere positiva e il pannello ricontrolla lo stato. Trovare una password già presente non basta a confermare un cambio.
- La presenza di un’installazione su disco non identifica la copia aperta. La finestra portatile ora distingue il caso di un’altra copia installata. Le verifiche tra processi restano attive.
- Lo stato del codice monouso poteva essere aggiornato da una lettura iniziata prima della rigenerazione. Lite ora scarta la risposta vecchia. Nei due client un’interruzione rilevata del ricevitore invalida la visualizzazione del codice memorizzato.

Sono comportamenti individuati nei sorgenti. Per attribuire un errore specifico a un PC serve riprodurlo con la stessa edizione e modalità di avvio.

## Collaudo prima di distribuire

Usare due PC di prova, profili sintetici e una sessione concordata. Annotare l’hash e gli esiti nelle schede [Lite](../clients/policy/windows-lite-acceptance.example.json) e [Technician](../clients/policy/windows-technician-acceptance.example.json) senza registrarvi password o ID reali. Per Lite è ora richiesta anche la prova della password fissa già prevista per Technician.

| Prova | Risultato da verificare |
| --- | --- |
| Lite pulito, poi minimizza, ripristina, rigenera e riapri | Nessuna password fissa sul profilo nuovo. Il codice resta stabile quando minimizzi. Le rigenerazioni sostituiscono il codice precedente. |
| Installa, riavvia Windows e riapri dall’area di notifica | ID invariato, una sola icona per sessione desktop, edizione corretta e stato coerente. Verificare anche con utente standard. |
| Imposta, cambia e rimuovi una password sintetica | A ogni passo aprire una **nuova** connessione autorizzata. Dopo il cambio verificare che la precedente non sia accettata. Dopo la rimozione e il riavvio verificare che la fissa rimanga assente e che la monouso funzioni se abilitata. |
| Servizio fermo, permesso negato o ricevitore in ritardo | Nessuna falsa conferma. La schermata torna utilizzabile dopo aggiornamento dello stato e riparazione esplicita. |
| Avvio manuale, automatico e riparazione | Il solo cambio di password non richiede una reinstallazione, non interrompe la sessione e non altera l’avvio. |
| Aggiorna una rc.9, poi una versione corretta | Ripetere per le due edizioni, anche su percorso personalizzato. Verificare versione in App installate, ID, stato e tipo di avvio, password, preferenze, icona e comportamento dopo riavvio. |
| Portatile accanto a copia installata, cambio edizione, disinstallazione e nuova installazione | La copia portatile non modifica il servizio dell’altra copia. Verificare quali profili vengono ripresi e che la password rimossa non ritorni. |

Per il negozio conviene partire da una postazione interna per edizione, poi passare a un piccolo gruppo di PC gestiti. Conservare l’ultima versione funzionante per il rientro manuale. Come sviluppo successivo, dare priorità al ripristino automatico dopo una copia interrotta e a una scelta esplicita sulla cancellazione dei profili in disinstallazione.
