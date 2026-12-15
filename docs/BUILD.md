# Generare gli installer e i client

Compilare su un computer dedicato alla preparazione dei pacchetti. Gli strumenti
di build non sono necessari sulle postazioni degli utenti.

## Kit Windows per i tre download

Il kit completo include `build-support/windows-deployment.json` con soli
parametri pubblici DNS/chiave del relay. Da Windows x64 con i prerequisiti sotto,
come utente standard, usare:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-downloads.ps1 -Check
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-windows-downloads.ps1 -Mode Development -Jobs 4
```

Il comando prepara vcpkg e bridge, compila Lite, Technician e il setup SmartAssist
senza dati e raccoglie i tre prodotti, i metadati, i digest e i sorgenti
corrispondenti in `runtime/packages/Birdesk-Download-Windows-*.zip`.

Il builder verifica che la copia `Birdesk-Technician-Integrated.exe` inclusa nel setup Store abbia lo stesso SHA-256 del portatile Technician di questa versione. Una build del solo server senza questo parametro serve per prove separate.

**Consegna di una nuova versione.** Pubblica i tre prodotti coordinati e i sorgenti corrispondenti su [rd.bisped.net](https://rd.bisped.net/#downloads) prima di comunicare la disponibilità. Mantieni il canale preview per le anteprime. Verifica le due pagine IT/EN, il catalogo e i digest dei file riscaricati. Conserva il catalogo precedente per l’eventuale ripristino.
Consultare [WINDOWS-BUILD-KIT.txt](WINDOWS-BUILD-KIT.txt) per i parametri rapidi del kit.
Gli eseguibili Development sono anteprime non firmate; Production richiede una
configurazione di firma valida per generare le build firmate.

## Windows: gestionale e server

Prerequisiti: Windows x64, Visual Studio 2022 con Desktop C++ e Windows SDK,
Rust **1.100.1** MSVC x64, Node **24**, Python **3.11+**, CMake e Inno Setup **6.3+**.
Il runtime dei servizi usa .NET Framework 4.8 e WinSW verificato dal builder.
libsodium MSVC è fissata e verificata dallo strumento incluso.
Eseguire i comandi da Developer PowerShell x64 di Visual Studio 2022 come utente
standard. La procedura automatica equivalente è in `.github/workflows/windows-server.yml`.

```powershell
powershell -NoProfile -File scripts/build-server.ps1 -Check
powershell -NoProfile -File scripts/build-server.ps1 -Mode Production -Product All
```

`-Product Store` genera il solo gestionale; `-Product Server` genera il solo
server remoto. Gli output sono i setup `SmartAssist-Setup-<version>-windows-x64.exe`
e `BirdeskServer-Setup-<version>-windows-x64.exe`.

In modalità `Production` scegli un solo metodo Authenticode. Oltre ad Azure sono disponibili `BIRDESK_SIGNING_THUMBPRINT` per l’archivio Windows e la coppia `BIRDESK_SIGNING_PFX_BASE64` e `BIRDESK_SIGNING_PFX_PASSWORD` per un PFX fornito al processo. Mantieni il materiale di firma fuori dai sorgenti, dai pacchetti e dai log.

Per le prove usa `-Mode Development`. Il nome dei pacchetti contiene `UNSIGNED-DEVELOPMENT`. Conserva la distinta di build e identifica il file provato con il suo SHA-256.

Il setup viene generato dai file in `infra/deploy/windows/`. La build ricompila
il portale e lo incorpora negli eseguibili Rust; non distribuisce Node come
server applicativo.

## Microsoft Artifact Signing su Windows

Usa una sessione PowerShell x64 di un utente standard. Consulta la [procedura Microsoft](https://learn.microsoft.com/azure/artifact-signing/how-to-signing-integrations) e la [politica di firma](../CODE_SIGNING_POLICY.md). La chiave privata rimane nel servizio Azure.

1. Verifica nel portale il profilo **Public Trust**, il suo nome esatto, lo stato **Active** e il ruolo **Artifact Signing Certificate Profile Signer** sul profilo o sull’account. Per l’accesso interattivo usa [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli-windows) con l’identità autorizzata.
2. Usa SignTool x64 di Windows SDK 10.0.26100.0 o compatibile. Scarica il pacchetto ufficiale [Microsoft.ArtifactSigning.Client 1.0.151](https://www.nuget.org/packages/Microsoft.ArtifactSigning.Client/1.0.151), verifica il pacchetto con `dotnet nuget verify --all` e controlla la firma Microsoft. Estrai l’intero pacchetto in `runtime/toolchains/azure-artifact-signing` mantenendo le DLL vicine al file Dlib. Verifica il file `bin/x64/Azure.CodeSigning.Dlib.runtimeconfig.json`. La versione 1.0.151 richiede .NET 10 x64. Per la versione portatile usa il [runtime Microsoft](https://dotnet.microsoft.com/download/dotnet/10.0) in `runtime/toolchains/dotnet-10`. Controlla l’hash ufficiale prima dell’estrazione.
3. Esegui i seguenti comandi nella radice del progetto. Le configurazioni valgono per la sessione corrente. Usa la cache personale protetta della CLI esterna al progetto. Evita trascrizioni PowerShell, modalità debug e salvataggio dei token nei log.

```powershell
$tools = Join-Path $PWD 'runtime/toolchains'
$env:PATH = "$tools\azure-cli\bin;$env:PATH"
$env:DOTNET_ROOT_X64 = "$tools\dotnet-10"
$env:DOTNET_ROOT = $env:DOTNET_ROOT_X64
$env:AZURE_LOGGING_ENABLE_LOG_FILE = 'false'
$env:AZURE_CORE_LOGIN_EXPERIENCE_V2 = 'off'
az login --tenant '<tenant>' --output none
az account set --subscription '<subscription>'
$env:BIRDESK_AZURE_SIGNING_ENDPOINT = 'https://<regione>.codesigning.azure.net/'
$env:BIRDESK_AZURE_SIGNING_ACCOUNT = '<account>'
$env:BIRDESK_AZURE_SIGNING_PROFILE = '<profilo>'
$env:BIRDESK_AZURE_SIGNING_DLIB = "$tools\azure-artifact-signing\bin\x64\Azure.CodeSigning.Dlib.dll"
$env:BIRDESK_AZURE_SIGNING_CREDENTIAL = 'AzureCliCredential'
& .\scripts\test-azure-signing.ps1
& .\scripts\build-windows-downloads.ps1 -Mode Production -Check
```

In caso di errore WAM imposta `$env:AZURE_CORE_ENABLE_BROKER_ON_WINDOWS = 'false'` prima di ripetere il login. Il controllo locale crea un piccolo eseguibile x64 privo di dati del negozio, poi lo rimuove. La prova reale richiede il consenso del responsabile e il comando `& .\scripts\test-azure-signing.ps1 -Sign`. Firma un solo campione generato per la prova e lo conserva in `runtime/tmp`. Non esegue il campione.

La firma usa SHA-256 e la marca temporale RFC 3161 di `http://timestamp.acs.microsoft.com` salvo override esplicito tramite `BIRDESK_TIMESTAMP_URL`. Il metadata JSON in `runtime/tmp` limita la catena di autenticazione al provider scelto. La chiusura del firmatario elimina il file anche in caso di errore gestito. Il processo di firma verifica ogni risultato con `signtool verify /pa /v /tw` e `Get-AuthenticodeSignature`. La verifica richiede stato valido, CN esatto `BISP&D S.R.L.` e certificato di marcatura presente.

