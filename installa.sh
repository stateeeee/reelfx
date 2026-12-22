#!/bin/bash
# Installa (o aggiorna) ReelFX con un solo comando, su Mac con chip Apple:
#
#   curl -fsSL https://raw.githubusercontent.com/stateeeee/reelfx/main/installa.sh | bash
#
# Scaricando con curl macOS non mette il blocco "app scaricata da internet" (quarantena), quindi
# ReelFX.app si apre senza passare dalle Impostazioni di sistema. Cartella: ~/ReelFX (o $REELFX_DIR).
# Dopo la prima installazione ReelFX controlla da solo gli aggiornamenti a ogni avvio (server/update.py);
# questo comando serve per la prima volta o per forzare un ripristino.
# Se ReelFX è già installato aggiorna i file e tiene ambiente Python, modelli e progetti.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
DEST="${REELFX_DIR:-$HOME/ReelFX}"
ZIP_URL="${REELFX_ZIP_URL:-https://github.com/stateeeee/reelfx/archive/refs/heads/main.zip}"
PY312="${REELFX_PY312:-/opt/homebrew/bin/python3.12}"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n❌ %s\n' "$*"; exit 1; }

say "ReelFX — installazione in $DEST"
[ "$(uname -m)" = "arm64" ] || die "Serve un Mac con chip Apple (M1 o successivi)."

# 1) Homebrew, Python 3.12, ffmpeg
command -v brew >/dev/null || die "Manca Homebrew. Installalo da https://brew.sh (incolla il comando nel Terminale), poi rilancia questo comando."
[ -x "$PY312" ] || { say "Installo Python 3.12 (Homebrew)…"; brew install python@3.12; }
command -v ffmpeg >/dev/null || { say "Installo ffmpeg (Homebrew)…"; brew install ffmpeg; }

# 2) spazio su disco (librerie ~1.2 GB, Whisper ~1.6 GB se non c'è già)
need=1500
ls "$HOME/.cache/huggingface/hub/models--mlx-community--whisper-large-v3-turbo" >/dev/null 2>&1 || need=3300
[ -x "$DEST/.venv/bin/python" ] && need=$((need - 1200))
free=$(df -m "$HOME" | awk 'NR==2 {print $4}')
[ "$free" -ge "$need" ] || die "Spazio libero insufficiente: servono circa $((need / 1000 + 1)) GB, liberi $((free / 1000)) GB. Libera spazio e rilancia."

# 3) file dell'app: li copia l'aggiornatore contenuto nello ZIP (prima controlla che sia intero; .venv, .work e i file
#    aggiunti dall'utente restano; se la copia si interrompe rimette i file di prima)
[ ! -f "$DEST/.git/HEAD" ] || die "$DEST è una copia di sviluppo (git): aggiornala con git pull, oppure installa altrove con REELFX_DIR=\"\$HOME/AltraCartella\"."
if curl -fs --max-time 2 http://127.0.0.1:8765/api/health 2>/dev/null | grep -q '"ok":true'; then
  if pgrep -f 'ReelFX.app/Contents/MacOS/ReelFX|Avvia ReelFX.command' >/dev/null; then die "ReelFX è aperto: chiudilo (⌘Q) e rilancia questo comando."; fi
  kill $(lsof -ti tcp:8765 -sTCP:LISTEN) 2>/dev/null || true; sleep 2   # motore rimasto acceso da solo
fi
say "Scarico ReelFX…"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
curl -fsSL "$ZIP_URL" -o "$TMP/reelfx.zip"
unzip -q -j "$TMP/reelfx.zip" '*/server/update.py' -d "$TMP" 2>/dev/null || die "Il file scaricato è incompleto: controlla la connessione e rilancia."
mkdir -p "$DEST"
REELFX_DIR="$DEST" "$PY312" "$TMP/update.py" --install-zip "$TMP/reelfx.zip" || die "Copia dei file non riuscita: leggi il messaggio qui sopra e rilancia."
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
chmod +x "$DEST"/*.command "$DEST/ReelFX.app/Contents/MacOS/ReelFX"

# 4) ambiente Python con le versioni testate
cd "$DEST"
if [ ! -x .venv/bin/python ]; then say "Creo l'ambiente Python…"; "$PY312" -m venv .venv; fi
say "Installo le librerie (qualche minuto)…"
.venv/bin/python -m pip install --no-cache-dir --disable-pip-version-check -q -r requirements-lock.txt

# 5) modelli (Whisper ~1.6 GB, Demucs ~80 MB): l'unico momento in cui serve internet
say "Scarico i modelli AI se mancano…"
MODELS=1
(cd server && ../.venv/bin/python prefetch.py) || MODELS=""
mkdir -p .work "$HOME/Movies/ReelFX"
.venv/bin/python server/update.py --mark || true   # librerie a posto: da qui ReelFX si aggiorna da solo a ogni avvio

# 6) ReelFX tra le Applicazioni (la copia lancia l'app di $DEST, che gli aggiornamenti tengono aggiornata)
SUPPORT="$HOME/Library/Application Support/ReelFX"; mkdir -p "$SUPPORT"; echo "$DEST" > "$SUPPORT/cartella.txt"
APPS="${REELFX_APPS:-/Applications}"
[ -w "$APPS" ] || { APPS="$HOME/Applications"; mkdir -p "$APPS"; }
rm -rf "$APPS/ReelFX.app"
cp -R "$DEST/ReelFX.app" "$APPS/ReelFX.app"
xattr -dr com.apple.quarantine "$APPS/ReelFX.app" 2>/dev/null || true
touch "$APPS/ReelFX.app"   # il Finder aggiorna l'icona

if [ -n "$MODELS" ]; then say "✅ ReelFX installato — da ora funziona anche senza internet."
else say "⚠️  ReelFX installato, ma i modelli AI non si sono scaricati: controlla connessione e spazio, poi rilancia questo comando (oppure li scarica Ai Analysis al primo uso)."; fi
echo "La trovi tra le Applicazioni ($APPS/ReelFX.app): trascinala nel Dock per averla sempre a portata di mano."
[ -n "${REELFX_NO_OPEN:-}" ] || open "$APPS/ReelFX.app" 2>/dev/null || true
