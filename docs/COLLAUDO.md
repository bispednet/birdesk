# Verifiche automatiche e checklist di collaudo

Questo documento descrive le prove automatiche riproducibili sui sorgenti e la
lista di verifica manuale da completare sulle postazioni reali prima della
distribuzione stabile.

Vedi la [verifica SmartAssist del 12 dicembre 2026](VERIFICA-SMARTASSIST.md) per gli esiti, i menu coperti e le prove ancora necessarie.

## Lavorazione e ritiri RC28 in sviluppo

Queste sono prove di accettazione. Usa dati sintetici, due operatori di prova, orologio simulato e destinazioni esterne simulate.

1. Con **Gestione multi-tecnico** attiva, avvia un intervento senza tecnico. Verifica l’assegnazione a chi lo avvia, la riassegnazione e il filtro **Le mie** su entrambi gli account. Azzera i filtri. Prova a salvare da una scheda rimasta aperta sull’altra postazione. Il conflitto deve preservare il lavoro già registrato.
2. Dallo storico apri un **Rientro in garanzia**. Verifica che il collegamento punti a una scheda riconsegnata dello stesso cliente e che PIN, lavori e importi precedenti non siano copiati. Controlla che l’originale rimanga invariato.
3. Simula tre giorni di attesa preventivo. Prova **Accettato** e **Rifiutato** su due schede. Verifica esito, importi e storico. Un passaggio generico in lavorazione non deve registrare consenso. Il giorno dopo verifica che **+ Attività** tolga l’avviso di lavoro fermo.
4. Inserisci un ricambio da ordinare e uno già ordinato. Verifica gli avvisi alla data prevista e, senza data, dopo 15 giorni dall’ordine. Ricevi entrambi. Solo l’ultimo propone di riprendere. Su una vecchia scheda verifica che **Verifica ordine** non inventi una data d’ordine.
5. Registra un invio esterno con data di rientro, riferimento e costo. Alla scadenza verifica l’avviso. Prova a passare direttamente al ritiro e verifica il blocco, poi usa **Rientrato · riprendi**. Il costo esterno non deve essere addebitato automaticamente.
6. Apri la bozza WhatsApp e annulla. Nessun avviso deve risultare inviato. Simula una conferma e prova a ripeterla da una scheda obsoleta. Verifica i richiami prima e dopo 48 ore effettive, anche al cambio d’ora, e al giorno 10. Un appuntamento li sospende fino al giorno concordato incluso. Prova a rimuoverlo.
7. Al giorno 90 registra una telefonata e controlla che resti da inviare l’ultimo sollecito scritto. Al giorno 120 confronta una pratica con sollecito confermato e una senza. Solo la prima passa a verifica. Nessun invio, cambio di stato o smaltimento automatico.
8. Verifica il testo locale senza chiave. Con un simulatore Windows prova **Riformula**, **Ripristina**, risposta tardiva, campi mancanti e modifica manuale durante l’attesa. Controlla che il testo digitato e i valori della scheda non escano dal PC. [Il test nativo](../smartassist/desktop-win/tests/whatsapp_drafts_test.cpp) sostituisce sia Gestione credenziali sia il servizio HTTPS.
9. Confronta report e storico su consegne con più passaggi nella stessa fase, una garanzia gratuita e un preventivo rifiutato. Verifica che il saldo degli apparati pronti resti invariato cambiando periodo. Dopo una vendita Epson simulata, completa un’opportunità aperta senza modificare il documento.
10. In **Opzioni** confronta il menu desktop con la pagina. L’amministratore vede le otto [sezioni](MANUALE.md#opzioni), il tecnico vede **Postazione**, **WhatsApp** e **Account e sicurezza**. Nel browser il tecnico vede solo **Postazione** e **Account e sicurezza**. Verifica che il cambio account aggiorni il menu e che solo l’amministratore possa salvare i testi condivisi.
11. In uno Store senza scelta esplicita, abilita un secondo utente e verifica che compaia **Le mie**. Assegna una scheda e disattiva **Gestione multi-tecnico** da **Laboratorio** come amministratore. Su entrambi i PC verifica che spariscano assegnazioni e filtro e che le nuove lavorazioni restino senza tecnico. Riattiva l’opzione e controlla assegnazioni precedenti e storico.

## Accettazione e stampa A4 RC27

Usa un archivio sintetico. La prova su stampante A4 fisica al banco resta da eseguire.

1. Crea un PC fisso senza marca né modello e un notebook con marca libera. Controlla che i suggerimenti cambino passando a Smartphone e Tablet. In modifica cancella un modello e riapri la scheda.
2. Cerca per marca o categoria. **Tutti i computer** deve comprendere anche una vecchia scheda **Computer**. Verifica i singoli filtri e il riuso dallo storico senza riclassificare la scheda.
3. Parti con **Stampa rapida A4** disattivata. Verifica l’anteprima al salvataggio e con **Stampa** in elenco. Prova sia la stampa sia l’annullamento nel dialogo. In entrambi i casi deve riapparire l’elenco.
4. Attiva la spunta su Windows e scegli la stampante A4. Verifica un solo foglio per comando, sulla coda scelta, anche con una predefinita diversa. Prova **Anteprima A4** dalla scheda. Nel browser con la spunta attiva deve aprirsi il dialogo di sistema.
5. Simula una coda assente e un invio senza conferma. Verifica che l’anteprima resti aperta e che non partano né ristampe automatiche né comandi fiscali.

## Cassa e fatturazione RC26

Prova [il vincolo beni / servizi](CASSA-EPSON.md#verifica-del-tipo-di-reparto) con un archivio sintetico e una Epson simulata. Imposta **2 · ASSISTENZA** e **1 · VENDITA** entrambi come **Beni**.

1. Verifica la spunta attiva su archivio nuovo, dopo migrazione da RC25 e dopo ripristino `.bsa`. Con **Leggi cassa** il reparto 2 deve risultare incompatibile con la manodopera.
2. Togli la spunta, digita 2 per assistenza e 1 per ricambi, salva e riapri le opzioni. Su due schede private a saldo integrale verifica l’avviso, un invio per ciascun pagamento (contanti e carta) e nessuna riprogrammazione.
3. Anche senza vincolo, verifica il blocco con reparti uguali, lettura fallita o gruppo IVA non supportato. Dopo la chiusura simulata cambia il 2 in **Servizi**, rileggi i reparti, riattiva il vincolo e controlla che la riconsegna avvenga senza avviso.

`smartassist/core/src/epson/parameters/programming/tests.rs` verifica il cambio di tipologia con un simulatore HTTP e controlla che restino invariati gli altri campi del reparto. `smartassist/core/src/checkout/department_tests.rs` copre le autorizzazioni, la conferma, il blocco delle modifiche incompatibili sulla Epson e la riconciliazione dopo riavvio. Il test browser comprende cancellazione, doppio clic e risposta persa. Al banco verifica prima la sola lettura e confronta i dati con il registratore. Conferma unicamente un cambio effettivamente richiesto.

I test in `smartassist/core/src/epson.rs` simulano FpMate su loopback. Verificano la lettura dei codici senza emissione, i reparti invertiti, i totali distinti e la perdita della risposta dopo l’invio. `checkout_tests.rs` controlla la riconsegna, l'esclusione dei doppioni, il blocco dopo riavvio e la verifica manuale. `repair_handover.rs` produce una fattura a più righe da validare sullo schema Danea. Per riprodurla imposta `BIRDESK_TEST_HANDOVER_DIR` su una cartella temporanea vuota esistente e controlla `I-lines.xml`.

La suite browser include `checkout-browser.cjs`. La prova con il servizio reale e un archivio temporaneo in `store-browser.cjs` controlla anche la chiusura da una riga filtrata, la conferma da Modifica e la disattivazione Epson dopo il ripristino. Il test Windows `smartassist/desktop-win/tests/easyfatt_test.cpp` sostituisce il programma contabile con un simulatore.

Per accettare la funzione al banco segui la [checklist Epson e Danea](CASSA-EPSON.md#collaudo-prima-delluso-quotidiano). Il superamento dei test locali non certifica la configurazione reale di registratore, POS o gestionale contabile.

## Suite automatiche riproducibili

Tutti i test utilizzano esclusivamente fixture sintetiche e non toccano archivi
operativi reali.

| Ambito | Comando | Copertura |
|---|---|---|
| Strumenti di build e archiviazione | `python3 -m unittest discover -s scripts/tests -p 'test_*.py'` | Archivi sorgenti, builder, dipendenze verificate e pubblicazione |
| Installazione e backup Linux | `python3 -m unittest discover -s tests -p 'test_*.py'` | Staging, aggiornamenti, permessi e ripristino |
| Policy dei client nativi | `python3 -m unittest discover -s clients/policy -p 'test_*.py'` | Configurazione server, chiavi pubbliche e separazione edizioni |
| Configurazione build support | `python3 scripts/verify_build_support.py` | Integrità parametri pubblici di compilazione |
| Portale e server Node | `npm --prefix smartassist/workspace test` e `npm --prefix smartassist/portal test` | Logica gestionale, build frontend e typecheck |
| Portale download PHP | `php distribution/bisped-downloads/tests/run.php` e `python3 distribution/bisped-downloads/tests/test_http.py` | Catalogo firmato Ed25519, sicurezza HTTP, pagine IT/EN e privacy |
| Packaging Windows (PS 5.1 / 7) | `scripts/tests/test_windows_downloads.ps1` e `scripts/tests/test_windows_installer.ps1` | Architettura PE x64, manifest Store puliti, template Inno Setup |
| Client Flutter | `flutter test test/id_formatter_test.dart test/remote_window_fit_test.dart` | Incolla credenziali Lite→Technician e ridimensionamento finestra |
| Server WebSocket relay | `cargo test --locked -p birdesk-relay-engine --lib --test ws_signaling` | Segnalazione WSS, heartbeat e routing pacchetti |

## Checklist di collaudo sul campo (Windows)

Prima di promuovere una release da anteprima (`preview`) a stabile (`stable`),
verificare manualmente sugli eseguibili esatti destinati agli utenti:

1. **Integrità e firma:** controllo hash `SHA256SUMS` e firma Authenticode valida (`Get-AuthenticodeSignature`).
2. **SmartAssist Setup.** Installa su Windows 10/11 x64, avvia il servizio e completa la procedura guidata in SmartAssist Desktop. Crea una scheda con dati sintetici e prova un riavvio del PC. In modalità LAN, verifica anche il browser di una seconda postazione.
3. **Aggiornamento e disinstallazione:** preservazione database locale, identità dispositivo e configurazione durante l'upgrade del setup.
4. **Birdesk Lite ↔ Birdesk Technician:** avvio immediato di Lite senza installazione, copia/incolla diretto di ID e password in Technician, approvazione sessione, adattamento finestra senza barre di scorrimento, riconnessione, trasferimento file, audio e controllo UAC (con servizio opzionale installato).
5. **Server & DNS pubblico:** verifica raggiungibilità HTTPS/WSS su `https://rd.bisped.net/` e risposta regolare del servizio relay.
