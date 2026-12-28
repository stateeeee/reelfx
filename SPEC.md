# ReelFX — specifica tecnica condivisa

Web app **locale** (Mac M1, 8 GB) per creare reel con sottotitoli animati identici ai 22 template del plugin After Effects **TXTFX**.
Utente: videomaker di videoclip trap (italiano). L'interfaccia è in **italiano**. Deve essere funzionale, non bella.

Tutti i percorsi qui sono relativi a `reel-app/`.

## 1. Architettura

```
reel-app/
  SPEC.md
  server/app.py          FastAPI: serve web/ come statico + API /api/*   (porta 8765), coda dei lavori, sicurezza (§9)
  server/common.py       percorsi, log, ffprobe, avvio/arresto dei processi figli (spawn/run_tool/shutdown)
  server/update.py       aggiornamento automatico (solo libreria standard, regole in testa al file)
  server/tests/          unittest; fake_ai.py = finti Demucs e Whisper (via REELFX_PY)
  server/pipeline.py     ffmpeg → Demucs (voce) → mlx-whisper su voce e mix (parole con timestamp, §9)
  server/transcript.py   funzioni pure per la trascrizione: prompt per Whisper, filtro anti-allucinazioni, punteggio voce/mix
  server/export.py       frame overlay PNG + video sorgente → ffmpeg → MP4
  web/index.html         UI (ES modules nativi, NESSUN build step, nessun framework, nessun CDN)
  web/css/app.css
  web/js/main.js         bootstrap + stato
  web/js/ui/*.js         pannelli, canvas stage, timeline, editing
  web/js/layout/*.js     segmentazione frasi, allineamento testo↔audio, assegnazione template (funzioni pure)
  web/js/engine/*.js     motore "AE-lite": interpreta templates.json e disegna su Canvas 2D
  web/templates/templates.json   template compilati (generato da tools/compile_templates.py)
  web/templates/previews/lyricsN.gif   anteprime GIF originali del plugin (N=1..22)
  web/fonts/*            font dei template (versionati nel repo)
  web/test/render.html   pagina harness: renderizza un template a un tempo t su canvas trasparente 1920x1080
  tools/aedump/TXT N__id.json   dump COMPLETO da After Effects (fonte di verità, vedi §3)
  tools/gt/TXTN_fKK_tS.png      frame di riferimento renderizzati da AE (1920x1080 RGBA, sfondo trasparente),
                                ogni 1/12 s (arrotondato al frame), S = tempo in secondi
  tools/compile_templates.py    aedump → web/templates/templates.json
  tools/e2e/ui.test.cjs      app intera nel browser (Playwright) con server vero e AI finta
  tools/harness/             node + puppeteer-core (Chrome di sistema) per renderizzare frame del motore e confrontarli coi GT
  .venv/                     Python 3.12 già pronto: torch 2.5.1, torchaudio, demucs, mlx-whisper, fastapi, uvicorn, numpy, pillow, soundfile
```

Comandi: Python → `reel-app/.venv/bin/python`. Node 24 in `/usr/local/bin/node`. ffmpeg/ffprobe in `/opt/homebrew/bin`.
Chrome di sistema: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`.

## 2. Flusso utente

0. Interfaccia "Liquid Glass" (Syntech Reel) in tre viste, con cronologia del browser (`#config`, `#editor`; Indietro funziona):
   **Home** (pulsante "Start") → **Configurazione** (pagina che scorre, struttura dell'HTML di riferimento: Seleziona Canvas 8 formati in 2×4,
   Carica Video + Carica Audio (traccia del brano separata, opzionale), Sottotitoli manuale/Auto, Export = riepilogo + Start + stato motore AI) → **Editor**.
   Stile: `web/css/glass.css` = CSS dell'HTML di riferimento senza modifiche; `web/css/app.css` = adattamenti ed editor.
   In ogni vista: Home; nell'editor anche "Configurazione" (indietro), Annulla (⌘Z, blocchi+testo), Rimuovi video, Elimina tutti.
   `?aspect=16:9|9:16` apre direttamente l'editor (usato dagli E2E). Gli ID degli elementi dell'editor sono invariati.
