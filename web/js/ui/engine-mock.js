// Motore finto con la stessa API pubblica di engine/index.js (SPEC §5). Solo per sviluppo UI (?mock=1).
const TPL = Array.from({ length: 22 }, (_, i) => ({
  id: 'txt' + (i + 1), n: i + 1, name: '', preview: `templates/previews/lyrics${i + 1}.gif`,
  slotCount: 1 + (i % 3), duration: 3.5,
}));
const COLORS = ['#ffffff', '#ffe14a', '#ff5e8a', '#6df0ff', '#9dff7a'];

export async function loadEngine() { await document.fonts.ready; }
export function getTemplates() { return TPL.map((t) => ({ ...t })); }
export function createInstance(templateId, pieces, { seed = 1 } = {}) {
  const tpl = TPL.find((t) => t.id === templateId) || TPL[0];
  return { templateId: tpl.id, tpl, pieces: pieces.slice(), seed };
}
export const letters = () => [];
export function setInstanceText(inst, pieces) { inst.pieces = pieces.slice(); }
export function instanceTimes(inst, tb, D) { return { kt: Math.min(tb, inst.tpl.duration), et: tb }; }

function fontFor(inst, fw) { return `900 ${Math.round(fw / 1920 * 120)}px Impact, "Arial Black", sans-serif`; }
let mctx = null;
function measure(inst, fw) {
  mctx = mctx || document.createElement('canvas').getContext('2d');
  mctx.font = fontFor(inst, fw);
  const lines = inst.pieces.filter(Boolean).map((p) => p.toUpperCase());
  const lh = Math.round(fw / 1920 * 130);
  let w = 0;
  for (const l of lines) w = Math.max(w, mctx.measureText(l).width);
  return { lines, lh, w, h: lines.length * lh };
}
export function computePlacement(inst, fw, fh, position, align) {
  const m = measure(inst, fw);
  let scale = 1;
  if (m.w > fw * 0.9) scale = fw * 0.9 / m.w;
  const w = m.w * scale, h = m.h * scale;
  let x = align === 'left' ? fw * 0.06 : align === 'right' ? fw * 0.94 - w : (fw - w) / 2;
  let y;
  if (position === 'top') y = fh * 0.14;
  else if (position === 'center') y = (fh - h) / 2;
  else y = (fh > fw ? fh * 0.78 : fh * 0.88) - h;
  return { matrix: [scale, 0, 0, scale, 0, 0], layerOffsets: {}, bbox: { x, y, w, h }, _m: m, _scale: scale, _align: align };
}
export function drawInstance(ctx, inst, tb, D, pl) {
  const { lines, lh } = pl._m, s = pl._scale, b = pl.bbox;
  const p = Math.min(1, tb / 0.35), e = 1 - Math.pow(1 - p, 3);
  const out = Math.min(1, Math.max(0, (D - tb) / 0.15));
  ctx.save();
  ctx.globalAlpha = e * out;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, sc = 0.7 + 0.3 * e;
  ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
  ctx.font = fontFor(inst, ctx.canvas.width); ctx.textBaseline = 'top';
  ctx.textAlign = pl._align === 'left' ? 'left' : pl._align === 'right' ? 'right' : 'center';
  const tx = pl._align === 'left' ? b.x : pl._align === 'right' ? b.x + b.w : b.x + b.w / 2;
  ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, ctx.canvas.width / 1920 * 10);
  lines.forEach((l, i) => {
    const y = b.y + i * lh * s;
    ctx.save(); ctx.translate(tx, y); ctx.scale(s, s);
    ctx.strokeStyle = '#000'; ctx.strokeText(l, 0, 0);
    ctx.fillStyle = COLORS[(inst.seed + i) % COLORS.length]; ctx.fillText(l, 0, 0);
    ctx.restore();
  });
  ctx.restore();
}
export function renderTemplateFrame(ctx, templateId, t, pieces = null) {
  const inst = createInstance(templateId, pieces || ['TESTO', 'DI PROVA'], {});
  const pl = computePlacement(inst, 1920, 1080, 'center', 'center');
  drawInstance(ctx, inst, t, 99, pl);
}
