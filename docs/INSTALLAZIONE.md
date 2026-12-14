# Installazione per il sistemista

Questa guida copre l'installazione dei pacchetti generati dai sorgenti. La
procedura per compilarli è in [BUILD.md](BUILD.md). I dati privati di un
punto vendita esistente non fanno mai parte delle release pubbliche e vengono
gestiti separatamente tramite archivi di importazione dedicati.

## 1. Scegliere cosa installare

| Esigenza | Installazione |
|---|---|
| Banco del negozio su un PC | SmartAssist Standalone. Il setup Windows coordinato include Technician della stessa versione e verifica l'avvio del servizio al termine della configurazione interattiva. Le prove del solo Store possono includere un Technician precedente verificato. |
| Negozio con più postazioni | SmartAssist in modalità LAN sul server. Sulle altre postazioni scegli Configura LAN in Technician oppure apri l’indirizzo del server nel browser. |
| Gestionale, rubrica remota e conteggio assistenze integrati | Birdesk Server, profilo `monolith` |
| Solo infrastruttura di connessione remota | Birdesk Server, profilo `relay` |

Ogni punto vendita può avere una propria installazione e un proprio database.
Installare Store e un relay separato non crea automaticamente una sincronizzazione
fra negozi. Su Windows Standalone il servizio locale riceve le durate da
Technician rc.13 dopo l’accesso a SmartAssist Desktop sullo stesso PC.
Aggiorna anche Technician autonomo se lo usi. In LAN il conteggio centralizzato
richiede il server integrato. Non mettere il file SQLite su una condivisione SMB/NAS per
aprirlo contemporaneamente da più PC: le postazioni usano il servizio HTTP.

## 2. SmartAssist su Windows

Sistema previsto: Windows 10/11 o Windows Server 2019 e successivi, x64.
Per il servizio automatico è richiesto .NET Framework 4.8, mantenuto aggiornato
con il sistema operativo.

1. Verifica versione, SHA-256 e stato della firma del setup. Usa le anteprime solo in collaudo.
2. Avvia `SmartAssist-Setup-<versione>-windows-x64.exe`. Scegli una postazione singola oppure il server LAN del negozio.
3. Solo su una nuova installazione, prima di inizializzare l’archivio, puoi selezionare lo ZIP privato di importazione. Il setup verifica struttura e digest e migra una copia. Lascia vuoto il campo per partire da un archivio nuovo. Il backup cifrato `.bsa` si ripristina dal gestionale.
4. Avvia il servizio e apri **SmartAssist** sulla macchina che ospita i dati. Il collegamento esegue `SmartAssist.exe` con WebView2. Se richiesto, completa la procedura guidata per il negozio e il primo amministratore e configura il secondo fattore. Vedi [Primo avvio e accesso](MANUALE.md#primo-avvio-e-accesso).
5. Verifica intestazione, utenti e permessi. Prova la stampa con una scheda fittizia. In LAN configura DNS e HTTPS sul reverse proxy prima di aprire `/smartassist/` dalle altre postazioni. Il servizio resta in ascolto locale.

**Aggiornamento.** Prima di aggiornare salva un backup e verifica di poterlo ripristinare in ambiente separato. Avvisa tutte le postazioni e chiudi il gestionale. Esegui il setup sulla macchina che ospita il servizio. Il setup riconosce l’installazione e riutilizza dati e configurazione. Il servizio Store distribuisce anche l’interfaccia. Dopo l’aggiornamento riapri SmartAssist, ricarica le pagine LAN, verifica accesso, anagrafiche, impostazioni e stampa e prova un riavvio del PC. Se parte la procedura iniziale su un archivio esistente, fermati e verifica installazione e indirizzo.

Consulta [la guida Windows](../infra/deploy/windows/README.md) per percorsi, servizio e conservazione dei dati.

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
Lite riceve assistenza. Technician permette al tecnico di collegarsi e aprire il gestionale.
Il setup coordinato di SmartAssist include una copia portatile di Technician. L’operatore la apre da **Teleassistenza**. Questo passaggio non installa il servizio di accesso non presidiato di Birdesk. Per aggiornare un client autonomo già presente usa il download Technician. Per aggiornare il componente integrato esegui il setup SmartAssist.
Il setup del servizio non crea una password fissa. Può importare un profilo
che ne contiene già una. Vedi la [guida Windows per il negozio](BIRDESK-WINDOWS.md)
per verificare password, avvio, aggiornamento e disinstallazione.

Prima di distribuirli provare i file generati su Windows: avvio portatile,
installazione, riavvio, ID persistente, rotazione password, trasferimento file,
tasti speciali, sessioni contemporanee e aggiornamento. Il collaudo riguarda gli
eseguibili esatti che verranno consegnati.

## 6. Portale download (`rd.bisped.net` o `/assistenza/`)

Installa il modulo [bisped-downloads](../distribution/bisped-downloads/README.md)
e configura il server web affinché esponga solo la sottocartella `public/`.
Tieni l’archivio delle release fuori dalla radice pubblica.
Il sito legge il catalogo e indica versione, canale e stato della firma per ogni
download. La firma del catalogo e quella dei singoli eseguibili sono verifiche distinte.

Gli archivi dati privati dei punti vendita restano sempre separati dai pacchetti pubblici.
