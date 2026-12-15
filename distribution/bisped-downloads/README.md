# BIRDESK · Pagina prodotto e download / Product page and downloads

Modulo PHP indipendente con presentazione di BIRDESK Lite, Technician e del gestionale SmartAssist, istruzioni per ricevere assistenza, informativa privacy (`privacy.php`), file SEO (`robots.txt`, `sitemap.xml`, `assets/og-preview.png`) e download in italiano e inglese. Può essere servito alla radice di un sottodominio, come `rd.bisped.net`, oppure sotto `/assistenza/`. Legge un catalogo locale firmato a ogni richiesta e mostra automaticamente la versione più recente per ciascun prodotto, piattaforma e architettura.

Il modulo non contiene eseguibili pronti, chiavi o credenziali reali. Il catalogo stabile richiede eseguibili firmati; il canale esplicito `preview` ammette build non firmate, indicate come tali nella pagina. Il gestionale richiede la dichiarazione `data_included: false`. Firma del catalogo, firma Authenticode e collaudo Windows restano verifiche distinte.

## Installazione sul sito

Servono PHP **8.2 o successivo a 64 bit**, estensioni `sodium`, `json` e `hash`, HTTPS già configurato sul sito e accesso alla configurazione del processo PHP. Non servono database, Composer, JavaScript o servizi esterni.

| Percorso di esempio | Contenuto | Accesso |
| --- | --- | --- |
| `/srv/bisped-downloads/app/` | Questo modulo, compresa la cartella `src/` | Lettura per PHP; fuori dalla radice pubblica |
| `/srv/bisped-downloads/config.php` | Copia compilata di `config.example.php` | Lettura per PHP; fuori dalla radice pubblica |
| `/srv/bisped-downloads/releases/` | `manifest.json`, client e sorgenti | Lettura per PHP; scrittura solo per chi pubblica |
| `/var/www/bisped.net/assistenza/` | Solo il contenuto della cartella `public/` | Pubblico tramite HTTPS |

1. Copia il modulo in una directory privata e il contenuto di `public/` nella radice web configurata (`rd.bisped.net` o `/assistenza/`). Conserva insieme `index.php`, `download.php`, `privacy.php`, `bootstrap.php`, `robots.txt`, `sitemap.xml` e `assets/`.
2. Copia `config.example.php` fuori dalla radice pubblica. Imposta `storage_dir` con il percorso assoluto del catalogo e `public_key` con la chiave pubblica Ed25519 Base64 del rilascio. **La chiave privata resta sulla macchina di pubblicazione.**
3. Rendi disponibili al processo PHP queste due variabili d'ambiente:

   ```text
   BISPED_DOWNLOADS_APP=/srv/bisped-downloads/app
   BISPED_DOWNLOADS_CONFIG=/srv/bisped-downloads/config.php
   ```

   Con PHP-FPM si impostano nel pool del sito, ad esempio `env[BISPED_DOWNLOADS_CONFIG] = /srv/bisped-downloads/config.php`. Il gestore dell'hosting deve consentire queste variabili. Se il virtual host serve direttamente la cartella `public/` originale, `BISPED_DOWNLOADS_APP` può essere omessa.
4. Assegna al processo PHP solo il permesso di lettura sui file privati e di attraversamento sulle directory. Il publisher crea directory `0750` e file `0640`: assegna il gruppo di lettura previsto dal tuo hosting senza dare al processo web il permesso di modificare il catalogo. Non esporre `releases/` tramite alias statici.
5. Pubblica il primo catalogo con la procedura successiva. Poi apri `/assistenza/`, prova un download e confronta il digest SHA-256 mostrato con il file scaricato.

Per il menu del sito è sufficiente un collegamento dello stesso dominio:

```html
<a href="/assistenza/">Assistenza remota BISPED</a>
```

Se esiste già una pagina Assistenza da conservare, installa i file pubblici in `/assistenza/download/` e usa quel percorso nel menu. I collegamenti interni al modulo sono relativi. La pagina completa può anche essere inserita in un iframe dello stesso dominio; l'inclusione PHP dentro un template esistente non è necessaria.

## Pubblicazione e aggiornamento

La macchina di pubblicazione richiede inoltre l’estensione PHP `zip` (`ZipArchive`), che non è necessaria al processo web. Il publisher di questo modulo è originale e indipendente. Legge il formato firmato `{payload, signature}` già prodotto dalla pipeline BIRDESK e aggiunge l'archivio dei sorgenti corrispondenti. Non importa codice della pipeline, non firma eseguibili e non esegue programmi esterni.

Dalla cartella del modulo, sulla macchina di pubblicazione:

```sh
php tools/publish.php \
  --release-manifest /private/releases/manifest.json \
  --release-id windows-lite-x64-VERSIONE \
  --release-dir /private/releases \
  --source-archive /private/birdesk-sorgenti-VERSIONE.zip \
  --key-file /private/birdesk-release.key \
  --output /private/bisped-catalogo
```

