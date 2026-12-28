# ReelFX

App locale per creare reel con sottotitoli animati (template TXTFX e altri 37 preset). Tutto gira sul tuo Mac, nessun cloud.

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
A ogni avvio l'app confronta la versione installata (`.work/version.txt` = commit di GitHub) con `main` (`server/update.py`, solo libreria standard): se c'è una versione nuova la scarica, la controlla e la prova **prima** di sostituire i file (tenendo `.venv` e `.work`, cioè modelli e progetti), aggiorna le librerie se `requirements-*.txt` è cambiato e parte. Se qualcosa va storto continua a funzionare la versione installata; un aggiornamento interrotto si completa al prossimo avvio. I file che aggiungi nella cartella dell'app non vengono cancellati e una copia git non viene mai aggiornata. Se ci mette tanto compare una notifica (macOS) o un messaggio vicino all'orologio (Windows); su Windows un secondo doppio clic durante l'avvio mostra un avviso invece di avviare due volte. Offline salta in silenzio. Log in `.work/update.log`. Per disattivarlo: variabile `REELFX_NO_UPDATE=1`. Gli installer restano per la prima volta o per riparare. Le versioni installate prima di questa funzione vanno aggiornate una volta con il comando di installazione.

## Installazione (una volta sola)
1. Doppio clic su **Installa ReelFX.command** (crea `.venv`, installa le dipendenze, scarica Whisper ~1.6 GB e Demucs). Serve internet solo qui.
2. Se macOS blocca il file: tasto destro > Apri.
3. Doppio clic su **Diagnosi ReelFX.command**: prova davvero Whisper e Demucs su una frase italiana e salva il resoconto in `.work/diagnosi.txt` (da usare anche quando l'analisi AI non va).

## Font
I font dei template sono in `web/fonts/` (inclusi nel repo, nomi esatti referenziati da `web/templates/templates.json`). Non rinominarli. Quelli dei preset nuovi e di "Font e colori" sono in `web/fonts/fx/`, tutti con licenza libera (`LICENZE.md`).

## Ambiente Python
`.venv` non è nel repo (1 GB, file > 100 MB non accettati da GitHub). `Installa ReelFX.command` lo ricrea con le versioni esatte di `requirements-lock.txt` (Python 3.12, Homebrew) e scarica i modelli (Whisper large-v3-turbo ~1.6 GB in `~/.cache/huggingface`, htdemucs).

## Uso
1. Doppio clic su **ReelFX.app** (trascinala nel Dock per averla sempre a portata di mano): avvia da sola il motore AI (Demucs + Whisper) e apre ReelFX nella sua finestra. Per chiudere: ⌘Q (si ferma anche il motore). **Funziona senza internet**: Demucs e Whisper girano sul Mac, internet serve solo all'installazione per scaricarli.
   In alternativa: **Avvia ReelFX.command** (apre `http://127.0.0.1:8765` nel browser; chiudi la finestra del terminale per fermare il server).
2. Premi **Start**. Nella pagina di configurazione (scorri verso il basso) scegli il formato, trascina o scegli il video, scrivi il testo (o scegli Ai Analysis) e premi **Start**: si apre l'editor.
   Mentre Ai Analysis / Start o l'export sono in corso puoi premere **Annulla**: l'analisi annullata lascia i sottotitoli com'erano, l'export annullato cancella il lavoro a metà.
   Puoi sempre tornare indietro (pulsante "Configurazione" o Indietro del browser), alla Home, rimuovere il video, eliminare i sottotitoli e annullare (⌘Z).
3. **Ai Analysis**: separa la voce, trascrive e crea subito i sottotitoli (30 s di audio = ~2 min su CPU). Oppure scrivi tu il testo (le virgole separano i blocchi) e premi **Start**: i blocchi vengono allineati all'audio (parole sbagliate tollerate); puoi incollare anche il testo della canzone intera: vengono usate solo le frasi cantate nel video. Se il testo non assomiglia a ciò che Whisper sente, i blocchi vengono distribuiti dove c'è voce, con un avviso. Se l'analisi non riesce, un errore avvisa che i sottotitoli **non** sono a tempo.
   **Carica Audio** (facoltativo): la canzone viene messa a tempo da sola con il video, anche se c'è una sigla (lì resta l'audio del video) o la clip parte a canzone già iniziata. Se il video è muto, scrivi tu il secondo in "La canzone parte al secondo".
   **Precisione trascrizione** (in Configurazione): scegli **Veloce** (default) o **Precisa** (~3-4 volte più lenta, scarica ~3 GB al primo uso). In **Parole ricorrenti** scrivi nome dell'artista, featuring e slang: Whisper li riconosce meglio.
   Quando correggi una parola sul canvas, ReelFX la ricorda e la applica da sola alle analisi successive (le correzioni si azzerano con **Azzera**).
   Clic sul canvas = seleziona, doppio clic = modifica il testo, trascina i blocchi nella timeline (corpo = sposta, bordi = inizio/fine). Trascina nella parte vuota della timeline = seleziona più blocchi (Shift + clic ne aggiunge o toglie uno), ⌘C / ⌘V = copia e incolla alla testina (Ctrl su Windows); la testina si trascina dai secondi in alto.
