# Installazione — VPS Relay + SmartAssist Store o Monolite

> **Scelta consigliata per negozi:** usa il profilo separato (**VPS minimale solo P2P/Relay** in [infra/deploy/vps-relay/README.md](../infra/deploy/vps-relay/README.md) + **SmartAssist Store locale** `Standalone` o `Rete LAN` in [infra/deploy/store-network/README.md](../infra/deploy/store-network/README.md)). Le istruzioni complete sono in [MANUAL.md](MANUAL.md). Qui sotto è documentato anche l'avvio come monolite unico (`infra/deploy/compose.yaml`).

## Server Linux (Monolite)

Percorso rapido con Docker Compose:

```sh
python3 scripts/configure.py --domain assistenza.tuodominio.it --email amministrazione@tuodominio.it
# Ispezionare localmente infra/deploy/.env: contiene le credenziali iniziali.
docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml build
```

Prima del primo avvio importare SmartAssist, se necessario, usando un container monouso dello **stesso binario Rust**. Il file sorgente va montato in sola lettura e il database di destinazione non deve esistere:

```sh
docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml run --rm \
  -v /percorso/assoluto/smartassist.db:/import/smartassist.db:ro \
  server import-smartassist /import/smartassist.db
docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml up -d
```

DNS deve puntare al server. Pubblicare TCP 80/443 per HTTPS e certificati, TCP 21115/21116/21117 e UDP 21116 per il motore remoto. Le WebSocket passano da HTTPS `/ws/id` e `/ws/relay`; la porta 21114 non è pubblicata. Il gateway HTTP 8090 rimane interno. Il Compose usa un solo container applicativo Rust più Caddy per TLS.

Aprire `https://assistenza.tuodominio.it/smartassist/`, accedere con le credenziali generate e configurare MFA dalla pagina Sicurezza. Il gate delle sessioni remote richiede MFA. Creare gli account tecnici e registrarne i fattori individuali.

Il modello è team interno Bisped: tutti i tecnici attivi possono lavorare sulle anagrafiche e su ID non associati; l'amministratore controlla account, conferme di fatturazione ed esportazioni.

## Persistenza e backup

Il volume `birdesk-data` contiene dati e chiavi. Non eseguire `docker compose down -v` sui dati di produzione. Fare backup cifrati dell'intero volume e della configurazione; conservare la chiave dati separatamente dal backup. `birdesk-server snapshot /backup` produce una copia SQLite coerente del dominio SmartAssist; per il ripristino completo servono anche identità, chiavi server e controllo/MFA. Una semplice copia di un file SQLite attivo senza il WAL può perdere transazioni: usare snapshot coerenti o fermare il processo durante la copia dell'intero volume.

`import-smartassist` apre la sorgente in sola lettura, crea una copia consistente in staging, cifra i PIN, confronta tutte le colonne originali e pubblica la destinazione soltanto dopo esito positivo. Non sovrascrive una destinazione esistente. Conservare il report `.migration.json` e l'originale.

## Client Lite e Technician

Prima di compilare impostare dominio ID/relay, URL HTTPS API e **chiave pubblica reale del server**. Il preflight rifiuta placeholder e chiavi assenti. Vedere `clients/policy/README.md` e `scripts/build-client.ps1`. Le due edizioni sono distinte nella matrice Windows e negli artefatti; il servizio e la configurazione sono dello stesso prodotto e non vanno installate come due prodotti concorrenti sulla stessa postazione.

La chiave privata del server non si incorpora nel client. Il certificato Authenticode deve essere conservato nel secret store del runner Windows. Le build Linux e Android hanno procedure dedicate e necessitano dell'accettazione per la piattaforma; l'accesso allo schermo Android resta soggetto alle autorizzazioni e ai vincoli del sistema operativo.

## Download firmati

`scripts/release.py` pubblica un manifest Ed25519 soltanto dopo verifica Authenticode ed evidenze della specifica edizione. Il server ricontrolla firma del manifest, nome sicuro del file, dimensione e SHA-256 prima di elencare/scaricare un artefatto. Il catalogo pubblico mostra Lite; gli artefatti Technician richiedono autenticazione. Un manifest non rende firmato un eseguibile privo di firma Authenticode.

Configurare sul server solo `BIRDESK_RELEASE_PUBLIC_KEY`, non la chiave privata del publisher. Senza artefatti validi il portale indica che non esistono download pubblicati.

## Prima dell'uso operativo

Eseguire l'accettazione Windows per entrambe le edizioni: avvio portatile/installato, riapertura dal tray e rotazione password, riavvio Windows, avvio automatico sì/no, servizio con privilegi/UAC, ID dopo aggiornamento, blocco delle uscite Lite, file, combinazioni di tasti, sessioni simultanee, heartbeat e chiusure anomale. Eseguire una sessione tra reti esterne reali e verificare il flusso Danea nella vostra installazione Easyfatt. I modelli delle evidenze sono in `clients/policy` ed `evidence`.

Il container Docker e le piattaforme client complete non sono stati eseguiti nell'ambiente della consegna. Per l'elenco preciso di ciò che è stato verificato consultare `docs/VERIFICATION.md`.
