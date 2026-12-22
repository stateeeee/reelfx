#!/bin/bash
# Prepara l'ambiente Python e scarica i modelli (Whisper ~1.6 GB, htdemucs ~80 MB).
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
set -e
trap 'echo; echo "❌ Installazione interrotta: leggi l’errore qui sopra (di solito connessione assente o disco pieno) e rilancia questo file."; read -r -p "Premi Invio per chiudere..." _' ERR
if [ ! -x .venv/bin/python ]; then
  PY=/opt/homebrew/bin/python3.12
  [ -x "$PY" ] || { echo "Manca $PY (installa con: brew install python@3.12)"; read -r -p "Invio per chiudere..." _; exit 1; }
  echo "Creo l'ambiente .venv..."
  "$PY" -m venv .venv
fi
.venv/bin/python -m pip install --upgrade pip
# versioni esatte testate (requirements-lock.txt); requirements.txt = dipendenze dirette
.venv/bin/python -m pip install --no-cache-dir -r requirements-lock.txt
.venv/bin/python server/update.py --mark || true   # librerie a posto: gli aggiornamenti automatici non le reinstallano
command -v ffmpeg >/dev/null || echo "ATTENZIONE: ffmpeg non trovato (brew install ffmpeg)."
mkdir -p .work "$HOME/Movies/ReelFX"
(cd server && ../.venv/bin/python prefetch.py)
# l'app: eseguibile e senza blocco "scaricato da internet" di macOS
chmod +x ReelFX.app/Contents/MacOS/ReelFX ./*.command 2>/dev/null || true
xattr -dr com.apple.quarantine ReelFX.app ./*.command 2>/dev/null || true
# verifica che tutto sia pronto per funzionare SENZA internet
if .venv/bin/python -c 'import sys; sys.path.insert(0, "server"); import pipeline; sys.exit(0 if pipeline.whisper_cached() and pipeline.demucs_cached() else 1)'; then
  echo; echo "✅ Installazione completata: Demucs e Whisper sono sul Mac, da ora ReelFX funziona anche senza internet."
else
  echo; echo "⚠️  Installazione finita ma i modelli non risultano scaricati: controlla la connessione e rilancia questo file."
fi
echo "Apri ReelFX con doppio clic su ReelFX.app (trascinala nel Dock per averla sempre a portata di mano)."
open ReelFX.app 2>/dev/null || true
read -r -p "Premi Invio per chiudere..." _
