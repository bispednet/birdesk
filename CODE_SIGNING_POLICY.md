# Birdesk e SmartAssist · Firma degli eseguibili Windows

[Italiano](#italiano) · [English](#english)

## Italiano

BISP&D S.R.L. mantiene [bispednet/birdesk](https://github.com/bispednet/birdesk). L’account `bispednet` cura lo sviluppo, verifica sorgenti e test ed è l’unico autorizzato ad approvare la firma e la pubblicazione delle release ufficiali.

Le anteprime Windows dalla RC21 sono firmate con Microsoft Artifact Signing. La firma identifica chi pubblica il file. Il canale **Anteprima** indica che il collaudo è ancora in corso.

### Chi scarica

- Nella [pagina dei download](https://rd.bisped.net/#downloads) controlla la versione e apri **Dettagli** sotto il prodotto per vedere la firma e lo SHA-256. I file `UNSIGNED-DEVELOPMENT` sono destinati alle prove.
- Confronta lo SHA-256 per identificare il file. Verifica separatamente nelle proprietà di Windows il firmatario e la validità della firma digitale. Il digest da solo non identifica l’autore.
- Se manca una firma dichiarata o il digest è diverso, sospendi l’installazione e segnala prodotto, versione e origine del download. Escludi dati dei clienti e codici personali.

### Chi pubblica

Prima di usare un nuovo profilo Public Trust, conferma nome e stato **Active**. Firma un solo eseguibile di prova e controlla certificato e marca temporale.

1. Compila da una revisione pulita e verificata. Registra commit, versione, modalità di build ed esito del collaudo. Escludi gli archivi dei negozi.
2. Dopo l’approvazione della build, firma i componenti inclusi, i client Lite e Technician e gli installer generati. Con Microsoft Artifact Signing la chiave privata resta nel servizio Microsoft. Usa SHA-256 e marcatura RFC 3161. Il flusso Azure richiede per ciascun file la verifica SignTool, lo stato Authenticode valido, il nome esatto BISP&D S.R.L. e la presenza del certificato di marcatura. La libreria WebView2 mantiene la firma Microsoft. Restano disponibili le modalità archivio certificati di Windows e PFX di processo. Istruzioni in [BUILD.md](docs/BUILD.md).
3. Verifica il risultato su Windows, calcola l’hash dei file finali e completa il collaudo degli stessi file prima della pubblicazione. Imposta lo stato di firma per ogni artefatto. La firma del catalogo riguarda il catalogo stesso.
4. Chiedi un’approvazione separata prima di distribuire i file firmati. Custodisci separatamente materiale di firma e dati operativi. Vedi [Privacy](PRIVACY.md).

## English

BISP&D S.R.L. maintains [bispednet/birdesk](https://github.com/bispednet/birdesk). The `bispednet` account maintains the source, reviews changes and tests, and is the sole approver for official signing and publication.

Windows previews from RC21 onwards are signed with Microsoft Artifact Signing. The signature identifies the publisher. A **Preview** is still being tested.

### Downloading a file

On the [download page](https://rd.bisped.net/?lang=en#downloads), check the version and open **Details** under the product for the signing status and SHA-256. Use `UNSIGNED-DEVELOPMENT` files for testing only. Compare the SHA-256 and check the signature and publisher in Windows. Stop if a declared signature is missing or the hash differs. Report the product, version and download source without personal or customer data.

### Publishing a release

Before using a new Public Trust profile, confirm its name and **Active** status. Sign one test executable and verify its certificate and timestamp.

Build from a clean, reviewed commit. Record the revision, build mode, version and test outcomes. Exclude shop data. For production, use Authenticode with SHA-256 and RFC 3161 timestamps for the inner payloads, Lite and Technician clients, SmartAssist and Birdesk Server installers. The [build scripts](docs/BUILD.md) support Microsoft Artifact Signing, Windows certificate store or process-supplied PFX. Azure signatures must pass SignTool and Authenticode checks with an exact BISP&D S.R.L. common name and a timestamp certificate. Keep signing material private. Approve the production build and publication separately.

Verify each signed file on Windows, hash the final outputs and complete acceptance testing against those exact files. Record digital signature status per artifact. Catalog signatures cover the catalog itself. See the [privacy policy](PRIVACY.md).
