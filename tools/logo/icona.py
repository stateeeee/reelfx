"""Passo 3: icona macOS dalla variante scelta. Uso: icona.py 80  (opacità %)
Angoli trasparenti (fuori dalla cornice), margini standard Apple (riquadro ~86% della tela 1024),
scrive ReelFX.app/Contents/Resources/ReelFX.icns e logo/reelfx-icona.png."""
import os, sys
import numpy as np, cv2
from PIL import Image
from scipy import ndimage as ndi
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..', '..'); OUT = os.path.join(ROOT, '.work', 'logo')
v = int(sys.argv[1]) if len(sys.argv) > 1 else 80
im = np.asarray(Image.open(os.path.join(OUT, f'logo_{v}.png')).convert('RGB')).astype(np.float32)
lum = im.max(axis=2)
# fuori = nero collegato ai bordi della tela
dark = lum < 14
lab, _ = ndi.label(dark)
edge_labels = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
outside = np.isin(lab, list(edge_labels))
alpha = 1 - outside.astype(np.float32)
alpha = cv2.GaussianBlur(alpha, (0, 0), 1.2)
# il bagliore della cornice resta: alpha morbida proporzionale alla luminosità fuori dal riquadro
glow = np.clip(lum / 60, 0, 1) * outside
alpha = np.clip(np.maximum(alpha, glow), 0, 1)
rgba = np.dstack([im, alpha * 255]).astype(np.uint8)
art = Image.fromarray(rgba, 'RGBA')
canvas = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0))
s = int(1024 * 0.86); art = art.resize((s, s), Image.LANCZOS)
canvas.paste(art, ((1024 - s) // 2, (1024 - s) // 2), art)
os.makedirs(os.path.join(ROOT, 'logo'), exist_ok=True)
canvas.save(os.path.join(ROOT, 'logo', 'reelfx-icona.png'))
canvas.save(os.path.join(ROOT, 'ReelFX.app', 'Contents', 'Resources', 'ReelFX.icns'),
            sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512), (1024, 1024)])
print('icona', v, '%')
