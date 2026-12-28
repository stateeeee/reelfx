#!/bin/bash
# Apre la versione di prova (branch qui sotto) senza toccare ReelFX installato: file in ~/ReelFX-prova, porta e progetti
# separati. Usa Python e modelli già installati, quindi scarica solo i file dell'app (circa 20 MB). Mac:
#
#   curl -fsSL https://raw.githubusercontent.com/stateeeee/reelfx/claude/tender-cori-titkqh/prova.sh | bash
#
# Per toglierla: cancella la cartella ReelFX-prova.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
BRANCH="claude/tender-cori-titkqh"
ZIP_URL="${REELFX_ZIP_URL:-https://codeload.github.com/stateeeee/reelfx/zip/refs/heads/$BRANCH}"
SUPPORT="$HOME/Library/Application Support/ReelFX"
DEST="${REELFX_PROVA_DIR:-$HOME/ReelFX-prova}"
CHROME="${REELFX_CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
[ -x "$CHROME" ] || CHROME="$HOME/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
die() { printf '\n❌ %s\n' "$*"; exit 1; }

MAIN="$HOME/ReelFX"
[ ! -f "$SUPPORT/cartella.txt" ] || MAIN="$(cat "$SUPPORT/cartella.txt")"
export REELFX_PY="${REELFX_PY:-$MAIN/.venv/bin/python}" REELFX_PORT="${REELFX_PORT:-8766}" REELFX_WATCH_PARENT=1
[ -x "$REELFX_PY" ] || die "Non trovo ReelFX installato: apri ReelFX almeno una volta, poi rilancia questo comando."
URL="http://127.0.0.1:$REELFX_PORT"
if curl -fs --max-time 2 "$URL/api/health" >/dev/null 2>&1; then die "La versione di prova è già aperta: chiudila (⌘Q) e rilancia il comando."; fi

echo "Scarico la versione di prova…"
TMP="$(mktemp -d)"; SERVER=""
trap '[ -z "$SERVER" ] || { kill "$SERVER"; wait "$SERVER"; } 2>/dev/null; rm -rf "$TMP"' EXIT
curl -fsSL "$ZIP_URL" -o "$TMP/prova.zip" || die "Download non riuscito: controlla la connessione e rilancia."
unzip -q "$TMP/prova.zip" -d "$TMP/zip" || die "File scaricato incompleto: rilancia il comando."
mkdir -p "$DEST/.work"
for d in web server; do rm -rf "${DEST:?}/$d"; mv "$TMP"/zip/*/"$d" "$DEST/$d"; done   # .work (progetti e cache della prova) resta

cd "$DEST"
"$REELFX_PY" server/app.py > .work/server.log 2>&1 </dev/null &
SERVER=$!
for _ in $(seq 1 120); do curl -fs --max-time 2 "$URL/api/health" >/dev/null 2>&1 && break; kill -0 "$SERVER" 2>/dev/null || break; sleep 0.25; done
curl -fs --max-time 2 "$URL/api/health" >/dev/null 2>&1 || die "Il motore non è partito: $(tail -n 3 .work/server.log)"
echo "Pronta. Quando hai finito chiudi la finestra con ⌘Q. Per riaprirla rilancia lo stesso comando."
if [ -x "$CHROME" ]; then
  mkdir -p "$SUPPORT"
  "$CHROME" --app="$URL" --user-data-dir="$SUPPORT/finestra-prova" --no-first-run --no-default-browser-check \
    --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
    --autoplay-policy=no-user-gesture-required >/dev/null 2>&1 </dev/null || true
else
  open "$URL"; wait "$SERVER"
fi
