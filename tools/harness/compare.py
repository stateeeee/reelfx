#!/usr/bin/env python3
"""Confronta i frame del motore con i frame GT di After Effects.

  .venv/bin/python tools/harness/compare.py --tpl txt12 [--render] [--dir .work/engine] [--sheet out.png] [--step 1]
  .venv/bin/python tools/harness/compare.py --tpl all --render        (tabella finale IoU per tutti i template)

--render  rigenera prima i frame del motore (node tools/harness/render.mjs --gt)
Metriche per frame:
  IoU   = IoU morbida delle maschere alpha  sum(min(aG,aE)) / sum(max(aG,aE))
  dRGBA = differenza media assoluta RGBA premoltiplicata (0..255) sui pixel dove almeno uno dei due è visibile
Immagine: per ogni tempo  GT | motore | differenza  su grigio scuro, ritagliata sull'area utile.
"""
import argparse
import glob
import os
import re
import subprocess
import sys

import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GT = os.path.join(ROOT, 'tools', 'gt')
NODE = '/usr/local/bin/node'
BG = (38, 38, 38)


def gt_frames(n):
    out = []
    for f in glob.glob(os.path.join(GT, f'TXT{n}_f*_t*.png')):
        m = re.search(rf'TXT{n}_f(\d+)_t([\d.]+)\.png$', f)
        if m:
            out.append((int(m.group(1)), float(m.group(2)), os.path.basename(f)))
    return sorted(out)


def load(path):
    a = np.asarray(Image.open(path).convert('RGBA')).astype(np.float32)
    if '/gt/' in str(path):
        # AE GT frames are stored premultiplied: convert to straight alpha so both sides match
        al = a[..., 3:4] / 255.0
        a[..., :3] = np.where(al > 0, np.clip(a[..., :3] / np.maximum(al, 1e-6), 0, 255), 0)
    return a


def metrics(g, e):
    ag, ae = g[..., 3] / 255.0, e[..., 3] / 255.0
    inter = np.minimum(ag, ae).sum()
    union = np.maximum(ag, ae).sum()
    iou = 1.0 if union < 1 else inter / union
    pg = g.copy(); pg[..., :3] *= ag[..., None]
    pe = e.copy(); pe[..., :3] *= ae[..., None]
    mask = (ag > 0.02) | (ae > 0.02)
    d = float(np.abs(pg - pe)[mask].mean()) if mask.any() else 0.0
    return iou, d


def over_bg(a):
    al = a[..., 3:4] / 255.0
    rgb = a[..., :3] * al + np.array(BG, np.float32) * (1 - al)
    return rgb.clip(0, 255).astype(np.uint8)


def diff_img(g, e):
    ag, ae = g[..., 3] / 255.0, e[..., 3] / 255.0
    out = np.zeros(g.shape[:2] + (3,), np.float32) + np.array(BG, np.float32)
    # rosso = solo GT, verde = solo motore, giallo/grigio = entrambi; luminosità = differenza colore
    out[..., 0] = np.maximum(out[..., 0], ag * 255 * (ag > ae + 0.1))
    out[..., 1] = np.maximum(out[..., 1], ae * 255 * (ae > ag + 0.1))
    both = (ag > 0.1) & (ae > 0.1)
    cd = np.abs(g[..., :3] - e[..., :3]).mean(-1)
    out[both] = np.stack([cd[both] * 2 + 60] * 3, -1)
    return out.clip(0, 255).astype(np.uint8)


def content_bbox(arrs, pad=30):
    x0, y0, x1, y1 = 10 ** 9, 10 ** 9, -1, -1
    for a in arrs:
        ys, xs = np.nonzero(a[..., 3] > 8)
        if len(xs):
            x0, x1 = min(x0, xs.min()), max(x1, xs.max())
            y0, y1 = min(y0, ys.min()), max(y1, ys.max())
    if x1 < 0:
        return 0, 0, 1920, 1080
    h, w = arrs[0].shape[:2]
    return max(0, x0 - pad), max(0, y0 - pad), min(w, x1 + pad), min(h, y1 + pad)


def render(tpl, outdir, opts=None):
    cmd = [NODE, os.path.join(ROOT, 'tools', 'harness', 'render.mjs'), '--tpl', tpl, '--gt', '--out', outdir]
    if opts:
        cmd += ['--opts', opts]
    subprocess.run(cmd, check=True)


