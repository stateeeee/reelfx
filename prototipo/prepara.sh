#!/bin/bash
# Ricostruisce la copia di prova completa in una cartella fuori dal repo: bash prototipo/prepara.sh <cartella>
# Poi, da quella cartella: node lab/shots.cjs a   (serve Playwright; i video di prova si rifanno con bgv/make.cjs)
set -e
d="${1:?indica una cartella di destinazione}"; here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$d/proto" "$d/look" "$d/consegna/raw"
cp -R "$here/../web" "$d/proto/web"; cp -R "$here/web/." "$d/proto/web/"
cp -R "$here/lab" "$d/lab"; cp -R "$here/bgv" "$d/bgv"
echo "Pronta in $d"
