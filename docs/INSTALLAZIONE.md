# Installazione per il sistemista

Questa guida copre l'installazione dei pacchetti generati dai sorgenti. La
procedura per compilarli è in [BUILD.md](BUILD.md). I dati privati di un
punto vendita esistente non fanno mai parte delle release pubbliche e vengono
gestiti separatamente tramite archivi di importazione dedicati.

## 1. Scegliere cosa installare

| Esigenza | Installazione |
|---|---|
| Gestionale su un solo PC | SmartAssist, modalità Standalone |
| Gestionale per più postazioni dello stesso negozio | SmartAssist, modalità LAN sul server; le postazioni aprono il suo indirizzo nel browser |
| Gestionale, rubrica remota e conteggio assistenze integrati | Birdesk Server, profilo `monolith` |
| Solo infrastruttura di connessione remota | Birdesk Server, profilo `relay` |

Ogni punto vendita può avere una propria installazione e un proprio database.
Installare Store e un relay separato non crea automaticamente una sincronizzazione
fra negozi o l'integrazione delle sessioni remote nel gestionale: per quest'ultima
usare il monolite. Non mettere il file SQLite su una condivisione SMB/NAS per
aprirlo contemporaneamente da più PC: le postazioni usano il servizio HTTP.

## 2. SmartAssist su Windows

Sistema previsto: Windows 10/11 o Windows Server 2019 e successivi, x64.
Per il servizio automatico è richiesto .NET Framework 4.8, mantenuto aggiornato
con il sistema operativo.

1. Eseguire `SmartAssist-Setup-<versione>-windows-x64.exe`.
2. Scegliere uso su singola postazione oppure server LAN del negozio.
3. Per una nuova installazione con i dati esistenti, selezionare lo ZIP di
   importazione **prima del primo avvio**. Il setup verifica struttura e digest;
   il gestionale migra una copia del database.
4. Completare il primo accesso nel browser, impostare la password e MFA.
5. Verificare clienti e interventi; impostare intestazione, recapiti e operatori
   del punto vendita. Il pacchetto contiene la configurazione del negozio d'origine.

Il server Windows usa un servizio SCM reale tramite WinSW e il collegamento
desktop apre il gestionale nel browser. Il setup e gli aggiornamenti conservano
dati e configurazione. Il collaudo comprende riavvio del PC e ripristino di un backup.

Per la LAN configurare nome DNS e HTTPS sul reverse proxy del server. Il backend
resta su loopback. La modalità Standalone usa il loopback della stessa postazione
e non richiede un dominio pubblico. I percorsi, le credenziali iniziali protette e
i comandi del gestore sono descritti in
[infra/deploy/windows](../infra/deploy/windows/README.md).

## 3. Server teleassistenza su Windows

Eseguire `BirdeskServer-Setup-<versione>-windows-x64.exe` e scegliere il profilo:

- **Monolith:** gestionale e servizi remoti integrati. Configurare il nome HTTPS,
  il proxy e l'account iniziale; importare i dati prima del primo avvio se necessari.
- **Relay:** identità persistente, rendezvous e trasporto. Non ospita il gestionale.

Non avviare monolite e relay sulla stessa macchina con le porte predefinite:
usano le stesse porte di trasporto. Conservare la chiave pubblica del server per
compilare/configurare i client, e proteggere la relativa chiave privata con i dati.

## 4. Server Linux

Consegnare al sistemista il bundle generato su una distribuzione e architettura
compatibili. Il manifest elenca sistema, librerie richieste e SHA-256.
Installare le librerie runtime dichiarate e Caddy come servizio nativo dell'host.
Gli esempi seguenti partono dalla cartella dei sorgenti; nel bundle gli stessi
strumenti si trovano in `service-tools/`.

### Configurazione e installazione

Sostituire hostname e recapito con i valori effettivi. Per il monolite:

```sh
python3 scripts/configure.py --profile monolith \
  --domain assistenza.bisped.net --email amministrazione@bisped.net \
  --output .deployment/monolith.env

sudo python3 scripts/install_native.py install --profile monolith \
  --bundle dist/server/birdesk-native-local \
  --env-file .deployment/monolith.env
```

