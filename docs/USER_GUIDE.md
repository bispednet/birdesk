# Guida cliente — birdesk Lite di bisped

`birdesk Lite` è il programma semplice per **ricevere assistenza da bisped**. Mostra il tuo ID, una password temporanea e lo stato del collegamento. Non serve a collegarti ad altri computer. Il tecnico usa una diversa edizione, `birdesk Technician`.

## Richiedere assistenza

Apri il portale `birdesk` indicato da bisped e scegli **Richiedi assistenza**. Inserisci nome, email, eventuale telefono, oggetto e descrizione del problema. Se `birdesk` è già aperto, puoi aggiungere l'ID mostrato. Non inserire password di Windows, caselle email o accesso remoto nel modulo.

Dopo l'invio ricevi un numero e un collegamento personale per seguire la richiesta. Salvalo: permette di leggere gli aggiornamenti e rispondere. Il sito non invia automaticamente una copia per email o SMS. Chi possiede il collegamento può consultare la parte pubblica della conversazione, quindi condividilo solo con le persone interessate all'assistenza.

Inviare una richiesta non dà automaticamente accesso al computer. Il collegamento viene concordato con il tecnico BISPED.

## Scaricare il programma

Usa **Download** nel portale BISPED. La pagina pubblica propone l'edizione Lite soltanto quando è stato pubblicato un file reale, verificato e firmato. Se non appare una versione disponibile, contatta BISPED e attendi il pacchetto indicato dal tecnico.

Questa consegna contiene i sorgenti e le procedure di build: non attesta che un installer Windows/Linux/Android sia già stato compilato, firmato e distribuito. Le indicazioni seguenti descrivono il funzionamento previsto del client pubblicato dopo il collaudo.

## Ricevere assistenza senza installare

1. Esegui `birdesk Lite` e tieni aperta la sua finestra. Per un intervento occasionale puoi usarlo senza installazione.
2. Attendi che vengano mostrati ID e password temporanea. Se l'app indica un errore o propone **Riprova**, avvisa il tecnico: non usare un codice annotato in precedenza.
3. Comunica ID e password al tecnico BISPED con il quale stai parlando. **Copia ID e password** consente di copiarli insieme; inviali solo attraverso il canale concordato.
4. Il tecnico completa il collegamento dalla propria applicazione. Il programma segnala quando ci sono sessioni connesse.
5. Se Windows chiede autorizzazione amministratore, verifica con il tecnico che sia necessaria per l'operazione e autorizzala consapevolmente.

La password cambia a ogni apertura/riapertura prevista dal client e dopo un accesso. Il comando di rinnovo permette di generarne una nuova. L'ID è distinto dalla password: identifica il dispositivo e viene mantenuto nella sua configurazione.

La password temporanea non è la password di Windows e non è l'account personale del tecnico. Non conservarla in ticket, note o documenti condivisi per usarla in futuro.

## Installazione e avvio con Windows

Se BISPED lo richiede, scegli **Installa birdesk su questo PC** e segui la richiesta Windows. L'installazione permette al programma di usare il servizio di sistema, utile anche per operazioni che richiedono privilegi elevati o la schermata di accesso; le capacità effettive devono essere collaudate sulla versione Windows utilizzata.

Dopo l'installazione trovi **Avvia con Windows**:

| Scelta | Significato |
|---|---|
| Attiva | Il servizio viene configurato per partire automaticamente, anche prima del login |
| Disattiva | Il servizio usa avvio manuale; parte quando apri `birdesk` e autorizzi Windows |

Se l'app segnala che il servizio è installato ma non avviato, l'assistenza può essere limitata alla sessione utente. Riapri `birdesk`, verifica l'eventuale richiesta Windows e informa il tecnico se non puoi autorizzarla.

**Installare il servizio Lite non abilita l'accesso non presidiato.** Lite continua a usare password temporanee; non imposta una password permanente né concede al tecnico accesso senza la procedura concordata. Se la tua organizzazione necessita di accesso continuativo, BISPED deve predisporre una configurazione dedicata e autorizzata per quella postazione.

## ID e rubrica

Il tecnico può associare il dispositivo alla tua anagrafica BISPED oppure svolgere un intervento occasionale e completare l'associazione dopo. Non devi aprire un account tecnico per ricevere assistenza.

L'ID è conservato nella configurazione e serve a ritrovare la postazione. Non è promesso che rimanga identico dopo cancellazione dei dati del programma, reinstallazione completa del sistema o clonazione di un computer. Prima di queste operazioni avvisa BISPED, così la rubrica può essere verificata senza associare il dispositivo sbagliato.

## Durante e dopo il collegamento

Concorda con il tecnico le attività da eseguire, soprattutto trasferimenti di file e operazioni amministrative. Le funzioni di schermo, file, appunti e tasti speciali dipendono dal motore remoto, dai permessi concessi e dalla piattaforma.

Per interrompere il controllo usa il comando visibile di disconnessione nel client. Chiudere il portale web o una conversazione di assistenza non interrompe da solo una connessione remota. Se il servizio rimane installato, chiudere una finestra non equivale a disinstallarlo.

Nel portale scegli **Segui una richiesta**, inserisci il codice oppure apri il collegamento salvato e consulta gli aggiornamenti. Puoi rispondere ai commenti pubblici finché la richiesta non viene chiusa. **Esci dalla conversazione** chiude soltanto quella vista nel browser.

## Seguire una riparazione di laboratorio

Le schede SmartAssist del laboratorio usano un tracking distinto dalle richieste del portale. Apri la pagina indicata sulla ricevuta e inserisci il codice della riparazione. Per i codici storici il sito può richiedere anche il cellulare completo registrato sulla scheda.

La pagina mostra stato, dispositivo e importi essenziali. PIN, recapiti e note tecniche riservate non sono mostrati pubblicamente. Se il numero telefonico è cambiato o il codice non viene riconosciuto, contatta BISPED; non cercare di indovinare il numero di un'altra scheda.

## Android e altre piattaforme

Su Android la condivisione richiede il consenso alla cattura schermo e i permessi previsti dal sistema, eventualmente di accessibilità. La schermata Lite mostra i controlli per avviare/interrompere la condivisione. Non sono previsti avvio silenzioso o accesso alle schermate protette aggirando i permessi Android.

Usa soltanto il pacchetto che BISPED ha verificato per il tuo sistema. I sorgenti per più piattaforme non significano che ogni combinazione di dispositivo e sistema operativo sia già stata provata.

> Questa app supporta cambio lingua istantaneo **`IT / EN`**, tema **Chiaro / Scuro** e la finestra **Opzioni (`⚙`)** nella barra superiore (lingua, tema, avvio con Windows ed endpoint Relay P2P). Per il manuale completo vedere [MANUAL.md](MANUAL.md) e [OPTIONS_REFERENCE.md](OPTIONS_REFERENCE.md).

Per i recapiti usa quelli mostrati dal portale BISPED; per il trattamento dei dati consulta l'informativa aziendale: <https://bisped.net/legal>.
