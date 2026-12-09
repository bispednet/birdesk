# Aggiornamenti, backup e ripristino

## Aggiornamenti Windows

Conservare il pacchetto della versione in uso e fare un backup prima di eseguire
il nuovo setup dello stesso prodotto. Il programma di installazione ferma il
servizio e sostituisce i binari; conserva database, identità, configurazione e
credenziali. La disinstallazione preserva i dati per consentire reinstallazione
o recupero. Non cancellare manualmente la directory dati durante un aggiornamento.

Dopo l'aggiornamento verificare avvio del servizio, accesso al gestionale, MFA,
ricerca di un cliente, apertura di un intervento e connessione remota, se prevista.
Un ritorno al vecchio eseguibile non annulla le migrazioni del database: ripristinare
un backup compatibile se cambia lo schema.

## Aggiornamenti Linux

Usare il nome del profilo installato: `monolith`, `store` o `relay`.

```sh
sudo systemctl stop birdesk-monolith.service
sudo python3 scripts/backup_native.py backup --profile monolith \
  --output /backup/birdesk/monolith-prima-aggiornamento
sudo python3 scripts/install_native.py update --profile monolith \
  --bundle /percorso/nuovo-bundle
sudo python3 scripts/install_native.py start --profile monolith
sudo systemctl status birdesk-monolith.service
```

La configurazione installata non viene sostituita dal file di esempio di una
nuova release. Prima di tornare al binario precedente verificare la compatibilità
dei dati; il comando `rollback` richiede esplicitamente
`--acknowledge-database-compatibility` e non ripristina il database.

## Backup completo

Fermare il servizio e conservare insieme:

- l'intera directory dati, incluse identità, chiavi, database e file WAL;
- la configurazione originale che contiene le chiavi per leggere i dati;
- configurazione del proxy, certificati/CA e informazioni della release installata;
- le chiavi di firma delle release, custodite separatamente dai server pubblici.

Su Linux `backup_native.py` copia dati e configurazione del profilo, aggiunge
il frammento Caddy quando presente e genera un inventario con hash. Rifiuta
un processo attivo sulla directory e rifiuta di sovrascrivere una destinazione.
Il risultato è una **directory privata non cifrata**: conservarla su un supporto
protetto/cifrato. La CA e lo stato globale di Caddy vanno salvati separatamente.

Su Windows fermare il servizio e fare una copia completa delle directory dati e
configurazione indicate dal setup; mantenere gli ACL privati. Il solo eseguibile
o il solo file del CRM non sono sufficienti per ripristinare il sistema.

Gli archivi SmartAssist `.bsa` servono a esportare/importare il dominio gestionale.
Possono includere gli utenti se richiesto, ma non rappresentano il backup di
ogni database del server, dell'identità remota o dei certificati HTTPS.

## Ripristino Linux verificato

Il comando ripristina una copia in una directory **nuova**, per consentire il
controllo prima della sostituzione del servizio:

```sh
sudo python3 scripts/backup_native.py restore \
  --backup /backup/birdesk/monolith-prima-aggiornamento \
  --destination /ripristino/birdesk-verificato
```

L'inventario e ogni digest vengono verificati; file inattesi, link o contenuti
alterati bloccano l'operazione. I file risultanti mantengono permessi privati.
Il comando non avvia processi e non sovrascrive i dati operativi.

Con il servizio fermo, il sistemista riporta dati e configurazione nei rispettivi
percorsi, ripristina l'account proprietario e verifica hostname, chiavi e versione
del binario. Per dati già ripristinati la procedura di avvio prevede
`--use-existing-data`. Non usare `--initialize-empty` per recuperare un negozio.

## Nuove versioni sul sito

La procedura del modulo PHP pubblica insieme pacchetto Lite, sorgenti corrispondenti
e catalogo firmato. Caricare il nuovo catalogo solo dopo i file cui si riferisce.
La pagina mostra le versioni del catalogo corrente e serve soltanto file con
digest verificato. Seguire il [manuale del modulo](../distribution/bisped-downloads/README.md).

Il database dei clienti non va nell'archivio delle release. Il pacchetto Technician
va distribuito agli operatori attraverso il canale riservato.
