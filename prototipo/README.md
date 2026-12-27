# Copia di prova: 50 preset e sezione "Font e colori"

Non è collegata all'app. Contiene solo i file nuovi o cambiati rispetto a `web/` del commit `7b77a69`; si sovrappongono a `web/` tali e quali.
Stato: anteprime mandate all'utente (cartella `../anteprime`), **si aspetta il suo via** prima di portarla nell'app.

## Cosa c'è

- `web/js/engine/all.js`: facciata unica per motore vecchio e preset nuovi, importata da `main.js` al posto di `index.js`. Stesse funzioni, più `restTime`, `letters`, `isPlain`.
- `web/js/engine/fx/`: preset nuovi scritti in codice (Canvas 2D + shader WebGL2). `kit.js` = strumenti comuni, `presets-*.js` = i preset, `index.js` = `createFx`, `drawFx`, `fxLetters`. Coordinate comp 1920×1080 con origine al centro; `K.view` = parte che si vede davvero (in verticale è più alta di 1080).
- `web/js/engine/fonts.js`: font dei preset e i 18 dell'elenco. `web/js/engine/text.js` e `index.js`: colore, font e misura per singola lettera anche nei 22 template di After Effects.
- `web/js/ui/look.js`: la sezione. `state.js`, `actions.js`, `render.js`, `stage.js`, `panel.js`: campi nuovi, area di selezione sul canvas, griglia da 50.
- `lab/`: programmi di prova e di esportazione. `prepara.sh <cartella>` ricostruisce la copia completa. `FONT.md`: licenze.

## Regole decise

- Numeri: Helvetica 1, i vecchi 2-23 (gli id restano `txt1…txt22`), i nuovi 24-50.
- Dati: `color`, `font`, `acc`, `accFont`, `gfx` globali e per blocco (null = come il globale, '' = originale del preset); `block.marks = {posizione: {color, font, scale}}` per le lettere. Cambiando il testo del blocco le lettere segnate si azzerano.
- Ambito: lettere selezionate, altrimenti clip selezionate, altrimenti tutto il video. "Solo la parte colorata" cambia l'accento del preset. Con delle lettere selezionate lo slider Scala vale solo per quelle.
- Clic su Helvetica senza selezione = tutti i sottotitoli in Helvetica (si annulla con ⌘Z).
- In verticale i preset nuovi e Helvetica sono 1,32 volte più grandi della regola dei template, al massimo il 90% del fotogramma.
- Helvetica è disegnata con TeX Gyre Heros Bold, clone libero: da decidere con l'utente.

## Ancora da fare quando arriva il via

- `project.js`: salvare i campi globali di "Font e colori" (quelli dei blocchi si salvano già).
- `generate.js`: Helvetica fuori dalla scelta casuale.
- Export .mp4 con i preset nuovi, mai provato. Fluidità dell'anteprima da misurare sul Mac (qui gli shader girano senza scheda grafica).
- "Parola per parola": con l'area si seleziona solo la parola visibile. "Taglio": riquadri delle lettere un po' spostati.
- Test (`layout`, server, `ui.test.cjs`), fedeltà ad After Effects dei 22 vecchi, CLAUDE.md, SPEC.md, GUIDA.html.
- `web/fxlab.html` serve solo alle prove: non va nell'app.
