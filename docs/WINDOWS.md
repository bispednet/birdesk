# birdesk — build, firma e rilascio Windows

## Stato della consegna e due edizioni

**Le applicazioni complete Windows, Linux e Android non sono state compilate né collaudate sui dispositivi in questa consegna. Non viene fornito un EXE Windows compilato, firmato e accettato.** Sono presenti i sorgenti, la pipeline e i test dei moduli indicati nel [README del client](../clients/policy/README.md) e nella [matrice piattaforme](../clients/policy/PLATFORM_MATRIX.md). Questi esiti non sostituiscono il collaudo del pacchetto completo.

La build Windows x64 produce due artefatti distinti:

| Edizione | Destinatario e comportamento previsto | Cartella di uscita |
|---|---|---|
| **Lite** | Cliente Bisped: ID/password, ricezione dell’assistenza, esecuzione portatile, installazione del servizio e scelta dell’avvio con Windows. Connessioni in uscita bloccate in Rust, comprese CLI, URI e inversione dei ruoli. | `dist/native/lite/` |
| **Technician** | Tecnico Bisped: connessioni native contemporanee, funzioni remote complete e SmartAssist integrato nella WebView, con account/MFA e SSO. | `dist/native/technician/` |

**Installare Lite come servizio non abilita l’accesso non presidiato.** Lite usa soltanto una password temporanea, ruotata all’apertura/riapertura della sua interfaccia anche con il servizio già attivo, senza password permanente di ripiego. La password viene letta dal receiver dopo conferma IPC. La rotazione non revoca sessioni già autorizzate: per terminarle si usano i controlli delle connessioni entranti.

Technician conserva il percorso nativo per configurare esplicitamente l’accesso non presidiato con una password individuale per dispositivo. Questa capacità richiede la prova dedicata dell’artefatto Technician; non rende non presidiato un endpoint Lite.

ID e identità crittografica sono persistiti dal motore. Installazione, riavvio e aggiornamento devono conservare la configurazione e sono oggetto di prove specifiche. Cancellazione della configurazione, clonazione di sistemi inizializzati e ripristino di vecchie immagini richiedono una procedura di reidentificazione: non viene promesso un identificatore hardware immutabile.

## Configurazione della build

| Variabile | Valore richiesto |
|---|---|
| `BIRDESK_RENDEZVOUS_SERVER` | DNS del server Bisped, eventualmente con porta `:21116` |
| `BIRDESK_RELAY_SERVER` | DNS del relay Bisped con porta `:21117` |
| `BIRDESK_API_URL` | Origine HTTPS pubblica (per monolite), oppure stringa vuota `""` per build **split `relay-only`** collegate a `smartassist-store` locale/LAN |
| `BIRDESK_PUBLIC_KEY` | Contenuto base64 della chiave pubblica Ed25519 `id_ed25519.pub` del server |
| `BIRDESK_SIGNING_PFX_BASE64` | Certificato e chiave privata Authenticode nel secret store, necessari in modalità `Production` |
| `BIRDESK_SIGNING_PFX_PASSWORD` | Password del PFX nel secret store |

`clients/policy/prepare.py` verifica endpoint, origine HTTPS, chiave pubblica ed edizione. Rifiuta server pubblici esterni, valori fittizi e chiavi non valide. La feature Cargo `birdesk-lite` determina la capacità nativa della versione Lite; l’interfaccia legge l’edizione dalla libreria Rust. Un flag Dart non promuove Lite a Technician.

La chiave pubblica del server, il certificato Authenticode e la chiave Ed25519 del catalogo release hanno ruoli separati. Password cliente, bearer, certificato privato e chiave privata del catalogo non devono entrare nei sorgenti o nei parametri dei collegamenti `birdesk://`.

## Pipeline e comandi di compilazione

La workflow [native-windows.yml](../.github/workflows/native-windows.yml) è avviabile manualmente. Il job bridge genera Flutter Rust Bridge **1.80.1**; la matrice Windows esegue entrambe le edizioni **Lite** e **Technician**. I riferimenti della pipeline sono Windows 2022/x64, Rust **1.100.1**, Flutter **3.24.5**, LLVM **15.0.6** e vcpkg al commit fissato nella workflow. Il client Technician richiede Microsoft Edge WebView2 Runtime per il gestionale integrato; Lite non apre una WebView. Il runtime non viene installato silenziosamente sui PC dei clienti.

La pipeline non è stata lanciata su GitHub in questa consegna. Per utilizzarla creare un repository dalla radice del monorepo, configurare variabili e secret, quindi eseguire il workflow. Le dipendenze native e dei registry vengono scaricate durante la build.