La configurazione genera segreti casuali e rifiuta di sovrascrivere file esistenti.
L'installazione prepara il servizio senza avviarlo. `--plan` mostra preventivamente
le operazioni, senza stampare i segreti.

### Importare clienti e interventi

Su una destinazione nuova e a servizio fermo:

```sh
sudo python3 scripts/install_native.py import-legacy --profile monolith \
  --source-zip /percorso/riservato/SmartAssist-Dati-Importazione.zip
sudo python3 scripts/install_native.py start --profile monolith
```

Solo se si desidera iniziare con un negozio vuoto:

```sh
sudo python3 scripts/install_native.py start --profile monolith --initialize-empty
```

Per un gestionale LAN indipendente usare `--profile store` e generare il file con:

```sh
python3 scripts/configure.py --profile store --domain smartassist.local \
  --tls internal --output .deployment/store.env
```

Ripetere installazione, importazione e avvio con il profilo `store`. Per il solo
relay usare `--profile relay`, un dominio raggiungibile e la propria email.

### Percorsi stabili

| Elemento | Percorso Linux |
|---|---|
| Dati e chiavi | `/var/lib/birdesk/<profilo>/` |
| Configurazione privata | `/etc/birdesk/<profilo>.env` |
| Release attiva | `/opt/birdesk/<profilo>/current/` |
| Servizio | `birdesk-<profilo>.service` |
| Frammento HTTPS | `/etc/caddy/birdesk/<profilo>.caddy` |

### HTTPS e porte

Importare i frammenti nel Caddyfile dell'host, mantenendo le altre sezioni già
presenti, con questa direttiva al livello principale:

```caddyfile
import /etc/caddy/birdesk/*.caddy
```

Validare prima di ricaricare il servizio:

```sh
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

Il frammento usa il tipo di certificato scelto. Con `internal`, distribuire la
sola CA pubblica alle postazioni autorizzate; con `public` servono DNS e accesso
all'autorità ACME. Non distribuire la chiave privata della CA.

| Uso | Porte |
|---|---|
| Monolite HTTPS | TCP 443; TCP 80 per redirect/ACME secondo configurazione |
| Store LAN HTTPS | TCP 8443 |
| Trasporto remoto monolite/relay | TCP 21115, 21116, 21117; UDP 21116 |
| Backend HTTP locale | 127.0.0.1:8090 monolite; 127.0.0.1:8095 Store |
| API e WebSocket interni | 21114, 21118, 21119 protetti dal firewall dell'host |

I WebSocket pubblici passano dal proxy HTTPS. Il bridge interno non deve essere
esposto. Controllare servizio e log con `systemctl status` e `journalctl -u`.

## 5. Client per tecnici e clienti finali

Generare i client con hostname e chiave pubblica del server effettivo.
Lite riceve assistenza; Technician permette al tecnico di collegarsi e aprire il
gestionale. La funzione di installazione comprende il servizio Windows.
Il setup del servizio non crea una password fissa. Può importare un profilo
che ne contiene già una. Vedi la [guida Windows per il negozio](BIRDESK-WINDOWS.md)
per verificare password, avvio, aggiornamento e disinstallazione.

Prima di distribuirli provare i file generati su Windows: avvio portatile,
installazione, riavvio, ID persistente, rotazione password, trasferimento file,
tasti speciali, sessioni contemporanee e aggiornamento. Il collaudo riguarda gli
eseguibili esatti che verranno consegnati.

## 6. Portale download (`rd.bisped.net` o `/assistenza/`)

Copiare il modulo [bisped-downloads](../distribution/bisped-downloads/README.md)
nella radice web configurata (come `rd.bisped.net` oppure `/assistenza/`).
Configurare l'archivio privato delle release fuori dalla cartella pubblica.
La pagina legge il catalogo firmato e mostra automaticamente le ultime versioni di
Lite, Technician e SmartAssist, rimandando a GitHub per il codice sorgente.

Gli archivi dati privati dei punti vendita restano sempre separati dai pacchetti pubblici.