1. Formato (`web/js/ui/aspects.js`): 16:9 1920×1080, 9:16 1080×1920, 4:3 1440×1080, 4:5 1080×1350, 5:4 1350×1080, 3:4 1080×1440, 1:1 1080×1080,
   Personalizzato = forma del video (lato lungo max 1920, pari). Il motore scala i template di larghezza/1920 come il plugin.
   Traccia audio separata: in anteprima suona la traccia, messa a tempo con il video (`offset`, §9); dove la canzone non c'è (sigla, coda) si sente l'audio del video. Il secondo d'inizio si può scrivere a mano (`#cfgAudioOffset`, salvato per coppia video+traccia; vuoto = automatico); sul server `POST/DELETE /api/upload/{id}/audio`
   (`extaudio.*`), usata da trascrizione ed export al posto dell'audio del video, con lo stesso spostamento.
2. Layout: canvas a sinistra (occupa tutta l'altezza), pannello comandi a destra; uno **splitter trascinabile** tra i due.
   Il canvas mantiene l'aspect ratio scelto (letterbox) e si ridimensiona con lo splitter.
3. Clic sul canvas vuoto → si apre il Finder (input file). Il video viene adattato in modalità *cover* (riempie e ritaglia al centro).
4. Pannello destro, dall'alto:
   - **Source** (carica video)
   - textarea "Testo" — le **virgole separano i blocchi** (un blocco = un sottotitolo/una frase)
   - **Auto**: separa la voce (Demucs) e trascrive (Whisper) → riempie la textarea con i blocchi e genera subito i sottotitoli sincronizzati
   - griglia **Template** (59 card con GIF di anteprima, riquadro che scorre: 1 Helvetica, 2-23 = `txt1…txt22`, 24-59 preset "fx"; §5b). Clic su Helvetica senza selezione = tutti i blocchi
   - Posizione: **Alto / Centro / Basso**
   - Allineamento: **Sinistra / Centro / Destra**
   - Scala, regolazioni fini (numero a destra modificabile da tastiera; Posizione: Giù a sinistra, Su a destra), **Opacità** Video/Text (0-100, globali, anche nell'export)
   - **Font e colori** (`ui/look.js`, §2b)
   - bottoni neri: **Shortcut** (scorciatoie della timeline), **Anteprima** (fotogramma corrente in una schermata Instagram Reels/Feed, `ui/preview.js`), **Export .mp4**
   - la generazione (template **casuali**, mai lo stesso due volte di fila) parte dalla Configurazione; un clic su un template con un sottotitolo selezionato lo applica subito
5. Sotto il canvas: play/pausa, tempo, timeline con i blocchi (trascinabili per spostare inizio/fine).
   - Selezione: `state.selected` (id, anche più di uno); `state.selectedId` = l'unico selezionato, altrimenti null. Trascinare nella traccia vuota = riquadro (`#tlBand`, conta solo il tempo; Shift aggiunge), Shift/⌘ + clic = aggiungi/togli, clic nel vuoto = testina (e toglie la selezione multipla), trascinare i secondi (`#tlRuler`) = testina. Template, posizione, allineamento, scala e Canc valgono per tutti i selezionati, con un solo passo di annulla.
   - ⌘C/⌘V (Ctrl su Windows): `copySelected`/`pasteAt` in `ui/actions.js` → `pasteBlocks` (`layout/paste.js`, pura): alla testina, stesse durate, distanze e impostazioni, id nuovi; i blocchi sotto cedono il posto (accorciati, o tolti sotto 0,2 s), oltre la fine del video si taglia.
6. Clic su un sottotitolo nel canvas → selezionato (riquadro). Doppio clic → editor testo inline; Invio conferma.
   Con un blocco selezionato, Posizione/Allineamento valgono solo per quel blocco; senza selezione valgono per tutti.
   Prima di cambiare selezione si conferma il campo in cui si sta scrivendo. Inizio/Fine da tastiera non scavalcano i blocchi vicini.
   Durante l'export (`state.exporting`) ogni modifica è rifiutata con un avviso (`frozen()` in `ui/actions.js`): i frame si disegnano dallo stato attuale.
   **Annulla** durante analisi ed export (`state.busy.cancel`, `cancelExport`) → `POST /api/jobs/{job}/cancel`.
   Autosalvataggio (`ui/project.js`): chiave `reelfx:project:<nome>|<dimensione>`; se manca, si parte da una copia del progetto con stesso nome e durata ±1 s; memoria piena = si elimina il progetto più vecchio.
   Errori del motore: l'anteprima salta il blocco, l'export si ferma e dice quale sottotitolo.
7. Con testo manuale, **Start** chiede al server la trascrizione con timestamp e **allinea** i blocchi all'audio; se il testo è quello della canzone intera usa solo le righe cantate nel video; se le parole non si riconoscono distribuisce i blocchi dove c'è voce; se l'analisi non riesce o il server non è disponibile li distribuisce sulla durata della canzone (mai sulla sigla) e un errore avvisa che i sottotitoli NON sono a tempo.

## 2b. Font e colori

- Campi `LOOK_KEYS = color, font, acc, accFont, gfx`, globali su `state` e per blocco: null = come il globale, '' = originale del preset. `acc/accFont` = lettere colorate del preset, `gfx` = fasce, luci e bordi. `block.marks = {posizione nel testo: {color, font, scale}}` per le singole lettere; cambiando il testo si azzerano.
- Ambito: lettere selezionate (`state.letters`), altrimenti blocchi selezionati, altrimenti tutto il video (e si azzerano i singoli blocchi). "Tutto il testo" vale anche per le lettere cambiate a mano; "Solo la parte colorata" non le tocca. Con lettere selezionate la Scala vale per loro.
- `lookOf(b)` (`state.js`) → `{key, gfx, get(posizione, colorata)}` passato a `createInstance`. Un font diverso tiene l'altezza delle maiuscole di quello del preset.
- Area sul canvas (`stage.js`, `initMarquee`): il video si ferma, il blocco va in posa finale (`state.posing`) e si prendono le lettere coperte per almeno il 40%. Maiusc aggiunge, Esc toglie.
- Si salvano nel progetto (`look` + campi dei blocchi) e nell'annulla.

## 3. Dati sorgente: tools/aedump/*.json

Un file per template: `{name, width:1920, height:1080, duration, frameRate (23.976|59.94), layers:[...]}`.
Ogni layer: `{index (1 = in alto), name, type:"text", enabled, inPoint, outPoint, startTime, stretch, parent, blendingMode, trackMatteType, threeD, transformAtIn, sourceRect, props:[...]}`.
`props` è l'albero completo delle proprietà AE: gruppi `{mn (matchName), n (nome localizzato IT), g:1, c:[...]}` e foglie
`{mn, n, v | k:[{t, v, ii, oi, ie:[{speed,influence}], oe:[...], ist, ost, rov}], expr?, mod? (1 = modificata dal default), units?}`.
Il TextDocument è nella foglia `ADBE Text Document` (`v.text, font (PostScript), fontSize, fillColor, applyFill, strokeColor, applyStroke, strokeWidth, strokeOverFill, tracking, leading, justification, allCaps, baselineLocs, ...`).
Il plugin originale inserisce le parole separate da virgola nei **primi 4 layer di testo in ordine di indice** e scala la comp di `larghezzaComp/1920`.

Font (PostScript → file in web/fonts): Impact→impact.ttf, Sloop-ScriptThree→Sloop-ScriptThree.ttf, AkiraExpanded-SuperBold→Akira Expanded Super Bold.ttf,
Anton→anton.ttf, Arial-BoldMT→Arial Bold.ttf, Arial-Black→Arial Black.ttf, PlayfairDisplay-Black→playfair-display.black.ttf, Inter-Bold→Inter-Bold.otf,
InterItalic-ExtraBoldItalic→Inter-ExtraBoldItalic.ttf, Lato-BlackItalic→Lato-BlackItalic.ttf, GillSans-UltraBold→Gill Sans Ultra Bold.otf.
**Mai sostituire un font con un altro**: se un font manca, è un errore da segnalare.

## 4. web/templates/templates.json (contratto compilatore ↔ motore)

```jsonc
{ "version": 1,
  "fonts": { "Impact": "fonts/impact.ttf", ... },          // PostScript → url relativo a web/
  "templates": [ {
    "id": "txt1", "name": "TXT 1", "width": 1920, "height": 1080, "fps": 23.976, "duration": 3.4618,
    "preview": "templates/previews/lyrics1.gif",
    "slots": [ { "layers": [3] }, { "layers": [2] }, { "layers": [1] } ],
        // ordine di lettura (alto→basso / sinistra→destra) dei pezzi di testo: ogni slot riceve un pezzo
        // della frase; uno slot con più layer = layer "eco" che mostrano lo stesso testo
    "timing": { "introEnd": 1.04, "outroStart": null, "loopsAfterIntro": false },
        // introEnd: dopo questo tempo i keyframe sono fermi; outroStart: inizio animazione d'uscita (null se assente)
    "layers": [ Layer, ... ]      // nello stesso ordine di AE (indice 1 = in alto = disegnato per ULTIMO)
  } ] }
```

`P` = proprietà animabile: `{ "v": valore }` oppure
`{ "k": [ { "t": s, "v": valore, "ii": "linear|bezier|hold", "oi": "...", "ie": [[speed, influence%], ...], "oe": [...], "ist": [..], "ost": [..] } ], "sp": true }`
(`sp` = spaziale, es. Position: interpolazione lungo la curva di Bézier spaziale definita da ist/ost, easing sulla lunghezza d'arco).
Facoltativo `"x"` = espressione tradotta:
- `{ "kind": "flowBezier", "pts": [x1, y1, x2, y2] }` — espressione del plugin Flow: tra key(i) e key(i+1) il valore è `v_i + (v_{i+1}-v_i)·cubicBezier(pts)((t-t_i)/(t_{i+1}-t_i))`; prima della prima key e dopo l'ultima = valore della key; **senza key** anima da `value` a `value*2` tra t=1 s e t=2 s (comportamento letterale dell'espressione).
- `{ "kind": "timeMul", "k": N }` → `time*N`
- `{ "kind": "fn", "id": "<id>" }` → funzione JS scritta a mano in `web/js/engine/expressions.js`, firma `(ctx) => valore`,
  `ctx = { time, value, inPoint, textIndex, textTotal, selectorValue, frameDuration, key(i)->{time,value}, numKeys }`.

Valori in unità AE: posizione px `[x,y,z]`, scala % `[x,y,z]`, rotazione gradi, opacità 0–100, colori `[r,g,b(,a)]` 0–1.

```jsonc
Layer = {
  "index": 1, "name": "LYRICS", "in": 0.17, "out": 3.29, "start": 0.17, "stretch": 100, "enabled": true, "parent": null,
  "text": { "text": "LYRICS", "font": "Arial-Black", "size": 134, "fill": [r,g,b] | null, "stroke": [r,g,b] | null,
            "strokeWidth": 3, "strokeOverFill": true, "lineJoin": "miter|round|bevel", "tracking": -63, "leading": 207,
            "autoLeading": false, "just": "left|center|right", "allCaps": true, "smallCaps": false, "fauxBold": false,
            "fauxItalic": false, "baselineShift": 0, "hScale": 1, "vScale": 1 },
  "moreOptions": { "anchorGrouping": "character|word|line|all", "groupAlign": P /*[x%, y%]*/, "fillStroke": "perCharacter|allFillsOverStrokes|allStrokesOverFills" },
  "transform": { "anchor": P, "position": P, "posX": P, "posY": P /* solo se dimensioni separate */, "scale": P, "rotation": P, "opacity": P },
  "animators": [ { "name": "Animator 1", "enabled": true,
      "props": { "anchor": P, "position": P, "scale": P, "skew": P, "skewAxis": P, "rotation": P, "opacity": P,
                 "fillColor": P, "fillOpacity": P, "strokeColor": P, "strokeWidth": P, "tracking": P,
                 "trackingType": "beforeAndAfter|before|after", "blur": P, "charOffset": P, "charChangeType": "..." },   // solo quelle presenti
      "selectors": [
        { "type": "range", "units": "percent|index", "basedOn": "chars|charsExcludingSpaces|words|lines",
          "mode": "add|subtract|intersect|min|max|difference", "start": P, "end": P, "offset": P, "amount": P,
          "shape": "square|rampUp|rampDown|triangle|round|smooth", "smoothness": P, "easeHigh": P, "easeLow": P,
          "randomize": false, "seed": P },
        { "type": "expression", "basedOn": "...", "mode": "...", "amount": P /* con x */ } ] } ],
  "effects": [ { "type": "dropShadow|gaussianBlur|transform|glow|gradientRamp|strobe|lightSweep|scatterize",
                 "mn": "ADBE Drop Shadow", "name": "Ombra esterna", "enabled": true,
                 "params": { "ADBE Drop Shadow-0001": P, ... },          // chiave = matchName AE del parametro; TUTTI i parametri, anche di default
                 "paramNames": { "ADBE Drop Shadow-0001": "Colore ombra", ... } } ]
}
```

## 5. Motore (web/js/engine/) — API pubblica in `web/js/engine/index.js`

```js
export async function loadEngine(baseUrl = './')            // carica templates.json + tutti i font (FontFace), attende document.fonts
export function getTemplates()                               // [{id, name, preview, slotCount, duration}]
export function createInstance(templateId, pieces /* string[] = pezzi di frase */, { seed } = {})
     // distribuisce i pezzi negli slot (vedi §6) e prepara layout/caching. Ritorna Instance.
export function setInstanceText(instance, pieces)
export function instanceTimes(instance, tInBlock, blockDuration)   // → { kt, et }: tempo keyframe e tempo espressioni (vedi §7)
export function drawInstance(ctx, instance, tInBlock, blockDuration, placement, { quality = 'final' } = {})   // quality: 'final' (export, piena fedeltà) | 'preview' (player: motion blur max 3 campioni, densità raster ridotta, effetti semplificati; ≤ ~15 ms/frame a 1280x720 su M1)
     // disegna su ctx (canvas del frame finale) usando placement
export function computePlacement(instance, frameW, frameH, position /*top|center|bottom*/, align /*left|center|right*/)
     // → { matrix: [a,b,c,d,e,f] (comp→frame), layerOffsets: {index: dx} , bbox: {x,y,w,h} in coordinate frame }
export function releaseImages(instance)                      // libera le immagini in cache di un blocco non visibile (si ricreano da sole)
export function renderTemplateFrame(ctx, templateId, t, pieces = null)
     // per test/harness: disegna la comp nativa 1920x1080 al tempo t, testi originali se pieces = null
```

Pipeline di disegno per layer (dal layer con indice più alto al più basso), al tempo locale t (in coordinate comp):
1. visibile se `in <= t < out` (vedi §7 per l'estensione dei blocchi lunghi);
2. layout testo per carattere (Canvas `measureText`, kerning metrico, tracking = tracking/1000·size; justification su baseline a y=0; linee separate da `\r` con `leading`);
3. animatori: per ogni selettore calcola il fattore per carattere (matematica AE dei range selector: shape, ease high/low, smoothness, offset, randomize con seed, mode di combinazione, unità percent/index, basedOn) e applica le proprietà (posizione, scala, rotazione attorno all'ancora di raggruppamento, opacità, tracking, blur, colore, character offset);
4. rasterizza il layer su un OffscreenCanvas in **spazio layer** a densità `max(1, scalaEffettiva)` per restare nitido;
5. applica gli effetti in ordine (spazio layer, parametri in px moltiplicati per la densità);
6. compone sul frame con la trasformazione del layer (anchor, position, scale, rotation, opacity) × matrix del placement.

## 5b. Preset "fx" e facciata unica

- L'app importa `web/js/engine/all.js`: stesse funzioni di `index.js` per tutti i 59 preset, più `restTime`, `letters` (riquadri delle lettere in pixel). `createInstance(id, pieces, {seed, text, look})`. I template TXTFX senza look danno gli stessi pixel di `index.js`.
- `engine/fx/`: preset in codice (Canvas 2D + shader WebGL2, un contesto condiviso in `gl.js`). `{id, name, dur, intro, demo, make(k, words, inst) → scena {rows, box}, draw(k, ctx, sc, t, et)}`, comp 1920×1080 con origine al centro, `k.view` = parte visibile. `hl` ('word' | 'row') = lettere colorate, `mat` = tutta la scritta è la parte colorata, `flat` = nessuna, `word` = va a parole, `plain` = Helvetica (mai nella scelta casuale).
- **Grandezza** (`fxFit`): a parità di frase le lettere occupano la stessa area dei 22 template (mediana), in ogni formato. Un test in `ui.test.cjs` lo controlla (±8% la mediana, ±20% ogni preset): aggiungendo un preset non serve scegliere la misura.
- Anteprime della griglia: `node tools/fx/cards.cjs <id>`. Licenze dei font: `web/fonts/fx/LICENZE.md`.

## 6. Slot e frasi

Un **blocco** = una frase (es. "sto contando i soldi"). I pezzi sono ottenuti dividendo le parole della frase in `slotCount` gruppi
bilanciati in ordine (se le parole sono meno degli slot, gli slot in eccesso restano vuoti e i loro layer NON vengono disegnati).
Testo sempre come lo scrive l'utente; il maiuscolo dipende da `allCaps` del layer.

## 7. Tempo

Ogni blocco ha `start`, `end` (secondi del video). Tempo nel blocco `tb = tVideo - start`, durata `D = end - start`.
- `kt` (tempo keyframe): se `D >= duration`: `kt = tb` fino a `introEnd`, poi fermo su `introEnd` (hold) finché non manca
  `(duration - outroStart)` alla fine, poi l'outro scorre fino alla fine. Senza outro: hold fino alla fine.
  Se `D < duration`: animazione accelerata di `k = min(1, 0.55·D/introEnd)`: `kt = tb/k` fino a `introEnd`, poi hold;
  l'outro (se c'è) occupa gli ultimi `(duration-outroStart)·k` secondi. Disattivabile con `setEngineOptions({compressShort:false})` (→ troncato).
- `et` (tempo espressioni tipo `time*N`) = `tb` sempre (lo sfarfallio continua durante l'hold).
- I layer il cui `out` ≈ fine comp restano visibili fino alla fine del blocco.

## 8. Placement

Scala base = `frameW / 1920` (come il plugin). Se il bbox a riposo (a `introEnd`) supera il 90% della larghezza del frame, scala ridotta per farlo stare.
Posizione verticale del bbox: Alto → top al 14% dell'altezza; Centro → centrato; Basso → bottom al 78% (9:16) / 88% (16:9).
Allineamento: Sinistra/Destra → bbox a margine 6%; inoltre ogni layer viene traslato in x perché il suo bordo sinistro (o destro) a riposo coincida con quello del gruppo. Centro → layout originale centrato.

## 9. API server (porta 8765, stesso origin dell'app)

Sicurezza (`LocalOnly` in `app.py`): accetta solo Host `127.0.0.1`/`localhost`, richieste con Origin dell'app e `Sec-Fetch-Site` same-origin/none (anche le GET sotto `/api/`);
ogni risposta ha CSP `default-src 'self'` (niente script inline, `eval` o risorse esterne), `nosniff`, `Cross-Origin-Resource-Policy`. Le chiamate falliscono con `{detail: "messaggio in italiano"}`; 507 = disco pieno.
Un video alla volta: un nuovo upload elimina quelli precedenti non in uso; all'avvio `clean_start()` svuota uploads, export e cache. Se il server non ha più il video risponde 404 "Video non trovato: ricaricalo" e il frontend lo ricarica da solo (`ensureUploaded`).
Variabili per i test: `REELFX_PORT`, `REELFX_WORK`, `REELFX_PY` (Python per Demucs/Whisper). `REELFX_WATCH_PARENT` (launcher): il server si spegne se il launcher sparisce.

- `GET /api/health` → `{ok, version, platform: "mac"|"win", outDir, demucs, whisper, ffmpeg, whisperModel, preciseModel, demucsModel, busy}`
- `POST /api/upload?name=<nome>` (corpo della richiesta = il file, niente multipart; ≤ 4 GB) → `{id, duration, fps, width, height, hasAudio}` (dimensioni come si vedono: rotazione e pixel non quadrati già applicati)
- `POST /api/upload/{id}/audio?name=<nome>` (corpo = traccia separata, ≤ 1 GB) → `{ok, duration, offset, found}`; `DELETE /api/upload/{id}/audio`
  - `offset` = secondi del video a cui parte la traccia (negativo: il video parte a canzone già iniziata, si salta l'inizio della traccia). `pipeline.song_offset` confronta la traccia con l'audio del video (`find_offset`, correlazione incrociata GCC-PHAT a 8 kHz, al massimo 900 s per file); `offset: 0, found: false` se il video è muto o è un altro brano (punteggio < 20). Il server non lo ricorda: il valore buono (trovato o scritto a mano) lo tiene il client in `state.audio.offset` e lo rimanda a `/api/transcribe` (`offset`) e a `/api/export/start` (`audioOffset`).
- `POST /api/jobs/{job}/cancel` → ferma il lavoro (in coda, in corso o export che sta ricevendo i frame) e i suoi processi
- `POST /api/transcribe {id, language: "it"|"auto"|"en", lyrics?: string, vocab?: string[], quality?: "fast"|"precise", offset?: number}` → `{job}`; `GET /api/jobs/{job}` → `{status: queued|running|done|error|cancelled, stage, progress 0..1, result?, error?}`;
  result = `{ words: [{word, join, start, end, prob}], text, language, vocalsSeparated, quality, scores: {vocals, mix, added}, timings, voice: [[inizio, fine], ...], warning? }`
  (cache in `.work/cache/<id>_<lingua>_<hash>.json`, hash di versione pipeline + qualità + prompt + file audio; i risultati vuoti non vanno in cache)
  - `join: true` = la parola continua la precedente senza spazio ("un" + "'altra"). I file derivati stanno in `uploads/<id>/a_<hash del file audio>/` (`audio_dir`): cambiando traccia non si riusano mai quelli vecchi.
  - La traccia separata si analizza solo per la durata del video + 1 s, a partire dal suo inizio (o da `-offset` se `offset` è negativo): la sigla non si analizza mai, e spostando la canzone in avanti si riusa l'analisi. `_in_video` porta i tempi da quelli della canzone a quelli del video. L'audio del video che parte in ritardo viene riempito di silenzio (tempi allineati al video).
  - `voice` = tratti in cui la voce separata non è in silenzio (`transcript.voice_spans`; `[]` se Demucs non è riuscito). `failed` = motivo per cui Whisper non è riuscito pur avendo trovato la voce (`words: []`): il client mette il testo dove c'è voce e avvisa.
  - `whisper_worker.py` scrive il risultato con un `replace`: se il file c'è, è completo. Se poi il programma non si chiude entro `EXIT_GRACE` (10 s) viene chiuso, senza rifare l'analisi.
  - `lyrics` = testo da suggerire a Whisper: l'interfaccia **non lo manda** (con la canzone intera nel prompt Whisper può "sentire" le prime righe già sul beat); Start usa la stessa trascrizione di Ai Analysis. `vocab` = parole ricorrenti + correzioni apprese (`web/js/layout/corrections.js`).
  - Prompt iniziale per Whisper (`transcript.build_prompt`): genere trap/rap + `vocab` + `lyrics` in coda (massimo 700 caratteri).
  - Audio per Whisper (`prepare_for_whisper`): mono 16 kHz, passa-alto 70 Hz, loudnorm, 0.5 s di silenzio ai bordi; i timestamp vengono riallineati (sottratto il padding).
  - Su Windows `whisper_worker.load_audio` decodifica con ffmpeg e passa i campioni a faster-whisper, mai il percorso del file: faster-whisper lo aprirebbe con PyAV, incompatibile dalla 19 (`metadata_errors`).
  - Whisper gira sia sulla voce separata sia sul mix. Vince la trascrizione con punteggio (somma delle probabilità) più alto, con preferenza alla voce (x1.15); le parole sicure dell'altra (prob ≥ 0.6) riempiono i buchi ≥ 0.8 s.
  - Filtro anti-allucinazioni (`transcript.clean`): frasi fantasma ("Sottotitoli creati dalla comunità Amara.org", "Grazie per la visione"…), segmenti di silenzio, eco del vocabolario, loop di parole schiacciate, parole oltre la durata. Le rimozioni finiscono in `.work/reelfx.log`.
  - `quality`: `fast` (default) = whisper-large-v3-turbo + htdemucs; `precise` = whisper-large-v3-mlx + htdemucs_ft (~3-4 volte più lenta, ~3 GB al primo uso).
- `POST /api/export/start {id, width, height, fps, duration, videoOpacity?, audioOffset?, videoAudio?, saveAs?, start?}` → `{job}`; fps e numero di frame da `web/js/layout/frames.js` (`exportFps`, `frameCount`: coprono tutta la durata)
  - Con la traccia separata: `audioOffset` = `offset` di sopra; `videoAudio: true` = dove la canzone non c'è resta l'audio del video (`export.song_filter`, passaggio di 10 ms). Se la canzone copre tutto il video e parte con lui, l'audio AAC si copia com'è.
- `POST /api/export/{job}/frames` (multipart: più file `f_<indice>.png`, overlay trasparenti a risoluzione di output)
- `POST /api/export/{job}/finish?frames=<n>` → `{job}`; se manca anche un solo frame l'export fallisce invece di spostare i sottotitoli (ffmpeg: video sorgente scalato/ritagliato in *cover* + overlay PNG + audio originale → scala lanczos, opacità video (`videoOpacity` 0-100, su nero) e overlay in RGB, H.264 High CRF 4 preset slow, yuv420p BT.709, audio AAC copiato (altrimenti AAC 320k), +faststart)
  - Colori: HDR (HLG/PQ) → SDR con la stessa curva dell'anteprima di Chrome (`write_hdr_lut`, LUT 3D); HD senza matrice dichiarata → BT.709, come il browser; pixel non quadrati allargati prima del *cover*.
  - ffmpeg fermo da 10 minuti si considera bloccato. Annullare o chiudere l'app elimina i frame.
- Solo una parte: `askRange()` (`ui/export-dialog.js`, `<dialog id="expDialog">`) → `{start, duration}`; `partOf` (`layout/frames.js`) porta l'inizio su un fotogramma. `start` = secondo del video da cui parte, `duration` = durata della parte; i frame inviati sono solo i suoi, da 0. Il server usa `-ss` sul video, sposta la canzone di `-start` e in questo caso ricodifica sempre l'audio (i pacchetti AAC non cadono sul punto esatto).
- Destinazione: al clic su "Scegli dove salvare" `pickTarget()` (`ui/export.js`) apre "Salva con nome" con `showSaveFilePicker` (serve il clic: va chiamato subito) e manda `saveAs: true`: l'MP4 resta in `.work/export/`, il browser lo copia nel file scelto e lo elimina con `DELETE /api/export/{job}/file` (400 se il video è nella cartella dell'utente). Finestra chiusa = nessun export; annullato o fallito = il file vuoto creato da Chrome viene tolto; scrittura fallita = copia scaricabile. Senza `showSaveFilePicker` (Safari, Firefox) `saveAs: false`: salva il server, come sotto.
- result dell'export = `{file, path: nome del file, folder: cartella mostrata, warning}`. Salva in `~/Movies/ReelFX/` (Windows `Video\ReelFX`) senza sovrascrivere (`_2`, `_3`…); se la cartella non è scrivibile il file resta scaricabile e `warning` lo spiega.
- `GET /api/export/{job}/file` → MP4

## 11. Interfaccia effetti (`web/js/engine/effects.js`, posseduto dall'agente effetti)

```js
export function applyEffects(effects, src, ev, info)
// effects = layer.effects (§4); salta quelli con enabled=false
// src = { canvas: OffscreenCanvas, ox, oy, density }
//   canvas contiene il layer rasterizzato; (ox, oy) = pixel del canvas dove cade l'origine (0,0) dello spazio layer AE
//   (lo stesso spazio della proprietà Anchor Point del layer di testo); density = pixel canvas per pixel layer
// ev(P) → valore della proprietà P al tempo corrente (keyframe + espressioni già risolti dal motore)
// info = { time (kt), exprTime (et), fps, compW: 1920, compH: 1080, layerIndex, seed }
// ritorna { canvas, ox, oy, density } (può essere un canvas nuovo più grande per blur/glow/ombra)
```
Le coordinate dei parametri punto degli effetti (es. Center di CC Light Sweep) sono nello spazio layer AE: per i layer di testo
AE usa un rettangolo grande quanto la comp; la convenzione esatta va verificata sui frame GT.

## 12. API layout (`web/js/layout/index.js`, funzioni pure, testabili con `node --test`)

```js
export function parseManualText(text) -> string[]           // blocchi: separati da virgola o a capo, trim, vuoti scartati, accenti composti (NFC)
export function splitPieces(phrase, slotCount) -> string[]  // §6: parole divise in slotCount gruppi bilanciati in ordine
export function segmentTranscript(words, opts) -> [{ text, start, end }]   // words = [{word,start,end}] da Whisper
     // opts = { maxWords: 4, maxChars: 24, pauseGap: 0.35 }; spezza su pause, punteggiatura, limiti
export function alignBlocks(blockTexts, words, videoDuration, voice?) -> [{ text, start, end }] + { matchRatio, unmatched, dropped }
     // allinea i blocchi scritti a mano alle parole trascritte (match fuzzy normalizzato, accenti/slang);
     // blocchi non trovati interpolati tra i vicini, con almeno 0.45 s l'uno (presi dalla coda del precedente) se c'è posto
     // il testo può essere la canzone intera: si cerca il tratto cantato nella clip e le righe fuori non vengono restituite (dropped = quante);
     // in testa/coda restano solo le righe coperte da parole udite non abbinate o da voce (voice = [[inizio, fine], ...] dal server)
     // matchRatio = quota di parole ritrovate nel tratto cantato; unmatched = testo di un'altra canzone → distributeOnVoice
export function distributeOnVoice(blockTexts, spans, videoDuration) -> [{ text, start, end }]   // come distributeEvenly ma solo dove c'è voce
export function distributeEvenly(blockTexts, videoDuration) -> [{ text, start, end }]   // pesato sul numero di caratteri
export function finalizeTiming(blocks, videoDuration) -> blocks   // durata minima 0.6 s, niente sovrapposizioni, dentro [0, durata]
     // rap troppo fitto per 0.6 s a blocco: gli inizi restano a tempo, distanziati di almeno 0.25 s
export function assignTemplates(blocks, templates, seed) -> blocks // aggiunge templateId: casuale, mai uguale al precedente,
     // usa tutti i template prima di ripeterli (sacchetto mescolato), preferisce slotCount <= numero di parole
```
Blocco nello stato UI: `{ id, text, start, end, templateId, position: null|"top"|"center"|"bottom", align: null|"left"|"center"|"right", seed }`.

## 10. Regole

- Nessuna dipendenza da CDN o internet nel browser. Niente framework JS. ES modules.
- Testo UI in italiano.
- Non toccare file fuori da `reel-app/` (eccezione: `~/Movies/ReelFX/` o il file scelto dall'utente per gli export).
- Non modificare i progetti di After Effects.
