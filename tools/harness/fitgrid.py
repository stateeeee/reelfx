#!/usr/bin/env python3
# Compone le griglie della verifica FIT (dopo tools/harness/fitgrid.mjs):
#   .venv/bin/python tools/harness/fitgrid.py [.work/fit]
# Per ogni formato: righe = template, colonne = frasi (FIT attivo); colonne "nofit" accanto per confronto.
# Controlla anche che con il testo originale FIT e no-FIT siano identici al pixel.
import os, sys, re
import numpy as np
from PIL import Image, ImageDraw

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '..', '..', '.work', 'fit')
RAW = os.path.join(OUT, 'raw')
PHR = ['ORIGINALE', 'sto contando i soldi', 'non mi fermo più fratello', 'ok', 'la mia gente è con me stanotte']
files = os.listdir(RAW)
ids = sorted({f.split('_')[0] for f in files}, key=lambda s: int(re.sub(r'\D', '', s)))
sizes = sorted({f.split('_')[1] for f in files})
BG = (40, 40, 40)

def load(p):
    im = Image.open(p).convert('RGBA')
    bg = Image.new('RGBA', im.size, BG + (255,))
    return Image.alpha_composite(bg, im).convert('RGB')

same = []
for sz in sizes:
    W, H = map(int, sz.split('x'))
    tw = 300 if W < H else 420
    th = round(tw * H / W)
    cols = [(i, 'fit') for i in range(len(PHR))] + [(i, 'nofit') for i in range(1, len(PHR))]
    per = 8
    for gi in range(0, len(ids), per):
        part = ids[gi:gi + per]
        G = Image.new('RGB', (len(cols) * (tw + 4) + 60, len(part) * (th + 4) + 40), (15, 15, 15))
        d = ImageDraw.Draw(G)
        for c, (pi, mode) in enumerate(cols):
            d.text((60 + c * (tw + 4) + 4, 4), f'{mode}: {PHR[pi][:30]}', fill=(255, 255, 0) if mode == 'fit' else (255, 120, 120))
        for r, tid in enumerate(part):
            d.text((4, 40 + r * (th + 4) + th // 2), tid, fill=(255, 255, 255))
            for c, (pi, mode) in enumerate(cols):
                p = os.path.join(RAW, f'{tid}_{sz}_p{pi}_{mode}.png')
                if not os.path.exists(p): continue
                G.paste(load(p).resize((tw, th), Image.LANCZOS), (60 + c * (tw + 4), 40 + r * (th + 4)))
        name = os.path.join(OUT, f'grid_{sz}_{gi // per + 1}.png')
        G.save(name)
        print(name, G.size)
    for tid in ids:
        a = os.path.join(RAW, f'{tid}_{sz}_p0_fit.png'); b = os.path.join(RAW, f'{tid}_{sz}_p0_nofit.png')
        if os.path.exists(a) and os.path.exists(b):
            same.append((tid, sz, int(np.abs(np.asarray(Image.open(a), dtype=int) - np.asarray(Image.open(b), dtype=int)).max())))
diff = [s for s in same if s[2] != 0]
print('testo originale: FIT vs no-FIT identici in', len(same) - len(diff), '/', len(same), 'casi', ('; diversi: ' + str(diff)) if diff else '')
