// Tutti i preset dell'app: Helvetica (1), i 22 del plugin (2-23, motore AE-lite) e i nuovi (24-59, fx/).
// Stessa interfaccia di index.js, più lo stile per lettera ("Font e colori") e i riquadri delle lettere per selezionarle.
import * as ae from './index.js';
import { splitChars, runAt } from './text.js';
import { createFx, drawFx, fxLetters, fxRest, fxScene, fxFit, FX } from './fx/index.js';
import { hex } from './fx/kit.js';
import { FX_FONTS, SUB_FONTS } from './fonts.js';

const NEW = ['slam', 'cromo', 'gotico', 'taglio', 'fuoco', 'tunnel', 'catena', 'raggi', 'ritagli', 'fulmine', 'ghiaccio', 'scorre', 'paparazzi', 'colata',
  'elastico', 'neon', 'cassa808', 'spray', 'doppio', 'polvere', 'scia', 'slot', 'vhs', 'fumo', 'filo', 'karaoke', 'parola',
  'blocco', 'nastro', 'sirena', 'frequenze', 'esplosione', 'eco', 'termico', 'brucia', 'cerchiato'];

export async function loadEngine(base = './') {
  await ae.loadEngine(base);
  const have = new Set([...document.fonts].map((f) => f.family.replace(/"/g, '')));
  const all = new Map([...FX_FONTS.map((f) => [f, `fonts/fx/${f}.ttf`]), ...SUB_FONTS.filter((f) => f.file).map((f) => [f.id, f.file])]);
  await Promise.all([...all].filter(([id]) => !have.has(id)).map(async ([id, file]) => {
    const ff = new FontFace(id, `url("${base}${file.split('/').map(encodeURIComponent).join('/')}")`);
    document.fonts.add(await ff.load());
  }));
}
export function getTemplates() {
  const fx = (id, n) => { const p = FX.get(id); return { id, n, name: p.name, plain: !!p.plain, preview: `templates/previews/fx/${id}.gif`, slotCount: 1, duration: p.dur, accent: !p.flat }; };   // accent = ha una parte colorata
  return [fx('helvetica', 1), ...ae.getTemplates().map((t) => { const n = 1 + parseInt(t.id.slice(3), 10); return { ...t, n, name: '', accent: ae.getTemplateData(t.id).layers.some(hotLayer) }; }), ...NEW.map((id, i) => fx(id, 24 + i))];
}
const vivid = (f) => !!f && Math.max(...f) - Math.min(...f) > 0.15;
// livello con lettere colorate (riempimento, singole lettere o sfumatura): è la "parte colorata" dei template
const hotLayer = (L) => !!L.text && (vivid(L.text.fill) || (L.text.runs || []).some((r) => vivid(r.fill)) || (L.effects || []).some((e) => e.type === 'gradientRamp' && e.enabled !== false));
// nei template con colori per lettera (es. le prime tre viola) conta la singola lettera
const hotChar = (L, i) => (L.text.runs ? vivid(runAt(L.text, i).fill) : hotLayer(L));
const isFx = (id) => FX.has(id);
export const isPlain = (id) => !!FX.get(id)?.plain;

/** look = {get(si, colorata) -> {font, color, scale} | null, gfx} con i colori "#rrggbb" (null = come il preset). */
export function createInstance(id, pieces, { seed = 0, text = null, look = null } = {}) {
  const rgb = (s) => (s && s.color ? { ...s, color: hex(s.color) } : s);
  if (isFx(id)) {
    const white = (c) => (Math.min(...c) > 0.98 ? c.map((v) => v * 0.98) : c);   // sui materiali il bianco puro vuol dire "colori del preset"
    const mat = FX.get(id).mat;
    return { fx: createFx(id, text ?? pieces.join(' '), { seed, gfx: look?.gfx ? hex(look.gfx) : null,
      style: look ? (si, hot) => { const s = rgb(look.get(si, hot)); return s && s.color && mat ? { ...s, color: white(s.color) } : s; } : null }), text };
  }
  const tpl = ae.getTemplateData(id), map = new Map(), styles = new Map();
  if (text != null) {
    const words = [...text.matchAll(/\S+/g)].map((m) => ({ s: m[0], i: m.index }));
    let w = 0, any = false;
    tpl.slots.forEach((slot, k) => {
      const idx = [], n = (pieces[k] || '').split(' ').filter(Boolean).length;
      for (let j = 0; j < n && w < words.length; j++, w++) {
        if (j) idx.push(-1);
        let at = words[w].i; for (const ch of splitChars(words[w].s)) { idx.push(at); at += ch.length; }
      }
      for (const li of slot.layers) {
        const L = tpl.layers.find((l) => l.index === li);
        map.set(li, idx);
        if (look) { const st = idx.map((i, j) => (i < 0 ? null : rgb(look.get(i, hotChar(L, j))))); if (st.some(Boolean)) { styles.set(li, st); any = true; } }
      }
    });
    const inst = ae.createInstance(id, pieces, { seed, styles: any ? styles : null });
    inst.letterMap = map; return inst;
  }
  return ae.createInstance(id, pieces, { seed });
}
export function releaseImages(inst) { if (!inst.fx) ae.releaseImages(inst); }

export function computePlacement(inst, fw, fh, position = 'center', align = 'center') {
  if (!inst.fx) return ae.computePlacement(inst, fw, fh, position, align);
  // stesse regole dei template (comp larga 1920 px, mai oltre il 90% del fotogramma) e stessa grandezza delle lettere
  const [x0, y0, x1, y1] = fxScene(inst.fx).box, gx0 = x0 + 960, gx1 = x1 + 960, gy0 = y0 + 540, gy1 = y1 + 540, bw = x1 - x0, bh = y1 - y0;
  let s = (fw / 1920) * fxFit(inst.fx);
  if (bw * s > 0.9 * fw) s = (0.9 * fw) / bw;
  if (bh * s > 0.9 * fh) s = Math.min(s, (0.9 * fh) / bh);
  const tx = align === 'left' ? 0.06 * fw - gx0 * s : align === 'right' ? 0.94 * fw - gx1 * s : fw / 2 - 960 * s;
  const ty = position === 'top' ? 0.14 * fh - gy0 * s : position === 'bottom' ? (fh > fw ? 0.78 : 0.88) * fh - gy1 * s : fh / 2 - ((gy0 + gy1) / 2) * s;
  return { matrix: [s, 0, 0, s, tx, ty], bbox: { x: gx0 * s + tx, y: gy0 * s + ty, w: bw * s, h: bh * s }, scale: s };
}
export function drawInstance(ctx, inst, t, D, pl, opts = {}) {
  if (!inst.fx) { ae.drawInstance(ctx, inst, t, D, pl, opts); return; }
  ctx.save(); ctx.transform(...pl.matrix); drawFx(ctx, inst.fx, t, D, opts.quality || 'final'); ctx.restore();
}
/** Secondo del blocco in cui tutte le lettere sono al loro posto (i preset "a parola" non si fermano mai: vale il momento attuale). */
export const restTime = (inst, D, t = 0) => (inst.fx ? (inst.fx.p.word ? t : fxRest(inst.fx.p, D)) : ae.restTime(inst, D));
/** Riquadri delle lettere in pixel del fotogramma: [{si, pts}] (si = posizione nel testo del blocco). */
export function letters(inst, t, D, pl) {
  const [a, b, c, d, e, f] = pl.matrix, off = pl.layerOffsets || {};
  const list = inst.fx ? fxLetters(inst.fx, t, D).map((q) => ({ si: q.si, dx: 0, pts: q.pts }))
    : ae.letterBoxes(inst, t, D).map((q) => ({ si: inst.letterMap?.get(q.layer)?.[q.i] ?? -1, dx: off[q.layer] || 0, pts: q.pts }));
  return list.filter((q) => q.si >= 0).map((q) => ({ si: q.si, pts: q.pts.map(([x, y]) => { x += q.dx; return [a * x + c * y + e, b * x + d * y + f]; }) }));
}