`--release-id` seleziona **un solo rilascio** Lite, Technician o Store dal catalogo originale. `--key-file` è il file Base64 con seed Ed25519 di 32 byte della pipeline, con permessi `0600`; non è un file PEM. Il catalogo in ingresso deve essere firmato dalla chiave corrispondente. L'output JSON riporta esclusivamente ID pubblici, chiave pubblica e risultato.

Il publisher verifica firma, dichiarazione `code_signed`, dimensione e hash del client. La verifica Authenticode e il collaudo Windows restano responsabilità della pipeline che ha creato il catalogo originale: il modulo PHP non sostituisce quelle verifiche. La firma del catalogo attesta i metadati, mentre il sistema operativo verifica la firma dell'eseguibile.

L'archivio sorgente deve contenere il **codice effettivamente corrispondente al client selezionato**, le istruzioni e gli strumenti necessari alla compilazione, le modifiche e le licenze applicabili. Accetta esclusivamente uno ZIP pubblico generato dalla procedura `scripts/package_source.py`: deve contenere `birdesk/SOURCE_MANIFEST.json` con schema 2 e `private_input_files` esattamente vuoto. Controlla indice, hash e dimensione di ogni membro senza estrarre file, le istruzioni di build e la licenza; rifiuta nomi pericolosi, collisioni di maiuscole/minuscole, link, database operativi e archivi cifrati. Un archivio dati clienti non può essere usato come sorgente. La verifica limita lo ZIP a 25.000 membri, 128 MiB per membro e 2 GiB complessivi decompressi. Non può provare che i sorgenti ricostruiscano quel preciso binario. Il responsabile del rilascio deve controllare questa corrispondenza. Il sorgente può avere una versione di distribuzione diversa dal componente compilato, purché lo contenga correttamente.

La pubblicazione mantiene i rilasci esistenti e le loro associazioni ai sorgenti. ID e nomi dei file sono immutabili: un contenuto diverso richiede un nuovo ID e un nuovo nome. Ripetere lo stesso comando è innocuo. Un lock impedisce due scritture contemporanee; il manifest viene sostituito atomicamente solo dopo la copia e la verifica dei file. Non usare la directory di rilascio originale come output.

Per aggiornare il sito, trasferisci prima gli eventuali nuovi client e sorgenti nella directory privata del server. Trasferisci il nuovo manifest con un nome temporaneo e rinominalo in `manifest.json` **per ultimo, sullo stesso filesystem**. Non modificare file già pubblicati. La richiesta successiva alla pagina visualizzerà il nuovo catalogo, senza riavvio di PHP. Conserva i sorgenti finché i relativi binari sono distribuiti. Questa procedura non carica file sul sito automaticamente.

Un catalogo assente o non valido restituisce HTTP 503; un catalogo valido senza rilasci mostra uno stato vuoto. Non vengono proposti file dimostrativi agli utenti.

## Contratto e protezioni

- Busta Ed25519 con `payload.schema = 1`, `payload.releases` e `payload.sources`. La firma copre il JSON canonico: chiavi ordinate, UTF-8, separatori compatti, array ordinati; i numeri del protocollo sono interi. È compatibile con il contratto BIRDESK esistente.
- Ogni rilascio mantiene `id`, `edition` (`lite`, `technician`, `store`), `version`, `platform`, `architecture`, `file`, `sha256`, `size_bytes`, `published_at`, `code_signed`, e aggiunge `source_id`. Il canale predefinito `stable` richiede `code_signed: true`; `preview` conserva e mostra il reale stato di firma. Store richiede `data_included: false`.
- Ogni sorgente contiene `id`, `file`, `sha256`, `size_bytes`, `published_at`, `license`. Il publisher usa `source-<SHA256>` come ID. La dichiarazione `AGPL-3.0` identifica i sorgenti del prodotto; le altre licenze restano incluse nell'archivio.
- Sono pubblici i rilasci Windows Lite, Technician e Store esplicitamente registrati, con sorgenti associati e stato di firma verificabile. Gli ID non registrati non sono serviti. I file precedenti restano indirizzabili per ID; la pagina mostra il più recente per prodotto, piattaforma e architettura.
- I download accettano esclusivamente un ID registrato. Nomi con percorsi, attraversamenti, percent-escape e link simbolici sono rifiutati. Configurazione e archivio devono essere fuori dalla radice pubblica.
- Il digest SHA-256 completo viene controllato **prima** dell'invio, sullo stesso descrittore usato per il download. I dati sono letti a blocchi; memoria costante. `GET` e `HEAD` sono supportati, i download parziali/range no. Il limite è 2 GiB per file, 1 MiB per manifest e 200 rilasci/sorgenti.
- Risposte senza cache, nessun token nell'URL, nessuna chiamata esterna, nessun cookie o tracciamento del modulo. I log di accesso del sito restano gestiti dall'hosting. Errori pubblici generici; i log PHP riportano solo un codice diagnostico, senza percorsi o chiavi.
- Il web server deve servire PHP correttamente, usare HTTPS e mantenere il processo web senza permessi di scrittura su codice e catalogo. Per file grandi o traffico elevato, dimensiona timeout e limiti di richiesta del sito: ogni richiesta di download calcola l'hash completo. Il server PHP integrato è usato esclusivamente nei test.

