# Modelli coordinati Bisped

Questi sono modelli editabili, con campi da completare. I PDF mostrano l'impostazione grafica e conservano tracciati e testo; prima della produzione sostituire tutti i campi tra parentesi quadre nel sorgente SVG, verificare i contenuti ed esportare nuovamente.

## Contenuto

| Modello | Sorgente | PDF fornito | Formato |
|---|---|---|---|
| Carta intestata | `Carta_intestata/bisped_carta_intestata_A4.svg` | `Carta_intestata/bisped_carta_intestata_A4_stampa_CMYK.pdf` | A4, 210 x 297 mm |
| Biglietto fronte | `Biglietto_visita/bisped_biglietto_fronte_85x55_bleed3.svg` | Primo foglio del PDF fronte/retro | 85 x 55 mm al taglio |
| Biglietto retro | `Biglietto_visita/bisped_biglietto_retro_85x55_bleed3.svg` | Secondo foglio del PDF fronte/retro | 85 x 55 mm al taglio |
| Biglietto fronte/retro | Due sorgenti SVG | `Biglietto_visita/bisped_biglietto_85x55_bleed3_stampa_CMYK.pdf` | 91 x 61 mm incluso abbondaggio |
| Scheda prodotto/offerta | `Scheda_offerta/bisped_scheda_offerta_A4.svg` | `Scheda_offerta/bisped_scheda_offerta_A4_stampa_CMYK.pdf` | A4, 210 x 297 mm |

## Modifica del contenuto

1. Installare i font Inter inclusi in `04_Font/Desktop_TTF` e leggere la relativa licenza.
2. Aprire una copia dello SVG nel programma vettoriale del designer. Il testo rimane modificabile; il logo è incorporato in tracciati e non dipende da un font.
3. Sostituire i campi tra parentesi quadre. Le caselle destinate alle immagini sono segnaposto grafici: sostituirle con immagini appropriate e rimuovere le scritte di servizio.
4. Mantenere le proporzioni del logo, gli allineamenti e le aree di rispetto. I loghi dei modelli A4 sono larghi 60 mm; quello del biglietto è largo 56 mm.
5. Verificare la lunghezza dei testi. Gli SVG hanno posizioni fisse: un testo più lungo richiede una nuova impaginazione, non una compressione orizzontale dei caratteri.
6. Esportare un PDF dopo le modifiche, incorporare i font e controllare di nuovo tutte le pagine. Il PDF fornito non si aggiorna automaticamente cambiando lo SVG.

Gli SVG possono includere un gruppo nascosto `GUIDE - non stampare`. Serve per leggere ingombri e margini durante il lavoro. Deve restare disattivato nell'esportazione finale. I PDF forniti non contengono queste guide.

## Impostazioni di stampa

- **Carta intestata e scheda:** formato A4 esatto, margini interni 18 mm. Il disegno non raggiunge il bordo carta, quindi questi modelli non richiedono abbondaggio. Non usare “adatta alla pagina” per confrontare le misure fisiche.
- **Biglietto:** taglio 85 x 55 mm, abbondaggio 3 mm per lato, documento 91 x 61 mm. Il PDF di due pagine contiene TrimBox 85 x 55 mm e BleedBox 91 x 61 mm. Testi e informazioni essenziali rispettano un'area di sicurezza di almeno 4 mm dal taglio. Fronte e retro sono forniti nello stesso orientamento; l'imposizione e il verso di stampa sono a cura dello stampatore.
- **Segni di taglio:** non inclusi. Lo stampatore può aggiungerli in fase di imposizione rispettando il TrimBox.
- **Colore PDF:** DeviceCMYK nominale. Rosso 0/100/95/0; grigio del logo 0/0/0/43; testo scuro K100; testo secondario K60; fondi chiari K4. Sono separazioni operative, da adattare al profilo, alla carta e al processo dello stampatore.
- **Profilo:** questi PDF non incorporano un OutputIntent e non sono certificati PDF/X. Concordare con la tipografia il profilo di destinazione e il preset di consegna; una prova colore serve per approvare il rosso sul supporto scelto.
- **Nero:** nei PDF dei modelli il testo scuro usa solo la lastra K. Gli SVG e le immagini digitali usano i valori HEX del sistema e possono apparire diversi dalla simulazione del PDF CMYK.
- **Immagini da inserire:** preferire una risoluzione effettiva di circa 300 ppi alla dimensione finale quando appropriato al processo di stampa. Non ingrandire la vecchia immagine del logo; usare il logo vettoriale incorporato.

## Dati e campi amministrativi

Nome, ruolo, email personale, configurazione, prezzo, IVA, validità e condizioni sono campi da completare. Non corrispondono a un'offerta commerciale attiva.

I contatti generali riportati sono quelli pubblicati su `https://bisped.net/contatti` e `https://bisped.net/azienda`, consultati il 22 novembre 2026: +39 0565 31136, negozio@bisped.net, Piazza della Costituzione 68, 57025 Piombino (LI). Prima di una tiratura verificare che siano ancora attuali.

I dati societari e fiscali sono lasciati come campo esplicito: completarli dall'anagrafica amministrativa verificata. Il modello grafico non sostituisce la verifica del contenuto amministrativo o delle condizioni commerciali.

## Controlli effettuati sui file forniti

Tutte le quattro pagine PDF sono state renderizzate e controllate visivamente. I PDF contengono logo vettoriale, font Inter incorporati e nessuna immagine raster. Il biglietto contiene le due pagine e le box di taglio e abbondaggio indicate. I controlli descrivono questi modelli; vanno ripetuti dopo l'inserimento dei contenuti definitivi.
