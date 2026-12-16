# SmartAssist • Backup del negozio

Questa guida riguarda la RC23. Se usi ancora la RC22 consulta [Esportare un archivio](MANUALE.md#esportare-un-archivio).

## Prima configurazione

1. Sul PC che ospita SmartAssist, accedi come amministratore dall'indirizzo locale del servizio. Apri **Opzioni → Archivio, LAN e Servizio → Backup automatico**.
2. In **Chiave di ripristino**, ridigita la password di amministratore, scarica la chiave e custodiscila separatamente dalle copie. Conferma di averla salvata. Chi può leggere la chiave e una copia può ripristinare i dati del negozio.
3. In **Copia su USB o disco esterno**, scegli l'unità rimovibile Windows, controlla la lettera indicata nella conferma e ridigita la password prima di associarla. L'associazione attiva la pianificazione e avvia la prima copia.
4. Attendi che **Ultima copia esterna** riporti la data del backup e l'indicazione USB. Rimuovi l'unità con l'espulsione sicura di Windows e conservala separata dal PC. Per interrompere le copie scegli **Scollega unità**. I file già copiati restano sul supporto.

Il servizio riconosce il volume attraverso il suo identificatore Windows e il numero di serie del file system. Se cambia lettera continua a riconoscerlo. Dopo una formattazione ripeti l'associazione. Se l'unità è assente, il servizio conserva la copia locale e riprova al reinserimento, normalmente entro un minuto. Controlla che l'account del servizio possa scrivere sul supporto.

## Se il disco non compare

Alcuni dischi USB vengono identificati da Windows come fissi. Per questi dischi, per un NAS o da un sistema diverso da Windows usa la procedura manuale.

1. Premi **Esegui ora** se vuoi includere gli ultimi inserimenti e attendi che la data locale si aggiorni.
2. Scarica l'ultima copia automatica nella destinazione esterna. Scegli di nuovo quel file dal supporto, conferma dove l'hai salvato e premi **Verifica e registra la copia**. Usa il PC del servizio o un browser con HTTPS.
3. Il browser calcola l'impronta SHA-256 e invia al servizio soltanto l'impronta. Il confronto verifica il contenuto del file. La destinazione fisica è confermata dall'operatore.

Le esportazioni manuali con una frase scelta dall'operatore restano indipendenti. Per aggiornare la data esterna usa la copia automatica verificata, con la relativa chiave.

## Frequenza e avvisi

- Il servizio SmartAssist crea il primo archivio dopo la configurazione dell'amministratore. Di norma crea una copia ogni **7 giorni**, anche con la finestra chiusa. Si può scegliere la frequenza giornaliera o sospendere la pianificazione. Se il PC è spento alla scadenza, riprova all'avvio del servizio.
- Il PC conserva le ultime **8 copie** in `backups/automatic` nella cartella dati del servizio. La rotazione riguarda solo i file generati da SmartAssist in quella cartella. Sul supporto esterno non vengono eliminate copie in automatico. Controlla periodicamente lo spazio in `SmartAssist-Backups`.
- Da sette giorni senza copia esterna verificata l'amministratore vede un avviso in **Interventi**. Fa fede la data dei dati contenuti nel backup. Confermare oggi una copia vecchia non la rende recente. Il servizio segnala gli errori e conserva la data dell'ultima copia riuscita.
- In rete basta un solo servizio per tutto il negozio. La chiave e l'associazione si gestiscono sul servizio con accesso locale di loopback. Configurale prima di passare a un indirizzo di rete. Una postazione collegata solo via LAN non può scaricare la chiave né associare unità.
- Google Drive resta disattivato nella configurazione standard. L'accesso Google di Technician non abilita copie del gestionale.

## Prova di recupero

Verifica periodicamente una copia in un'installazione isolata. In **Importa / Ripristina Archivio (.bsa)** scegli la copia e usa come frase il contenuto del file della chiave. Lascia disattivata la sostituzione utenti per mantenere l'amministratore di destinazione. Controlla i conteggi, una scheda recente e i PC collegati ai clienti.

**Il ripristino sostituisce i dati presenti.** La copia automatica comprende anagrafiche, schede, [rubrica di negozio](RUBRICA-NEGOZIO.md) e dati necessari al ripristino facoltativo degli operatori. Sono escluse le sessioni di login attive e le chiavi di abbinamento per il conteggio ore. La configurazione delle destinazioni rimane fuori dal file. Dopo l'importazione salva di nuovo la chiave della macchina di destinazione e riassocia l'unità prima di inviarle nuovi dati.
