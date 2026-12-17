# Installazione nativa Windows / Windows native installation

## Italiano

I setup generati sono `SmartAssist-Setup-VERSIONE-windows-x64.exe` e
`BirdeskServer-Setup-VERSIONE-windows-x64.exe`. Richiedono Windows x64 nativo
(Windows 10 build 17763 / Server 2019 o successivi), .NET Framework 4.8 e
aggiornamenti di sicurezza correnti. Per una nuova installazione usare una
versione di Windows ancora supportata. ARM64, x86 ed emulazione non sono target
di questi pacchetti.

L'installazione richiede privilegi amministrativi. L'applicazione gira come
servizio Windows **LocalService**, tramite il componente WinSW ufficiale
verificato. Non richiede Python, Rust, Node o Inno Setup sul computer del negozio.

| Prodotto/modalita | Servizio | Programma | Dati e configurazione privata |
| --- | --- | --- | --- |
| SmartAssist, singolo PC o LAN | `BirdeskStore` | `%ProgramFiles%\Birdesk\SmartAssist` | `%ProgramData%\Birdesk\store` |
| Server completo | `BirdeskServer` | `%ProgramFiles%\Birdesk\Server` | `%ProgramData%\Birdesk\monolith` |
| Solo rendezvous/relay | `BirdeskServer` | `%ProgramFiles%\Birdesk\Server` | `%ProgramData%\Birdesk\relay` |

Si installa una sola istanza per prodotto. Server completo e relay sono due
profili alternativi della stessa installazione. Le directory dei programmi sono
fisse; non collocare eseguibili o script amministrativi in cartelle scrivibili
dagli operatori. Non impostare variabili `BIRDESK_*` a livello macchina: avrebbero
precedenza sulla configurazione privata, quindi il gestore rifiuta configurazione
e avvio quando le rileva.

### Server di teleassistenza facoltativo

Per continuare a usare i server già configurati lascia la casella deselezionata.

1. **Stesso PC**. Alla fine di una nuova installazione interattiva di SmartAssist
   seleziona **Configura anche il server di teleassistenza su questo PC**.
   Si apre un secondo setup limitato al relay. La scelta non appare durante
   gli aggiornamenti, in modalità silenziosa o se esistono un server o dati conservati.
2. **Server dedicato**. Apri **BirdeskServer-Setup** direttamente sul server e
   lascia selezionato **Solo teleassistenza (ID e relay)**. Non serve installare
   SmartAssist, creare un account o trasferire l'archivio del negozio.
3. Indica il DNS o IPv4 raggiungibile dai client, senza protocollo o porta.
   Il setup non apre il firewall. Il nuovo servizio ha avvio manuale anche al
   riavvio di Windows. Una volta verificata la rete puoi scegliere **Avvia il
   servizio adesso** o avviarlo in seguito dal gestore amministrativo.
4. Seleziona **Mostra il profilo per Lite e Technician** alla fine del setup
   o nel menu Start di Birdesk Server. Copia soltanto il file pubblico
   **Birdesk-Server.birdesk.json** dalla cartella del programma sui PC autorizzati.
   Contiene i due indirizzi e la chiave pubblica. Distribuiscilo tramite un
   canale verificato e conserva la directory privata del relay sul server.
5. Apri **Birdesk-Server.public-key.sha256.txt** sul server. Contiene l'impronta
   SHA-256 dei 32 byte della chiave pubblica decodificata. Comunicala separatamente
   all'operatore. Prima di importare il profilo verifica che i 64 caratteri
   coincidano con quelli mostrati da Birdesk. In caso di differenze annulla.

Aggiorna o rimuovi il server con la sua voce separata in Windows. Un aggiornamento
di SmartAssist lascia intatto Birdesk Server. La disinstallazione del server
conserva l'identità in ProgramData e rimuove il profilo pubblico e l'impronta
da Program Files.

### Prima installazione

Il setup SmartAssist della suite Windows dalla rc.10 comprende Birdesk Technician.
Aprire **Teleassistenza** per usare la console. **Torna a SmartAssist** riporta
al gestionale. **Apri in finestra separata** consente di spostare la console
su un secondo monitor. Per una postazione LAN che usa solo il browser, scaricare
Technician e configurare l'indirizzo del negozio in **Account e SmartAssist**.
Prima di aggiornare chiudere entrambi i programmi dopo aver concluso le sessioni.