## Aggiornamenti desktop

`GET /api/latest.php` mantiene l’elenco per i client precedenti. Il filtro
`?channel=stable` restituisce le ultime versioni stabili firmate per Windows x64.
`?channel=signed` include anche le anteprime firmate. Il filtro si applica al
catalogo verificato prima della scelta della pubblicazione più recente per
edizione. Le edizioni prive di pacchetti compatibili vengono omesse. Un filtro
sconosciuto restituisce HTTP 400.

SmartAssist ricava dal record `editions.store` l’identificativo del download.
Il client controlla inoltre versione, canale, nome del prodotto, dimensione,
SHA-256, firma Authenticode e marca temporale prima di proporre l’installazione.

## Verifica riproducibile

```sh
php tests/run.php
python3 tests/test_http.py
```

Le suite richiedono anche l’estensione PHP `zip`. La seconda suite usa solo la libreria standard Python e avvia PHP su `127.0.0.1` con una porta temporanea. Imposta `PHP_BINARY=/percorso/php` se necessario. I test coprono firma/canonizzazione, tre prodotti nella stessa architettura, anteprime non firmate, Store senza dati, sorgenti obbligatori, percorsi/link, alterazioni dei file, ID immutabili, concorrenza del publisher, HTTP reale, `HEAD`, header, IT/EN e aggiornamento senza riavvio. I dati di prova sono sintetici e non dimostrano una firma Authenticode o il funzionamento remoto del client.

## Licenza

Il codice e la documentazione originali contenuti in **questa directory** sono MIT; vedi `LICENSE`. I client e i sorgenti del prodotto distribuiti attraverso il modulo conservano le proprie licenze, tra cui AGPL-3.0. La licenza del modulo non cambia quella degli eseguibili, del server o delle dipendenze.

---

## English

This independent PHP module serves BIRDESK Lite, Technician and clean SmartAssist Store downloads. It reads a local, signed catalog on every request and displays the newest release for each product/platform/architecture. Stable releases require code signing. Explicit previews may be unsigned and show their signing status; Store releases must declare that no data is included. It requires PHP 8.2+ on a 64-bit platform with sodium, JSON and hash; no database, Composer, JavaScript or remote service is needed.

Keep the application, configuration and release storage outside the website document root. Copy only `public/` into `/assistenza/` (or `/assistenza/download/` if the existing page must be preserved). Set `BISPED_DOWNLOADS_APP` to the absolute module directory and `BISPED_DOWNLOADS_CONFIG` to the private configuration file. Configure the storage path and the Base64 Ed25519 **public** key there. The signing key remains on the offline publisher machine. The PHP worker needs read access and directory traversal, without write access to application code or published files. The existing website supplies HTTPS.

Run the publication command above with one explicitly selected Lite, Technician or clean Store release and its actual corresponding source archive. The input release envelope uses the existing BIRDESK protocol. The offline publisher also requires the PHP `zip` extension. It verifies the signature and artifact hash, and accepts only public source ZIP packages containing `birdesk/SOURCE_MANIFEST.json` schema 2 with an explicitly empty `private_input_files` array. Every member is indexed and hashed without extraction; private data packages, traversal, symlinks, case collisions and encrypted members are rejected. Limits are 25,000 members, 128 MiB per member and 2 GiB total uncompressed. The publisher then adds a signed source mapping and merges it into a separate output catalog atomically. It neither signs executables nor performs Authenticode or Windows acceptance testing; those checks belong to the original release pipeline. Source completeness and correspondence must also be reviewed by the release owner. Technician downloads are public when explicitly published in the signed catalog; unregistered identifiers remain unavailable.

Deploy immutable binaries and source archives first, then atomically replace `manifest.json` last. The next page request shows the updated catalog without restarting PHP. The module does not upload files or modify the live website itself. It ships without real clients, private keys or credentials.

Each download verifies the entire SHA-256 digest before sending any bytes through the same file descriptor. Requests use registered IDs, never file paths. Symlinks and path traversal are rejected. Only `GET` and `HEAD` are supported; there is no range/resume support. A catalog is limited to 1 MiB and 200 releases/sources; each artifact is limited to 2 GiB. Keep appropriate PHP/web-server request limits for the expected file size and traffic. Invalid catalogs fail closed with HTTP 503 and generic public errors. The test suites above use synthetic artifacts and a loopback PHP server; they do not prove a production site's deployment or the remote client's behavior.

All original files in this module are MIT-licensed. Downloaded product binaries and corresponding source retain their own licenses, including AGPL-3.0; this module does not relicense them.