4. **Export .mp4**: scegli se esportare tutta la sequenza o solo una parte (15 s, 30 s o libera), poi cartella e nome del file, poi l'export parte; se alla fine la cartella non è scrivibile puoi scaricarlo dall'app. In un browser senza "Salva con nome" (Safari, Firefox) va in `~/Movies/ReelFX/`, senza sovrascrivere quelli vecchi (H.264 High visivamente lossless, CRF 4; audio AAC copiato o AAC 320k).

## Note
- Dati temporanei e cache in `.work/` (cancellabile), che resta piccola: la copia del video usata dal motore viene cancellata quando carichi un altro video e a ogni avvio; le trascrizioni (per video+lingua) restano solo per il video caricato.
- I progetti sono salvati per file video (nome + dimensione): video diversi con lo stesso nome non si sovrascrivono. Se riesporti lo stesso video (stesso nome, durata uguale entro 1 secondo) l'app riparte da una copia dei sottotitoli già fatti.
- Durante l'export non si possono cambiare sottotitoli, video, audio e formato, e chiudere la finestra chiede conferma. Chiudendo l'app (⌘Q, o la finestra su Windows) si ferma tutto entro pochi secondi, analisi ed export compresi; se il launcher viene terminato, il motore si ferma da solo.
- I video HDR del telefono (HLG/PQ) vengono convertiti in colori normali, come nell'anteprima. I video che il browser non sa mostrare (per esempio ProRes) vengono rifiutati: esportali prima in .mp4 H.264.
- Con After Effects aperto (8 GB di RAM) evita altri lavori pesanti durante Auto/Export.
- Demucs gira su CPU (MPS non supportato da htdemucs con torch 2.5.1).
- Ai Analysis si ripara da sola: se Demucs fallisce trascrive l'audio originale; Whisper lavora sia sulla voce separata sia sul mix e tiene la trascrizione più sicura, riempiendone i buchi con le parole chiare dell'altra; le frasi fantasma tipiche dei silenzi ("Grazie per la visione"…) vengono scartate; con il modello già scaricato lavora offline; se il server viene riavviato (anche durante l'analisi) la pagina ricarica il video e riparte. Gli errori finiscono in `.work/reelfx.log`.

## Test
- Layout (funzioni pure, 45 test): `node --test "web/js/layout/test/*.test.mjs"`
- Server (112 test, serve ffmpeg): `cd server && ../.venv/bin/python -m unittest discover -s tests`
- App intera nel browser con un motore AI finto (nel cloud, con Playwright): `node --test tools/e2e/ui.test.cjs`
- Pagina con dati finti, senza server né motore: `http://127.0.0.1:8765/?mock=1`
- Limiti noti: Whisper non capisce i ritornelli cantati/effettati (restituisce "..." o parole a caso): in quel caso Auto avvisa e Start distribuisce i blocchi uniformemente sulla parte cantata. Sui blocchi più corti del template l'animazione d'entrata viene accelerata (finisce entro metà blocco), così il testo compare sempre intero; sui blocchi lunghi è identica ad After Effects.
