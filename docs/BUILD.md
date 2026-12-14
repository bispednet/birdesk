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

In modalità `Production` la firma Authenticode richiede un certificato disponibile tramite `BIRDESK_SIGNING_THUMBPRINT` nell’archivio di Windows oppure un PFX fornito al solo processo di build con `BIRDESK_SIGNING_PFX_BASE64` e `BIRDESK_SIGNING_PFX_PASSWORD`. Mantieni il materiale di firma fuori dai sorgenti, dai pacchetti e dai log.

La verifica aziendale Microsoft è in corso. L’integrazione Artifact Signing richiede ancora il profilo e il collaudo del processo di firma. Vedi la [politica di firma](../CODE_SIGNING_POLICY.md).

Per le prove usa `-Mode Development`. Il nome dei pacchetti contiene `UNSIGNED-DEVELOPMENT`. Conserva la distinta di build e identifica il file provato con il suo SHA-256.

Il setup viene generato dai file in `infra/deploy/windows/`. La build ricompila
il portale e lo incorpora negli eseguibili Rust; non distribuisce Node come
server applicativo.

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
