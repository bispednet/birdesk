# Architettura birdesk

> Per distribuzione e installazione consultare [INSTALLAZIONE.md](INSTALLAZIONE.md). [MANUALE.md](MANUALE.md) e [MANUTENZIONE.md](MANUTENZIONE.md) descrivono uso operativo, backup e limiti dei profili.

## Monolite integrato (`birdesk-server`)

`infra/server` collega staticamente `birdesk-control`, `smartassist-core`, `birdesk-relay-engine` (rendezvous/relay) e `birdesk-identity-api` (loopback). Nel processo vivono quattro grandi blocchi applicativi: HTTP/gestionale Axum, identità nativa Rocket (solo 127.0.0.1), rendezvous e relay. Gli ultimi componenti usano runtime Rust in thread dedicati; non vengono lanciati processi esterni, Python o Go come sottoprocessi. Un arresto inatteso del componente nativo termina il servizio intero, consentendo al supervisore di riavviarlo.


Il monolite conserva in una directory privata:

- `smartassist.sqlite3`: anagrafiche e interventi originali, rubrica, sessioni, contabilità ed esportazioni.
- `db_v2.sqlite3`: identità native, registrazioni dispositivi e configurazione del motore.
- `birdesk-control.sqlite3`: sessioni web, MFA, audit accessi e richieste pubbliche.
- `relay-grants.sqlite3`: ammissioni temporanee del relay.
- chiave server e configurazione protetta. Questi file non appartengono al repository.

I database sono separati per dominio, nello stesso processo e nello stesso volume. Le anagrafiche clienti hanno un'unica fonte: le tabelle SmartAssist. Gli ID originali non vengono convertiti in UUID.

## Flusso tecnico del monolite

1. Il tecnico accede con account nativo e MFA. Il broker Rust registra solo il token che ha superato i fattori richiesti; un token ottenuto direttamente dall'API nativa interna non può attraversare il gate remoto.
2. La WebView scambia il bearer con un cookie tramite `GET /birdesk/v1/auth/native-session`, ricevendo un redirect locale senza segreti nell'URL. In browser ordinario viene usato il login web.
3. L'operatore crea una richiesta di sessione con ID destinazione e cliente facoltativo. Prima della creazione, il monolite sincronizza le registrazioni native per rendere immediatamente disponibile un nuovo ID.
4. Il collegamento `birdesk://connection/new/ID` apre il motore locale. La password si inserisce nella finestra remota; non passa nel link né nel gestionale.
5. Il server verifica identità attiva, fattore MFA e destinazione, quindi concede l'ammissione. Il dispositivo ricevente continua a verificare password/consenso.
6. Il ricevente invia start, heartbeat ogni 30 secondi e fine firmati con la propria chiave Ed25519. Solo una corrispondenza univoca tra ammissione autenticata, dispositivo e richiesta di sessione assegna le ore al tecnico.
7. In caso di ambiguità non viene inventata un'associazione fatturabile. In caso di crash o assenza di fine, l'intervallo termina all'ultimo heartbeat verificato e viene segnalato per verifica.

Le connessioni in parallelo conservano durate distinte per cliente. Il report mostra anche il tempo di calendario del tecnico, calcolato come unione degli intervalli: due sessioni simultanee non diventano automaticamente doppie ore lavorate.

## Identità stabile del cliente

L'ID nativo e la chiave privata persistono nella configurazione protetta; il servizio e la GUI riusano la stessa identità. Il fingerprint hardware non è usato come password. Il server rifiuta la sostituzione della chiave di un ID esistente anche a parità di UUID e IP/NAT. Perdita della configurazione, clonazione disco/VM o reinstallazione distruttiva richiedono un recupero amministrativo: non è possibile garantire un ID letteralmente immutabile dopo la cancellazione delle chiavi.

`RegisterPK` rende visibile il nuovo ID in rubrica ma non assegna un cliente, un proprietario o una fiducia amministrativa. La presenza in inventario non equivale a raggiungibilità: l'UI distingue registrazione e attività osservata.

## Sicurezza delle interfacce

Cookie HttpOnly/SameSite, Secure su HTTPS, CSRF sulle mutazioni con cookie, controllo dell’origine, MFA TOTP e recovery monouso. Nel monolite il broker rivalida lo stato dell’utente presso l’autorità nativa; Store verifica il proprio archivio locale. Le password Store usano Argon2id, quelle del servizio identità nativo/control bcrypt.

I segreti MFA e il campo PIN strutturato sono cifrati. Il database SQLite intero non lo è: copie originali in colonne legacy, JSON `data` o note possono conservare credenziali in chiaro. Gli elenchi omettono il PIN e restituiscono `pin_present`; il dettaglio autenticato ne consente l’uso esplicito. Proteggere storage e backup.

I tecnici interni Bisped possono consultare le anagrafiche del laboratorio e avviare assistenza occasionale. Solo amministratori gestiscono gli account e confermano/esportano addebiti. Non è un portale multitenant per clienti che accedono alla console tecnica.

I codici di tracciamento nuovi sono casuali. Quelli storici già stampati richiedono una verifica aggiuntiva del recapito. Endpoint pubblici e risposte non espongono i PIN o l'anagrafica completa.

## Store autonomo e relay separato

`smartassist-store` gestisce archivio, operatori locali, MFA e migrazione `.bsa`.
Lo Store non implementa enrollment dei dispositivi, ricezione della telemetria
nativa firmata o autorità di ammissione relay. Le API di dominio `/birdesk/v2`
riutilizzate per dati e contabilità non aggiungono quel collegamento. I metadati
VPS delle opzioni Store non sostituiscono il broker del monolite.

Nel profilo separato il CRM resta sul server locale scelto dal negozio; nel
monolite risiede sul server applicativo, che può essere esterno al negozio.
Il relay tratta identità, indirizzi e metadati operativi anche se il contenuto
remoto è cifrato. Il profilo LAN generato usa HTTPS 8443, HTTP dell’host su
loopback e MFA obbligatoria; SQLite rimane su disco locale, non condiviso via SMB.

## Confini deliberati

Il pulsante «Chiudi registrazione» chiude il consuntivo, non termina a distanza il trasporto nativo; la connessione effettiva si chiude dalla finestra remota. Il portale non è un client desktop remoto nel browser. La pubblicazione di un XML Easyfatt non equivale a emissione fiscale o invio allo SDI. Una build client riuscita e firmata deve comunque superare l'accettazione sulla piattaforma reale.
