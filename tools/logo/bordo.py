"""Toglie il contorno grigio/chiaro esterno dall'icona già generata (logo/reelfx-icona.png).
Restringe la maschera di N px (default 8), alpha netta e senza alone, poi riscrive png e .icns.
Uso: bordo.py [px]"""
import os, sys
import numpy as np, cv2
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.join(HERE, '..', '..')
P = os.path.join(ROOT, 'logo', 'reelfx-icona.png')
n = int(sys.argv[1]) if len(sys.argv) > 1 else 8
a = np.asarray(Image.open(P).convert('RGBA')).copy()
m = (a[..., 3] > 128).astype(np.uint8)
m = cv2.morphologyEx(m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (61, 61)))  # via sporgenze del bagliore
m = cv2.erode(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2*n+1, 2*n+1)))
al = cv2.GaussianBlur(m.astype(np.float32), (0, 0), 0.8)
a[..., 3] = (al * 255).astype(np.uint8)
a[al == 0, :3] = 0
img = Image.fromarray(a, 'RGBA')
img.save(P)
img.save(os.path.join(ROOT, 'ReelFX.app', 'Contents', 'Resources', 'ReelFX.icns'),
         sizes=[(16,16),(32,32),(64,64),(128,128),(256,256),(512,512),(1024,1024)])
print('ok', n)
