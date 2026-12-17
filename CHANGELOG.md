# Changelog della distribuzione birdesk

## Birdesk e SmartAssist 2.0.0-rc.29 — 2026-12-17

- **Aiuto** e **F1** aprono il manuale alla sezione relativa alla schermata in uso.
- In **Opzioni → Laboratorio** puoi personalizzare logo, sito, assistenza, condizioni e avviso di ritiro. L’intestazione segue il laboratorio anche sul portale e sulle ricevute A4.
- Il server di teleassistenza è facoltativo. Puoi installarlo al termine della prima configurazione di SmartAssist oppure separatamente su un PC dedicato. [Configurazione e profilo dei client](docs/RETAIL.md).
- Lite e Technician accettano un profilo di rete gestito dall’amministratore. Preferiti e computer recenti restano separati per rete. Al cambio di rete verifica gli ID associati ai clienti in SmartAssist.

## Birdesk e SmartAssist 2.0.0-rc.28 — 2026-12-17

- **Opzioni** separa le preferenze personali da quelle del negozio. In **Laboratorio** l’amministratore può attivare o disattivare **Gestione multi-tecnico**. Finché non sceglie, SmartAssist la attiva con almeno due utenti abilitati.
- Con la gestione multi-tecnico attiva, **Interventi** assegna le schede libere a chi inizia il lavoro. Puoi cambiare tecnico dalla riga e filtrare con **Le mie**. Disattivandola conservi assegnazioni e storico. In entrambe le modalità puoi aprire un rientro in garanzia dalla consegna originale.
- La scheda registra attività, risposta al preventivo, ordini e ricezione dei singoli ricambi, invio e rientro da laboratorio esterno. Alla chiusura scegli l’esito e puoi segnare un’opportunità di vendita.
- **Avvisi** segnala anche i richiami a 48 ore e 10 giorni. Registra telefonate e date di ritiro concordate. Restano il sollecito scritto dal giorno 90 e la verifica dal giorno 120. I testi WhatsApp si preparano sul PC in base all’esito e al saldo. Il laboratorio può personalizzarli per evento. Su Windows puoi riformularli con GemRouter su richiesta.
- **Report laboratorio** distingue i tempi di lavorazione, attesa ricambi, laboratorio esterno e ritiro. Mostra anche preventivi, garanzie e saldo ancora da riscuotere sugli apparati pronti.

## Birdesk e SmartAssist 2.0.0-rc.27 — 2026-12-16

- **Ingresso apparato** distingue PC fisso e Notebook. Marca e modello sono facoltativi. Puoi scegliere una marca suggerita per categoria o scriverla. Il filtro **Tutti i computer** include anche le vecchie schede.
- **Stampa rapida A4** salta l’anteprima al salvataggio e dalla lista. Su Windows scegli la stampante della postazione. Nel browser resta il dialogo di stampa. Puoi sempre aprire **Anteprima A4** dalla scheda.

## Birdesk e SmartAssist 2.0.0-rc.26 — 2026-12-16

