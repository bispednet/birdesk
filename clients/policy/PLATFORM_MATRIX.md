# Matrice piattaforme native

| Piattaforma | Ricezione Lite | Technician e SmartAssist | Stato osservato |
| --- | --- | --- | --- |
| Windows x64 | Schermata Lite, eseguibile portatile/installabile, servizio SCM, scelta startup | Sessioni multiple native, WebView2, SSO, export con Salva con nome | Sorgenti e workflow preparati; build completa e collaudo non eseguiti |
| Linux x64 | Schermata Lite e receiver nativo; dipende da X11/Wayland/permessi del sistema | Sessioni native e finestra WebKitGTK dell'app; export con dialog | Script build candidato; build completa e collaudo non eseguiti |
| Android ARM64 | Schermata Lite, consenso MediaProjection, permessi espliciti, UI permessi/connessioni native | Connessioni native, widget Android WebView, export SAF | Script APK candidato; build e collaudo dispositivo non eseguiti |
| Altre piattaforme | Fuori perimetro operativo | Integrazione SmartAssist nativa disabilitata fuori dalle tre piattaforme previste | Fuori dal collaudo di questa revisione |

## Toolchain e prerequisiti

- Windows: Windows 2022/x64, Rust 1.100.1, Flutter 3.24.5, LLVM 15.0.6, vcpkg al commit registrato, Microsoft Edge WebView2 Runtime. La pipeline non installa silenziosamente WebView2 sui clienti; il gestionale mostra un messaggio se manca. Lite non apre una WebView.
- Linux: toolchain Rust/Flutter e bridge già generato, dipendenze multimediali vcpkg, GTK3, `webkit2gtk-4.1`, `libsoup-3.0`, Clang, CMake, Ninja, pkg-config, librerie di cattura/audio. Il tar contiene il bundle dell'app: la registrazione desktop, la distribuzione dei prerequisiti e il servizio systemd richiedono il packaging del deployment.
- Android: Linux SDK host, JDK 17, Android SDK/compile SDK 36, NDK r28c, cargo-ndk 3.1.2, Flutter 3.24.5, vcpkg e dipendenze compilate per ARM64. Lo script usa API NDK 24 e application ID `net.bisped.birdesk`. Production richiede `flutter/android/key.properties` e il keystore bisped. Development produce un APK esplicitamente marcato con firma debug; non viene presentato come produzione.

`extended_text` è fissato a 13.0.0 per Flutter 3.24.5. La dipendenza desktop WebView è la 0.3.0 localizzata in `clients/native`, con Dart >=3.5: il precedente job bridge Flutter 3.22.3 non soddisfa questo vincolo ed è stato aggiornato.

## WebView e confine di fiducia

Windows e Linux aprono una finestra posseduta dall'app; Android usa un widget integrato. La navigazione è limitata all'origin HTTPS compilato, porta compresa. Non viene avviato un browser esterno come surrogato dell'integrazione.

Il login tecnico/MFA nativo viene scambiato tramite GET `/birdesk/v1/auth/native-session`, con bearer nell'header del solo caricamento iniziale. Il server crea un cookie HttpOnly e reindirizza a `/smartassist/`. Non sono iniettati bearer in JavaScript. Le altre richieste documento e i redirect non ricevono il bearer nativo. Il logout del client chiude il gestionale e pulisce i cookie/caches della WebView.

La versione base 0.3.0 notificava le navigazioni Linux senza attenderne la decisione; il fork locale attende il risultato e nega errori/risposte non booleane. Sul desktop sono disabilitati i permessi fotocamera/microfono, gli oggetti host/bridge JS di Windows, i popup Linux e l'accesso file da URL locali. Il gestionale non registra un ponte JavaScript verso il filesystem o il controllo remoto.

Sono ammesse solo le route di export concordate: `/birdesk/v2/reports/export.csv` e `/birdesk/v2/billing/exports/{id}/xml`. Il client esegue GET con account nativo, senza seguire redirect e con limite 25 MiB, quindi apre il dialogo di salvataggio o Android SAF. Non viene accettato un nome file arbitrario dal server.

## Prove operative indispensabili

1. Aprire Lite portatile, verificare ID/password/copia e stato online reale. Chiudere/nascondere e riaprire con il servizio ancora attivo: la vecchia password deve fallire su una nuova connessione.
2. Installare con UAC; riavviare Windows e aggiornare lo stesso eseguibile: ID e fingerprint devono rimanere invariati. Disabilitare “Avvia con Windows”, riavviare, aprire Lite e accettare UAC: parte il servizio manuale con la stessa identità. Se UAC è negato, la UI distingue il servizio non avviato dalla sessione utente.
3. Tentare outbound dalla UI, da CLI, da protocollo, dal bridge e con switch sides: il binario Lite deve negare. Technician deve mantenere almeno tre sessioni desktop contemporanee e trasferimenti file separati.
4. Verificare UAC/secure desktop, Ctrl+Alt+Canc, file in entrambe le direzioni, monitor multipli, passaggio reti/relay, scollegamento e riconnessione.
5. Login tecnico con MFA, SSO WebView, logout, rifiuto URL esterni e con credenziali, download CSV e Danea XML con destinazione scelta.
6. Accettare una sessione reale: start/heartbeat/end devono arrivare firmati e associarsi all'intento del tecnico. Chiudere forzatamente il receiver: il server deve segnalare la fine mancante, senza inventare ore fatturabili.
7. Android: consenso schermo ogni volta richiesto dal sistema, Accessibility, file SAF, background/resume, rotazione password, revoca permessi, nessuna promessa di controllo della schermata protetta o avvio silenzioso.

Il desktop totalmente nel browser, stampa remota, driver display/privacy e controllo di qualunque schermata Android non sono dichiarati funzioni collaudate. WebView del gestionale e trasporto desktop nativo sono componenti distinti dello stesso client.
