# ReelFX

App locale per creare reel con sottotitoli animati (template TXTFX). Tutto gira sul tuo Mac, nessun cloud.

## Installazione (una volta sola)
1. Doppio clic su **Installa ReelFX.command** (crea `.venv`, installa le dipendenze, scarica Whisper ~1.6 GB e Demucs). Serve internet solo qui.
2. Se macOS blocca il file: tasto destro > Apri.

## Font (non inclusi nel repository)
I font hanno licenze proprie e non sono nel repo. Copia in `web/fonts/` questi file, con esattamente questi nomi (sono quelli usati dal plugin TXTFX / dal sistema macOS):

| File in `web/fonts/` | Origine |
|---|---|
| `Akira Expanded Super Bold.ttf`, `Sloop-ScriptThree.ttf`, `anton.ttf`, `playfair-display.black.ttf`, `Lato-BlackItalic.ttf`, `Inter-Bold.otf`, `Inter-Italic[opsz,wght].ttf`, `Arial Bold.ttf` | cartella font del plugin TXTFX / `~/Library/Fonts` |
| `Arial Black.ttf` | `/System/Library/Fonts/Supplemental/Arial Black.ttf` |
| `Impact (macOS 5.00x).ttf` | copia di `/System/Library/Fonts/Supplemental/Impact.ttf` |
| `GillSans-UltraBold (GillSans.ttc).ttf` | estratto da `/System/Library/Fonts/Supplemental/GillSans.ttc` con `tools/harness/extract_ttc_face.py` |

## Uso
1. Doppio clic su **Avvia ReelFX.command**: si apre `http://127.0.0.1:8765`. Chiudi la finestra del terminale per fermare il server.
2. Scegli 16:9 o 9:16, clicca sul canvas e carica il video.
3. **Auto**: separa la voce, trascrive e crea subito i sottotitoli (30 s di audio = ~2 min su CPU). Oppure scrivi tu il testo (le virgole separano i blocchi) e premi **Start**: i blocchi vengono allineati all'audio (parole sbagliate tollerate); se il testo non assomiglia a ciò che Whisper sente, i blocchi vengono distribuiti in modo uniforme.
   Clic sul canvas = seleziona, doppio clic = modifica il testo, trascina i blocchi nella timeline (corpo = sposta, bordi = inizio/fine).
4. **Esporta MP4**: il file viene salvato in `~/Movies/ReelFX/` (H.264 CRF 16, AAC 320k).

## Note
- Dati temporanei e cache in `.work/` (cancellabile). Le trascrizioni sono in cache per video+lingua.
- Con After Effects aperto (8 GB di RAM) evita altri lavori pesanti durante Auto/Export.
- Demucs gira su CPU (MPS non supportato da htdemucs con torch 2.5.1).

## Test
- Layout (funzioni pure): `node --test "web/js/layout/test/*.test.mjs"`
- Pagina con dati finti, senza server né motore: `http://127.0.0.1:8765/?mock=1`
- Limiti noti: Whisper non capisce i ritornelli cantati/effettati (restituisce "..." o parole a caso): in quel caso Auto avvisa e Start distribuisce i blocchi uniformemente. Sui blocchi più corti del template l'animazione d'entrata viene accelerata (finisce entro metà blocco), così il testo compare sempre intero; sui blocchi lunghi è identica ad After Effects.
