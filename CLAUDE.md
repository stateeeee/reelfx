# ReelFX — contesto per Claude

App web **locale** (Mac M1, 8 GB) per creare reel da clip di 15/30 s con sottotitoli animati **identici ai 22 template del plugin After Effects TXTFX**. Utente: videomaker di videoclip trap italiani. Interfaccia e risposte **in italiano**. Funzionale > bella.
Contratto tecnico dettagliato: **SPEC.md** (leggilo prima di toccare motore, layout, server o UI). Uso: README.md e **GUIDA.html** (guida per l'utente con checklist di test: aggiornarla quando cambia la UI). Diagnosi sul Mac: "Diagnosi ReelFX.command" → `.work/diagnosi.txt`.
Repo: https://github.com/stateeeee/reelfx (pubblico, branch `main`).

## Preferenze dell'utente
- Ruolo richiesto: Claude orchestratore; usare modelli più economici (Sonnet/Haiku) per i task semplici.
- **Mai sostituire font**: se manca un font va trovato e scaricato/estratto, non rimpiazzato.
- Ha installate le skill "Everything Claude Code" (prefisso `ecc:`).

## Requisiti originali (tutti implementati)
Schermata iniziale 16:9 / 9:16 → canvas a sinistra a tutta altezza, pannello comandi a destra, splitter tra i due. Clic sul canvas = Finder per caricare il video. Pannello dall'alto: Source, textarea (virgole = blocchi), **Auto** (separa voce, trascrive, piazza sottotitoli), griglia dei 22 template, posizione Alto/Centro/Basso, allineamento Sinistra/Centro/Destra, **Start** (genera tutto con template casuali), **Change** (seleziona sottotitolo sul canvas → template → Change). Testo modificabile con doppio clic sul canvas.

## Comandi
- Avvio per l'utente: **ReelFX.app** (bundle con script bash in `Contents/MacOS/ReelFX`, `LSUIElement`): avvia il server se spento, apre Chrome `--app` con profilo `~/Library/Application Support/ReelFX/finestra` e flag anti-throttling, a ⌘Q ferma il server che ha avviato; log in `.work/server.log`. Offline dopo l'installazione (nessuna risorsa web esterna). Test fuori dal Mac: variabili `REELFX_PY`, `REELFX_CHROME`.
- Logo/icona: `tools/logo/` (sorgente.png = logo dell'utente; `clean.py` toglie la stella → `glass.py 0.80` scritta "REEL" in vetro liquido bianco (80%: l'utente la vuole bianca e ben visibile, non grigia), centrata sul riquadro → `icona.py 80` (poi `bordo.py 14` toglie il contorno grigio esterno) scrive `ReelFX.app/Contents/Resources/ReelFX.icns` e `logo/reelfx-icona.png`). Font Nunito Black (OFL). Dipendenze: numpy, scipy, opencv-python-headless, pillow (non nel venv dell'app).
- Installazione/aggiornamento per l'utente: `curl -fsSL https://raw.githubusercontent.com/stateeeee/reelfx/main/installa.sh | bash` → `~/ReelFX` (scarica lo ZIP di main con curl = niente quarantena di Gatekeeper, che dal browser bloccava l'app; aggiornando tiene `.venv/` e `.work/`; copia ReelFX.app in `/Applications` (o `~/Applications`): la copia, fuori dalla cartella, fa `exec` dell'app di `~/ReelFX` letta da `~/Library/Application Support/ReelFX/cartella.txt`; `REELFX_NO_OPEN=1` non apre l'app a fine installazione). Test fuori dal Mac: `REELFX_DIR`, `REELFX_ZIP_URL`, `REELFX_PY312`. Disco dell'utente quasi pieno (~6 GB liberi): pip con `--no-cache-dir`.
- Avvio da terminale: `.venv/bin/python server/app.py` → http://127.0.0.1:8765 (oppure "Avvia ReelFX.command"). Non usare `uvicorn server.app:app`.
- Installazione da zero: "Installa ReelFX.command" (Python 3.12 Homebrew, `requirements-lock.txt`, modelli). ffmpeg da Homebrew.
- Test layout: `node --test "web/js/layout/test/*.test.mjs"` (32/32).
- Test Python (server): `cd server && python3 -m unittest discover -s tests` (28 test, export reale con ffmpeg se presente).
- Fedeltà vs After Effects: `.venv/bin/python tools/harness/compare.py --tpl all --render` (~1:20, serve `tools/gt/`, vedi sotto). IoU medio attuale **0.931** (peggiori: txt5 0.78, txt10 0.81, txt9 0.87, txt20 0.89). Non deve scendere.
- Benchmark motore: `web/test/bench.html` / `tools/harness/bench.mjs`. Preview ≤ 16 ms/frame.
- Harness Node: `cd tools/harness && npm install` (puppeteer-core, usa il Chrome di sistema).
- E2E (puppeteer, video reale): script in `tools/e2e/` (p1a…p9, `lib.mjs`). Usavano clip in `.work/e2e/` (h30.mp4 16:9 30 s, v15b.mp4 9:16 15 s, ritagliate da un video Bora Bora dell'utente: non nel repo).
- Pagine debug: `?mock=1`, `?mock=engine`, `?aspect=9:16`; in console `window.__reelfx`.
- macOS non ha `timeout`: usare `perl -e 'alarm N; exec @ARGV' cmd…`.

## Architettura in breve
- `server/` FastAPI: upload, `/api/transcribe` (ffmpeg → Demucs htdemucs solo **CPU**, MPS non funziona con torch 2.5.1 → mlx-whisper large-v3-turbo (Precisa: large-v3 + htdemucs_ft), word timestamps; Whisper su voce e mix, vince il punteggio, buchi riempiti; prompt con genere + vocabolario + testo; filtro anti-allucinazioni in `transcript.py`; modello in cache → `HF_HUB_OFFLINE=1`, poi online; timeout sui sottoprocessi; risultati vuoti non in cache; errori in `.work/reelfx.log`). Il frontend ricontrolla il server ogni 3 s se è spento e, se il server è stato riavviato (video/job persi), ricarica il video e rilancia la trascrizione una volta. export (PNG overlay dal browser + ffmpeg H.264 High CRF 4 preset slow, lanczos, overlay in RGB, BT.709 + audio AAC copiato o AAC 320k → `~/Movies/ReelFX/`; vero lossless qp 0 scartato: QuickTime/Instagram non lo aprono). Accetta solo Host/Origin 127.0.0.1/localhost:8765, upload ≤ 4 GB, pulizia file temporanei > 24 h all'avvio.
- `web/js/engine/` motore "AE-lite" Canvas 2D: interpreta `web/templates/templates.json` (keyframe con easing AE, bezier spaziali, text animator/range/expression selector, espressioni tradotte, motion blur, effetti in `effects.js`). `drawInstance(..., {quality:'preview'|'final'})`. Adattamento automatico dei testi lunghi (FIT, scala min 45%). Blocchi più corti del template: intro accelerata entro il 55% del blocco (`OPTIONS.compressShort`, SPEC §7).
- `web/js/layout/` funzioni pure: segmentazione, allineamento testo↔audio (Needleman-Wunsch fuzzy), assegnazione template (PRNG mulberry32), `corrections.js` (correzioni apprese dalle modifiche dell'utente, `ui/vocab.js` le salva in localStorage).
- `web/js/ui/` UI; autosave in localStorage `reelfx:project:<nome>`. Nome mostrato all'utente: **Reel Syntech** (titolo finestra, Home "REEL SYNTECH", editor "Reel Syntech Studio"). Skin "Liquid Glass": viste Home → Configurazione (`ui/config.js`) → Editor, navigazione in `main.js` (hash `#config`/`#editor`). Stile: `web/css/glass.css` (CSS dell'HTML di riferimento dell'utente, non modificarlo) + `web/css/app.css`. 8 formati in `ui/aspects.js`; traccia audio separata in `ui/audio.js` (+ `/api/upload/{id}/audio`). Undo in `ui/actions.js` (`checkpoint`/`undo`). "Importa script" (.txt/.md/.pdf/.docx) in `ui/import-script.js`: DOCX in JS puro, PDF con pdf.js 6.5 build legacy in `web/js/vendor/pdfjs/` (caricato solo al bisogno). "Personalizzato" = dimensioni reali del video (lato lungo ≤ 4096). Editor: niente sezioni Source/Testo (video e testo si gestiscono in Configurazione), pannello parte dai Template; clic su un template con un sottotitolo selezionato = applica subito. Niente Start/Change nell'editor: in fondo 3 bottoni neri Shortcut (scorciatoie timeline) · Anteprima (`ui/preview.js`, frame corrente in mockup Instagram Reels/Feed) · Export .mp4. Opacità Video/Text globali (`state.videoOpacity/textOpacity`, video su nero; testo su livello a parte in `render.js drawOverlayOpacity`; export: `videoOpacity` a ffmpeg). Numeri degli slider = input modificabili; slider Posizione invertito (Su a destra = -offY). Intestazioni: Back · titolo centrato · Home. Scala (slider 0-100, 50=1×, fattore 3^((v-50)/50)) e regolazioni fini offX/offY (% fotogramma) per blocco o globali: applicate in `ui/render.js` sopra `computePlacement` (motore invariato). Zoom timeline: `#tlScroll/#tlInner` in `ui/timeline.js`.
- `tools/compile_templates.py`: `tools/aedump/*.json` → `web/templates/templates.json` (deterministico).
- `web/fonts/`: font dei template, nomi esatti referenziati da templates.json (non rinominare).

## Dati da After Effects
- Plugin originale: `~/Library/Application Support/Adobe/CEP/extensions/TXTFX` (`assets/TXTFX.aep`, GIF anteprime). Il plugin mette le parole separate da virgola nei primi 4 layer testo e scala la comp di larghezzaComp/1920.
- Dump dei template: `tools/aedump/` (generati con `tools/ae/dump_full.jsx`). Frame di confronto (700 PNG 1920x1080 RGBA premoltiplicati, ogni 1/12 s) generati con `tools/ae/gt.jsx` in `tools/gt/`: **non versionati**, presenti solo sul Mac dell'utente (rigenerabili).
- Eseguire script in AE: `osascript -e 'tell application id "com.adobe.AfterEffects.application" to DoScriptFile (POSIX file "/percorso/script.jsx")'`. Restituisce sempre 0/1 → l'output va scritto su file. Serve "Consenti agli script di scrivere i file e accedere alla rete" (AE › Impostazioni › Script ed espressioni). `comp.saveFrameToPng` è asincrono e usa `resolutionFactor` (impostare [1,1]).

## Limiti noti
- Ordine casuale delle lettere (txt5 e altri) non riproducibile come in AE.
- Whisper non capisce ritornelli cantati/effettati → avviso + distribuzione uniforme.
- Export lento se la finestra del browser è nascosta (Chrome rallenta le pagine in background).
- In 9:16 i sottotitoli sono piccoli perché, come nel plugin, la comp è scalata di 1080/1920.