1. Scegliere la modalità nel setup. Su una postazione singola il servizio
   SmartAssist ascolta su `127.0.0.1:8095`. Il collegamento apre l'applicazione
   Windows `SmartAssist.exe`, che usa Microsoft Edge WebView2. In modalità LAN
   il servizio resta locale. Per le altre postazioni configurare un ingresso
   HTTPS separato e aprire il percorso `/smartassist/` nel browser.
2. Per LAN o server completo indicare l'origine HTTPS definitiva, senza percorso,
   query, credenziali o frammento. Per il relay indicare il nome DNS o IPv4 senza
   protocollo o porta. Il setup non configura DNS, certificati o firewall.
3. Su una destinazione nuova e possibile selezionare il pacchetto dati ZIP. Deve
   contenere esattamente `manifest.json`, `smartassist.db`, `LEGGIMI.txt`. Il setup
   verifica nomi, dimensioni e SHA-256, migra una copia e confronta i conteggi di
   clienti/interventi/configurazione mediante lo strumento offline. Il processo
   Rust controlla l'integrita e conserva i dati originali durante la migrazione.
   Le copie temporanee sono private; quella estratta viene rimossa dopo il
   controllo. Il database originale nel proprio ZIP resta invariato.
4. Lasciare vuoto il campo ZIP per iniziare senza clienti/interventi. Il profilo
   relay non contiene un gestionale e non accetta un ZIP dati. Non si importa
   sopra un database gia inizializzato: non cancellare configurazione o chiavi
   per aggirare questo controllo.
5. Dalla rc.11 il setup interattivo SmartAssist su postazione singola avvia
   il servizio dopo la configurazione e attende la risposta di `/readyz`.
   In caso di errore controllare **Servizio → Stato e Gestione Servizio**.
   In modalità LAN l'avvio è una scelta esplicita. Il setup silenzioso
   lascia il servizio fermo per impostazione predefinita. Per aggiornare
   una postazione singola già configurata e avviarla usare
   `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /STARTSTORE=1`. Controllare
   il codice di uscita prima di aprire SmartAssist. Questa opzione richiede
   che i dati e i marcatori di installazione della postazione siano presenti.
   Aprire il collegamento sulla macchina
   che ospita i dati. Al primo accesso seguire la procedura guidata per creare
   l'amministratore e configurare il negozio. Su un PC condiviso lasciare
   disattivato l'accesso automatico. Solo per il server completo consultare
   `FIRST-ACCESS.txt`. Completare il secondo fattore se richiesto e conservare
   separatamente i codici di recupero.
6. Il servizio viene registrato solo dopo preparazione/importazione riuscita. La
   casella finale consente di avviarlo. Per LAN/server e inizialmente deselezionata:
   completare prima i controlli di rete. SmartAssist e il server completo hanno
   avvio automatico ritardato. Il nuovo relay ha avvio manuale. L'avvio dal gestore
   verifica anche `/readyz` o le porte locali relay; se fallisce, ferma il servizio
   e mostra un errore.

Le directory dati danno accesso a System, Administrators e LocalService. Le
cartelle di preparazione sono accessibili solo a System/Administrators finche
importazione e controlli non sono riusciti. Un errore puo lasciare una cartella
privata `.install-*` per la diagnosi: non e registrata come directory operativa.

### HTTPS e rete

Usare un reverse proxy nativo (ad esempio Caddy installato e mantenuto sullo stesso
host). Per SmartAssist inoltrare l'origine HTTPS a `127.0.0.1:8095`. Per il server
completo inoltrare a `127.0.0.1:8090`, con `/ws/id` verso `127.0.0.1:21118` e
`/ws/relay` verso `127.0.0.1:21119`; bloccare all'esterno
`/birdesk/v1/internal/*` e `/internal/*`. Non esporre direttamente la API identita
locale sulla porta 21114. Conservare Host e i normali header del proxy. Con una
CA interna installarne la radice sui soli dispositivi autorizzati.

Per il trasporto nativo monolith/relay servono TCP 21115–21117 e UDP 21116; HTTPS
richiede la porta del proxy scelta. WebSocket 21118–21119 deve passare dal proxy
quando utilizzato. Limitare il firewall alle interfacce/reti previste e verificare
una sessione remota reale: un listener aperto non prova il funzionamento dei client.
In modalita standalone non aprire porte nel firewall per SmartAssist.

### Gestione del servizio

Aprire PowerShell **come amministratore** nella directory del programma.
Per il gestionale:

