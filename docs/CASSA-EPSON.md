# Riconsegna con Epson FP-81 II RT e Danea Easyfatt

**RC26, anteprima da collaudare al banco.** Le installazioni esistenti conservano la scelta del documento. La stampa diretta parte disattivata. Il servizio di negozio comunica con la Epson. L'app Windows del tecnico apre Easyfatt. I due percorsi sono alternativi per la stessa riconsegna.

## Al banco

| Caso | Azione | Risultato atteso |
| --- | --- | --- |
| Privato, contanti ricevuti | **Riconsegna** → **Contanti · Emetti** | Un documento sulla Epson, poi numero e chiusura Z nella scheda riconsegnata. |
| Privato, POS già approvato | **Riconsegna** → **Bancomat / carta · Emetti** | Un documento con pagamento elettronico. SmartAssist non addebita la carta. |
| Azienda | **Riconsegna** → **Riconsegna e apri fattura** | Si apre l'importazione Easyfatt. Controlla intestatario e importi e premi **Importa** in Danea. Completa lì l'emissione. |
| Acconto, pagamento misto, più aliquote o gestione particolare | Scegli **Solo riconsegna** e gestisci il documento alla cassa. | SmartAssist registra la consegna. Per un acconto o un totale nullo propone soltanto questa scelta. |

Il pulsante di pagamento **emette un documento reale** se la Epson è configurata e pronta. Il totale indicato sul pulsante è l'intero importo. Non usare SmartAssist e un'altra postazione o Easyfatt per comandare lo stesso registratore nello stesso momento. Non registrare la stessa vendita due volte.

Il riepilogo consente di rivedere lavorazioni e prezzi. Le descrizioni a pagamento saranno visibili al cliente. Usa nomi brevi, senza informazioni personali, PIN o note di laboratorio. Le voci gratuite rimangono in scheda. Il listino distingue **Assistenza** da **Ricambi**. Il montaggio è manodopera, il pezzo è vendita. Se una vecchia riga non ha tipo, sceglilo alla riconsegna. Con il solo totale indica la quota ricambi. Ad esempio, su 105 € con 75 € di ricambi il servizio assegna 30 € all’assistenza. Le quote a zero non vengono stampate. Il servizio controlla nuovamente importo, stato e versione prima di procedere.

Anche la chiusura dall'elenco e dall'editor passa dalla cassa quando la categoria ha un documento predefinito. Annullando dopo il salvataggio dei lavori la scheda resta **Pronta per il ritiro**. Una scheda con documento Epson confermato è consultabile. Eventuali rettifiche fiscali vanno gestite alla cassa.

## Configurazione iniziale

Accedi come amministratore e apri **Opzioni → Generale e Laboratorio → Cassa e fatturazione**.

1. Per **Privati** scegli **Scontrino fiscale · Epson RT**. Inserisci l’IPv4 privato della Epson, senza porta né percorso. Usa il numero operatore assegnato alla postazione (1–12).
2. A cassa libera, in **Registrazione**, premi **Leggi cassa**. Controlla la matricola rilevata. Il codice 00112 indica modalità Z. La lettura non stampa, non programma la cassa e non interroga le credenziali degli operatori.
3. Scegli il reparto **Assistenza** fra i servizi e **Vendita** fra i beni. Controlla le aliquote programmate. **Altri reparti** carica la pagina successiva. Seleziona i codici di **Contanti** e **Bancomat / carta** come definiti in cassa. Per i contanti il codice 0 indica il totalizzatore standard e i codici 1–5 sono programmabili. Per la carta sono ammessi i codici 1–10. Il codice del tasto è distinto dal metodo che sceglierai a ogni incasso. Se la lettura è incompleta, verifica i dati con il manutentore. Evita numeri presunti.
4. Anche se avevi già attivato Epson nella RC23, conferma i due reparti e i codici. Le vendite dirette restano bloccate finché la configurazione è incompleta.
5. Per **Aziende** scegli **Fattura · Easyfatt** e immetti il codice IVA esatto della tabella Danea e la relativa percentuale. Abilita l'apertura automatica. Sul PC Windows, se il rilevamento fallisce, usa **Scegli Easyfatt su questo PC** e seleziona l'eseguibile installato. Il percorso riguarda quel profilo Windows. **Rileva automaticamente** ripristina la ricerca.
6. Premi **Salva opzioni di cassa**. Le preferenze di negozio valgono per i tecnici collegati a quello stesso servizio. Per disattivare la stampa seleziona **Solo riconsegna** per i privati e salva.

