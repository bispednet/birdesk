# Sito download Birdesk

[Scarica per Windows](https://rd.bisped.net/#downloads) · [Manuale](https://rd.bisped.net/manuale/) · [PDF italiano](https://rd.bisped.net/manuale/SmartAssist-Birdesk-RC28.pdf?v=cabaee3f48) · [English manual](https://rd.bisped.net/manual/) · [English](#english)

Le guide in `public/manuale/` e `public/manual/` usano gli stessi identificatori per i capitoli. I programmi li usano per aprire l’argomento pertinente con F1. Conserva gli identificatori pubblicati quando aggiorni i testi. Il PDF è una copia italiana con versione nel nome. Pubblica il file prima di collegarlo dalla pagina iniziale e dalle due guide. Verifica il download e confronta l’impronta SHA-256 con quella dell’originale.

**Scarica** avvia il download del prodotto scelto. Se il trasferimento non parte, prova **Mirror** nella stessa scheda, quando disponibile. Le due copie hanno lo stesso nome, la stessa versione e la stessa impronta SHA-256. Per verificare un file, apri **Dettagli**.

## Come viene scelto il download

Il modulo PHP legge il catalogo locale firmato e mostra l’ultima versione di ciascun prodotto per piattaforma e architettura. Il visitatore può scegliere italiano o inglese. Per scaricare non serve un account.

| Stato alla richiesta della pagina | Scarica | Mirror |
| --- | --- | --- |
| Copia GitHub verificata per questa versione | GitHub Releases | Server BISPED |
| Copia assente, non valida, sospesa o scaduta | Server BISPED | Nascosto |
| Catalogo locale assente o non valido | Pagina di errore HTTP 503 | Nascosto |

Il sito sceglie la fonte quando genera la pagina. Se il trasferimento si interrompe nel browser, usa **Mirror**. Gli [aggiornamenti desktop](#aggiornamenti-desktop) gestiscono il secondo tentativo nell’app.

## Installazione sul sito

Per il catalogo servono **PHP 8.2 o successivo a 64 bit**, le estensioni `sodium`, `json` e `hash`, HTTPS e accesso alla configurazione del processo PHP. I download funzionano senza JavaScript, database o servizi esterni. L’area account facoltativa richiede una configurazione separata e un database. Il modulo non contiene eseguibili pronti, chiavi o credenziali.

| Percorso di esempio | Contenuto | Accesso |
| --- | --- | --- |
| `/srv/bisped-downloads/app/` | Questo modulo, compresa la cartella `src/` | Privato, sola lettura per PHP |
| `/srv/bisped-downloads/config.php` | Copia compilata di `config.example.php` | Privato, sola lettura per PHP |
| `/srv/bisped-downloads/releases/` | `manifest.json`, client e sorgenti | Lettura per PHP, scrittura solo per chi pubblica |
| `/var/www/bisped.net/assistenza/` | Solo il contenuto della cartella `public/` | Pubblico tramite HTTPS |

1. Copia il modulo in una directory privata. Pubblica solo il contenuto di `public/`, comprese le sottocartelle, nella radice del sito o sotto `/assistenza/`. Se cambi dominio o percorso, verifica anche gli URL assoluti nelle pagine, in `robots.txt` e in `sitemap.xml`.
2. Copia `config.example.php` fuori dalla radice pubblica. Imposta `storage_dir` con il percorso assoluto del catalogo e `public_key` con la chiave pubblica Ed25519 Base64 del rilascio. **La chiave privata resta sulla macchina di pubblicazione.**
3. Configura le variabili d’ambiente del processo PHP.

   ```text
   BISPED_DOWNLOADS_APP=/srv/bisped-downloads/app
   BISPED_DOWNLOADS_CONFIG=/srv/bisped-downloads/config.php
   ```

   Con PHP-FPM si impostano nel pool del sito, ad esempio `env[BISPED_DOWNLOADS_CONFIG] = /srv/bisped-downloads/config.php`. Il gestore dell'hosting deve consentire queste variabili. Se il virtual host serve direttamente la cartella `public/` originale, `BISPED_DOWNLOADS_APP` può essere omessa.
4. Assegna al processo PHP solo la lettura dei file di configurazione e del catalogo e l’attraversamento delle directory. Lo strumento di pubblicazione crea directory `0750` e file `0640`. Usa il gruppo di lettura dell’hosting. Evita alias statici verso `releases/`.
5. [Pubblica il catalogo](#pubblicazione-e-aggiornamento). Apri la pagina in entrambe le lingue (`?lang=it` e `?lang=en`). Scarica ogni pacchetto e confronta l’impronta SHA-256 con quella riportata nei dettagli.

Per aggiungere la pagina al menu del sito, usa un collegamento al percorso scelto.

```html
<a href="/assistenza/">Assistenza remota BISPED</a>
```

Se mantieni una pagina Assistenza esistente, puoi usare `/assistenza/download/` o incorporare la pagina in un iframe della stessa origine.

## Pubblicazione e aggiornamento

Esegui il comando dalla cartella del modulo sulla macchina di pubblicazione. Qui serve anche l’estensione PHP `zip` (`ZipArchive`). Il processo web può farne a meno.

```sh
php tools/publish.php \
  --release-manifest /private/releases/manifest.json \
  --release-id windows-lite-x64-VERSIONE \
  --release-dir /private/releases \
  --source-archive /private/birdesk-sorgenti-VERSIONE.zip \
  --key-file /private/birdesk-release.key \
  --output /private/bisped-catalogo
```

`--release-id` seleziona **un singolo pacchetto** Lite, Technician o SmartAssist (`store`). Ripeti l’operazione per gli altri prodotti. `--key-file` contiene il seed Ed25519 di 32 byte in Base64, con permessi `0600`. Il catalogo in ingresso deve essere firmato con la chiave corrispondente. L’output JSON riporta ID pubblici, chiave pubblica e risultato.

Lo strumento verifica la firma del catalogo, la dichiarazione `code_signed`, la dimensione e l’impronta del pacchetto. Il responsabile del rilascio verifica separatamente la firma Authenticode e il funzionamento su Windows.

### Archivio dei sorgenti

- Genera lo ZIP pubblico con [`scripts/package_source.py`](../../scripts/package_source.py). Includi il codice del pacchetto, le modifiche, gli strumenti e le istruzioni di compilazione e le licenze. Escludi tutti gli archivi dei clienti.
- Il file `birdesk/SOURCE_MANIFEST.json` deve avere schema 2 e lista `private_input_files` vuota. La verifica controlla indice, dimensione e hash di ogni voce senza estrarla, oltre a istruzioni e licenza. Rifiuta percorsi pericolosi, collisioni tra nomi che differiscono solo per maiuscole e minuscole, link, database operativi e archivi cifrati.
- I limiti sono 25.000 voci, 128 MiB per voce e 2 GiB totali dopo la decompressione.
- Verifica che il codice corrisponda al binario distribuito. Questa verifica spetta al responsabile del rilascio, anche quando il numero di versione del componente differisce da quello della suite.

### Attivazione

La pubblicazione mantiene i rilasci precedenti e i relativi sorgenti. Ripetere il comando con gli stessi file è sicuro. Se il contenuto cambia, assegna un nuovo ID e un nuovo nome. Usa una directory di destinazione distinta da quella di origine. Un blocco impedisce scritture simultanee e il manifest viene sostituito in modo atomico solo dopo la copia e la verifica dei file.

1. Trasferisci i nuovi eseguibili e i loro sorgenti nella directory privata del server. Il comando di pubblicazione prepara solo i file locali. Conserva i file già pubblicati e i sorgenti finché distribuisci i relativi eseguibili.
2. Copia il nuovo manifest con un nome temporaneo. **Per ultimo**, rinominalo in `manifest.json` sullo stesso filesystem. PHP legge il catalogo alla richiesta successiva, senza riavvio.
3. Riscarica i pacchetti dal sito. Verifica versione, firma e SHA-256 di ciascuno, poi controlla che i link della versione precedente funzionino ancora.

## Formato del catalogo e download locali

Il catalogo usa una busta `{payload, signature}` con firma Ed25519. Il JSON canonico usa UTF-8, chiavi ordinate, separatori compatti e numeri interi. Conserva l’ordine degli elementi negli array.

| Campo | Contenuto |
| --- | --- |
| `payload.schema` | `1` |
| `payload.releases` | Fino a 200 voci con `id`, `edition` (`lite`, `technician`, `store`), `version`, `platform`, `architecture`, `file`, `sha256`, `size_bytes`, `published_at`, `code_signed`, `source_id`. SmartAssist richiede anche `data_included: false`. |
| `payload.sources` | Fino a 200 voci con `id` (`source-<SHA256>`), `file`, `sha256`, `size_bytes`, `published_at`, `license`. La licenza `AGPL-3.0` identifica i sorgenti del prodotto. Le altre licenze restano incluse nell’archivio. |

Il canale predefinito `stable` richiede `code_signed: true`. Il canale `preview` ammette anche anteprime senza firma, indicate come tali nella pagina. A parità di prodotto, piattaforma e architettura conta la data `published_at`.

- `download.php` serve solo eseguibili identificati da un ID di rilascio registrato, incluse le versioni precedenti. Rifiuta ID sconosciuti, ID sorgente, percorsi e link simbolici.
- Ogni richiesta `GET` o `HEAD` verifica il file completo **prima** dell’invio sullo stesso descrittore. Il server legge i dati a blocchi, senza supporto per richieste parziali. Prevedi timeout adeguati per i file grandi. I limiti sono 2 GiB per file e 1 MiB per manifest.
- Mantieni HTTPS e assegna al processo web solo la lettura del codice e del catalogo. Usa il server PHP integrato solo nei test.
- Pagina, API ed errori usano `no-store`. La cache Cloudflare è facoltativa per i soli eseguibili firmati. La pagina genera i collegamenti localmente senza interrogare GitHub durante la visita.

## Scaricare da GitHub Releases

1. Pubblica i pacchetti Windows x64 firmati nel catalogo come di consueto.
2. Dopo l’autorizzazione alla pubblicazione, per un’anteprima aggiorna
   `.github/release-mirror.json` su `main` con versione, commit sorgente e
   SHA-256 dei tre file. Il flusso **Publish verified Windows preview** scarica
   gli eseguibili dal sito, verifica le impronte e crea la prerelease
   `vVERSIONE` su `bispednet/birdesk`. In caso di pubblicazione manuale
   allega gli stessi eseguibili con i medesimi nomi e contrassegna le versioni
   `-rc.N` come anteprime. Scegli un solo metodo per versione. Valuta le
   [release immutabili di GitHub](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases)
   prima di pubblicare. Non allegare archivi del gestionale.
3. Esegui il controllo dalla cartella del modulo come utente proprietario
   del catalogo, con PHP CLI e l'estensione `curl`. Usa il percorso della
   configurazione privata del sito e la versione senza la `v` iniziale.

   ```sh
   export BISPED_DOWNLOADS_CONFIG=/home/funoy/birdesk/private/downloads/config.php
   php tools/verify-github.php 2.0.0-rc.23
   ```

Il comando accede alla [API pubblica di GitHub](https://docs.github.com/en/rest/releases/releases#get-a-release-by-tag-name)
senza credenziali. Verifica tag, stato pubblico, canale e metadati dei pacchetti.
Per tutte le edizioni x64 della versione richiesta controlla la copia locale,
riscarica gli eseguibili da GitHub e confronta dimensioni e SHA-256 con il
catalogo. Solo al termine scrive atomicamente `github-mirror.json` accanto a
`manifest.json`. Il file conserva le impronte delle voci verificate di una sola
versione e gli identificativi degli allegati. La pagina ricostruisce i link
dal catalogo firmato e dal nome fisso del repository. Una versione nuova
usa automaticamente BISPED fino al completamento della propria verifica.

### Release già pubblicate e modificabili

Per una release modificabile, `--allow-mutable` esegue la verifica iniziale e scarica gli eseguibili. I controlli successivi con `--refresh` confrontano identificativi e impronte tramite le API pubbliche e controllano la disponibilità di ciascun URL con una richiesta `HEAD`, senza riscaricare i file.

```sh
php tools/verify-github.php 2.0.0-rc.23 --allow-mutable
php tools/verify-github.php 2.0.0-rc.23 --refresh
```

Pianifica il controllo ogni 5 minuti nel crontab dell’utente di pubblicazione, con la stessa configurazione.

```cron
*/5 * * * * cd /home/funoy/birdesk/distribution/bisped-downloads && BISPED_DOWNLOADS_CONFIG=/home/funoy/birdesk/private/downloads/config.php /usr/bin/php tools/verify-github.php 2.0.0-rc.23 --refresh >/dev/null
```

- Se un controllo fallisce, le nuove richieste della pagina usano BISPED. Al primo controllo riuscito il pulsante principale torna a usare GitHub.
- Se compare `mirror_pause_not_saved`, verifica lo stato dell’indice e i permessi di scrittura dell’utente di pubblicazione. Il sito potrebbe usare l’indice precedente fino alla scadenza.
- Se il controllo pianificato smette di partire, l’indice scade un’ora dopo l’ultima verifica riuscita. Il sito torna ai download locali.
- Se cambia un allegato, interrompi il rinnovo, sposta `github-mirror.json` fuori dal catalogo e verifica firma e SHA-256. Per riabilitare la copia ripeti il controllo iniziale. Il rinnovo da solo richiede un indice già verificato.
- Per ogni nuova versione aggiorna il crontab. Se passi a una release immutabile, disattiva il rinnovo dopo aver verificato la nuova versione.

### Cache opzionale per i download diretti e gli aggiornamenti

I client esistenti richiedono una risposta `200` dall'origine registrata.
Il sito mantiene `download.php?id=…` e il campo `download_url` invariati per
gli aggiornamenti. La cache Cloudflare può ridurre anche questo traffico.

1. Con il dominio già servito da Cloudflare, crea una [Cache Rule](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/)
   limitata a `(http.host eq "rd.bisped.net" and http.request.uri.path in {"/download.php" "/assistenza/download.php"})`.
   Seleziona **Eligible for cache** e imposta la durata secondo le intestazioni
   dell'origine. Mantieni **l'intera query string nella chiave della cache**.
   Gli ID distinguono edizione e versione. Escludi da qualunque regola più
   ampia la pagina, le API, gli account, i dati degli utenti e il relay.
2. Nella configurazione privata dei download imposta `'cloudflare_cache' => true`.
   Il server indica una durata di 24 ore tramite [Cloudflare-CDN-Cache-Control](https://developers.cloudflare.com/cache/concepts/cdn-cache-control/)
   solo sui file firmati verificati per ID esatto, con eventuale lingua italiana
   o inglese. I browser continuano a ricevere `Cache-Control: no-store, private`.
3. Riscarica due volte dal dominio ogni URL diretto. Verifica SHA-256,
   nome del file e `CF-Cache-Status` sulla seconda risposta dalla stessa zona.
   Controlla che due ID diversi restituiscano i rispettivi file e che gli errori,
   le API e le pagine di account restino fuori dalla cache. Per un ritiro urgente
   disattiva la regola e svuota gli URL interessati incluse le varianti di lingua.

## Aggiornamenti desktop

`GET /api/latest.php` mantiene l’elenco per i client precedenti. Il filtro
`?channel=stable` restituisce le ultime versioni stabili firmate per Windows x64.
`?channel=signed` include anche le anteprime firmate. Il filtro si applica al
catalogo verificato prima della scelta della pubblicazione più recente per
edizione. Le edizioni prive di pacchetti compatibili vengono omesse. Un filtro
sconosciuto restituisce HTTP 400.

Il catalogo rimane su BISPED. Quando GitHub è verificato per quel file, l’API aggiunge `github_url` e conserva `download_url` per la copia locale. I client aggiornati provano GitHub, poi BISPED se il download fallisce o l’impronta non coincide. Ripartono da zero con la stessa versione. Fino alla RC23 inclusa, le app scaricano direttamente da BISPED.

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

Il codice e la documentazione originali di questa directory usano la [licenza MIT](LICENSE). Eseguibili, sorgenti del prodotto e dipendenze conservano le proprie licenze, tra cui AGPL-3.0.

---

## English

[Download for Windows](https://rd.bisped.net/?lang=en#downloads) · [All releases](https://github.com/bispednet/birdesk/releases)

Choose **Download** under the product you need. If the download fails, use **Mirror** on the same card when available. It serves the same file. Open **Details** to check the SHA-256 digest.

### Hosting

The site reads a signed local catalog and shows the most recently published file for each product, platform and architecture. Stable releases must be signed. Previews may be unsigned and display their signing status. SmartAssist packages must declare that they contain no shop data.

- Use HTTPS and 64-bit PHP 8.2 or newer with sodium, JSON and hash. Downloads work without JavaScript, Composer, a database or external services. Optional accounts need their own configuration and database.
- Keep the application, configuration and catalog outside the document root. Publish only the contents of `public/` at the site root or under a path such as `/assistenza/`.
- Set `BISPED_DOWNLOADS_APP` to the absolute module directory and `BISPED_DOWNLOADS_CONFIG` to the private configuration file. Set the catalog path and Base64 Ed25519 **public** key in that file. Keep the signing key on the publishing machine. Give the web process read access to code and catalog files, and permission to traverse their directories.

### Publishing

1. Install the PHP `zip` extension on the publishing machine. Run the [publication command](#pubblicazione-e-aggiornamento) for each package with its corresponding source ZIP. The publisher checks the catalog signature, file size and SHA-256. The release owner checks source correspondence, Windows Authenticode and the installed product separately.
2. Generate the source ZIP with [`scripts/package_source.py`](../../scripts/package_source.py). It must include `birdesk/SOURCE_MANIFEST.json` with schema 2 and an empty `private_input_files` array. The publisher checks every entry without extracting it and rejects private data packages, unsafe paths, symlinks, case collisions and encrypted members. Limits are 25,000 entries, 128 MiB per entry and 2 GiB total uncompressed.
3. Deploy the binaries and source archives first. Replace `manifest.json` atomically on the same filesystem last. The next request reads the new catalog without a PHP restart. Download the files again and verify the version, signature and SHA-256. Keep previously published files and IDs unchanged.

Local downloads accept registered release IDs over `GET` and `HEAD`. The server verifies the entire file before sending any bytes through the same file descriptor. Limits are 2 GiB per file, 1 MiB per manifest, 200 releases and 200 source archives. An invalid catalog returns HTTP 503. The [test suites](#verifica-riproducibile) use synthetic files and a local PHP server.

### GitHub Releases and updates

The [preview workflow](#scaricare-da-github-releases) uses the version, source commit and hashes in `.github/release-mirror.json`. For manual releases attach the same signed files under tag `vVERSION` in `bispednet/birdesk`. Use one publication method per version.

Run `php tools/verify-github.php VERSION` with PHP cURL and the site's `BISPED_DOWNLOADS_CONFIG`. It checks metadata and downloads each asset to verify the bytes before activating the mirror.

For mutable releases, use `--allow-mutable` for the first check. Schedule `--refresh` every five minutes to check asset IDs, hashes and availability using the API and `HEAD` requests. If a check fails, new page requests use the local server until the next successful check. If the scheduled job stops running, the index expires one hour after the last successful check. To disable GitHub downloads, stop the scheduled job and move `github-mirror.json` outside the catalog.

If you see `mirror_pause_not_saved`, check the index and the publisher's write permissions. The previous index may remain active until it expires.

The BISPED catalog keeps the local `download_url` and adds `github_url` only for a verified copy. Updated clients try GitHub first, then restart the same download from BISPED if transfer or integrity checks fail. Clients up to RC23 still download directly from BISPED. `/api/latest.php?channel=stable` lists signed stable releases and `?channel=signed` also includes signed previews. Optional Cloudflare caching requires a narrowly scoped rule retaining the entire query string.

The original files in this module use the [MIT license](LICENSE). Product binaries, corresponding source and dependencies retain their own licenses, including AGPL-3.0.