```powershell
Set-Location "$env:ProgramFiles\Birdesk\SmartAssist"
.\manage-native.ps1 -Action Status -Profile store
.\manage-native.ps1 -Action Stop -Profile store
.\manage-native.ps1 -Action Start -Profile store
```

Per il server usare la directory `Birdesk\Server` e `-Profile monolith` oppure
`-Profile relay`. Dopo la prima configurazione il gestore legge il profilo
persistito. `-Action Configure` serve al setup e a una riparazione amministrativa:
preserva configurazione, chiavi e dati esistenti. Non e un comando per cambiare
profilo o sovrascrivere database. Il parametro `-ShowErrors` aggiunge una finestra
di errore alle operazioni avviate dall'interfaccia.

`smartassist-tool.exe` e incluso per le operazioni offline. Per usarlo serve una
chiave privata tramite `BIRDESK_DATA_KEY_FILE`; non mettere chiavi o password nella
riga di comando, nelle variabili di sistema o nei log. `--help` elenca i comandi
senza aprire database. Non avviare una seconda istanza contro i dati del servizio.

### Aggiornamento, backup e disinstallazione

Dalla RC21 SmartAssist Desktop controlla le pubblicazioni all’avvio e ogni
sei ore. Il tecnico sceglie quando scaricare e installare. L’aggiornamento
guidato usa `/UPDATEONLY=1` e un riscontro monouso fra desktop e installer.
Prima di fermare il servizio verifica l’installazione, la presenza dei due
database, la configurazione e la modalità salvata. Se la verifica fallisce
interrompe l’operazione. Per le installazioni LAN concordare il fermo con tutti
gli operatori. Il setup interattivo ripristina lo stato precedente del servizio.
La prima installazione e l’opzione silenziosa `/STARTSTORE=1` restano separate.

Prima di aggiornare eseguire un backup verificato. Il setup ferma il servizio,
aggiorna i file del programma e riusa i dati. Non importa nuovamente il ZIP e non
rigenera chiavi. Se la nuova versione applica migrazioni, ripristinare insieme
binari e backup compatibile; sostituire solo l'eseguibile non e un rollback sicuro.

Per una copia completa fermare il servizio e conservare **l'intera directory
dati**, comprese configurazione, chiavi, database account, eventuali file WAL e
identita relay, in una destinazione protetta/cifrata. Verificare il ripristino su
un'installazione isolata prima di considerare il backup utilizzabile. Il ZIP di
importazione iniziale non e un backup dell'installazione operativa. Gli archivi
SmartAssist esportabili dall'applicazione hanno la portata indicata dall'app.

La disinstallazione rimuove il servizio e i programmi, e **conserva i dati**.
Una reinstallazione riutilizza il profilo e l'origine conservati. La cancellazione
definitiva dei dati e un'operazione amministrativa separata, successiva a backup e
conferma. Log privati: directory `logs` e `setup.log` sotto la directory dati.

### Generare i setup dai sorgenti

Sul computer di compilazione: VS2022 Desktop C++/Windows SDK con MSVC v143 x64,
CMake, Rust **1.100.1 MSVC x64**, Node **24**, Python **3.11+**, Inno Setup **6.3+**.
Usare una Developer PowerShell x64 di VS2022 aperta come utente standard.

```powershell
.\scripts\build-server.ps1 -Mode Development -Check
.\scripts\build-server.ps1 -Mode Development -Product All
.\scripts\build-server.ps1 -Mode Production -Product All -Output D:\rilasci\birdesk
```

`-Product` accetta `All`, `Store`, `Server`; `-Jobs` limita la parallelizzazione.
L'output predefinito e `dist\windows`, con setup, runtime verificabili e manifest
SHA-256. Le build Development portano il suffisso `UNSIGNED-DEVELOPMENT`.
Con **-Product Store** la build crea prima il setup server e ne incorpora una
copia identica, vincolata al suo SHA-256. La cartella **server** dell'output
contiene il setup separato e le impronte. I download coordinati rimangono tre.
Production accetta Azure Artifact Signing, certificato Windows o PFX. Vedi
[BUILD.md](../../../docs/BUILD.md). I compilatori non ricevono le variabili
di firma. La build verifica sempre l’hash ufficiale di WinSW prima di copiarlo.
Con Azure firma la sola copia ridistribuita e inserisce il suo SHA-256 nella
copia di manage-native.ps1 prima di firmare anche lo script. Il manifest conserva
entrambi i digest. Gli altri metodi mantengono il file originale. La marcatura
temporale richiede connessione. `-Offline` e
supportato solo per Development con cache Cargo/npm e i file esatti indicati da
`BIRDESK_LIBSODIUM_ARCHIVE` e `BIRDESK_WINSW_BINARY`.