Uno stesso documento può contenere righe di entrambi i reparti. Prima dell’invio SmartAssist rilegge ogni reparto utilizzato. Se un reparto è illeggibile o il gruppo IVA non è supportato, gestisci il documento in cassa. La comunicazione FpMate avviene sulla rete privata dal servizio locale. Non esporre la stampante a Internet. Un'altra applicazione può interferire tra la verifica e la stampa. FpMate può annullare un documento già aperto all'inizio di una nuova vendita. Riserva la Epson a una sola operazione per volta. SmartAssist non esegue chiusure giornaliere, resi, annulli o comandi di addebito POS.

Sono accettate fino a 40 righe positive, con descrizioni Epson di massimo 38 caratteri compatibili con il registratore. Se i contanti richiedono arrotondamento a cinque centesimi gestisci l'operazione direttamente in cassa. L'importo in carta può comprendere singoli centesimi. Non scegliere carta per aggirare un impedimento sui contanti.

## Verifica del tipo di reparto

**Differenziazione beni / servizi vincolante** è attiva nelle nuove installazioni, passando dalla RC25 o precedenti e dopo il ripristino di un archivio `.bsa`. SmartAssist richiede **Servizi** per la manodopera e **Beni** per i ricambi.

Per abbinare temporaneamente un reparto di tipo diverso, togli la spunta, scegli o digita i due numeri distinti e premi **Salva opzioni di cassa**. In **Riconsegna** l’avviso **Reparti manuali** mostra gli abbinamenti. Per un privato che ha pagato l’intero importo puoi emettere con **Contanti** o **Bancomat / carta** senza conferme aggiuntive.

**La Epson usa il tipo programmato in cassa.** Se il reparto **2 · ASSISTENZA** è ancora di tipo **Beni**, anche la manodopera inviata al 2 viene registrata come bene. Il reparto **1 · VENDITA** resta dedicato ai ricambi. Dopo la chiusura correggi il tipo del 2 con **Configura reparti** e riattiva la spunta.

## Cambiare la tipologia di un reparto

**Configura reparti** modifica la Epson per tutte le postazioni che la usano. **Salva opzioni di cassa** aggiorna gli abbinamenti in SmartAssist. L’installazione conserva gli abbinamenti e lascia invariata la Epson.

1. Dopo la normale chiusura giornaliera riporta la cassa in **Registrazione** e lasciala libera. Procedi prima di emettere vendite, resi o annulli. Evita l’uso contemporaneo da altri programmi.
2. Entra come amministratore in **Opzioni → Generale e Laboratorio → Cassa e fatturazione**. Con Epson attiva, verifica che indirizzo, operatore e matricola siano salvati. Se manca la matricola, usa **Leggi cassa** e salva le opzioni.
3. Premi **Configura reparti**. Controlla la matricola, il numero del reparto, il nome, l’IVA e la destinazione effettiva del reparto. Per esempio, se il 2 è riservato alla manodopera e risulta **ASSISTENZA · Beni**, premi **Cambia** sulla sua riga.
4. Controlla **Beni → Servizi** e l’IVA invariata. **Conferma sulla cassa** invia la modifica reale. Attendi la verifica. Se il reparto è già di tipo **Servizi**, salta la modifica.
5. Premi **Leggi cassa**, riattiva **Differenziazione beni / servizi vincolante** se l’avevi disattivata e controlla i due reparti e i metodi di pagamento. Premi **Salva opzioni di cassa**. Verifica gli abbinamenti anche negli altri gestionali che usano quel reparto.

**Se il comando è disabilitato**, consulta il motivo nella finestra. Non si può rendere incompatibile un reparto già assegnato alla vendita o all’assistenza. La giornata aperta, una cassa occupata e i formati non verificabili impediscono la modifica. La modalità Z da sola non attesta la chiusura.

**Se manca la conferma**, evita un secondo invio. Riapri **Configura reparti** per un confronto in sola lettura. Se richiesto attendi 30 secondi e rileggi. SmartAssist conserva i parametri originali nel database privato e sospende l’emissione diretta, nuove modifiche e il ripristino dell’archivio finché la verifica è in sospeso. Se i parametri non corrispondono né a quelli originali né a quelli attesi, fai verificare il reparto sulla Epson. Il ripristino di un backup SmartAssist non riprogramma il registratore.

