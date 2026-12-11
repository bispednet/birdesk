# Host Birdesk: ID/relay e pagina download

Questa installazione usa servizi Linux nativi su Ubuntu 26.04 x86_64. Il profilo
`relay` fornisce ID, rendezvous e trasporto remoto; il modulo PHP distribuisce i
download. Il gestionale SmartAssist rimane destinato ai punti vendita. Il suo ZIP
dati è conservato privatamente e non viene importato sul server remoto.

## Alberatura

La radice è `/home/funoy/birdesk`. I sorgenti mantengono le cartelle originali:

```text
birdesk/
├── clients/                     # Lite e Technician
├── smartassist/                 # gestionale e portale
├── infra/
│   ├── server/                  # server integrato, anche in modalità relay
│   ├── relay-engine/            # motore ID e relay
│   ├── deploy/                  # installer generici Linux/Windows
│   └── host/                    # template dei servizi di questa installazione
├── distribution/bisped-downloads/
│   ├── public/                  # unica radice HTTP
│   ├── src/                     # codice PHP privato rispetto al web
│   └── tools/                   # pubblicazione dei cataloghi
├── scripts/                     # build e amministrazione
├── docs/                        # guide operative
├── private/                     # esclusa da Git e dagli ZIP sorgente
│   ├── imports/                 # i tre ZIP originali e l'audit ricevuto
│   └── downloads/config.php     # percorso catalogo e chiave PUBBLICA
├── runtime/                     # esclusa da Git e dagli ZIP sorgente
│   ├── bin/                     # Caddy, strumenti e server attivo
│   ├── toolchains/              # Node e Rust locali
│   ├── packages/                # download originali e provenienza/hash
│   ├── build/                   # bundle Linux compilati
│   ├── cache/                   # cache npm e altri strumenti
│   ├── tmp/                     # file temporanei degli strumenti locali
│   ├── config/                  # configurazioni renderizzate per questo host
│   ├── services/                # unità systemd renderizzate
│   ├── data/                    # stato di PHP, Caddy e relay
│   ├── downloads/               # catalogo firmato e file pubblicabili
│   └── logs/                    # log di installazione, build e verifiche
└── target/                      # cache di compilazione Cargo
```

I pacchetti di sistema mantengono i percorsi gestiti da Ubuntu. In
`/etc/systemd/system` si trovano i collegamenti alle unità Birdesk sotto
`runtime/services`. Cloudflared è installato da APT in `/usr/bin/cloudflared`,
con il repository ufficiale Cloudflare; la sua configurazione usa i percorsi
standard, inclusa la directory reale `/home/funoy/.cloudflared`.
I log dei servizi sono consultabili con `journalctl`. Nessun dato del progetto
viene distribuito tra `/opt`, `/srv` e `/var/www`.

`private/imports` ha permessi 0700 e gli originali 0600. Gli utenti senza login
`birdesk-web` e `birdesk-relay` eseguono i servizi Birdesk. Le ACL
consentono solo l'attraversamento della home ai due account e l'accesso del web
alla sua configurazione. Il processo PHP non può leggere gli ZIP riservati né
scrivere il catalogo o i sorgenti. Le unità limitano le scritture alle rispettive
directory dati.

## Servizi e accesso locale

| Servizio | Funzione | Destinazione |
|---|---|---|
| `birdesk-php` | PHP-FPM per il modulo download | `127.0.0.1:9080`, solo FastCGI |
| `birdesk-downloads` | origine HTTP con Caddy | `http://127.0.0.1:8080/` e `/assistenza/` |
| `birdesk-relay` | server ID e relay, profilo WSS | attivo, listener 21115–21119 solo su `127.0.0.1` |

La pagina pubblica espone Birdesk Lite, Birdesk Technician, SmartAssist e l'informativa
privacy su **https://rd.bisped.net**, leggendo il catalogo firmato dal percorso
privato configurato in `private/downloads/config.php`. Le build ufficiali di
distribuzione pubblica sono firmate prima della promozione al canale stabile.
Seguire la procedura del [modulo PHP](../distribution/bisped-downloads/README.md).

La pagina prodotto include presentazione BISPED Piombino, istruzioni in italiano e
inglese, metadati Open Graph / SEO, `robots.txt` e `sitemap.xml`. Il traffico TLS
termina su Cloudflare davanti al tunnel verso l'origine Caddy locale su loopback;
i record DNS di `bisped.net` restano gestiti dal pannello autoritativo configurato.