In locale, dopo avere preparato lo stesso toolchain e generato il bridge, eseguire dalla radice del repository:

```powershell
./scripts/build-client.ps1 -Edition Lite -Mode Production
./scripts/build-client.ps1 -Edition Technician -Mode Production
```

Lo script accetta `-Edition Lite|Technician` e `-Mode Production|Development`; i valori predefiniti sono `Lite` e `Production`. Indicare entrambi rende esplicito l’artefatto richiesto. Se manca `clients/native/src/bridge_generated.rs`, lo script si arresta e richiede prima la generazione del bridge.

In `Production`, lo script verifica i secret Authenticode, compila Rust e Flutter, firma EXE/DLL del payload, crea il pacchetto portatile e firma anche il file finale. Le uscite sono:

```text
dist/native/lite/birdesk-lite-<version>-windows-x64-release-candidate.exe
dist/native/technician/birdesk-technician-<version>-windows-x64-release-candidate.exe
```

`<version>` proviene dal `package.json` della radice. Ogni cartella contiene `deployment.json` e `artifact.json`, con edizione, feature native, digest e stato dell’accettazione. La compilazione termina con `windows_acceptance: pending` e `production_released: false`: il candidato non diventa automaticamente una release pubblicata.

Per prove di sviluppo controllate:

```powershell
./scripts/build-client.ps1 -Edition Lite -Mode Development
./scripts/build-client.ps1 -Edition Technician -Mode Development
```

Questi file hanno suffisso `UNSIGNED-DEVELOPMENT.exe` e non ricevono la firma di produzione. Il publisher verifica la firma reale del file prima di accettare una release.

## Accettazione dell’esatto artefatto

Usare i **due template correnti**, con un verbale distinto per ciascuna edizione:

| Edizione | Template sorgente | Copia compilata dal tester |
|---|---|---|
| Lite | `clients/policy/windows-lite-acceptance.example.json` | `evidence/windows-lite-acceptance.json` |
| Technician | `clients/policy/windows-technician-acceptance.example.json` | `evidence/windows-technician-acceptance.json` |

Copiare i template senza modificare gli esempi di riferimento. Registrare `edition`, SHA-256 dell’eseguibile effettivamente provato, esito Authenticode, tester, data e un’evidenza concreta per ogni voce. Gli esempi partono da `pending` e `NotTested`: non rappresentano accettazioni già svolte.

### Prove comuni

- Portatile e assistenza presidiata; installazione, servizio, identità dopo riavvio, disinstallazione e aggiornamento che preserva l’identità.
- UAC/secure desktop, Ctrl+Alt+Canc, trasferimento file in entrambe le direzioni, monitor multipli e collegamento attraverso relay da reti diverse.
- Rifiuto di un account non autorizzato al server Bisped, requisito MFA e rifiuto di nuove connessioni dopo revoca dell’account/sessione. La chiave tecnica `tenant_denial` nei template registra la prova del confine di autenticazione del server. I tecnici Bisped interni attivi possono lavorare sulle anagrafiche e sugli interventi occasionali secondo i permessi di ruolo.

La prova di revoca riguarda una **nuova richiesta di collegamento**. Non dichiarare una disconnessione immediata delle sessioni già stabilite senza averla implementata e verificata.

### Prove specifiche Lite

| Chiave del gate | Prova da registrare |
|---|---|
| `outbound_cli_uri_native_denied` | Nessuna connessione in uscita attraverso UI, CLI, URI, bridge nativo o inversione dei ruoli |
| `password_rotates_gui_with_live_service` | Apertura e ritorno da tray/minimizzazione con servizio già attivo; una nuova connessione con la vecchia password deve fallire |
| `windows_autostart_on_off` | Avvio automatico abilitato/disabilitato e comportamento dopo riavvio |
| `manual_service_open_same_identity` | Apertura manuale del servizio, richiesta UAC, identità invariata e comportamento comprensibile se UAC viene negato |
| `temporary_only_no_unattended_fallback` | Nessuna password permanente di ripiego |

Il gate Lite **esclude** `unattended_unique_password`. Non inserire un’accettazione di accesso non presidiato per Lite.

### Prove specifiche Technician