Dopo il collaudo del campione e l’approvazione della build completa usa `& .\scripts\build-windows-downloads.ps1 -Mode Production`. I client firmano le copie temporanee dei componenti prima della compressione e poi i portatili finali. Il loader WebView2 mantiene la firma Microsoft. SmartAssist verifica e incorpora lo stesso Technician, firma i binari e gli script prima di Inno Setup e firma infine l’installer. La copia per la distribuzione di WinSW è legata allo script d’installazione tramite l’hash finale. Verifica i digest, le installazioni e il ripristino su Windows prima di chiedere l’approvazione alla distribuzione. La build non pubblica nulla.

### Identità per esecuzioni automatiche

Per un esecutore dedicato usa `BIRDESK_AZURE_SIGNING_CREDENTIAL=WorkloadIdentityCredential` con `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` e `AZURE_FEDERATED_TOKEN_FILE` protetto, esterno al checkout e rimosso al termine. Configura la federazione sull’ambiente di rilascio protetto e limita il ruolo di firma al profilo. Con `EnvironmentCredential` passa tenant, client ID e `AZURE_CLIENT_SECRET` dal gestore dei segreti al solo processo di firma. Non inserire mai i valori nei comandi versionati. Il supporto dei provider negli script non abilita l’accesso Azure nei workflow di GitHub.

