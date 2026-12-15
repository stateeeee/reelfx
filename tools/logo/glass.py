"""Passo 2: scritta "reel" in vetro liquido gonfiato (volume, rifrazione, riflessi della cornice, luci speculari)
sopra .work/logo/sfondo.png. Vetro trasparente con bianco all'opacità data: al 15% (scelta dell'utente) risulta
grigio quasi nero, visibile per riflessi e luci. Uso: glass.py [opacità,...] es. glass.py 0.10,0.15,0.20 → .work/logo/logo_<NN>.png"""
import os, sys
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage as ndi
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '..', '..', '.work', 'logo')
FONT = os.path.join(HERE, 'Nunito-Black.ttf')
TEXT = 'REEL'
OPAC = [float(a) for a in (sys.argv[1] if len(sys.argv) > 1 else '0.15').split(',')]
bg1 = cv2.imread(os.path.join(OUT, 'sfondo.png'))[..., ::-1].astype(np.float32) / 255   # RGB
S0 = bg1.shape[0]; K = 2; S = S0 * K
bg = cv2.resize(bg1, (S, S), interpolation=cv2.INTER_CUBIC)

# --- maschera del testo (centrata otticamente, larga ~62% dell'icona)
size = 400 * K
f = ImageFont.truetype(FONT, size)
tmp = Image.new('L', (S, S), 0); d = ImageDraw.Draw(tmp)
bb = d.textbbox((0, 0), TEXT, font=f); tw = bb[2] - bb[0]
size = int(size * 0.62 * S / tw); f = ImageFont.truetype(FONT, size)
bb = d.textbbox((0, 0), TEXT, font=f); tw, th = bb[2] - bb[0], bb[3] - bb[1]
# centro esatto del riquadro di vetro (misurato sulla cornice: non coincide con il centro della tela)
lum0 = bg1.max(axis=2); lab0, _ = ndi.label(lum0 < 14 / 255)
edge0 = set(np.unique(np.concatenate([lab0[0], lab0[-1], lab0[:, 0], lab0[:, -1]]))) - {0}
ys0, xs0 = np.nonzero(~np.isin(lab0, list(edge0)))
CX, CY = (xs0.min() + xs0.max()) / 2 * K, (ys0.min() + ys0.max()) / 2 * K
d.text((CX - tw / 2 - bb[0], CY - th / 2 - bb[1]), TEXT, font=f, fill=255)
M = np.asarray(tmp, np.float32) / 255
# centratura sull'inchiostro reale delle lettere (le metriche del font aggiungono spazio dopo la "L")
ys1, xs1 = np.nonzero(M > 0.5)
dx, dy = CX - (xs1.min() + xs1.max()) / 2, CY - (ys1.min() + ys1.max()) / 2
M = cv2.warpAffine(M, np.float32([[1, 0, dx], [0, 1, dy]]), (S, S), flags=cv2.INTER_LINEAR)

