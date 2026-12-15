#!/bin/bash
# Avvia il server ReelFX e apre il browser. Chiudi questa finestra per fermare il server.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ ! -x .venv/bin/python ]; then
  echo "Ambiente non installato: esegui prima 'Installa ReelFX.command'."
  read -r -p "Premi Invio per chiudere..." _; exit 1
fi
if lsof -iTCP:8765 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Server già attivo su 8765: apro il browser."
  open "http://127.0.0.1:8765"; exit 0
fi
.venv/bin/python server/app.py &
SERVER_PID=$!
cleanup() { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; }
trap cleanup EXIT INT TERM HUP
for _ in $(seq 1 60); do
  curl -fs http://127.0.0.1:8765/api/health >/dev/null 2>&1 && break
  sleep 0.5
done
open "http://127.0.0.1:8765"
echo "ReelFX attivo su http://127.0.0.1:8765 — chiudi questa finestra per fermarlo."
wait "$SERVER_PID"