I test `scripts/tests/test_signing_common.ps1` e `scripts/tests/test_windows_downloads.ps1` verificano offline i casi simulati. Non certificano un accesso Azure o una catena reale.

## Linux: server e Store

La build nativa supporta host Debian/Ubuntu GNU x86_64 o aarch64. Predisporre
Rust 1.100.1, Node 24, Python 3.11+, C/C++, Clang, CMake, Git, pkg-config, binutils,
OpenSSL e libsodium di sistema aggiornata. Il preflight verifica le dipendenze e
le versioni minime; non installa pacchetti.

```sh
bash scripts/build-native-server.sh --check
bash scripts/build-native-server.sh --output dist/server/birdesk-native-local
```

Il bundle contiene i tre eseguibili `birdesk-server`, `smartassist-store` e
`smartassist-tool`, le licenze, gli strumenti di installazione e il manifest
SHA-256 con i requisiti runtime. Il collegamento a libsodium usa la libreria di
sistema verificata. Il bundle va installato su un sistema compatibile con quello
registrato nel manifest; non è un binario universale per tutte le distribuzioni.

`--jobs N` limita la compilazione parallela. `--offline` richiede che le
dipendenze siano già presenti nelle cache locali. Compilare come utente normale;
l'installazione del servizio è un passaggio separato del sistemista.

## Windows: Lite e Technician

I client richiedono anche Flutter **3.24.5**, le dipendenze native vcpkg fissate
nella pipeline e il bridge Flutter/Rust generato. La procedura completa è in
`.github/workflows/native-windows.yml`: costruisce entrambe le edizioni.

Prima della build configurare:

| Variabile | Valore |
|---|---|
| `BIRDESK_RENDEZVOUS_SERVER` | Host/porta del proprio server |
| `BIRDESK_RELAY_SERVER` | Host/porta del proprio relay |
| `BIRDESK_API_URL` | Origin HTTPS del monolite, senza percorso |
| `BIRDESK_PUBLIC_KEY` | Chiave pubblica Ed25519 del server |
| `BIRDESK_VPS_MODE` | `relay-only` solo per il profilo relay separato |
| `BIRDESK_TRANSPORT` | `native` oppure `wss` per un proxy HTTPS già collaudato con `/ws/id` e `/ws/relay` |

Con il bridge e le dipendenze preparati dalla pipeline:

```powershell
powershell -NoProfile -File scripts/build-client.ps1 -Mode Production -Edition Lite
powershell -NoProfile -File scripts/build-client.ps1 -Mode Production -Edition Technician
```

Il client Lite è un eseguibile portatile con la propria funzione di installazione.
Il pacchetto di Technician incorpora l'interfaccia operatore. I nomi e i digest
degli artefatti sono registrati in `dist/native/<edizione>/artifact.json`.

Per entrambe le edizioni `scripts/build-client.ps1` ricava la versione dal
`package.json` della suite. Il lanciatore portatile e il relativo `birdesk.exe`
espongono la stessa stringa nei campi Versione file e Versione prodotto.
Per esempio, `2.0.0-rc.21` corrisponde a `2.0.0.21` nei quattro campi numerici.
Le etichette locali compaiono solo nel testo. Il numero di versione del motore
resta separato per la compatibilità del protocollo. La build interrompe la
firma se le risorse Windows differiscono da quelle attese. Lo stesso controllo
si applica al Technician integrato di pari versione.

## Verifiche e consegna

```sh
python3 -m unittest discover -s scripts/tests -p 'test_*.py'
python3 -m unittest discover -s clients/policy -p 'test_*.py'
python3 -m unittest discover -s tests -p 'test_*.py'
python3 scripts/package_source.py --output /percorso/consegna/Birdesk-Sorgenti.zip
```

Per la suite applicativa completa usare `scripts/verify.py` con le dipendenze
di `scripts/requirements.txt`; il runner conserva risultati per ogni gate.
I test possono creare database sintetici, mai usare quelli operativi.

La pubblicazione stabile richiede la firma del file e il collaudo del relativo
SHA-256. Il modulo PHP supporta anche anteprime esplicite (`channel=preview`),
indicando quando un file è privo di firma. Gli strumenti di release e il modulo PHP gestiscono il catalogo. Non
inserire i database del negozio o le chiavi private nei pacchetti pubblici.
