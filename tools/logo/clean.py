"""Passo 1: toglie la stella centrale da sorgente.png (logo fornito dall'utente) → .work/logo/sfondo.png."""
import os
import numpy as np, cv2
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '..', '..', '.work', 'logo'); os.makedirs(OUT, exist_ok=True)
from scipy import ndimage as ndi
im = cv2.imread(f'{HERE}/sorgente.png').astype(np.float32)
lum = im.max(axis=2)
m = (lum > 20).astype(np.uint8)
n, lab, st, cen = cv2.connectedComponentsWithStats(m, 8)
star = (lab == lab[250, 600])
star = ndi.binary_fill_holes(ndi.binary_closing(star, iterations=6))
near = ndi.binary_dilation(star, iterations=22)
glow = near & (lum > 9)
mask = ndi.binary_dilation(star | glow, iterations=7)
# riempi i buchi interni piccoli
mask = ndi.binary_fill_holes(mask)
H, W = mask.shape

def interp(img, msk):
    """Interpolazione lineare lungo le righe (asse 1) dentro le zone mascherate. Ritorna (valori, lunghezza gap)."""
    out = img.copy(); gap = np.full(msk.shape, 1e9, np.float32)
    k = 3
    for y in range(msk.shape[0]):
        row = msk[y]
        if not row.any(): continue
        idx = np.flatnonzero(np.diff(np.concatenate([[0], row.astype(np.int8), [0]])))
        for a, b in zip(idx[::2], idx[1::2]):   # run [a, b)
            if a == 0 or b == msk.shape[1]: continue
            L = img[y, max(0, a - k):a].mean(axis=0); R = img[y, b:b + k].mean(axis=0)
            t = (np.arange(a, b) - a + 1) / (b - a + 1)
            out[y, a:b] = L[None] * (1 - t[:, None]) + R[None] * t[:, None]
            gap[y, a:b] = b - a
    return out, gap

hx, gx = interp(im, mask)
vy, gy = interp(im.transpose(1, 0, 2).copy(), mask.T.copy()); vy = vy.transpose(1, 0, 2); gy = gy.T
wx = 1 / gx[..., None] ** 2; wy = 1 / gy[..., None] ** 2
fill = (hx * wx + vy * wy) / (wx + wy)
out = im.copy(); out[mask] = fill[mask]
# ammorbidisci solo dentro la maschera (via le striature) e sfuma il bordo
soft = cv2.GaussianBlur(out, (0, 0), 3)
a = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 2)[..., None]
out = out * (1 - a) + soft * a

# centro: niente striature (sfuma verso una versione molto sfocata lontano dai bordi della maschera)
dist = ndi.distance_transform_edt(mask)
w = np.clip((dist - 15) / 40, 0, 1)[..., None]
big = cv2.GaussianBlur(out, (0, 0), 18)
out = out * (1 - w) + big * w
cv2.imwrite(f'{OUT}/sfondo.png', np.clip(out, 0, 255).astype(np.uint8))