| Chiave del gate | Prova da registrare |
|---|---|
| `unattended_unique_password` | Configurazione esplicita e prova con password individuale dell’endpoint compatibile, senza credenziali universali |
| `parallel_outbound_sessions` | Almeno tre sessioni desktop contemporanee e trasferimenti separati, come previsto dalla matrice |
| `embedded_management_sso` | SmartAssist nella WebView dopo login/MFA nativo, credenziale nell’header del solo scambio SSO iniziale e nessun token nell’URL |
| `management_logout_clears_session` | Chiusura del gestionale e pulizia dei dati di sessione della WebView al logout |
| `foreign_origin_and_secret_links_denied` | Rifiuto delle origini estranee e dei collegamenti con segreti |
| `receiver_signed_accounting` | Eventi reali di inizio, heartbeat e fine del receiver correlati all’intervento del tecnico; la sola apertura di un link non avvia il tempo fatturabile |

Registrare inoltre le prove operative dei download CSV/XML con destinazione scelta e del comportamento con WebView2 assente. I percorsi di accettazione completi sono nella [matrice piattaforme](../clients/policy/PLATFORM_MATRIX.md).

Il gate rifiuta prove mancanti, `pending`, assenza di evidenze, SHA diverso e incoerenza tra `edition` e nome del file. Eseguire, sostituendo `<version>` con il valore reale:

```powershell
python clients/policy/verify_release.py "dist/native/lite/birdesk-lite-<version>-windows-x64-release-candidate.exe" "evidence/windows-lite-acceptance.json"
python clients/policy/verify_release.py "dist/native/technician/birdesk-technician-<version>-windows-x64-release-candidate.exe" "evidence/windows-technician-acceptance.json"
```

La workflow dispone dell’opzione `check-production-acceptance`, inizialmente disabilitata. Quando abilitata cerca il verbale della rispettiva edizione in `evidence/`. Non riutilizzare l’accettazione di un eseguibile precedente: hash e firma identificano i byte esatti distribuiti.

## Firma del catalogo e pubblicazione

`scripts/release.py` pubblica attualmente pacchetti **Windows EXE/MSI**. Prima controlla Authenticode con `Get-AuthenticodeSignature` su Windows oppure `osslsigncode verify` su Linux; poi esegue il gate dell’edizione e ricontrolla il digest. Il JSON del tester non sostituisce la verifica crittografica della firma.

La chiave privata del catalogo è separata dal certificato Windows. Se deve ancora essere creata:

```powershell
python scripts/release.py keygen --key "C:/BIRDESK-KEYS/birdesk-release.key"
```

Il comando restituisce soltanto il valore pubblico da configurare come `BIRDESK_RELEASE_PUBLIC_KEY` sul server. La chiave privata va conservata fuori dal repository, nel percorso protetto scelto dall’operatore.

Pubblicare le due edizioni con ID distinti e gli esatti verbali corrispondenti. Esempio PowerShell dalla radice del monorepo; sostituire `<version>` e i percorsi di staging/chiave:

```powershell
python scripts/release.py publish --artifact "dist/native/lite/birdesk-lite-<version>-windows-x64-release-candidate.exe" --acceptance "evidence/windows-lite-acceptance.json" --key "C:/BIRDESK-KEYS/birdesk-release.key" --output "C:/BIRDESK-STAGING/releases" --id "windows-lite-x64-<version>" --version "<version>" --architecture x86_64

python scripts/release.py publish --artifact "dist/native/technician/birdesk-technician-<version>-windows-x64-release-candidate.exe" --acceptance "evidence/windows-technician-acceptance.json" --key "C:/BIRDESK-KEYS/birdesk-release.key" --output "C:/BIRDESK-STAGING/releases" --id "windows-technician-x64-<version>" --version "<version>" --architecture x86_64
```

Il publisher non accetta un parametro `--edition`: ricava `lite` o `technician` dal verbale verificato e lo scrive nel manifest firmato. Rifiuta ID/nomi duplicati, sovrascritture silenziose, firme non valide e artefatti cambiati durante la verifica. La catena di fiducia Authenticode deve essere valida sul sistema che effettua il controllo.

Trasferire i pacchetti e `manifest.json` nella cartella `releases` della directory dati del monolite, secondo la guida di deployment. Il catalogo pubblico mostra le release **Lite** verificate. Le release **Technician** sono disponibili nell’area autenticata e il loro download richiede un account attivo. Un file o un manifest mancante, alterato o non verificabile non deve essere presentato come release disponibile.

## Riferimenti

- [Client Lite e Technician](../clients/policy/README.md)
- [Matrice piattaforme, prerequisiti e prove operative](../clients/policy/PLATFORM_MATRIX.md)
- [Contratto degli eventi dei dispositivi](../clients/policy/DEVICE_EVENTS.md)
- [Manuale Onnicomprensivo](MANUAL.md) · [Riferimento Opzioni](OPTIONS_REFERENCE.md)

Questa guida descrive la procedura completa per compilazione, firma Authenticode, accettazione per singola edizione e pubblicazione catalogo release.
