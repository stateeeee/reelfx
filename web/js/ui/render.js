// Istanze del motore per blocco (cache) e disegno dell'overlay sottotitoli.
import { deps } from './deps.js';
import { state, effPos, effAlign, effScale, effOffX, effOffY, scaleFactor, lookOf } from './state.js';

const cache = new Map();   // blockId -> {key, inst, pl:Map}
let slotCounts = null;
const errors = new Set();
const warmed = new Set();
let warmCv = null;

export function resetRenderCache() { cache.clear(); holding.clear(); slotCounts = null; warmed.clear(); }
function slotCount(tid) {
  if (!slotCounts) slotCounts = new Map(deps.engine.getTemplates().map((t) => [t.id, t.slotCount]));
  return slotCounts.get(tid) || 1;
}
/** Toglie le istanze dei blocchi eliminati. */
function prune() {
  const ids = new Set(state.blocks.map((b) => b.id));
  for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
}
const holding = new Map();   // blockId -> istanza con immagini in memoria: solo i blocchi visibili adesso
function releaseIdle(active) {
  for (const [id, inst] of holding) if (!active.some((b) => b.id === id)) { deps.engine.releaseImages?.(inst); holding.delete(id); }
}
export function getEntry(b) {
  const look = lookOf(b), key = b.templateId + '|' + b.text + '|' + (look ? look.key : '');
  let e = cache.get(b.id);
  if (!e || e.key !== key) {
    const pieces = deps.layout.splitPieces(b.text, slotCount(b.templateId));
    e = { key, inst: deps.engine.createInstance(b.templateId, pieces, { seed: b.seed, text: b.text, look }), pl: new Map() };
    cache.set(b.id, e);
    if (cache.size > state.blocks.length + 20) prune();
  }
  return e;
}
export function placementOf(b, fw, fh) {
  const e = getEntry(b);
  const pos = effPos(b), al = effAlign(b), sc = effScale(b), ox = effOffX(b), oy = effOffY(b);
  const k = `${fw}x${fh}|${pos}|${al}|${sc}|${ox}|${oy}`;
  let p = e.pl.get(k);
  if (!p) {
    if (e.pl.size > 40) e.pl.clear();   // gli slider generano molte combinazioni: niente crescita infinita
    p = adjust(deps.engine.computePlacement(e.inst, fw, fh, pos, al), fw, fh, scaleFactor(sc), ox / 100 * fw, oy / 100 * fh);
    e.pl.set(k, p);
  }
  return p;
}
/** Scala (attorno al centro del testo) e spostamento fine applicati sopra il posizionamento del motore. */
function adjust(p, fw, fh, k, dx, dy) {
  if (k === 1 && !dx && !dy) return p;
  const [a, b, c, d, tx, ty] = p.matrix, bb = p.bbox;
  const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
  return {
    ...p,
    matrix: [a * k, b * k, c * k, d * k, cx + (tx - cx) * k + dx, cy + (ty - cy) * k + dy],
    bbox: { x: cx + (bb.x - cx) * k + dx, y: cy + (bb.y - cy) * k + dy, w: bb.w * k, h: bb.h * k },
    scale: p.scale * k,
  };
}
export const activeBlocks = (t) => state.blocks.filter((b) => b.templateId && t >= b.start && t < b.end);

function safe(b, fn) {
  try { return fn(); } catch (err) {
    if (!errors.has(b.id + err.message)) { errors.add(b.id + err.message); console.error('Errore motore sul blocco', b.text, err); }
    cache.delete(b.id);
    return null;
  }
}
/** Disegna i sottotitoli attivi al tempo t (secondi video) su ctx di dimensione fw×fh. quality: 'preview' (schermo) | 'final' (export).
 *  Un errore del motore nell'anteprima salta il blocco; in 'final' ferma tutto: un export senza un sottotitolo non deve passare inosservato. */