`-AllowHostedCiBuild` ammette il token amministratore del runner effimero soltanto
con `GITHUB_ACTIONS=true` e `RUNNER_ENVIRONMENT=github-hosted`. E un'eccezione di
compilazione esplicita per il workflow fornito; non modifica i controlli del setup
o del gestore dei servizi e non viene usata su workstation/server ordinari.

## English

The two source-built installers provide a real Windows SCM service through pinned
official WinSW using the OS-serviced .NET Framework 4.8. Store supports local-only
and LAN profiles; the server supports monolith or relay. Native x64 only. Programs
use fixed Program Files directories; private persistent data uses the ProgramData
locations in the table above. No development tools are required on the shop PC.

For remote support on the same PC, select **Set up the remote support server
on this PC too** at the end of a new interactive SmartAssist installation.
This option is off by default and unavailable during upgrades, silent setup
or when server data is present. For a dedicated host, run **BirdeskServer-Setup**
separately. Keep **Remote support only (ID and relay)** selected. Enter the DNS
name or IPv4 address that clients can reach, without a scheme or port.

The relay needs no shop archive or operator account. It starts manually.
Choose **Start the service now** only after reviewing network access. Use
**Show the profile for Lite and Technician** on the last page or in Start.
Distribute only **Birdesk-Server.birdesk.json** from the program directory
to authorised PCs through a trusted channel. Keep the private server identity
in ProgramData. Open **Birdesk-Server.public-key.sha256.txt** on the server.
This SHA-256 fingerprint covers the 32 decoded public key bytes. Communicate it
separately and check all 64 characters against the Birdesk import prompt.
Cancel on any mismatch. Update and uninstall Birdesk Server separately from
SmartAssist. Uninstall removes the profile and fingerprint from Program Files
and retains the server identity in ProgramData.

The interactive workspace setup optionally imports the separate private data ZIP **before
first initialization/start**, validates its exact members, size and SHA-256, runs
the Rust migration and verifies row counts. Existing databases/keys are never
overwritten. Failed preparation stays private and cannot become the service data
directory. For SmartAssist, start the service and open SmartAssist.exe on
the host. The Windows application uses WebView2. Complete the first-run wizard
to set up the shop and administrator. Leave automatic sign-in off on shared PCs.
For the full server follow FIRST-ACCESS.txt. Complete MFA if prompted.

The coordinated Windows Store setup includes Birdesk Technician from rc.10.
Open Remote Support for the console, then return to SmartAssist or detach the
console for a second monitor. On browser-only workstations, use the separate
Technician download and configure the shop LAN URL.

TLS, DNS and firewall configuration are explicit deployment steps. Store listens
on loopback8095; monolith HTTP on loopback8090. Configure native HTTPS ingress
before LAN/Internet use, keep native identity21114 private, proxy WebSocket routes
as described above and block internal API routes. Remote transport uses
TCP21115–21117 and UDP21116. Installer Start checks readiness, not full remote-client
acceptance. Only Store and the full server use delayed automatic startup by default.

Run the documented `manage-native.ps1` commands in elevated PowerShell. Upgrades
stop the service and preserve data; uninstallation preserves all ProgramData.
Back up the complete stopped-service data/configuration/keys to protected storage
and prove recovery on an isolated installation. Restore a compatible database
and binary version together when rolling back. The initial import ZIP is not an
operational backup.

Build prerequisites and commands are listed above. Production requires Authenticode
credentials and a trusted online timestamp; Development outputs are clearly
unsigned. Compiler/lockfile, pinned libsodium static CRT, official wrapper hash,
PE architecture and system dependencies are checked. Licenses are in `LICENSE`,
`NOTICE`, `MIT.txt`, `WinSW.LICENSE.txt` and `libsodium.LICENSE`. Distribute the
matching complete source as required by the applicable application licenses.

**Acceptance status:** source validation and pure helper regressions do not
constitute an executed Windows native build/install. Compile these installers on
Windows and test UAC, first start, MFA, ZIP import, upgrade, restart, backup/restore,
uninstall/reinstall and a real remote session before releasing the resulting
SHA-256 for production. The artifact manifest records acceptance as pending.
