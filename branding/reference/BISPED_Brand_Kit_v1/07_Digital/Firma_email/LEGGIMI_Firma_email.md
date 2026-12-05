# Firma email Bisped

## File

- `bisped_firma_email.html`: firma a tabella con stili inline, dati selezionabili, link telefono/email/sito.
- `bisped_logo_firma.png`: logo funzionale trasparente, 1024 px di larghezza, visualizzato a 225 px nella firma.
- `bisped_firma_email_testo.txt`: versione solo testo.

Il logo è visualizzato a 225 px di larghezza, sopra il minimo di 200 px del manuale per la versione positiva. L’altezza è automatica per conservare le proporzioni. Non ridurlo sotto il minimo e mantenere almeno un quarto del lato del simbolo come spazio libero.

Il modello usa Arial/Helvetica per la compatibilità delle email. Il lettering del logo è nell'immagine; i destinatari non devono installare Inter.

## Personalizzazione e inserimento

1. Conservare HTML e PNG nella stessa cartella per controllare l'anteprima locale.
2. Sostituire `[Nome Cognome]` e `[Ruolo]`. Se si aggiungono email personali o recapiti diretti, usare dati aziendali confermati e aggiornare anche i collegamenti `mailto:` o `tel:`.
3. Aprire il file HTML in un browser per la revisione. Inserire la firma nell'editor del proprio client usando la funzione disponibile per il contenuto formattato; alcuni client richiedono l'importazione dell'HTML o la copia della tabella visualizzata.
4. **Risolvere l'immagine prima dell'invio.** Il percorso relativo `bisped_logo_firma.png` serve soltanto per l'anteprima locale. Per l'invio, caricare il PNG su un percorso HTTPS aziendale stabile e sostituire `src`, oppure usare l'inserimento immagine del client quando questo produce un allegato inline/CID. Non usare il percorso del disco locale e non lasciare il percorso relativo nell'email finale. Il pacchetto non carica automaticamente il logo sul sito.
5. Inviare un messaggio di prova a un recapito interno autorizzato. Controllare desktop e mobile, sfondo chiaro e modalità scura, immagini bloccate, collegamenti e risposta/inoltro. Il comportamento dipende dal client e non può essere garantito dal solo HTML.

Non convertire l'intera firma in un'immagine: nome e contatti devono restare disponibili anche quando il logo non viene caricato. La firma non contiene script, pixel di tracciamento o font esterni. Un eventuale host HTTPS del logo riceverà comunque le normali richieste di caricamento immagine dei client.

## Contatti e dati amministrativi

I recapiti generali corrispondono al sito aziendale, consultato il 22 novembre 2026: `https://bisped.net/contatti` e `https://bisped.net/azienda`. Confermarli se si usa il modello in futuro. Eventuali informazioni societarie richieste dall'azienda si aggiungono dall'anagrafica verificata, mantenendo la firma compatta.
