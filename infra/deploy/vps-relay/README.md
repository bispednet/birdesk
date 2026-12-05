# VPS Minimale birdesk (Solo ID, P2P Hole-Punching e Relay Cifrato)

Questa configurazione esegue **solo** i componenti di rete P2P/Relay (`db_v2.sqlite3` con ID e chiavi pubbliche dei dispositivi + `relay-grants.sqlite3` con validità 60s).
**Nessuna anagrafica clienti, nessuna scheda di riparazione, nessun PIN e nessun account tecnico** risiede sulla VPS.

## Avvio rapido su Linux / VPS con Docker

```sh
cp .env.example .env
# Opzionale: imposta BIRDESK_RELAY_HOST con il dominio/IP della VPS
docker compose up -d
# Leggi la chiave pubblica Ed25519 generata al primo avvio (da inserire nella compilazione dei client):
docker compose logs relay
```

## Avvio nativo senza Docker

```sh
./birdesk-server relay-init /var/lib/birdesk-vps relay.tuodominio.it
BIRDESK_ENV_FILE=/var/lib/birdesk-vps/vps.env ./birdesk-server relay
```

Porte firewall da aprire sulla VPS:
- `21116/tcp` e `21116/udp` (rendezvous / NAT hole punching P2P)
- `21117/tcp` (tunnel relay cifrato quando P2P diretto non è possibile)
- `21115/tcp` (test tipo NAT)
