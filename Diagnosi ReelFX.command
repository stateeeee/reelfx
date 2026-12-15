#!/bin/bash
# Diagnosi ReelFX: controlla installazione e motore AI (ffmpeg, Demucs, Whisper) con una prova reale
# su una frase italiana generata dal Mac. Il resoconto viene salvato in .work/diagnosi.txt.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
mkdir -p .work
REPORT=".work/diagnosi.txt"
exec > >(tee "$REPORT") 2>&1
ok()   { echo "  ✅ $*"; }
ko()   { echo "  ❌ $*"; FAIL=1; }
warn() { echo "  ⚠️  $*"; }
FAIL=0
lim() { perl -e 'alarm shift; exec @ARGV' "$@"; }   # macOS non ha 'timeout'

echo "=== Diagnosi ReelFX — $(date '+%d/%m/%Y %H:%M') ==="
echo "macOS $(sw_vers -productVersion 2>/dev/null) · $(uname -m) · RAM $(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1073741824 )) GB"
echo; echo "1) Programmi"
if command -v ffmpeg >/dev/null; then ok "ffmpeg: $(command -v ffmpeg)"; else ko "ffmpeg mancante → nel Terminale: brew install ffmpeg"; fi
if [ -x .venv/bin/python ]; then ok "ambiente Python: $(.venv/bin/python --version 2>&1)"; else
  ko "ambiente .venv mancante → doppio clic su 'Installa ReelFX.command'"; echo; echo "Diagnosi interrotta."; read -r -p "Invio per chiudere..." _; exit 1; fi

echo; echo "2) Librerie e modelli"
.venv/bin/python - <<'EOF'
import importlib.util, sys
sys.path.insert(0, "server")
for mod in ("fastapi", "uvicorn", "demucs", "torch", "mlx_whisper", "mlx"):
    print(("  ✅ " if importlib.util.find_spec(mod) else "  ❌ manca ") + mod)
try:
    import pipeline
    print("  ✅ modello Whisper scaricato" if pipeline.whisper_cached()
          else "  ⚠️  modello Whisper non scaricato (~1.6 GB): serve internet al primo uso, oppure riesegui 'Installa ReelFX.command'")
except Exception as e:
    print("  ❌ server/pipeline.py non caricabile:", e)
from pathlib import Path
w = list((Path.home() / ".cache/torch/hub/checkpoints").glob("955717e8-*.th"))
print("  ✅ pesi Demucs (htdemucs) scaricati" if w else "  ⚠️  pesi Demucs non scaricati (~80 MB): serve internet al primo uso")
EOF

echo; echo "3) Server"
if curl -fs http://127.0.0.1:8765/api/health >/dev/null 2>&1; then ok "server attivo su http://127.0.0.1:8765 ($(curl -fs http://127.0.0.1:8765/api/health))"
else warn "server spento (normale se non hai aperto 'Avvia ReelFX.command')"; fi

echo; echo "4) Prova reale del motore AI (circa 1-2 minuti)"
T=".work/diagnosi"; rm -rf "$T"; mkdir -p "$T"
FRASE="ciao questa è una prova dei sottotitoli automatici"
VOICE=$(say -v '?' 2>/dev/null | awk '/it_IT/{print $1; exit}')
if say ${VOICE:+-v "$VOICE"} -o "$T/voce.aiff" "$FRASE" 2>/dev/null && ffmpeg -v error -y -i "$T/voce.aiff" -ac 2 -ar 44100 "$T/voce.wav"; then
  ok "audio di prova creato (voce: ${VOICE:-predefinita})"
else ko "impossibile creare l'audio di prova (say/ffmpeg)"; fi

if [ -f "$T/voce.wav" ]; then
  echo "  … Whisper (trascrizione)"
  START=$(date +%s)
  OFF=$(.venv/bin/python -c 'import sys; sys.path.insert(0,"server"); import pipeline; print(1 if pipeline.whisper_cached() else 0)' 2>/dev/null)
  if HF_HUB_OFFLINE="${OFF:-0}" lim 1800 .venv/bin/python server/whisper_worker.py "$T/voce.wav" "$T/whisper.json" it mlx-community/whisper-large-v3-turbo 2>"$T/whisper.log"; then
    TXT=$(.venv/bin/python -c 'import json,sys; d=json.load(open(sys.argv[1])); print(d["text"], "|", len(d["words"]), "parole")' "$T/whisper.json")
    ok "Whisper funziona ($(( $(date +%s) - START )) s): \"$TXT\""
  else ko "Whisper NON funziona. Ultime righe:"; tail -n 8 "$T/whisper.log" | sed 's/^/      /'; fi

  echo "  … Demucs (separazione voce, CPU)"
  START=$(date +%s)
  if lim 900 .venv/bin/python -m demucs.separate -n htdemucs --two-stems=vocals -d cpu -o "$T/demucs" --filename "{stem}.{ext}" "$T/voce.wav" >/dev/null 2>"$T/demucs.log" \
     && [ -s "$T/demucs/htdemucs/vocals.wav" ]; then ok "Demucs funziona ($(( $(date +%s) - START )) s)"
  else warn "Demucs NON funziona (ReelFX trascrive comunque l'audio originale). Ultime righe:"; tail -n 5 "$T/demucs.log" | sed 's/^/      /'; fi
fi

echo; echo "5) Ultimi errori registrati dal server (.work/reelfx.log)"
if [ -s .work/reelfx.log ]; then tail -n 25 .work/reelfx.log | sed 's/^/   /'; else echo "   (nessuno)"; fi

echo
if [ "$FAIL" = 0 ]; then echo "RISULTATO: tutto a posto ✅"; else echo "RISULTATO: ci sono problemi ❌ — manda il file $(pwd)/$REPORT a chi ti aiuta."; fi
echo "Resoconto salvato in: $(pwd)/$REPORT"
read -r -p "Premi Invio per chiudere..." _