def compare_tpl(n, edir, sheet, step, cell_w, crop_box=None):
    frames = gt_frames(n)
    rows = []
    gts, ens = [], []
    for k, t, name in frames:
        ep = os.path.join(edir, name)
        if not os.path.exists(ep):
            print(f'  manca frame motore {name}')
            continue
        g, e = load(os.path.join(GT, name)), load(ep)
        iou, d = metrics(g, e)
        rows.append((k, t, iou, d))
        if (k % step) == 0:
            gts.append((t, g, e, iou, d))
    if not rows:
        return None
    if sheet:
        box = crop_box or content_bbox([x[1] for x in gts] + [x[2] for x in gts])
        x0, y0, x1, y1 = box
        cw = cell_w
        ch = max(1, int(round(cw * (y1 - y0) / max(1, (x1 - x0)))))
        S = Image.new('RGB', (cw * 3, ch * len(gts)), BG)
        dr = ImageDraw.Draw(S)
        for i, (t, g, e, iou, d) in enumerate(gts):
            for j, img in enumerate([over_bg(g), over_bg(e), diff_img(g, e)]):
                im = Image.fromarray(img[y0:y1, x0:x1]).resize((cw, ch), Image.LANCZOS)
                S.paste(im, (j * cw, i * ch))
            dr.text((4, i * ch + 2), f't={t:.3f} IoU={iou:.3f} d={d:.1f}', fill=(255, 255, 0))
            dr.line([(0, i * ch), (cw * 3, i * ch)], fill=(90, 90, 90))
        for j in (1, 2):
            dr.line([(j * cw, 0), (j * cw, ch * len(gts))], fill=(90, 90, 90))
        S.save(sheet)
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--tpl', required=True, help='txtN, lista separata da virgole, oppure all')
    ap.add_argument('--dir', default=os.path.join(ROOT, '.work', 'engine'))
    ap.add_argument('--render', action='store_true')
    ap.add_argument('--sheet', default=None, help='file PNG (un solo template) o cartella (più template)')
    ap.add_argument('--step', type=int, default=1)
    ap.add_argument('--cell', type=int, default=520)
    ap.add_argument('--verbose', '-v', action='store_true')
    ap.add_argument('--opts', default=None, help='opzioni motore JSON, es. {"forceMotionBlur":true}')
    a = ap.parse_args()
    tpls = [f'txt{i}' for i in range(1, 23)] if a.tpl == 'all' else a.tpl.split(',')
    os.makedirs(a.dir, exist_ok=True)
    if a.render:
        render(','.join(tpls), a.dir, a.opts)
    table = []
    jobs = []
    for tid in tpls:
        n = int(tid.replace('txt', ''))
        sheet = None
        if a.sheet:
            sheet = a.sheet if (len(tpls) == 1 and a.sheet.endswith('.png')) else os.path.join(a.sheet, f'cmp_{tid}.png')
            os.makedirs(os.path.dirname(sheet) or '.', exist_ok=True)
        jobs.append((tid, n, sheet))
    # confronto in parallelo (4 processi): ~4x più veloce su M1
    from concurrent.futures import ProcessPoolExecutor
    with ProcessPoolExecutor(max_workers=min(4, len(jobs))) as ex:
        futs = [ex.submit(compare_tpl, n, a.dir, sheet, a.step, a.cell) for (_, n, sheet) in jobs]
        results = [f.result() for f in futs]
    for (tid, n, sheet), rows in zip(jobs, results):
        if not rows:
            print(f'{tid}: nessun frame')
            continue
        ious = [r[2] for r in rows]
        ds = [r[3] for r in rows]
        table.append((tid, float(np.mean(ious)), float(np.min(ious)), float(np.mean(ds)), len(rows)))
        if a.verbose:
            for k, t, iou, d in rows:
                print(f'  {tid} f{k:02d} t={t:.4f}  IoU={iou:.3f}  dRGBA={d:.1f}')
        if sheet:
            print(f'{tid}: foglio -> {sheet}')
    print()
    print(f'{"template":9s} {"IoU medio":>9s} {"IoU min":>8s} {"dRGBA":>7s} {"frame":>6s}')
    for tid, m, mn, d, nfr in table:
        print(f'{tid:9s} {m:9.3f} {mn:8.3f} {d:7.1f} {nfr:6d}')
    if len(table) > 1:
        print(f'{"TOTALE":9s} {np.mean([t[1] for t in table]):9.3f} {np.min([t[2] for t in table]):8.3f}')


if __name__ == '__main__':
    main()
