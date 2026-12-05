# Osservazioni firmate del receiver

L'evento di “nuovo dispositivo” viene prodotto dal server ID dopo `RegisterPK`, usando l'identità nativa e il controllo della registrazione della chiave. Il client non può registrare un'anagrafica presentando soltanto un ID in una chiamata HTTP senza prova.

Il modulo `clients/native/src/birdesk_events.rs` invia:

```text
POST <BIRDESK_API_URL>/birdesk/v2/device-events
Content-Type: application/json
```

Campi JSON: `device_id`, `event_id` (UUIDv4, nuovo per evento), `session_id` (UUIDv4 per connessione receiver), `event_type` (`session_started`, `session_heartbeat`, `session_ended`), `timestamp` (secondi Unix), `technician_id` (ID nativo remoto), `technician_name`, `connection_id` (ID di processo della connessione), `signature` (Ed25519/base64 standard).

I byte firmati UTF-8 sono esattamente:

```text
birdesk-event-v1\n<device_id>\n<event_id>\n<session_id>\n<event_type>\n<timestamp>\n<technician_id>\n<connection_id>
```

Non c'è newline finale. `technician_name` è un'etichetta non firmata e non deve attribuire un account o un diritto. Il server verifica con la chiave registrata su hbbs, rifiuta timestamp fuori dalla finestra e deduplica `event_id`. Il client rifiuta CR/LF nelle identità della stringa canonica.

Lo start è agganciato al receiver dopo l'autorizzazione, non al clic “Connetti”. Un worker per sessione mantiene l'ordine start → heartbeat ogni 30 secondi → end. Ogni richiesta ha timeout e retry limitati; i retry riusano lo stesso ID evento. Il trasporto è HTTPS con verifica certificato e senza redirect; password, bearer e chiavi private non entrano negli eventi né nei log.

Gli eventi riguardano il canale desktop. I canali ausiliari file transfer, tunnel, camera e terminale sono esclusi per non sommare più durate alla stessa assistenza. La chiusura/drop del receiver invia end una volta sola. Una perdita di alimentazione, un crash del processo o un lungo periodo offline può impedire l'end; non esiste una coda su disco promessa come affidabile. I heartbeat permettono al server di delimitare l'ultima osservazione.

Le ore si attribuiscono solo dopo correlazione con l'intento autenticato del tecnico e il dispositivo destinatario. Mancanza di correlazione, end mancante, ritardo e durata anomala richiedono revisione. Il client non dichiara una sessione conclusa per il solo fatto che è stato aperto un URI.
