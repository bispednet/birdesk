# Installazione nativa Linux / Native Linux installation

## Italiano

Prerequisiti: systemd, Python 3.11 o successivo, Caddy 2 installato sul sistema e un bundle Linux della stessa architettura e distribuzione/versione del server. I bundle x86_64 e aarch64 sono distinti; il pacchetto non presume compatibilità universale tra versioni glibc. Verificare il digest del pacchetto ottenuto da una fonte attendibile prima di eseguire un installer con privilegi amministrativi. Il manifest verifica integrità e provenienza della build, non sostituisce una firma di distribuzione.

La guida principale è `docs/INSTALLAZIONE.md`. Il comando di installazione copia i file senza avviare servizi:

```sh
sudo python3 scripts/install_native.py install --profile monolith \
  --bundle /percorso/runtime --env-file .deployment/monolith.env
```

Usare `--plan` per una verifica senza modifiche, oppure `--root /tmp/birdesk-stage` per preparare tutti i file in una directory senza utenti di sistema, processi o servizi reali. Lo staging può verificare anche un bundle aarch64 su un host x86_64, senza eseguirlo. I template distribuiti rimangono generici; l'installer valida origine HTTPS, hostname, email e upstream loopback prima di generare Caddy.

I profili sono `monolith`, `store` e `relay`; configurazione privata in `/etc/birdesk/PROFILO.env`, dati in `/var/lib/birdesk/PROFILO`, release in `/opt/birdesk/PROFILO/releases`. Unità `birdesk-PROFILO.service`, utenti omonimi senza shell interattiva. Il processo di servizio può scrivere nella sola directory dati e nei suoi file temporanei privati. Monolite e relay usano le stesse porte native e sono profili alternativi sullo stesso host.

Prima del primo avvio, scegliere esplicitamente tra importazione e database vuoto:

```sh
sudo python3 scripts/install_native.py import-legacy --profile monolith --source-zip /privato/SmartAssist-Dati-Importazione.zip
# Oppure, per un database SQLite originale fuori da ZIP:
# sudo python3 scripts/install_native.py import-legacy --profile monolith --source-db /privato/originale.sqlite3
sudo python3 scripts/install_native.py start --profile monolith
# In alternativa, solo per dati nuovi intenzionalmente vuoti:
sudo python3 scripts/install_native.py start --profile monolith --initialize-empty
```

L'importazione usa una copia SQLite coerente, esegue il migratore con l'utente di servizio e non avvia il server. L'originale non viene sovrascritto. Una guardia `ExecStartPre` blocca anche un avvio diretto dell'unità prima di questa scelta. `--use-existing-data` serve solo per dati già ripristinati e verificati con le chiavi originali. I percorsi Store e relay richiedono lo stesso consenso esplicito iniziale.

Aggiungere `import /etc/caddy/birdesk/*.caddy` al Caddyfile host senza sostituire gli altri siti; eseguire `sudo caddy validate --config /etc/caddy/Caddyfile`, quindi `sudo systemctl reload caddy`. Nessun certificato o sito viene attivato automaticamente dall'installer. Store usa normalmente HTTPS 8443 con CA locale: distribuire alle postazioni la sola CA pubblica. Monolite e relay usano normalmente HTTPS 443 e ACME. Esporre solo HTTPS e le porte native necessarie; API interna 21114 e WS 21118/21119 devono restare inaccessibili dalla rete pubblica tramite firewall. Questi listener nativi possono ascoltare su tutte le interfacce: il solo upstream loopback di Caddy non applica un firewall.

Per aggiornare: fermare l'unità, eseguire un backup completo, poi `update --profile PROFILO --bundle DIR`. Configurazione, chiavi e dati rimangono quelli presenti. Avviare esplicitamente e verificare la salute. `rollback --profile PROFILO --acknowledge-database-compatibility` ripristina solo la selezione del binario precedente: non riporta indietro lo schema o i dati. Valutare il ripristino del backup prima di riavviare un vecchio binario.

