# Convenzioni del workspace

- Conservare la radice del progetto in `/home/funoy/birdesk` e l'alberatura
  descritta in `docs/HOSTING.md`. Usare i servizi nativi Linux già predisposti.
- Sorgenti e template appartengono alle cartelle esistenti. Archivi originali,
  audit ricevuti, dati riservati e token appartengono a `private/`.
- Binari scaricati, toolchain, cache, configurazioni locali, bundle, dati dei
  servizi e log appartengono a `runtime/`; Cargo può usare `target/`.
  I pacchetti Ubuntu e i collegamenti systemd usano i percorsi standard di sistema.
- Cloudflared è un pacchetto APT dal repository ufficiale Cloudflare: usare
  `/usr/bin/cloudflared`, la directory reale `~/.cloudflared` e la gestione
  standard dei tunnel. Conservare i collegamenti gestiti dal pacchetto APT;
  non introdurre copie, symlink o servizi Birdesk personalizzati per Cloudflared.
- L'IP pubblico della macchina è un segreto: non inserirlo nei sorgenti, nelle
  guide, nei commit, nei pacchetti pubblici o nell'output condiviso. Usare nomi
  DNS configurabili e file locali esclusi da Git per i valori operativi.
- Non mostrare credenziali o contenuti dei database. I dati SmartAssist restano
  nell'archivio privato; questo host serve ID/relay e pagina download.
- In Bash, caricare `source scripts/host-env.sh` prima delle build per usare
  strumenti, cache e temporanei locali. Non aggiungere toolchain alla home.
- Generare ZIP pubblici con `scripts/package_source.py`, mai comprimendo l'intera
  cartella operativa. `private/` e `runtime/` devono rimanere esclusi da Git e ZIP.
- I test devono usare dati sintetici; distinguere le verifiche locali dal collaudo
  di client Windows, DNS, tunnel e sessioni remote reali.
- Per ogni nuova versione consegnata all'utente, aggiornare i download su
  `rd.bisped.net` e verificare versione e SHA-256 dei file riscaricati dal sito.
  Distinguere le anteprime dalle release stabili e conservare la versione
  precedente per un eventuale ripristino.
