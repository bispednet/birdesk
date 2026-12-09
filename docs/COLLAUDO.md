# Verifiche della consegna 2.0.0-rc.3

Data: **6 dicembre 2026**. Questa revisione prepara la distribuzione nativa del
gestionale, dei servizi remoti e del modulo download PHP. Il pacchetto contiene
sorgenti e generatori di installer. La compilazione e l'accettazione Windows
degli eseguibili finali restano da eseguire sul sistema di destinazione.

## Prove eseguite sulla revisione corrente

| Area | Esito e perimetro |
|---|---|
| Strumenti Python in `scripts/tests` | **42 test superati**: importazione, configurazione, archivio sorgenti, builder Linux, dipendenze libsodium/WinSW e pubblicazione |
| Installazione e backup Linux in `tests` | **26 test superati**: staging dei tre profili, aggiornamento, rollback, importazione, lock, permessi, dipendenze e ripristino |
| Policy dei client in `clients/policy` | **6 test Python superati**: origini, identità, chiavi e condizioni del rilascio |
| Gestione Windows | **16 test PowerShell superati** su PowerShell 7.7/Linux: ZIP, digest, manifest, percorsi, XML WinSW, argomenti ed environment; nessuna operazione SCM |
| Modulo PHP | **25 test superati**: firma, sorgenti corrispondenti, separazione Lite/Technician, file alterati, percorsi e pubblicazione atomica |
| HTTP del modulo PHP | **10 test superati** con server PHP reale su loopback: pagina IT/EN, GET/HEAD, refresh catalogo e rifiuto dei download non validi |
| Gestionale web | **39 test Node superati** e controllo sintattico dei suoi 11 moduli JavaScript |
| Portale web | **10 test Node superati**, dipendenze installate dal lock, TypeScript e build Vite completati; licenze dei font presenti anche nel risultato |
| Confini della build Rust | **3 test compilati ed eseguiti** con rustc 1.100.1: allowlist degli asset incorporati e validazione della configurazione client |
| Controlli statici | Parsing di 27 file Python, 5 workflow YAML e lint di 12 file PHP; sintassi shell e PowerShell verificata |
| Unità Linux | `systemd-analyze verify` reale sulle tre unità renderizzate; servizi dell'host non installati o avviati |
| Distribuzione sorgenti | Inventario SHA-256 per ogni membro e controllo CRC dello ZIP; dati operativi, segreti, cache e pacchetti compilati esclusi |

Le suite applicative numerate nella tabella totalizzano **177 test superati**.
I controlli sintattici, di packaging e i risultati storici non sono aggiunti a
questo totale. Le fixture degli installer sono sintetiche e non dimostrano una
compilazione MSVC/Inno o l'esecuzione di una sessione desktop remota.

## Dati di importazione

Il pacchetto riservato `SmartAssist-Dati-Importazione.zip` conserva il database
originale: **21.406 clienti, 5.747 interventi e una configurazione negozio**.
Sono stati verificati integrità SQLite, relazioni, conteggi, dimensioni, CRC e
SHA-256. Il database estratto è identico byte per byte all'originale e il lettore
ZIP PowerShell lo ha accettato. Le copie temporanee della verifica sono state
rimosse. Questa prova non equivale a una nuova migrazione eseguita su Windows.

SHA-256 del database originale:

```text
4a7da711d84ff2d0b4dea13838cbeceea429fb0320cb246e70e4a8365772b1d2
```

L'archivio è separato dai sorgenti e dalle release pubbliche. Il controllo dei
sorgenti del publisher PHP accetta lo ZIP sorgente della consegna e rifiuta lo
ZIP dati. Conservare quest'ultimo come dato riservato, su supporto protetto.

## Continuità con la revisione precedente

La base è l'archivio `birdesk-2.0.0-rc.2-auditato.zip`, SHA-256
`2dc2483e172aba0b43a79842f273c8b11df868185600471ae856bb66dbfd83c6`.
Il confronto con il suo inventario conferma invariati gli 11 file in
`smartassist/core/src`, gli 8 in `smartassist/store/src` e i 7 in
`infra/control/src`.

La revisione precedente aveva registrato il 5 dicembre 2026 la compilazione
Linux ottimizzata di server e Store, **88 verifiche HTTP** del monolite e la
migrazione del database reale, con integrità corretta, nessuna relazione non
valida e 813 PIN strutturati cifrati nella copia migrata. Sono prove storiche
della base; non sono state presentate come una ricompilazione della rc.3.

In questa revisione cambiano anche cataloghi delle lingue, collegamenti UI,
controllo aggiornamenti upstream, selezione degli asset e procedure di build.
I numeri interni di componenti e protocolli preesistenti non vengono cambiati
per farli coincidere artificialmente con la versione del pacchetto sorgenti.

## Accettazione ancora necessaria prima della distribuzione

| Verifica | Stato |
|---|---|
| Compilazione MSVC/Flutter e generazione Inno di tutti gli eseguibili Windows | **Non eseguita qui**; builder e workflow inclusi |
| Authenticode con il certificato dell'editore e validazione dei setup finali | **Non eseguita qui**; Production richiede le credenziali di firma |
| UAC, installazione SCM, riavvio Windows, aggiornamento e disinstallazione/reinstallazione | **Non eseguiti qui**; verificare il prodotto compilato, mantenendo dati e chiavi |
| Nuova compilazione completa Linux della rc.3 | **Non eseguita qui**; il preflight segnala correttamente CMake, Clang, rustup e libsodium-dev mancanti nell'host di verifica |
| Collegamento Lite/Technician su reti diverse, controllo remoto e trasferimenti | **Non eseguiti qui**; provare gli SHA-256 esatti da distribuire |
| HTTPS, DNS, firewall e ripristino sul server del punto vendita | **Da verificare sulla destinazione** |
| Installazione del modulo sul bisped.net reale e inserimento nel menu esistente | **Non eseguita**; consegnati modulo autonomo e istruzioni |
| Nuova verifica visuale browser della pagina PHP | **Non eseguita**; pagina e download verificati via HTTP reale |

Il preflight Windows è stato eseguito su Linux e ha rifiutato correttamente
l'host incompatibile. Non è stato registrato come una build riuscita. Le suite
PowerShell pure e i test Rust senza dipendenze sono eseguibili anche qui; non
sostituiscono le verifiche di sistema della tabella.

## Ripetere le verifiche

I comandi degli strumenti e le dipendenze sono in [BUILD.md](BUILD.md).
Le prove principali si ripetono con:

```sh
python3 -m unittest discover -s scripts/tests -p 'test_*.py'
python3 -m unittest discover -s tests -p 'test_*.py'
python3 -m unittest discover -s clients/policy -p 'test_*.py'
python3 scripts/verify_build_support.py
npm --prefix smartassist/workspace run check
npm --prefix smartassist/workspace test
npm --prefix smartassist/portal ci --ignore-scripts
npm --prefix smartassist/portal test
npm --prefix smartassist/portal run build
php distribution/bisped-downloads/tests/run.php
python3 distribution/bisped-downloads/tests/test_http.py
pwsh -NoProfile -File scripts/tests/test_windows_installer.ps1
```

Gli strumenti di packaging ricalcolano digest e inventari a ogni generazione.
I test usano dati sintetici o copie private verificate; non devono essere eseguiti
contro il database operativo del negozio.