# --- volume "gonfiato": profilo circolare sulla distanza dal bordo
dist = ndi.distance_transform_edt(M > 0.5)
R = np.percentile(dist[dist > 0], 99) * 0.95
h = np.sqrt(np.clip(1 - (1 - np.clip(dist / R, 0, 1)) ** 2, 0, 1))
h = cv2.GaussianBlur(h.astype(np.float32), (0, 0), 0.38 * R)   # niente cresta sull'asse del tratto
h = h / h[M > 0.5].max()
h = np.where(M > 0.02, h, 0) * np.clip(M * 1.5, 0, 1)
h = cv2.GaussianBlur(h.astype(np.float32), (0, 0), 1.2 * K)
H = h * R * 1.1
gy, gx = np.gradient(H)
n = np.dstack([-gx, -gy, np.ones_like(H)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
nx, ny, nz = n[..., 0], n[..., 1], n[..., 2]

def norm(v): v = np.array(v, np.float32); return v / np.linalg.norm(v)
V = np.array([0, 0, 1], np.float32)
Rf = 2 * nz[..., None] * n - V                      # riflessione della vista
L1 = norm([-0.55, -0.75, 0.55]); L2 = norm([0.65, 0.6, 0.45]); L3 = norm([0.0, -0.2, 1.0])
r1 = np.clip((Rf * L1).sum(2), 0, 1); r2 = np.clip((Rf * L2).sum(2), 0, 1); r3 = np.clip((Rf * L3).sum(2), 0, 1)
diff = np.clip((n * L1).sum(2), 0, 1)
spec_hard = r1 ** 45 * 0.9 + r1 ** 220 * 1.2
spec_soft = r1 ** 8 * 0.30 + r3 ** 30 * 0.22
spec_warm = r2 ** 25
fres = (1 - nz) ** 1.8
edge = (1 - nz) ** 7                                   # filo di luce sul bordo
caustic = np.clip(ny, 0, 1) ** 1.5 * (1 - nz) ** 1.2   # luce concentrata sul bordo interno in basso
vgrad = 1 - (my_ := np.arange(S, dtype=np.float32)[:, None] / S)

# colore d'ambiente del bordo (come la cornice: blu a sinistra, arancio in alto a destra, viola/rosa in basso)
ang = np.arctan2(ny, nx)   # 0 = destra, +pi/2 = basso
pal_ang = np.array([-np.pi, -np.pi/2, -np.pi/4, 0, np.pi/2, np.pi])
pal = np.array([[70, 130, 255], [200, 230, 255], [255, 170, 60], [255, 120, 90], [190, 80, 255], [70, 130, 255]], np.float32) / 255
env = np.dstack([np.interp(ang, pal_ang, pal[:, c]) for c in range(3)])

# rifrazione: lo sfondo visto attraverso il vetro, deformato dalla curvatura
k = 0.9 * R
mx, my = np.meshgrid(np.arange(S, dtype=np.float32), np.arange(S, dtype=np.float32))
refr = cv2.remap(bg, (mx - nx * k).astype(np.float32), (my - ny * k).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
refr = cv2.GaussianBlur(refr, (0, 0), 1.2 * K)

# riflesso della cornice cromata sui fianchi curvi delle lettere
bgb = cv2.GaussianBlur(bg, (0, 0), 5 * K)
D = 0.5 * S
refl = cv2.remap(bgb, (mx + nx * D).astype(np.float32), (my + ny * D).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
refl = np.clip(refl * 1.6, 0, 1) * ((1 - nz) ** 1.1)[..., None]
warm = np.array([1.0, 0.62, 0.35], np.float32)
outs = []
for T in OPAC:
    A = T
    body_white = (0.72 + 0.28 * diff)[..., None] * np.ones(3, np.float32)
    body = refr * (1 - A) + body_white * A
    body = body * (0.8 + 0.2 * h[..., None])
    col = (body + refl * 1.3 + fres[..., None] * env * 0.6 + edge[..., None] * 0.55 + caustic[..., None] * env * 0.9
           + spec_soft[..., None] + spec_hard[..., None] + spec_warm[..., None] * warm * 0.6)
    a = M[..., None]
    # ombra morbida sotto la scritta (si vede sui riflessi del pannello) + bagliore dei riflessi
    sh = cv2.GaussianBlur(M, (0, 0), 14 * K); sh = np.roll(sh, int(10 * K), 0)[..., None] * 0.45
    base = bg * (1 - sh)
    out = base * (1 - a) + col * a
    bloom = cv2.GaussianBlur(((spec_hard + spec_warm * 0.4) * M).astype(np.float32), (0, 0), 6 * K)[..., None]
    out = out + bloom * 0.6
    out = np.clip(out, 0, 1)
    img = Image.fromarray((out * 255).astype(np.uint8)).resize((1024, 1024), Image.LANCZOS)
    img.save(os.path.join(OUT, f'logo_{int(round(T * 100))}.png'))
    outs.append((T, img))
print('ok', [o[0] for o in outs])