Il kit Windows e il prompt sono serviti sotto `/build/`, esclusivamente dalla
directory pubblicabile `runtime/downloads/build`, separata dal catalogo firmato.
Il kit è generato con `package_source.py --client-settings` e include solo DNS,
chiave pubblica e profilo di trasporto; il filtro rifiuta IP operativi e campi
estranei. I tre eseguibili Windows verranno pubblicati dopo la compilazione
sulla macchina Windows e la verifica della consegna. SmartAssist parte senza
dati clienti/interventi.

```sh
cd /home/funoy/birdesk
source scripts/host-env.sh
cloudflared --version
systemctl status birdesk-downloads birdesk-php
sudo journalctl -u birdesk-downloads -u birdesk-php -n 50
```

Per rigenerare le configurazioni dopo una modifica ai template:

```sh
python3 scripts/prepare_host.py --check
sudo systemctl daemon-reload
sudo systemctl restart birdesk-php birdesk-downloads
```

## Sottodominio e Cloudflare Tunnel

Cloudflared usa il [pacchetto APT ufficiale](https://pkg.cloudflare.com/index.html),
il binario `/usr/bin/cloudflared` e la normale gestione dei tunnel Cloudflare.
La directory `/home/funoy/.cloudflared` è una directory reale dell'utente, con
permessi 0700. Il certificato account può essere inserito in
`/home/funoy/.cloudflared/cert.pem`, con permessi 0600.

```sh
chmod 600 /home/funoy/.cloudflared/cert.pem
```

Il tunnel dedicato `birdesk-rd` inoltra il traffico HTTPS verso l'origine locale
**`http://127.0.0.1:8080`**. La porta 8080 resta in ascolto solo su loopback. Il servizio
standard `cloudflared.service`, installato con `cloudflared service install`, è
abilitato all'avvio e usa `/etc/cloudflared/config.yml`. La preparazione in
`~/.cloudflared/` mantiene credenziali JSON con permessi 0600 fuori dal repository.
Il file di configurazione attivo accetta `rd.bisped.net` seguito da un catch-all 404.

1. Nel pannello DNS di `bisped.net`: record CNAME `rd` verso il Custom Hostname
   del tunnel configurato su Cloudflare (`<tunnel-origin>`).
2. In Cloudflare SSL/TLS → Custom Hostnames: `rd.bisped.net` con certificato
   gestito e origine personalizzata `<tunnel-origin>`.

Hostname e certificato risultano `active` su `rd.bisped.net`.
Riferimento: [Custom Hostnames e origini personalizzate](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/domain-support/create-custom-hostnames/).

```sh
systemctl status cloudflared
sudo journalctl -u cloudflared -n 50
```

## Porte da aprire

**Profilo attivo dall'8 dicembre 2026: WSS su HTTPS 443**, con `/ws/id` e
`/ws/relay` instradati da Caddy ai listener locali. Il relay usa
`BIRDESK_NATIVE_BIND_IP=127.0.0.1`; tutti i listener TCP/UDP del motore restano
su loopback. Non occorre aprire porte in ingresso aggiuntive per questo profilo.
L'upgrade WSS pubblico e il rifiuto delle richieste non autorizzate sono stati
verificati; il collaudo desktop richiede i client Windows effettivi.

Le regole di ingresso native qui sotto si applicano soltanto a un eventuale
profilo TCP/UDP diretto, con hostname DNS dedicato e firewall configurato.

| Direzione | Protocollo/porta | Uso |
|---|---|---|
| Uscita | TCP e UDP **7844** | connessioni di cloudflared a Cloudflare |
| Uscita | DNS verso il resolver configurato; HTTPS 443 | risoluzione e aggiornamenti/download |
| Ingresso | **nessuna** per il sito via tunnel | non inoltrare 80, 443, 8080 o 9080 |
| Ingresso | TCP **21115** | test NAT del client nativo |
| Ingresso | TCP e UDP **21116** | registrazione ID e rendezvous |
| Ingresso | TCP **21117** | traffico delle sessioni via relay |

Per il trasporto nativo, consentire le ultime tre regole nel firewall host e
nell'eventuale firewall del provider; se il server è dietro NAT, inoltrarle dal
router alla macchina con prenotazione DHCP. Verificare che la connessione abbia
un indirizzo raggiungibile dall'esterno: il solo port forwarding non risolve il
CGNAT. L'indirizzo WAN resta nel router/DNS o nel gestore dei segreti, fuori dai
sorgenti, dalla documentazione e dai log condivisi.

Per ID/relay usare un hostname distinto dal sito web, con record **DNS only**
(senza proxy arancione) se si usa il trasporto nativo. Il DNS verrà configurato
privatamente; i client e l'ambiente di build usano il nome host. Una connessione
nativa diretta rende l'indirizzo di destinazione osservabile ai client.

Le porte **21114, 21118 e 21119** non vanno esposte pubblicamente. Il profilo
relay non avvia l'API 21114; i listener WebSocket 21118/21119 del motore possono
ascoltare su tutte le interfacce: bloccarli nel firewall prima dell'attivazione.
Il solo fatto di non configurarli nel tunnel non applica un filtro di rete.
Non occorre aprire RDP 3389 per Birdesk.

Il normale hostname HTTP di Cloudflare Tunnel non trasporta direttamente il
protocollo TCP/UDP dei client nativi. Per evitare porte in ingresso occorre
progettare e collaudare un percorso diverso, ad esempio un trasporto WSS già
compatibile con i client oppure una rete privata. Non considerarlo attivo con la
sola pubblicazione della pagina web.

Il firewall UFW era inattivo all'ispezione iniziale e non viene attivato o
modificato da questa preparazione. Conservare le regole di amministrazione già
necessarie alla macchina quando si configura il firewall.

## Attivazione del server ID/relay

Questo host è già inizializzato con `rd.bisped.net` e il profilo WSS descritto
sopra. I client del kit incorporano `BIRDESK_TRANSPORT=wss`, hostname e chiave
pubblica; l'API rimane vuota in modalità relay-only. Il gestionale viene
installato sui PC del negozio. Non reinizializzare le chiavi del relay attivo.

La procedura seguente riguarda una nuova installazione con profilo nativo
diretto; configurare la rete prima di avviarla.

Dopo avere scelto il nome DNS, configurato il firewall e verificato il bundle:

```sh
cd /home/funoy/birdesk
sudo -u birdesk-relay runtime/bin/birdesk-server relay-init \
  /home/funoy/birdesk/runtime/data/relay ids.example.org
sudo systemctl enable --now birdesk-relay
sudo journalctl -u birdesk-relay -n 50
```

Sostituire `ids.example.org` con il nome effettivo; non usare un indirizzo IP nei
sorgenti. La configurazione e le chiavi rimangono in `runtime/data/relay`, con
accesso ristretto. Conservare un backup protetto di questa directory: cambiare
la chiave Ed25519 richiede di aggiornare la chiave pubblica dei client. Il comando
di inizializzazione rifiuta una configurazione già presente.

Il test da una rete esterna deve coprire registrazione dell'ID, connessione
diretta e connessione forzata via relay tra due client reali. Un controllo locale
delle porte non dimostra l'inoltro del router né il funzionamento su Windows.

## Build e manutenzione

```sh
source scripts/host-env.sh
python3 scripts/build_native_server.py --check
bash scripts/build-native-server.sh --jobs 3 --output runtime/build/NUOVA-RELEASE
```

Il bundle registra distribuzione, architettura, dipendenze dinamiche e hash.
Fermare il relay prima di sostituire il binario attivo, conservare il bundle
precedente e verificare riavvio e client. I toolchain sono locali; i pacchetti
PHP/OpenSSL/libsodium vengono aggiornati con Ubuntu. Gli hash e la provenienza
di Caddy/Node sono registrati in `runtime/packages`.
Cloudflared viene aggiornato tramite APT dal repository ufficiale Cloudflare.

Prima di creare una consegna pubblica usare `scripts/package_source.py`, che
esclude esplicitamente `private/` e `runtime/`; non comprimere l'intera home o la
directory operativa. Proteggere separatamente i backup di configurazioni, chiavi
e dati.

```sh
python3 scripts/package_source.py --output runtime/packages/Birdesk-Sorgenti-host.zip
```

Riferimenti tecnici verificati: [protocolli Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/protocols/)
e [porte di uscita](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/).
