#!/bin/bash
# Avvia il server ReelFX e apre il browser. Chiudi questa finestra per fermare il server.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ ! -x .venv/bin/python ]; then
  echo "Ambiente non installato: esegui prima 'Installa ReelFX.command'."
  read -r -p "Premi Invio per chiudere..." _; exit 1
fi
health() { curl -fs --max-time 2 http://127.0.0.1:8765/api/health 2>/dev/null | grep -q '"ok":true'; }
if health; then
  echo "Server già attivo su 8765: apro il browser."
  open "http://127.0.0.1:8765"; exit 0
fi
if lsof -iTCP:8765 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "La porta 8765 è occupata da un altro programma: chiudilo e riprova."
  read -r -p "Premi Invio per chiudere..." _; exit 1
fi
REELFX_WATCH_PARENT=1 .venv/bin/python server/app.py &
SERVER_PID=$!
cleanup() { kill "$SERVER_PID" 2>/dev/null; wait "$SERVER_PID" 2>/dev/null; }
trap cleanup EXIT INT TERM HUP
for _ in $(seq 1 60); do health && break; kill -0 "$SERVER_PID" 2>/dev/null || break; sleep 0.5; done
if ! health; then
  echo "Il server non è partito: leggi l'errore qui sopra, oppure apri 'Diagnosi ReelFX.command'."
  read -r -p "Premi Invio per chiudere..." _; exit 1
fi
open "http://127.0.0.1:8765"
echo "ReelFX attivo su http://127.0.0.1:8765 — chiudi questa finestra per fermarlo."
wait "$SERVER_PID"
