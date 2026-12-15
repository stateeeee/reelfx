# ReelFX

App locale per creare reel con sottotitoli animati (template TXTFX). Tutto gira sul tuo Mac, nessun cloud.

**Guida completa (uso, risoluzione problemi, checklist di test): apri [GUIDA.html](GUIDA.html)** con un doppio clic.

## Scaricare l'app (Mac con chip Apple)
1. Scarica lo ZIP: **https://github.com/stateeeee/reelfx/archive/refs/heads/main.zip** e aprilo (si crea la cartella `reelfx-main`; spostala dove vuoi, ad esempio in Documenti).
2. Servono Homebrew (https://brew.sh) e, nel Terminale: `brew install python@3.12 ffmpeg`.
3. Doppio clic su **ReelFX.app** dentro la cartella. Se macOS dice che non può verificare lo sviluppatore: **Impostazioni di Sistema › Privacy e sicurezza › Apri comunque** (oppure tasto destro sull'app › Apri). Alla prima apertura l'app installa Demucs e Whisper (~2 GB, serve internet una volta); poi funziona offline.
4. Trascina ReelFX.app nel Dock. Tienila nella sua cartella: ha bisogno dei file accanto.

## Installazione (una volta sola)
1. Doppio clic su **Installa ReelFX.command** (crea `.venv`, installa le dipendenze, scarica Whisper ~1.6 GB e Demucs). Serve internet solo qui.
2. Se macOS blocca il file: tasto destro > Apri.
3. Doppio clic su **Diagnosi ReelFX.command**: prova davvero Whisper e Demucs su una frase italiana e salva il resoconto in `.work/diagnosi.txt` (da usare anche quando l'analisi AI non va).

## Font
I font dei template sono in `web/fonts/` (inclusi nel repo, nomi esatti referenziati da `web/templates/templates.json`). Non rinominarli.

## Ambiente Python
`.venv` non è nel repo (1 GB, file > 100 MB non accettati da GitHub). `Installa ReelFX.command` lo ricrea con le versioni esatte di `requirements-lock.txt` (Python 3.12, Homebrew) e scarica i modelli (Whisper large-v3-turbo ~1.6 GB in `~/.cache/huggingface`, htdemucs).

## Uso
1. Doppio clic su **ReelFX.app** (trascinala nel Dock per averla sempre a portata di mano): avvia da sola il motore AI (Demucs + Whisper) e apre ReelFX nella sua finestra. Per chiudere: ⌘Q (si ferma anche il motore). **Funziona senza internet**: Demucs e Whisper girano sul Mac, internet serve solo all'installazione per scaricarli.
   In alternativa: **Avvia ReelFX.command** (apre `http://127.0.0.1:8765` nel browser; chiudi la finestra del terminale per fermare il server).
2. Premi **Crea Reel**. Nella pagina di configurazione (scorri verso il basso) scegli 16:9 o 9:16, trascina o scegli il video, controlla che il "Motore AI locale" sia tutto verde, scrivi il testo (o scegli Auto) e premi **Start**: si apre l'editor.
   Puoi sempre tornare indietro (pulsante "Configurazione" o Indietro del browser), alla Home, rimuovere il video, eliminare i sottotitoli e annullare (⌘Z).
3. **Auto**: separa la voce, trascrive e crea subito i sottotitoli (30 s di audio = ~2 min su CPU). Oppure scrivi tu il testo (le virgole separano i blocchi) e premi **Start**: i blocchi vengono allineati all'audio (parole sbagliate tollerate); se il testo non assomiglia a ciò che Whisper sente, i blocchi vengono distribuiti in modo uniforme.
   Clic sul canvas = seleziona, doppio clic = modifica il testo, trascina i blocchi nella timeline (corpo = sposta, bordi = inizio/fine).
4. **Esporta MP4**: il file viene salvato in `~/Movies/ReelFX/` (H.264 CRF 16, AAC 320k).

## Note
- Dati temporanei e cache in `.work/` (cancellabile). Le trascrizioni sono in cache per video+lingua.
- Con After Effects aperto (8 GB di RAM) evita altri lavori pesanti durante Auto/Export.
- Demucs gira su CPU (MPS non supportato da htdemucs con torch 2.5.1).
- Ai Analysis si ripara da sola: se Demucs fallisce trascrive l'audio originale; se sulla voce separata Whisper non sente nulla riprova sul mix; con il modello già scaricato lavora offline; se il server viene riavviato (anche durante l'analisi) la pagina ricarica il video e riparte. Gli errori finiscono in `.work/reelfx.log`.

## Test
- Layout (funzioni pure): `node --test "web/js/layout/test/*.test.mjs"`
- Pagina con dati finti, senza server né motore: `http://127.0.0.1:8765/?mock=1`
- Limiti noti: Whisper non capisce i ritornelli cantati/effettati (restituisce "..." o parole a caso): in quel caso Auto avvisa e Start distribuisce i blocchi uniformemente. Sui blocchi più corti del template l'animazione d'entrata viene accelerata (finisce entro metà blocco), così il testo compare sempre intero; sui blocchi lunghi è identica ad After Effects.
