# Bisped - Font e uso tipografico

## Famiglia di comunicazione: Inter

Inter è la famiglia proposta da questo manuale per titoli, testi, documenti, interfacce e materiali commerciali Bisped. Il lettering del logo storico è un disegno vettoriale: **non è Inter e non deve essere riscritto con un font simile**.

Distribuzione inclusa: Inter 4.1, ottenuta dalla release ufficiale del progetto. I file riportano internamente la stringa Version 4.001;git-9221beed3, propria di questa distribuzione. I file font sono originali, non modificati.

- `Desktop_TTF`: 18 font statici; pesi da 100 Thin a 900 Black, ciascuno con corsivo vero.
- `Web_WOFF2`: 18 file WOFF2 originali corrispondenti, per hosting sul proprio sito.
- `Variable`: InterVariable.ttf e InterVariable-Italic.ttf, per applicazioni che gestiscono correttamente i font variabili.
- `inter-fonts.css`: dichiarazioni @font-face locali per i 18 stili. Il CSS carica solo gli stili effettivamente utilizzati dal browser.
- `LICENSE_Inter_OFL-1.1.txt`: testo integrale della licenza, da mantenere con ogni redistribuzione dei font.
- `font-manifest.json`: origine, dimensioni, nomi interni e SHA-256 dei font statici.

## Installazione

Per Word, PowerPoint, InDesign e le altre applicazioni di impaginazione installare i file TTF di `Desktop_TTF`. Per ridurre conflitti installare i font statici oppure la famiglia variabile, non entrambe sullo stesso sistema senza una ragione precisa. Riavviare l'applicazione dopo l'installazione. Se una vecchia versione di Inter e già installata, aggiornare in modo coerente tutti i computer coinvolti nel progetto.

I nomi visualizzati in alcuni programmi Office possono essere `Inter`, `Inter Medium` e `Inter SemiBold`: dipendono dai menu e dai collegamenti di stile del sistema operativo. Regular/Bold/Italic sono collegati alla famiglia `Inter`. Quando un peso non è disponibile selezionare il font corretto; non simulare grassetto, corsivo o compressione.

## Pesi d'uso del brand

La presenza di tutti i pesi non autorizza un uso indiscriminato. Standard operativo: Regular 400 per testi, Medium 500 per etichette e dati, SemiBold 600 per sottotitoli e titoli brevi, Bold 700 per titoli e prezzi. Thin/ExtraLight/Light non sono consigliati per testo piccolo, negativo o stampa economica. ExtraBold/Black sono disponibili per casi editoriali motivati, non sono lo stile predefinito.

Il corsivo evidenzia citazioni o brevi informazioni secondarie. Non comporre interi paragrafi o listini in corsivo. Il maiuscolo è riservato a brevi etichette, non al corpo del testo.

## Gerarchia proposta

Le seguenti misure sono scelte di sistema Bisped, non requisiti universali.

| Ruolo | Stampa A4: corpo/interlinea | Web desktop: corpo/interlinea | Peso |
|---|---|---|---|
| Titolo principale | 28/32 pt | 40/44 px | 700 |
| Titolo di sezione | 18/23 pt | 28/34 px | 600 |
| Sottotitolo | 13/18 pt | 20/28 px | 600 |
| Corpo testo | 10,5-11/15-16 pt | 16/24 px | 400 |
| Metadati e didascalie | 8,5-9/12 pt | 14/20 px | 400 o 500 |
| Pulsanti | non applicabile | 16/20 px | 600 |

Su mobile, il titolo principale scende a 32/36 px; il corpo resta 16/24 px. Sono preferibili dimensioni relative e layout che non impediscano lo zoom. La lunghezza di riga indicativa è 45-75 caratteri; allineare i paragrafi a sinistra, evitando la giustificazione forzata nei formati stretti.

Dati e prezzi: usare cifre tabulari quando occorre allineare colonne. Sul web impostare `font-variant-numeric: tabular-nums`. In italiano: virgola decimale, spazio prima del simbolo euro, unità esplicite. Non usare un peso piu leggero per le condizioni essenziali di un'offerta.

## Fallback e casi particolari

Web: `font-family: Inter, Arial, sans-serif;`. Email: Arial, Helvetica, sans-serif come scelta affidabile; i client non supportano tutti allo stesso modo i webfont. Quando Inter non è disponibile nei file Office, Arial è il fallback d'emergenza: prima di inviare il documento al cliente ricontrollare a capo, impaginazione e numeri di pagina.

Codice, log e percorsi tecnici possono usare lo stack di sistema `ui-monospace, SFMono-Regular, Consolas, monospace`. Il monospace non diventa una seconda famiglia identitaria.

## Licenza

Inter è distribuito sotto SIL Open Font License 1.1. La licenza consente uso commerciale, inclusione nei documenti, incorporamento e redistribuzione alle condizioni contenute nel file allegato; i font non devono essere venduti da soli. Conservare copyright e licenza con i file font. La licenza dei font non impone la stessa licenza ai documenti creati con essi. Per modifiche ai font o redistribuzioni particolari leggere il testo integrale, senza rimuovere attribuzioni e condizioni.

## Origini ufficiali

- Progetto: https://rsms.me/inter/
- Download: https://rsms.me/inter/download/
- Release inclusa: https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
- Repository: https://github.com/rsms/inter
- Licenza: https://raw.githubusercontent.com/rsms/inter/master/LICENSE.txt

Consultazione e scaricamento: 22 novembre 2026.
