# Configurare SmartAssist e Birdesk per un altro laboratorio

Queste istruzioni riguardano i sorgenti successivi alla RC28. Gli installer RC28 già distribuiti mantengono le funzioni del [manuale pubblico](https://rd.bisped.net/manuale/).

## Scegli la configurazione

| Esigenza | Dove intervenire |
|---|---|
| Cambiare insegna, recapiti e ricevute | SmartAssist → Opzioni → Laboratorio |
| Usare il gestionale da più postazioni | Configurare lo Store e collegare le postazioni all’archivio del negozio |
| Continuare a usare la rete Birdesk attuale | Lasciare deselezionato il server opzionale |
| Ospitare la teleassistenza sul PC del negozio | Selezionare il server opzionale a fine prima installazione |
| Ospitare la teleassistenza su un computer dedicato | Eseguire il solo setup BirdeskServer su quel computer |

Lo Store custodisce schede, anagrafiche e impostazioni. Il server ID mette in contatto i dispositivi. Il relay inoltra il traffico quando la connessione diretta non riesce. Un server configurato per la sola teleassistenza può funzionare senza una copia dell’archivio o un account SmartAssist.

## Personalizzare l’intestazione

1. Accedi come amministratore. In **Opzioni → Laboratorio** verifica ragione sociale, sottotitolo, recapiti, indirizzo e dati fiscali.
2. Premi **Scegli logo**. Usa un PNG o un JPEG fino a 10 MB, preferibilmente orizzontale. SmartAssist ridimensiona l’immagine sul PC e mostra l’anteprima. **Rimuovi** elimina il logo personalizzato al salvataggio.
3. Apri **Link e avviso di ritiro**. Inserisci gli indirizzi HTTPS del sito, dell’assistenza e delle condizioni del laboratorio. Usa link pubblici privi di codici riservati. Se il sito di assistenza manca, il download di Birdesk resta disponibile dal sito del prodotto.
4. Scrivi l’avviso della copia cliente, fino a 500 caratteri. Se lo lasci vuoto viene usato un breve invito a conservare la ricevuta. La modifica del testo non cambia le scadenze degli avvisi in laboratorio.
5. Premi **Salva dati laboratorio**. Controlla l’intestazione e la ricevuta A4 su una scheda di prova. Per provare WhatsApp fermati all’anteprima.

Il nome, il sottotitolo, il logo e i tre indirizzi web sono visibili anche prima dell’accesso. L’identità pubblica è separata dai dati fiscali, dai recapiti privati e dai messaggi. Nei modelli WhatsApp puoi usare `[SHOP]`, `[PHONE]`, `[EMAIL]`, `[WEBSITE]`, `[SUPPORT]` e `[TERMS]`. Ricontrolla eventuali modelli scritti a mano se contengono ancora riferimenti al precedente laboratorio.

L’immagine viene salvata nell’archivio come PNG fino a 640 × 320 pixel e 96 KiB. Il backup completo include la personalizzazione. Se un vecchio backup ne è privo, la personalizzazione locale si conserva soltanto se coincide la partita IVA non vuota dei due archivi. Una rimozione esplicita resta valida al ripristino. I precedenti valori BISPED sono previsti solo per il negozio storico riconosciuto quando mancano le sue impostazioni.

Le impostazioni del laboratorio non cambiano la denominazione del prodotto, il firmatario dei programmi, le licenze, il servizio di aggiornamento o il sito della guida. L’intestazione fiscale della Epson resta quella impostata sul registratore.

## Installare il server su Windows

1. Per un nuovo banco scegli **Configura anche il server di teleassistenza su questo PC** alla fine del setup SmartAssist. La casella è disattivata all’inizio e non compare in un aggiornamento automatico.
2. In alternativa esegui il programma **BirdeskServer-Setup** sul PC dedicato, anche se SmartAssist è già installato su un altro computer. Seleziona **Solo teleassistenza (ID e relay)**. I due programmi hanno installazione e disinstallazione indipendenti.
3. Indica un nome DNS raggiungibile da entrambe le postazioni. L’amministratore della rete deve verificare l’instradamento e le porte del server. Il setup lascia inalterato il firewall. Il nuovo servizio ha avvio manuale. Scegli **Avvia il servizio adesso** quando sei pronto. Per mantenerlo attivo dopo i riavvii verifica il tipo di avvio in Servizi Windows.
4. In **Mostra il profilo per Lite e Technician** trovi `Birdesk-Server.birdesk.json`. Distribuisci soltanto questo profilo pubblico. Verifica separatamente con l’amministratore l’impronta indicata da `Birdesk-Server.public-key.sha256.txt`. Mantieni i dati privati del servizio sul server.

Per un server Linux esiste anche il [profilo relay nativo](../infra/server/README.md). Il file di configurazione client descritto qui è generato dal setup Windows.

## Collegare i due PC

1. Termina le sessioni. In **Lite → Opzioni → Generali** oppure **Technician → Impostazioni → Account e SmartAssist → Server di teleassistenza** scegli **Importa profilo server**. In una versione abbinata al server completo la sezione si chiama **Account**.
2. Accetta la richiesta di Windows con un account amministratore e scegli il file pubblico. Verifica gli indirizzi e l’impronta prima di confermare. Ripeti sul PC che riceve assistenza e su quello del tecnico.
3. Riavvia Windows su entrambi i PC per riallineare il servizio e tutte le copie di Birdesk. Il profilo vale per tutta la macchina, incluse le copie portatili compatibili e il Technician incorporato.
4. Ricontrolla gli ID visualizzati. Prima di usare un collegamento salvato in SmartAssist verifica con il cliente la corrispondenza del PC. Una rete diversa può assegnare lo stesso numero a un altro dispositivo. Aggiorna manualmente le associazioni se necessario.

Ogni rete dedicata tiene separati la rubrica personale e lo storico dei PC salvati, usando l’impronta della chiave pubblica. La sincronizzazione con Birdesk Cloud resta disattivata su queste reti. Per condividere i dispositivi fra colleghi usa la rubrica del laboratorio in SmartAssist. Il profilo non sposta il gestionale e non sostituisce la configurazione delle ore in locale.

Per tornare alla rete fornita col programma scegli **Ripristina predefinito** e riavvia Windows. Ricompare la rubrica della rete originale. Se il profilo è illeggibile il programma chiede di importarne uno valido prima di connettersi. La disinstallazione del server non riconfigura i PC client.

## Collaudo prima della distribuzione

- Installare un banco nuovo con e senza componente opzionale, poi aggiornare una RC28 su una copia di prova. Verificare che l’aggiornamento lasci invariati archivio, servizio e scelta della rete.
- Su una seconda macchina installare soltanto il server, avviare il servizio e conservare l’impronta. Aggiornare e verificare che la stessa impronta sia ancora valida.
- Collegare due PC di prova, con consenso locale, e verificare ID, collegamento diretto e tramite relay, fine sessione e conteggio ore associato allo Store. Ripetere dopo un riavvio.
- Simulare annullamento, file non valido e ritorno alla rete originale. Controllare che una rubrica non mostri dispositivi dell’altra.
- Verificare la stampa su A4 del logo chiaro e scuro, le due copie e il ripristino su archivio separato. Non è richiesta l’emissione di uno scontrino per provare il logo.
- Verificare dimensioni del setup completo, firme dei componenti e aggiornamento dal canale di anteprima prima di abilitare il canale stabile.

Vedi anche le [istruzioni di installazione e manutenzione](../infra/deploy/windows/README.md).
