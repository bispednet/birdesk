# Birdesk e SmartAssist · Firma degli eseguibili Windows

[Italiano](#italiano) · [English](#english)

## Italiano

BISP&D S.R.L. mantiene [bispednet/birdesk](https://github.com/bispednet/birdesk). L’account `bispednet` cura lo sviluppo, verifica sorgenti e test ed è l’unico autorizzato ad approvare la firma e la pubblicazione delle release ufficiali.

**Stato al 12 dicembre 2026.** La convalida dell’identità aziendale per Microsoft Artifact Signing è in corso. La configurazione del profilo Public Trust e la prova della firma restano da completare. Consulta la [procedura Microsoft](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart) per i passaggi del portale.

### Chi scarica

- Controlla canale, versione e indicazione di firma del singolo file nella [pagina dei download](https://rd.bisped.net/). Le anteprime `UNSIGNED-DEVELOPMENT` sono destinate alle prove.
- Confronta lo SHA-256 per identificare il file. Verifica separatamente nelle proprietà di Windows il firmatario e la validità della firma digitale. Il digest da solo non identifica l’autore.
- Se manca una firma dichiarata o il digest è diverso, sospendi l’installazione e segnala prodotto, versione e origine del download. Escludi dati dei clienti e codici personali.

### Chi pubblica

1. Compila da una revisione pulita e verificata. Registra commit, versione, modalità di build ed esito del collaudo. Escludi gli archivi dei negozi.
2. In produzione firma con Authenticode i componenti proprietari previsti dalla build, i client Lite e Technician e i setup SmartAssist e Birdesk Server. Usa SHA-256 e marcatura temporale RFC 3161. Gli script correnti accettano il riferimento a un certificato Windows o un PFX fornito al processo. Istruzioni in [BUILD.md](docs/BUILD.md).
3. Verifica il risultato su Windows, calcola l’hash dei file finali e completa il collaudo degli stessi file prima della pubblicazione. Imposta lo stato di firma per ogni artefatto. La firma del catalogo riguarda il catalogo stesso.
4. Custodisci separatamente materiale di firma e dati operativi. Vedi [Privacy](PRIVACY.md).

## English

BISP&D S.R.L. maintains [bispednet/birdesk](https://github.com/bispednet/birdesk). The `bispednet` account maintains the source, reviews changes and tests, and is the sole approver for official signing and publication.

**Status on 12 December 2026.** Microsoft Artifact Signing identity validation is pending. The Public Trust profile and signing workflow still need to be configured and tested. See the [Microsoft quickstart](https://learn.microsoft.com/en-us/azure/artifact-signing/quickstart).

### Downloading a file

Check the channel, version and signing status on the [download page](https://rd.bisped.net/?lang=en). Use `UNSIGNED-DEVELOPMENT` previews for testing only. Match the published SHA-256 to identify the file. Check the Windows signature and publisher separately. Stop if a promised signature is missing or the digest differs. Report the product, version and source without personal or customer data.

### Publishing a release

Build from a clean, reviewed commit. Record the revision, build mode, version and test outcomes. Exclude shop data. For production, use Authenticode with SHA-256 and RFC 3161 timestamps for the applicable first-party payloads, Lite and Technician clients, SmartAssist and Birdesk Server installers. The current [build scripts](docs/BUILD.md) use the Windows certificate store or a process-supplied PFX. Keep signing material private.

Verify each signed file on Windows, hash the final outputs and complete acceptance testing against those exact files. Record digital signature status per artifact. Catalog signatures cover the catalog itself. See the [privacy policy](PRIVACY.md).
