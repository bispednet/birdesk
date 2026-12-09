# Verifica della dipendenza C libsodium

Provenienza Windows verificata il 5 dicembre 2026; procedura Linux nativa aggiornata il 6 dicembre 2026. Questo documento registra la dipendenza e i suoi digest, senza attestare una nuova compilazione completa dei programmi Windows.

## Problema verificato

`sodiumoxide` 0.2.7 dipende da `libsodium-sys` 0.2.7. Senza una selezione esplicita della libreria esterna, il suo build script compila la copia C 1.0.18 su Unix e, su Windows, collega i file MSVC precompilati contenuti nel crate. Installare un pacchetto di sistema aggiornato non modifica questo comportamento automaticamente.

L'avviso ufficiale [Debian DSA-6094-1 / CVE-2025-69277](https://lists.debian.org/debian-security-announce/2026/msg00002.html) riguarda la validazione dei punti nella funzione `crypto_core_ed25519_is_valid_point()`. Il backport Bookworm è disponibile da `1.0.18-1+deb12u1`. Le [note ufficiali di libsodium](https://github.com/jedisct1/libsodium/releases) includono la correzione in 1.0.21.

La ricerca nei moduli applicativi ha individuato usi di firma/verifica, box, secretbox e password hashing; non ha individuato chiamate dirette alla funzione interessata o alla conversione Ed25519→Curve25519. Questo controllo del sorgente non dimostra l'assenza di ogni percorso indiretto e non è una prova di sfruttabilità. L'intervento elimina la dipendenza dalla vecchia copia inclusa nei percorsi di build gestiti. `cargo audit` considera gli avvisi dei pacchetti Rust: il suo risultato va integrato con la verifica delle librerie C e dei pacchetti del sistema operativo.

## Linux nativo

Il builder `scripts/build-native-server.sh` imposta `SODIUM_USE_PKG_CONFIG=1`,
verifica la versione corretta del pacchetto della distribuzione e controlla che
il binario sia collegato proprio alla libreria verificata. Registra i requisiti
runtime e i digest nel manifest del bundle. La copia C inclusa nel crate non
viene usata come ripiego. La verifica della build nuova è distinta dalle prove
applicative registrate nella precedente revisione.

## Windows: pacchetto ufficiale verificato

La [documentazione ufficiale](https://doc.libsodium.org/installation#pre-built-libraries) specifica che le librerie MSVC distribuite dal progetto usano il runtime multithread statico **/MT**. Il client aveva già `+crt-static` in `clients/native/.cargo/config.toml`.

| Elemento | Valore verificato |
|---|---|
| Versione | libsodium **1.0.22** |
| Archivio | `https://download.libsodium.org/libsodium/releases/libsodium-1.0.22-msvc.zip` |
| Dimensione | 17.690.194 byte |
| SHA-256 ZIP | `3e03a726fac4bc09cb61d8f29d658ef7a5eca0811de59082130414f7ca2e4279` |
| Membro scelto | `libsodium/x64/Release/v143/static/libsodium.lib` |
| SHA-256 libreria | `62815491f5ef88e83a14194358d8e9a6cd01b7f43b646fcb59a647bd12c88621` |
| Tipo effettivo | 142 oggetti COFF `pe-x86-64`, architettura `i386:x86-64` |
| Direttiva CRT | `/DEFAULTLIB:"LIBCMT"`, senza `MSVCRT` o `LIBCMTD` |
| Toolset | v143, coerente con Visual Studio 2022 della workflow |

È stata verificata la firma [Minisign ufficiale](https://download.libsodium.org/libsodium/releases/libsodium-1.0.22-msvc.zip.minisig), usando la chiave pubblicata dalla [documentazione del produttore](https://doc.libsodium.org/installation#integrity-checking):

```text
RWQf6LRCGA9i53mlYecO4IzT51TGPpvWucNSCh1CBM0QTaLn73Y7GFO3
```

Il verificatore usato è [minisign-verify 0.3.0 del medesimo autore](https://github.com/jedisct1/rust-minisign-verify), in un piccolo workspace temporaneo fuori dal prodotto. La firma è risultata valida; la modifica di un byte dell'archivio è stata rifiutata. Il commento autenticato identifica `libsodium-1.0.22-msvc.zip`, timestamp `1775772663`, modalità `hashed`. Il file `.minisig` e il manifest con i digest sono inclusi in `scripts/dependencies/`; lo ZIP e la libreria binaria non sono inclusi nei sorgenti.

## Preparazione e collegamento

`scripts/prepare_sodium.py` usa solo la libreria standard Python. Ogni esecuzione verifica dimensione e SHA-256 dello ZIP, i digest dei due membri selezionati, la versione dell'header e il CRT statico release. Estrae esclusivamente la libreria e l'header di versione, rifiuta percorsi pericolosi/duplicati, errori di cache e origini di download inattese. Il download è limitato alla dimensione prevista. Il pin è quello dell'archivio la cui firma è stata verificata durante questo audit; lo strumento di build non introduce un secondo verificatore crittografico.

`scripts/build-client.ps1`, usato dalla workflow Windows per entrambe le edizioni, prepara questa libreria prima di Cargo e imposta `SODIUM_LIB_DIR`. Rimuove le opzioni Sodium che selezionerebbero un collegamento differente, conserva il CRT statico e rifiuta override generici di target/Rust flags. Errori di download, digest o architettura interrompono la build; non è previsto un fallback alla libreria inclusa nel crate. Nel payload sono copiati la licenza ISC originale e `native-dependencies.json`, riportato anche nei metadati dell'artefatto.

Per un build offline impostare `BIRDESK_LIBSODIUM_ARCHIVE` al percorso dello **stesso ZIP verificato** prima di avviare `build-client.ps1`. Un file diverso viene rifiutato. La cache predefinita è `target/dependency-cache`, esclusa dalla distribuzione sorgenti.

La build Cargo lanciata direttamente, senza questo wrapper, mantiene le regole del crate upstream e richiede una selezione manuale della libreria verificata. Non usare l'esito di un comando Cargo generico come prova della correzione. Il baseline vcpkg non è stato modificato: nel manifest attuale la sua dipendenza libsodium è limitata a Windows ARM64, mentre questa correzione riguarda Windows x64. Le altre piattaforme richiedono la propria verifica del collegamento.

## Esiti e limiti

- **7 test Python superati**, con casi su archivio/cache corrotti, verifica separata dei membri, rifiuto di CRT dinamico/debug, percorsi ostili/duplicati, preparazione offline e origini HTTPS errate.
- **Download reale tramite il nuovo helper riuscito**, seguito da verifica dei digest, estrazione selettiva e produzione del report.
- **Firma ufficiale verificata**, compreso il controllo negativo con contenuto modificato.
- **Formato/architettura/CRT ispezionati** sul file `.lib` ufficiale, senza eseguirlo.
- PowerShell/MSVC, la compilazione Flutter/Rust completa, il collegamento finale e il comportamento su Windows **non sono stati eseguiti su Linux**. Restano gate obbligatori prima della distribuzione degli installer.

Comando dei test riproducibili, senza accesso alla rete:

```sh
python3 -m unittest discover -s scripts/tests -p test_prepare_sodium.py -v
```

Preparazione della dipendenza reale, senza compilazione o pubblicazione del client:

```sh
python3 scripts/prepare_sodium.py --record target/libsodium-dependency.json
```
