# Birdesk e SmartAssist · Firma degli eseguibili Windows

[Italiano](#italiano) · [English](#english)

## Italiano

BISP&D S.R.L. mantiene [bispednet/birdesk](https://github.com/bispednet/birdesk). L’account `bispednet` cura lo sviluppo, verifica sorgenti e test ed è l’unico autorizzato ad approvare la firma e la pubblicazione delle release ufficiali.

**Stato al 14 dicembre 2026.** BISP&D ha completato la verifica aziendale Microsoft. Prima di firmare, confermare il nome e lo stato Active del profilo Public Trust. Per la prima attivazione, provare un solo eseguibile di test e controllare il certificato e la marca temporale. La convalida aziendale non certifica alcuna versione del software.

### Chi scarica

- Controlla canale, versione e indicazione di firma del singolo file nella [pagina dei download](https://rd.bisped.net/). Le anteprime `UNSIGNED-DEVELOPMENT` sono destinate alle prove.
- Confronta lo SHA-256 per identificare il file. Verifica separatamente nelle proprietà di Windows il firmatario e la validità della firma digitale. Il digest da solo non identifica l’autore.
- Se manca una firma dichiarata o il digest è diverso, sospendi l’installazione e segnala prodotto, versione e origine del download. Escludi dati dei clienti e codici personali.

### Chi pubblica

1. Compila da una revisione pulita e verificata. Registra commit, versione, modalità di build ed esito del collaudo. Escludi gli archivi dei negozi.
2. Dopo l’approvazione della build, firma i componenti inclusi, i client Lite e Technician e gli installer generati. Con Microsoft Artifact Signing la chiave privata resta nel servizio Microsoft. Usa SHA-256 e marcatura RFC 3161. Il flusso Azure richiede per ciascun file la verifica SignTool, lo stato Authenticode valido, il nome esatto BISP&D S.R.L. e la presenza del certificato di marcatura. La libreria WebView2 mantiene la firma Microsoft. Restano disponibili le modalità archivio certificati di Windows e PFX di processo. Istruzioni in [BUILD.md](docs/BUILD.md).
3. Verifica il risultato su Windows, calcola l’hash dei file finali e completa il collaudo degli stessi file prima della pubblicazione. Imposta lo stato di firma per ogni artefatto. La firma del catalogo riguarda il catalogo stesso.
4. Chiedi un’approvazione separata prima di distribuire i file firmati. Custodisci separatamente materiale di firma e dati operativi. Vedi [Privacy](PRIVACY.md).

## English

BISP&D S.R.L. maintains [bispednet/birdesk](https://github.com/bispednet/birdesk). The `bispednet` account maintains the source, reviews changes and tests, and is the sole approver for official signing and publication.

**Status on 14 December 2026.** BISP&D has completed Microsoft organization validation. Confirm the Public Trust profile name and Active status, then validate one test file before the first production build. Identity validation alone does not certify a software release.

### Downloading a file

Check the channel, version and signing status on the [download page](https://rd.bisped.net/?lang=en). Use `UNSIGNED-DEVELOPMENT` previews for testing only. Match the published SHA-256 to identify the file. Check the Windows signature and publisher separately. Stop if a promised signature is missing or the digest differs. Report the product, version and source without personal or customer data.

### Publishing a release

Build from a clean, reviewed commit. Record the revision, build mode, version and test outcomes. Exclude shop data. For production, use Authenticode with SHA-256 and RFC 3161 timestamps for the inner payloads, Lite and Technician clients, SmartAssist and Birdesk Server installers. The [build scripts](docs/BUILD.md) support Microsoft Artifact Signing, Windows certificate store or process-supplied PFX. Azure signatures must pass SignTool and Authenticode checks with an exact BISP&D S.R.L. common name and a timestamp certificate. Keep signing material private. Approve the production build and publication separately.

Verify each signed file on Windows, hash the final outputs and complete acceptance testing against those exact files. Record digital signature status per artifact. Catalog signatures cover the catalog itself. See the [privacy policy](PRIVACY.md).
