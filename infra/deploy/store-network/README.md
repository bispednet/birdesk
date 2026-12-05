# SmartAssist Store — Modalità Rete (Server LAN Multi-Piattaforma)

Questa configurazione esegue il gestionale SmartAssist (`smartassist-store`) su un server o mini-PC Linux/NAS del negozio oppure su un PC Windows/macOS condiviso in rete locale, rendendolo accessibile contemporaneamente da postazioni **Windows, Linux, macOS e browser** senza esporre alcun file SQLite grezzo su cartelle SMB condivise (prevenendo conflitti e corruzioni WAL).

## Come migrare da postazione singola (Standalone) a Server di Rete

1. Nella vecchia installazione **Standalone**, apri SmartAssist → **Opzioni (⚙)** → **Esporta Archivio Cifrato (.bsa)** (imposta una passphrase robusta di almeno 8 caratteri) e scarica il file `.bsa`.
   - Oppure da terminale: `smartassist-store export-archive <DATA_DIR> archivio.bsa --passphrase <PASSPHRASE>`
2. Avvia questo container in modalità Rete:
   ```bash
   cp .env.example .env
   # Imposta BIRDESK_SECRET_KEY (openssl rand -hex 32) e BIRDESK_PUBLIC_URL (es. http://192.168.1.50:8095)
   docker compose up -d --build
   ```
3. Apri `http://<IP-SERVER-LAN>:8095/smartassist/` da qualsiasi postazione, completa la creazione dell'amministratore (se prima installazione) e in **Opzioni (⚙)** usa **Importa / Ripristina Archivio (.bsa)** selezionando il file scaricato al punto 1:
   - tutti i clienti, le schede riparazione, i PIN (automaticamente ri-cifrati con la chiave del nuovo server!) e, a scelta, anche gli operatori locali verranno trasferiti in sicurezza.
4. Su ciascun client tecnico Windows/Linux/macOS/Android, apri **Impostazioni → SmartAssist**, seleziona **Server di Rete LAN**, inserisci `http://<IP-SERVER-LAN>:8095/smartassist/` (oppure `https://smartassist.local:8443/smartassist/` se usi Caddy HTTPS) e verifica con **Test connessione**.

## Nota sicurezza TLS in LAN
Su LAN domestica o di ufficio puoi usare HTTP diretto (`192.168.x.x:8095`) oppure avviare il proxy Caddy interno (`docker compose --profile lan-tls up -d`) per avere HTTPS sulla porta `8443`.
