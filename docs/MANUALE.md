# Uso di SmartAssist e Birdesk

## Primo accesso al gestionale

Aprire SmartAssist dal collegamento installato oppure dall'indirizzo del server
del negozio. Completare il primo accesso, impostare l'autenticazione a due fattori
e conservare i codici di recupero. Creare account personali per gli operatori e
verificare intestazione e recapiti del punto vendita dopo un'importazione.

Interfaccia, tema chiaro/scuro e lingua italiano/inglese sono disponibili nelle
impostazioni. Un codice lingua non supportato viene riportato all'inglese.

## Clienti e interventi

Il gestionale comprende anagrafica clienti, ricerca, rilevamento dei duplicati,
schede di riparazione, stati di lavorazione, preventivo, anticipo, importo finale,
note, storico e stampa. I dati originali sono conservati durante la migrazione,
compresi campi aggiuntivi e valori vuoti.

Usare gli account autorizzati per consultare i PIN dei dispositivi: non sono
esposti nel tracking pubblico. L'importazione cifra i PIN strutturati nella copia
gestita dal programma; il database legacy e gli eventuali segreti nelle note
richiedono comunque protezione.

## Teleassistenza

**Cliente finale:** avvia Birdesk Lite, comunica ID e password al tecnico oppure
segue la richiesta di assistenza. Lite riceve connessioni e non presenta una
funzione per collegarsi ad altri computer. La password temporanea ruota secondo
il ciclo del client; l'installazione del servizio non abilita di per sé accesso
non presidiato.

**Tecnico:** usa Birdesk Technician per avviare connessioni, consultare la rubrica
e aprire il gestionale. È possibile collegarsi senza avere già associato il
dispositivo a un cliente e completare l'associazione successivamente.

L'ID e la chiave del dispositivo sono persistenti: vanno conservati durante gli
aggiornamenti. Un reset o una clonazione della configurazione può richiedere una
nuova identificazione. Sono previste più sessioni; il collaudo dei pacchetti
verifica il comportamento effettivo sulle postazioni.

## Ore, report ed esportazioni

Nel monolite, gli eventi remoti firmati alimentano le sessioni e i tempi di
assistenza. Gli operatori vedono i propri report; l'amministratore gestisce i
consuntivi, conferma i valori e consulta i totali per cliente e tecnico.

La conferma dei consuntivi precede l'esportazione contabile. Sono disponibili
CSV ed XML Easyfatt; verificare codici IVA, dati cliente e numerazione nel
gestionale contabile prima dell'uso operativo. La chiusura della registrazione
contabile non interrompe la connessione remota: usare il comando di disconnessione
del client per terminare il controllo del PC.

Store autonomo gestisce il negozio e i suoi archivi. Un relay affiancato a Store
non aggiunge automaticamente registrazione sessioni, enrollment o unione dei
report: queste funzioni integrate usano il monolite.

## Password, esportazione e aggiornamenti

Cambiare la password dalle impostazioni dell'account e rigenerare i codici di
recupero dopo un ripristino che lo richieda. L'amministratore può esportare e
importare archivi SmartAssist `.bsa`; l'operazione non sostituisce il backup
completo del server descritto in [MANUTENZIONE.md](MANUTENZIONE.md).

Per aggiornamenti del programma usare i pacchetti consegnati dal sistemista e la
pagina Assistenza BISPED. I download non avviano installazioni automatiche sulle
postazioni.