- In **Cassa e fatturazione** la [verifica del tipo di reparto](docs/CASSA-EPSON.md#verifica-del-tipo-di-reparto) è attiva per impostazione predefinita. Se l’amministratore la disattiva, SmartAssist accetta anche reparti di tipo diverso e avvisa alla riconsegna. La Epson continua a usare il tipo programmato in cassa.

## Birdesk e SmartAssist 2.0.0-rc.25 — 2026-12-16

- In **Cassa e fatturazione → Configura reparti** un amministratore può cambiare la tipologia **Beni / Servizi** sulla Epson FP-81 II RT dopo la chiusura giornaliera. La [guida al banco](docs/CASSA-EPSON.md#cambiare-la-tipologia-di-un-reparto) spiega come abbinare il reparto dopo la verifica.
- Il servizio archivia la configurazione originale, verifica la rilettura e blocca gli invii se l’esito è incerto. L’aggiornamento lascia invariata la configurazione della cassa.

## Birdesk e SmartAssist 2.0.0-rc.24 — 2026-12-16

- **Leggi cassa** mostra matricola, stato, reparti e tasti di pagamento della Epson FP-81 II RT. Chi usa la RC23 deve completare la [configurazione](docs/CASSA-EPSON.md) prima di emettere.
- **Riconsegna** distingue assistenza e ricambi sullo stesso documento e richiede la scelta fra contanti e Bancomat o carta già incassati. Corretto il focus della finestra.
- Accesso SmartAssist e titoli delle sezioni più brevi in italiano e inglese.
- Gli aggiornamenti usano GitHub quando il file è verificato e BISPED come seconda fonte. L’aggiornamento dalla RC23 arriva ancora da BISPED.

## Birdesk e SmartAssist 2.0.0-rc.23 — 2026-12-16

- **Interventi** apre la scheda in consultazione dalla riga. Sono disponibili il cambio di stato rapido, il ripristino dei filtri, lo storico ricambi e il listino modificabile con calcolo del saldo.
- **Opzioni → Generale e Laboratorio → Cassa e fatturazione** permette di configurare lo scontrino Epson FP-81 II RT per i privati e la fattura precompilata Easyfatt per le aziende. L'operatore conferma l'importazione in Danea. La stampa diretta parte disattivata e richiede il collaudo al banco.
- In caso di risposta incerta della Epson, SmartAssist sospende le emissioni fino al controllo del giornale. Un ripristino dell'archivio richiede una nuova verifica prima della riattivazione. Vedi la [guida alla cassa](docs/CASSA-EPSON.md).

- SmartAssist Store crea backup locali cifrati ogni settimana o ogni giorno. Conserva otto copie e segnala all'amministratore quando manca da sette giorni una copia esterna verificata. Sono disponibili associazione di un supporto rimovibile Windows e verifica manuale del file esterno. Google Drive resta disattivato nella configurazione standard.
- In **Teleassistenza → Rubrica negozio**, Ctrl+K apre la ricerca dei PC associati ai clienti per i tecnici collegati allo stesso archivio.
- Due icone basate sul simbolo BISP&D distinguono Birdesk e SmartAssist nella barra delle applicazioni.

## Birdesk e SmartAssist 2.0.0-rc.22 — 2026-12-15

- **Interventi → Avvisi → Cambia stato** seleziona subito il campo Stato anche sui PC che impiegano più tempo a disegnare la finestra. Si può scegliere il nuovo stato da tastiera senza un altro clic.

## Birdesk e SmartAssist 2.0.0-rc.21 — 2026-12-15

- **Aggiornamenti SmartAssist**. Il desktop verifica automaticamente le nuove versioni firmate all’avvio e ogni sei ore. Il tecnico può scaricare in secondo piano e installare dopo aver salvato il lavoro. Il setup verifica l’installazione esistente prima di interrompere il servizio e ne conserva lo stato.
- Le proprietà Windows di Lite e Technician mostrano la versione della suite sia sul portatile sia sul programma interno. SmartAssist include lo stesso Technician firmato. Anche l’installer e il desktop di SmartAssist espongono la versione della suite nei campi testuali e numerici.
- **Interventi → Avvisi** mostra il numero di pratiche da avviare, in lavorazione, in attesa di preventivo o ricambi e di clienti da avvisare, sollecitare o richiamare per verifica. Seleziona un conteggio per aprire il relativo elenco paginato.
- La data di passaggio di stato si conserva quando cambiano le note. Le schede storiche prive di una data certa riportano una stima. Le scadenze di laboratorio sono di 3 giorni dalla presa in carico o dall’inizio della lavorazione, 7 giorni in attesa di conferma e 15 giorni in attesa di ricambi.
- Gli avvisi di ritiro e i filtri usano il calendario italiano dal giorno 90 incluso. La verifica al giorno 120 richiede un sollecito registrato dal giorno 90. Tutte le decisioni e gli invii restano al tecnico.
- Il sistema di build Windows supporta Microsoft Artifact Signing, con controlli sul firmatario e sulla marca temporale. Per ciascun download controlla lo stato di firma dichiarato nel catalogo.

## SmartAssist 2.0.0-rc.20 — 2026-12-14

- La ricevuta riporta il sollecito al 90° giorno, la verifica dopo 120 giorni per i beni non riparati e non ritirati e il collegamento alle [condizioni di assistenza e ritiro](https://bisped.net/ritiro). La firma resta sul foglio del laboratorio.
- Sul banco compare **Ultimo sollecito da inviare** dal giorno 90. Dal giorno 120, se è stato registrato un sollecito dal giorno 90 in poi, compare **Verifica pratica**. L’invio è manuale e la scheda resta aperta per il controllo del tecnico.

## SmartAssist 2.0.0-rc.19 — 2026-12-14

- Il nome del tecnico apre il menu **Account e sicurezza** ed **Esci dall’account**. Uscendo si chiude la sessione e si disattiva l’accesso automatico su questo PC. Se Windows non riesce a rimuovere le credenziali salvate, compare un avviso.
- Nel menu **File** di Windows, **Esci dall’account** riporta alla pagina di accesso. **Chiudi SmartAssist** chiude la finestra e conserva la preferenza di accesso automatico.
- La copia cliente della ricevuta A4 occupa 65 mm e riporta il promemoria di ritiro entro 90 giorni. La copia laboratorio ha 92 mm per le note e uno spazio dedicato alla firma del cliente per accettazione.

## SmartAssist 2.0.0-rc.18 — 2026-12-14

- La firma del cliente resta sulla scheda del laboratorio, sopra il taglio. La copia cliente riporta solo il promemoria di ritiro entro 90 giorni e la richiesta di presentare la ricevuta.
- Elenco, scheda e codici a barre usano lo stesso codice di tracciamento di 15 caratteri. I codici lunghi già stampati restano validi. I codici importati e i progressivi annuali rimangono invariati.
- WhatsApp inserisce il nome del laboratorio anche nei vecchi modelli con `[SHOP_FISCAL_DESCR1]`. Se un campo non è riconosciuto, il tecnico può correggerlo prima di aprire la chat.

## SmartAssist 2.0.0-rc.17 — 2026-12-14

- Con un cellulare valido, **Avvisa via WhatsApp** e **Salva e apri WhatsApp** aprono direttamente la bozza su Windows. Se WhatsApp Desktop non è disponibile viene usato il collegamento web. L’operatore invia il messaggio e conferma l’avviso.
- **Riconsegna** riassume l’apparato e il saldo e chiude la scheda pronta in un solo passaggio. Nessun nuovo stato.
- L’amministratore può configurare separatamente per privati e aziende la preparazione di una vendita al banco o di una fattura da importare in Easyfatt. Il tecnico può cambiare la scelta alla riconsegna. Entrambi i tipi di cliente partono da **Solo riconsegna**.
- Ogni scheda conserva al massimo un file XML, recuperabile dalla riga. L’incasso, la stampa fiscale e l’emissione restano operazioni di cassa.

## SmartAssist 2.0.0-rc.16 — 2026-12-14

- Quando un apparato è pronto, scegli **Salva e apri WhatsApp** dalla scheda oppure **Avvisa via WhatsApp** nell’elenco. Controlla il messaggio, invialo in WhatsApp e premi **Confermo l’invio** in SmartAssist per registrare data, ora e operatore.
- In **Interventi → Stato** trovi **Pronti da avvisare** e **Non ritirati da oltre 90 giorni**. I solleciti lasciano invariata la data del primo avviso. La riconsegna rimuove la scheda da entrambi i filtri.
- Gli interventi già pronti al momento dell’aggiornamento restano senza data di avviso. Lo storico e le impostazioni del negozio sono conservati.

## SmartAssist 2.0.0-rc.15 — 2026-12-14

- In Opzioni puoi regolare lo zoom dell’interfaccia dall’80% al 150% e passare a schermo intero con F11. La stampa resta in formato A4.
- La scheda superiore del laboratorio ha più spazio per scrivere. La ricevuta inferiore del cliente omette gli importi. Entrambe riportano il logo BISP&D e il codice a barre.
- PIN e password sono visibili di default in stampa. In Opzioni puoi disattivare la stampa delle credenziali su questa postazione. Controlla sempre il testo del difetto, che compare su entrambe le copie.
- Il termine di ritiro indicato in ricevuta è di 90 giorni dall’avviso di fine intervento. Il conferimento ai RAEE richiede l’autorizzazione scritta del proprietario secondo la procedura del negozio.

## SmartAssist 2.0.0-rc.14 — 2026-12-14

- SmartAssist Desktop aspetta che la finestra Windows sia pronta prima di aprire il gestionale. Al primo accesso verifica anche quali funzioni offre il programma, così la console integrata e il conteggio locale sono disponibili fin dall’avvio.
- Il setup include Technician rc.13. La copia autonoma rc.13 e Lite rc.10 restano valide.

## SmartAssist e Birdesk Technician 2.0.0-rc.13 — 2026-12-14

- Su Windows Standalone, dopo l’accesso a SmartAssist Desktop, Technician integrato e autonomo registrano ogni accesso desktop riuscito. Il report distingue il totale delle connessioni dal tempo senza sovrapposizioni per tecnico.
- La rubrica attribuisce il cliente all’inizio della sessione. Le connessioni senza un abbinamento si possono associare successivamente. L’addebito richiede ancora verifica e conferma.
- Report laboratorio mostra il valore medio per consegna e confronta due anni per mese con grafici, importi e differenze percentuali. Lo storico importato resta separato.
- Aggiorna anche la copia autonoma di Technician. Lite rimane alla rc.10. La modalità LAN non abilita la registrazione locale.

## SmartAssist 2.0.0-rc.12 — 2026-12-14

- Clienti mostra il totale dei risultati, la pagina corrente, la ricerca e i filtri combinabili. I gruppi segnalati in una revisione si possono consultare per codice.
- Nella scheda cliente e in Teleassistenza puoi associare più ID Birdesk, scegliere il PC, scollegarlo o confermare un cambio di cliente. L’elenco mostra il collegamento rapido solo per clienti con ID.
- Le ore di assistenza remota si trovano sotto il modulo di collegamento. La scheda Richieste è nascosta.
- Report laboratorio confronta ingressi, consegne, valore e permanenza per periodo e per tipo di apparato. Le schede identificate come storico restano fuori dai conteggi fino alla riapertura.
- Il setup conserva gli archivi esistenti. Non unisce clienti e non chiude interventi in automatico. Technician integrato, Technician autonomo e Lite rimangono alla rc.10.

## SmartAssist 2.0.0-rc.11 — 2026-12-14

- Il setup interattivo su postazione singola avvia il servizio dopo la configurazione e verifica che il gestionale risponda. Se il controllo fallisce, mostra un errore e lascia disponibili gli strumenti di ripristino.
- A servizio fermo la schermata di recupero permette di avviare SmartAssist, riprovare la connessione e aprire la gestione del servizio. Segnala anche l'annullamento della richiesta di Windows.
- L'aggiornamento riguarda il solo SmartAssist. Il Technician integrato, il Technician autonomo e Lite rimangono alla versione 2.0.0-rc.10.

## 2.0.0-rc.10 — 2026-12-14

- Il setup SmartAssist Windows della suite contiene la stessa edizione Technician disponibile separatamente. La console si può aprire dentro il gestionale o in una finestra separata.
- Technician riattiva SmartAssist locale. Se manca, propone download, configurazione LAN e nuovo tentativo.
- In SmartAssist i campi password sono leggibili, l’accesso automatico è facoltativo e il campo PIN resta fuori dalle ricevute. Le schede mantengono il contesto durante il passaggio a Technician.
- Migliorati stato del servizio Birdesk, gestione delle password, icona di notifica e confronto delle versioni. Per il collaudo vedi [Windows](docs/BIRDESK-WINDOWS.md).

## 2.0.0-rc.3 — 2026-12-06

- Installer Windows SmartAssist e Birdesk Server, con servizi SCM e conservazione dei dati.
- Build, installazione, aggiornamento e backup nativi su Linux.
- ZIP separato per importare clienti e interventi, con manifest e verifica di integrità.
- Modulo PHP autonomo per Assistenza su bisped.net e catalogo delle nuove release.
- Interfacce e cataloghi limitati a italiano e inglese; rimossi 51 cataloghi inutilizzati.
- Guide operative consolidate e archivio sorgente separato da dati e risultati di build.
- MIT per i nuovi componenti indipendenti; mantenute le licenze del motore e delle dipendenze.

La distribuzione contiene i sorgenti per generare i pacchetti. Le build e i
collaudi effettivamente eseguiti sono distinti in `docs/COLLAUDO.md`.

## 2.0.0-rc.2 — 2026-12-05

Audit e refactoring di autenticazione, migrazioni, frontend, trasporto e distribuzione. Le verifiche applicative di questa revisione sono datate 5 dicembre 2026.

### Sicurezza e dati

- Applicazione effettiva MFA obbligatoria e sessioni di sola iscrizione.
- Cambio password, rigenerazione recovery, revoche e chiusura delle race di autenticazione.
- Blocco dei percorsi proxy legacy che aggirano policy account/pubblicazione.
- Import `.bsa` con staging, verifica, rekey, journal/rollback e coordinamento della manutenzione.
- Lock dei data directory e bootstrap conservativo delle chiavi; segreti CLI da file privati.
- Dipendenze Rust aggiornate, DTLS con backport crittografico, librerie native con provenienza verificabile; selezione esplicita di libsodium aggiornata.

### Funzioni e affidabilità

- Ticket pubblici idempotenti, tracking POST, paginazione/ricerca/conteggi completi.
- Protezione da risposte obsolete dopo logout e invii UI duplicati; messaggi sugli esiti incerti.
- Conflitti di modifica delle schede, data di chiusura e report in batch.
- Buffer audio isolati per sessione e gestione corretta dei frame multicanale.
- Supervisione e shutdown coordinati; pool/client riutilizzati e limiti di rete.

### Build e operatività

- Staging esplicito degli asset incorporati, ETag e cache.
- Profili configurazione monolite/Store, TLS/MFA predefiniti LAN.
- Pacchetto sorgente privo di dati operativi; manifest SHA-256 e fixture pubbliche verificate.
- Pubblicazione release serializzata e gate di accettazione rigorosi.
- Runner ripetibile, test HTTP/browser/crypto, report migrazione ed istruzioni di produzione corrette.

La revisione non include installer firmati né sostituisce l'accettazione su Windows, il deployment TLS e il ripristino dell'infrastruttura definitiva. Store e relay separati non sono descritti come equivalenti all'integrazione del monolite.
