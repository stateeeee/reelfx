#!/bin/bash
# Prepara l'ambiente Python e scarica i modelli (Whisper ~1.6 GB, htdemucs ~80 MB).
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
set -e
if [ ! -x .venv/bin/python ]; then
  PY=/opt/homebrew/bin/python3.12
  [ -x "$PY" ] || { echo "Manca $PY (installa con: brew install python@3.12)"; read -r -p "Invio per chiudere..." _; exit 1; }
  echo "Creo l'ambiente .venv..."
  "$PY" -m venv .venv
fi
.venv/bin/python -m pip install --upgrade pip
# versioni esatte testate (requirements-lock.txt); requirements.txt = dipendenze dirette
.venv/bin/python -m pip install -r requirements-lock.txt
command -v ffmpeg >/dev/null || echo "ATTENZIONE: ffmpeg non trovato (brew install ffmpeg)."
mkdir -p .work "$HOME/Movies/ReelFX"
(cd server && ../.venv/bin/python prefetch.py)
echo; echo "Installazione completata. Usa 'Avvia ReelFX.command'."
read -r -p "Premi Invio per chiudere..." _
