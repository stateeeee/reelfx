# ReelFX

App locale per creare reel con sottotitoli animati (template TXTFX). Tutto gira sul tuo Mac, nessun cloud.

**Guida completa (uso, risoluzione problemi, checklist di test): apri [GUIDA.html](GUIDA.html)** con un doppio clic.

## Installare l'app (Mac con chip Apple) — un solo comando
1. Se non hai Homebrew installalo da https://brew.sh.
2. Apri il **Terminale** e incolla:
   ```
   curl -fsSL https://raw.githubusercontent.com/stateeeee/reelfx/main/installa.sh | bash
   ```
   Installa Python 3.12 e ffmpeg se mancano, scarica ReelFX in `~/ReelFX`, le librerie e i modelli (Demucs, Whisper ~1.6 GB; serve internet solo ora) mette **ReelFX** tra le **Applicazioni** e la apre. Rilanciato più tardi, **aggiorna** ReelFX tenendo modelli e progetti.
3. Apri ReelFX dalle Applicazioni (o trascinala nel Dock). Da ora funziona anche offline.

Perché il Terminale e non lo ZIP dal browser: macOS blocca le app scaricate dal browser e non firmate (bisognerebbe passare da Impostazioni › Privacy e sicurezza › Apri comunque); scaricate con `curl` non vengono bloccate.

## Installare l'app su Windows 10/11 — un solo comando
Apri **PowerShell** (menu Start › PowerShell) e incolla:
```
irm https://raw.githubusercontent.com/stateeeee/reelfx/main/installa.ps1 | iex
```
Installa Python 3.12 e ffmpeg se mancano (senza amministratore), scarica Reel Syntech in `%LOCALAPPDATA%\ReelFX`, librerie e modelli (~2 GB, serve internet solo ora), crea i collegamenti **Reel Syntech** su Desktop e menu Start e la apre. In alternativa scarica **Installa ReelFX.bat** e fai doppio clic (Windows può chiedere "Esegui comunque"). Su Windows la trascrizione usa faster-whisper (CPU, o scheda NVIDIA se ha i driver CUDA) al posto di mlx-whisper; i video esportati vanno in `Video\ReelFX`. Si apre con Chrome o, se manca, Edge.

## Aggiornamenti automatici (Mac e Windows)
A ogni avvio l'app confronta la versione installata (`.work/version.txt` = commit di GitHub) con `main` (`server/update.py`, solo libreria standard): se c'è una versione nuova la scarica, sostituisce i file tenendo `.venv` e `.work` (modelli, progetti), aggiorna le librerie se `requirements-*.txt` è cambiato e parte. Offline salta in silenzio. Log in `.work/update.log`. Per disattivarlo: variabile `REELFX_NO_UPDATE=1`. Gli installer restano per la prima volta o per riparare. Le versioni installate prima di questa funzione vanno aggiornate una volta con il comando di installazione.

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
   **Precisione trascrizione** (in Configurazione, accanto ad Auto): scegli **Veloce** (default) o **Precisa** (~3-4 volte più lenta, scarica ~3 GB al primo uso). In **Parole ricorrenti** scrivi nome dell'artista, featuring e slang: Whisper li riconosce meglio.
   Quando correggi una parola sul canvas, ReelFX la ricorda e la applica da sola alle analisi successive (le correzioni si azzerano con **Azzera**).
   Clic sul canvas = seleziona, doppio clic = modifica il testo, trascina i blocchi nella timeline (corpo = sposta, bordi = inizio/fine).
4. **Export .mp4**: il file viene salvato in `~/Movies/ReelFX/` (H.264 High visivamente lossless, CRF 4; audio AAC copiato o AAC 320k).

## Note
- Dati temporanei e cache in `.work/` (cancellabile). Le trascrizioni sono in cache per video+lingua.
- Con After Effects aperto (8 GB di RAM) evita altri lavori pesanti durante Auto/Export.
- Demucs gira su CPU (MPS non supportato da htdemucs con torch 2.5.1).
- Ai Analysis si ripara da sola: se Demucs fallisce trascrive l'audio originale; Whisper lavora sia sulla voce separata sia sul mix e tiene la trascrizione più sicura, riempiendone i buchi con le parole chiare dell'altra; le frasi fantasma tipiche dei silenzi ("Grazie per la visione"…) vengono scartate; con il modello già scaricato lavora offline; se il server viene riavviato (anche durante l'analisi) la pagina ricarica il video e riparte. Gli errori finiscono in `.work/reelfx.log`.

## Test
- Layout (funzioni pure): `node --test "web/js/layout/test/*.test.mjs"`
- Pagina con dati finti, senza server né motore: `http://127.0.0.1:8765/?mock=1`
- Limiti noti: Whisper non capisce i ritornelli cantati/effettati (restituisce "..." o parole a caso): in quel caso Auto avvisa e Start distribuisce i blocchi uniformemente. Sui blocchi più corti del template l'animazione d'entrata viene accelerata (finisce entro metà blocco), così il testo compare sempre intero; sui blocchi lunghi è identica ad After Effects.