`uninstall --profile PROFILO` disabilita e ferma il servizio, rimuove unità e frammento Caddy, conserva dati, configurazione, utenti di servizio e release. Ricaricare Caddy dopo la rimozione. Questi file e gli utenti vengono conservati per evitare perdita di dati; un'eventuale cancellazione definitiva è un'attività amministrativa separata.

### Backup offline

Fermare prima il servizio. Il backup rifiuta i lock attivi e conserva tutti i dati, le chiavi, il file ambiente originale, i metadati di installazione e l'eventuale frammento Caddy del profilo. Le cartelle prodotte hanno permessi 700 e i file 600. Il backup contiene segreti e **non è cifrato**: conservarlo su storage protetto. Lo stato globale di Caddy, i certificati e la CA locale richiedono un backup separato.

```sh
sudo python3 scripts/backup_native.py backup --profile monolith --output /backup/birdesk-2026-12-06
sudo python3 scripts/backup_native.py restore --backup /backup/birdesk-2026-12-06 --destination /srv/ripristino-nuovo
```

Il ripristino verifica tutti gli hash e richiede una directory nuova. Restituisce `data/`, `config.env`, gli eventuali `installation.json` e `ingress.caddy`: non sovrascrive un servizio e non avvia processi. Verificare dati e chiavi, collocarli nei percorsi gestiti durante la manutenzione e usare `start --use-existing-data`. L'installer ripristina la proprietà privata della directory dati per l'utente di servizio. Una migrazione del database a una versione precedente richiede una copia compatibile, non il solo rollback del binario.

## English

Install on a systemd Linux host with Python 3.11+, Caddy 2 and a runtime bundle built for the same distribution/version and CPU architecture. x86_64 and aarch64 bundles are separate. Verify the archive digest from a trusted distribution source before running privileged code; the included manifest proves file integrity, not publisher authentication.

`install` and `update` never start services. `--plan` validates without writes; `--root DIRECTORY` stages files without host commands or executable launches. Configuration is preserved at `/etc/birdesk/PROFILE.env`, data at `/var/lib/birdesk/PROFILE`, versioned binaries at `/opt/birdesk/PROFILE/releases`. Each service uses its own restricted user and writable data directory.

Import with `import-legacy --profile monolith|store --source-db FILE` before first startup, then use `start --profile PROFILE`. For an intentionally empty installation, use `start --initialize-empty`; restored data requires explicit `--use-existing-data`. The systemd startup guard enforces this choice even when the unit is started directly. Imports use a consistent SQLite snapshot and run under the service account.

Add the included Caddy import to the existing host configuration, validate it and reload Caddy explicitly. Public ACME and local-CA TLS are selected by validated configuration. Never expose the internal authority or raw WebSocket ports publicly; use a host firewall. Monolith and relay profiles share native ports and cannot run together with these defaults.

Stop and back up the service before updates. Rollback switches binaries only and requires explicit acknowledgement of database compatibility. Uninstall stops/disables the unit and removes the Caddy fragment while preserving data, keys, configuration, restricted users and releases. Actual systemd startup, TLS issuance and platform acceptance must be validated on the destination host.

Offline backup: `python3 scripts/backup_native.py backup --profile PROFILE --output NEW_DIRECTORY`. Restore: `python3 scripts/backup_native.py restore --backup BACKUP_DIRECTORY --destination NEW_DIRECTORY`. Active service and maintenance locks are refused. All data, original keys/configuration, installation metadata and the profile's Caddy fragment are covered by the checksum inventory. Global Caddy certificate/CA state needs a separate backup. Backups have private filesystem permissions and are not encrypted; use protected storage. Restore never overwrites an existing destination or starts services. The verified import ZIP is accepted through `import-legacy --source-zip FILE`; direct SQLite input uses `--source-db FILE`.
