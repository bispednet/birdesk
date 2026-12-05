# Sviluppo e prove

Il backend di produzione e lo store autonomo sono scritti in Rust. Node serve per il portale pubblico (`smartassist/portal`), la test suite SmartAssist e il launcher di sviluppo; Python è utilizzato solo negli script di build, release e packaging (`scripts/`, `clients/policy/`).

```sh
export DATABASE_URL="sqlite://$(pwd)/infra/relay-engine/db_v2.sqlite3"
npm --prefix smartassist/portal ci --ignore-scripts
npm --prefix smartassist/portal run build
cargo build --locked -p birdesk-server
make test
python3 tests/integration/monolith_http.py
npm run dev
```

Il launcher crea dati temporanei e credenziali casuali in `.dev-state/credentials.json`, avvia un solo backend Rust e Vite. Non carica il database Bisped. Le credenziali non sono stampate né incluse nei sorgenti. I dati temporanei vengono rimossi alla chiusura del launcher.

`tests/integration/monolith_http.py` usa httpx e cryptography, avvia il binario reale e usa database sintetici. Verifica autorità nativa, cookie/CSRF/MFA, SSO, blocco token non registrati, nuove sessioni senza cliente, registrazione chiave nativa e telemetria firmata. Gli eventi sono fixture crittografiche, non una sessione desktop Windows simulata come reale.

`cargo test -p smartassist-core` e `cargo test -p smartassist-store` coprono importazione completa/NULL, PIN AES-256-GCM, re-keying `.bsa`, modalità Standalone/LAN, opzioni store, CRUD, numerazione concorrente, ruoli, correlazione sessioni, tempi, CSV e idempotenza Danea. Lo schema ufficiale è `smartassist/core/schema/easyfatt-xml.xsd`. Gli strumenti di sincronizzazione offline sono compilati nel binario Rust `smartassist-tool`.

La verifica visiva della console è stata svolta su una copia QA con dati interamente fittizi, esterna al repository e all'archivio. Non esiste un bypass di autenticazione in produzione.

## Inizializzare il repository dallo ZIP o dalla directory sorgente

Usare soltanto la cartella `birdesk/`: l'eventuale cartella sorella `dati-riservati/` contiene i database originali e non appartiene al repository.

```sh
git init -b main
git add .
git commit -m "birdesk + smartassist: initial repository"
```

Il portale pubblico viene compilato con Vite in `smartassist/portal/dist`; il gestionale SmartAssist in `smartassist/workspace` è composto da file statici incorporati direttamente nel binario Rust.