Riferimenti nei [manuali Epson FP-81 II RT](https://www.scontrinosmart.it/it/fp81ii/documents), Manuale Operatore §§ 11.2 e 11.2.9, Communication Protocol pp. 211–213 e 258, guida ePOS § 5.9.16.

## Se la stampa si interrompe

- **Errore prima dell'invio**. La scheda rimane pronta. Controlla lo stato indicato, il rotolo, la matricola e il reparto. Correggi la causa prima di procedere.
- **Esito incerto o risposta persa**. Evita un secondo invio. Riapri la scheda e controlla se il riferimento è già presente. Se l'operazione è sospesa, le successive emissioni dirette sono bloccate anche dopo il riavvio. L'amministratore confronta numero della scheda, ora, importo e pagamento con il giornale Epson. Attendi che il registratore abbia terminato, verifica l'eventuale documento ancora aperto e risolvi ogni dubbio con il manutentore.
- In **Cassa e fatturazione** registra l'esito. Se emesso, riporta data, numero documento e numero Z. Se hai accertato che non è stato emesso alcun documento, seleziona **Non emesso**. Aggiungi una nota, conferma la verifica e premi **Registra esito**. La prima scelta completa la riconsegna, la seconda consente di ripartire dalla scheda pronta. Nessuna delle due ristampa o annulla documenti.
- **Ripristino di un archivio**. Risolvi le operazioni sospese prima di sostituire i dati. Il ripristino disattiva la Epson. Confronta con il giornale tutte le operazioni successive alla data del backup, comprese le schede che risultano di nuovo aperte. Verifica anche gli import già effettuati in Easyfatt. Riattiva la Epson solo dopo il confronto.

## Fatture e recupero dei file

L'anagrafica deve coincidere con l'intestatario della scheda. Inserisci un codice cliente Danea verificato oppure una partita IVA italiana o un codice fiscale utilizzabile. Un errore di preparazione lascia la scheda pronta. Per una fattura corretta controlla anche indirizzo, dati di recapito elettronico, aliquota, numerazione e pagamento in Easyfatt.

La riconsegna e la creazione della bozza Easyfatt-Xml avvengono insieme. L'importazione successiva è gestita da Danea. SmartAssist non presume che il documento sia stato importato, pagato o inviato allo SdI. Il file usa prezzi IVA inclusa, le righe confermate e il riferimento alla scheda. Non movimenta articoli di magazzino.

L'app Windows cerca Easyfatt tramite associazione .DefXml, registro e cartelle programmi. Verifica il prodotto e la firma dell'eseguibile. Le copie temporanee sono riservate al profilo Windows, sotto `%LOCALAPPDATA%\Birdesk\SmartAssist\Easyfatt`. Quelle più vecchie di 24 ore vengono eliminate al successivo avvio o passaggio. Dal browser o se il programma è assente, è disponibile il download XML. In caso di esito di apertura incerto verifica prima in Danea, poi recupera il file originale con **Scarica XML** dalla scheda e usa **Utilità → Importa documenti Easyfatt-Xml**. Conserva con cura i file scaricati manualmente.

## Collaudo prima dell'uso quotidiano

1. Controlla su un archivio Danea di prova la versione abilitata all'importazione Easyfatt-Xml, l'apertura da SmartAssist Desktop, l'abbinamento cliente e due lavorazioni con prezzi diversi. Non inviare il documento allo SdI durante il collaudo.
2. Conferma con il manutentore della Epson reparti, operatore e codici di pagamento. Verifica matricola e stato a cassa libera. I test automatici usano un simulatore e non sostituiscono il collaudo del registratore. La modalità di addestramento non è accettata dal percorso di emissione.
3. Confronta le prime operazioni reali autorizzate con il giornale del registratore, il POS e la scheda. Non generare vendite fittizie per provare la connessione.

Riferimenti tecnici per il banco e lo sviluppo sono il [manuale Epson FP-81 II RT](https://support.epson.net/publist/bsmanual.php?lang=EN&model=FP-81II+RT), la [guida Epson ePOS Rev. U](https://www.scontrinosmart.it/it/fp81ii/documents/epos-fiscal-print-solution-dev-guide), il [protocollo Epson](https://www.scontrinosmart.it/it/fp81ii/documents/communication-protocol), il [formato Danea](https://www.danea.it/software/easyfatt/xml/documenti/), le [edizioni con trasferimento XML](https://help.danea.it/easyfatt/Trasferire_documenti_in_formato_Easyfatt-Xml.htm) e la [procedura di importazione](https://help.danea.it/easyfatt/Importazione_dei_documenti.htm).
