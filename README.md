# Birdesk e SmartAssist

Sorgenti **2.0.0-rc.5** per generare e distribuire i prodotti BISPED.
Interfacce in **italiano e inglese**. Installazione diretta sul computer o sul
server; database e impostazioni vengono conservati durante gli aggiornamenti.

## Cosa consegnare al sistemista

| Prodotto | Pacchetto da generare | Destinazione |
|---|---|---|
| SmartAssist | `SmartAssist-Setup-2.0.0-rc.5-windows-x64.exe` | Gestionale sulla singola postazione o server del punto vendita |
| Server teleassistenza | `BirdeskServer-Setup-2.0.0-rc.5-windows-x64.exe`, oppure bundle Linux | Server Windows o Linux |
| Birdesk Lite | Eseguibile Windows portatile con funzione di installazione | Clienti finali: ricezione assistenza |
| Birdesk Technician | Eseguibile Windows dell'operatore | Tecnici: connessioni, rubrica e gestionale |
| Download bisped.net | `distribution/bisped-downloads/` | Sezione PHP `/assistenza/` del sito |
| Dati del gestionale | `SmartAssist-Dati-Importazione.zip`, consegnato separatamente | Importazione su una nuova installazione |

Il repository contiene i sorgenti e le procedure per generare questi pacchetti.
Non contiene eseguibili Windows già compilati o firmati. I risultati verificati
e il collaudo ancora necessario sono in [COLLAUDO.md](docs/COLLAUDO.md).

## Da dove iniziare

Per il server ID/relay e la pagina download su questa macchina, seguire
[HOSTING.md](docs/HOSTING.md): alberatura, servizi, tunnel e porte di rete.

1. **Compilazione:** [BUILD.md](docs/BUILD.md) produce gli installer e i client.
2. **Installazione nei punti vendita e sul server:** [INSTALLAZIONE.md](docs/INSTALLAZIONE.md).
3. **Uso del gestionale:** [MANUALE.md](docs/MANUALE.md).
4. **Aggiornamenti e backup:** [MANUTENZIONE.md](docs/MANUTENZIONE.md).
5. **Pagina download PHP:** [istruzioni del modulo](distribution/bisped-downloads/README.md).

Su Windows, dalla cartella dei sorgenti e con gli strumenti di compilazione
predisposti, un comando genera entrambi i setup:

```powershell
powershell -NoProfile -File scripts/build-server.ps1 -Mode Production -Product All
```

Su Linux:

```sh
bash scripts/build-native-server.sh --output dist/server/birdesk-native-local
```

Gli strumenti di sviluppo servono al computer che genera i pacchetti. Gli utenti
dei punti vendita installano il prodotto; non devono compilare Rust o Node.

## Struttura dei sorgenti

| Cartella | Contenuto |
|---|---|
| `smartassist/` | Gestionale, API, interfaccia e importazione dati |
| `infra/server/` | Server integrato con gestionale e teleassistenza |
| `infra/relay-engine/` | Rendezvous e relay del desktop remoto |
| `infra/deploy/` | Installazione nativa Linux e setup Windows |
| `clients/native/` | Client Lite e Technician |
| `distribution/bisped-downloads/` | Modulo PHP autonomo per il sito BISPED |
| `scripts/` | Compilazione, pacchetti, importazione, manutenzione e verifiche |
| `tests/`, `clients/policy/` | Prove automatiche e collaudo dei client |
| `docs/` | Guide operative |

I dati clienti, le configurazioni private, le chiavi e i risultati delle build
restano fuori dallo ZIP dei sorgenti. Gli audit storici non sono mescolati alle
guide operative di questa versione.

## Firma del codice (Code Signing)

I binari rilasciati per Windows supportano la firma Authenticode tramite Certum Open Source / SimplySign (`BIRDESK_SIGNING_THUMBPRINT`) oppure certificato PFX effimero (`BIRDESK_SIGNING_PFX_BASE64`, `BIRDESK_SIGNING_PFX_PASSWORD`). I criteri completi di sicurezza e approvazione sono descritti in [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org) (pending project onboarding) / Open Source code signing supported for public releases of `bispednet/birdesk`.

## Licenze

Il motore derivato da RustDesk e il prodotto che lo incorpora mantengono AGPL-3.0.
I nuovi componenti indipendenti indicati in [LICENZE.md](docs/LICENZE.md) sono MIT.
Sono conservate le attribuzioni delle dipendenze; i collegamenti promozionali
sono stati rimossi. `LICENSE` e `NOTICE` descrivono il perimetro applicabile.