export function drawOverlay(ctx, fw, fh, t, quality = 'preview') {
  const active = activeBlocks(t);
  releaseIdle(active);
  for (const b of active) {
    const draw = () => {
      const e = getEntry(b), pl = placementOf(b, fw, fh);
      holding.set(b.id, e.inst);
      ctx.save();
      deps.engine.drawInstance(ctx, e.inst, poseTime(b, t), b.end - b.start, pl, { quality });
      ctx.restore();
    };
    if (quality !== 'final') { safe(b, draw); continue; }
    try { draw(); } catch (err) { throw new Error(`il sottotitolo "${b.text}" non si riesce a disegnare: ${err.message}`); }
  }
}
/** Come drawOverlay, ma con l'opacità globale dei sottotitoli (slider Opacità › Text): sotto 100 i blocchi vengono disegnati
 *  su un livello a parte e poi composti con globalAlpha, così le sovrapposizioni interne al template restano corrette. */
let layer = null;
export function drawOverlayOpacity(ctx, fw, fh, t, quality = 'preview') {
  const a = Math.max(0, Math.min(1, (state.textOpacity ?? 100) / 100));
  if (a >= 1) return drawOverlay(ctx, fw, fh, t, quality);
  if (a <= 0 || !activeBlocks(t).length) return;
  if (!layer || layer.width !== fw || layer.height !== fh) layer = new OffscreenCanvas(fw, fh);
  const lc = layer.getContext('2d');
  lc.setTransform(1, 0, 0, 1, 0, 0); lc.globalAlpha = 1; lc.clearRect(0, 0, fw, fh);
  drawOverlay(lc, fw, fh, t, quality);
  ctx.save(); ctx.globalAlpha = a; ctx.drawImage(layer, 0, 0); ctx.restore();
}
/** Mentre si scelgono le lettere (video fermo) il blocco resta nella posa finale: ci sono tutte e sono ferme. */
export const poseTime = (b, t) => (state.posing === b.id && deps.engine.restTime ? Math.max(t - b.start, deps.engine.restTime(getEntry(b).inst, b.end - b.start, t - b.start)) : t - b.start);
/** Riquadri delle lettere di un blocco al secondo t: [{si, pts: 4 punti in pixel del fotogramma}] */
export const lettersOf = (b, fw, fh, t) => safe(b, () => deps.engine.letters(getEntry(b).inst, poseTime(b, t), b.end - b.start, placementOf(b, fw, fh))) || [];
export function bboxOf(b, fw, fh) {
  return safe(b, () => placementOf(b, fw, fh).bbox);
}

/** Pre-riscalda un blocco non ancora disegnato (istanza, placement, cache di glifi/effetti del motore) disegnandolo su un canvas
 *  fuori schermo: evita il "singhiozzo" (100-500 ms) alla prima comparsa di un template durante il play.
 *  Un solo blocco per chiamata; ritorna true se ne ha riscaldato uno. `horizon` = quanti secondi avanti guardare (Infinity = tutti). */
export function warmOne(t, fw, fh, horizon = Infinity) {
  for (const b of state.blocks) {
    if (!b.templateId || b.end <= t || b.start > t + horizon) continue;
    const key = [b.id, b.templateId, b.text, effPos(b), effAlign(b), effScale(b), fw, fh, lookOf(b)?.key].join('|');
    if (warmed.has(key)) continue;
    warmed.add(key);
    if (!warmCv || warmCv.width !== fw || warmCv.height !== fh) warmCv = new OffscreenCanvas(fw, fh);
    safe(b, () => {
      const e = getEntry(b), pl = placementOf(b, fw, fh), c = warmCv.getContext('2d'), D = b.end - b.start;
      c.clearRect(0, 0, fw, fh); c.save();
      deps.engine.drawInstance(c, e.inst, Math.min(0.4, D * 0.5), D, pl, { quality: 'preview' });
      c.restore();
      if (!holding.has(b.id)) deps.engine.releaseImages?.(e.inst);
    });
    return true;
  }
  return false;
}
