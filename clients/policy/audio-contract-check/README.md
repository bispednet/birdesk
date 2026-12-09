# Verifica portabile dell'audio nativo

Questo crate importa direttamente i sorgenti di produzione `audio_buffer.rs`,
`audio_playback.rs`, `audio_resampler.rs` e `log_throttle.rs`, con i loro test.
Serve a controllare le modifiche alla coda PCM anche quando le librerie di cattura
video, i dispositivi audio o il toolchain Windows/macOS non sono disponibili.

```sh
cargo test --manifest-path clients/policy/audio-contract-check/Cargo.toml --locked
cargo clippy --manifest-path clients/policy/audio-contract-check/Cargo.toml --all-targets --locked -- -D warnings
```

Richiede Rust 1.85 o successivo: `ringbuf` 0.5 usa l'edizione Rust 2024. Il lockfile
seleziona `ringbuf` 0.5.3, comprendente la correzione di RUSTSEC-2026-0293. Il
manifest consente aggiornamenti compatibili a partire dalla versione corretta
0.5.2.

## Cosa verifica

- Conservazione degli ultimi campioni quando la coda trabocca, ordine anche dopo
  l'avvolgimento degli indici e segnalazione delle discontinuità.
- Isolamento dei timer di riduzione tra sessioni e conservazione di frame completi
  per audio multicanale.
- Mantenimento della coda quando il formato resta identico e pulizia quando cambia
  il numero di canali, anche a parità di capacità.
- Continuità del ricampionamento, dimensione dei pacchetti, rampe antiscatto,
  callback senza blocco del mutex e assenza di allocazioni nei percorsi testati.
- Correzione del problema di `Drop` con panic in `ringbuf::Consumer::skip/clear`:
  gli elementi rimossi non vengono distrutti due volte.

## Confini della verifica

Il crate usa `dasp_sample` 0.11 con il nome `cpal`, perché il CPAL effettivamente
usato dal client riesporta esattamente i suoi trait `Sample` e `FromSample`.
Non sostituisce un dispositivo audio con una simulazione: i backend CPAL e le
chiamate al sistema operativo non vengono compilati o eseguiti qui. Sono presenti
soltanto le riesportazioni `log`/`thiserror` di `hbb_common`; la logica audio e
il contatore delle allocazioni sono i file originali del client.

La verifica standard esegue il backend di ricampionamento lineare usato dal
percorso predefinito del client. Il manifest rende disponibile separatamente la
feature `use_samplerate` con le stesse dipendenze opzionali del client; i risultati
documentati nell'audit si riferiscono ai comandi indicati sopra.

Restano necessari una compilazione completa sul sistema operativo di rilascio
e un collaudo con dispositivi reali per acquisizione, riproduzione, cambio del
dispositivo, riconnessione e sessioni simultanee. I test completi `AudioHandler`
legati a CPAL/Opus non fanno parte di questo gate portabile.
