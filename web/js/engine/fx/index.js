// Preset "fx": animazioni scritte in codice (Canvas 2D + shader) con la stessa interfaccia dei template TXTFX.
import { Kit, toWords } from './kit.js';
import { glFrame } from './gl.js';
import { PRESETS } from './presets.js';

export const FX = new Map(PRESETS.map((p) => [p.id, p]));
const K = new Kit();

/** style(si, colorata) -> {font, color, scale} | null per la lettera si della frase; gfx = colore della parte colorata. */
export function createFx(id, text, { seed = 1, style = null, gfx = null } = {}) {
  const p = FX.get(id);
  if (!p) throw new Error('preset sconosciuto: ' + id);
  return { p, text: String(text), seed, look: style, style: null, gfx, sc: null };
}
export function fxScene(inst) {
  if (!inst.sc) {
    const { p, look } = inst, words = toWords(inst.text);
    const make = (style) => { inst.style = style; K.seed = inst.seed; K.d = 1; K.q = 'final'; K.gfx = inst.gfx; return p.make(K, words, inst); };
    if (!look) inst.sc = make(null);
    else {
      let hot = () => !!p.mat;                                // materiali (fuoco, oro…): tutta la scritta è la parte colorata
      if (p.hl === 'word') { const w = words[words.length - 1]; hot = (si) => !!w && si >= w.si; }
      if (p.hl === 'row') {                                   // ultima riga: si divide prima senza stile per sapere qual è
        const sc = make(null), r = sc.rows[sc.rows.length - 1], from = sc.rows.length > 1 || id1(p) ? r.g[0].si : Infinity;
        hot = (si) => si >= from;
      }
      inst.sc = make((si) => look(si, hot(si)));
    }
  }
  return inst.sc;
}
// Grandezza: a parità di frase le lettere occupano la stessa area di quelle dei 22 template (mediana misurata,
// la controlla tools/e2e/ui.test.cjs), così passando da un preset all'altro la scritta non cresce né cala e "Scala" vale uguale per tutti.
const wanted = (n, words) => Math.min(425, (words > 1 ? 143 : 114) * Math.sqrt(n));   // radice dell'area (larghezza × maiuscola), n = lettere
const area = (rows) => rows.reduce((s, r) => s + r.g.reduce((q, g) => q + g.a, 0) * r.cap, 0);
const FIT = new Map();
/** Fattore di grandezza del preset per questa frase. Misurato senza lo stile dell'utente: ingrandire una lettera non rimpicciolisce le altre. */
export function fxFit(inst) {
  const key = inst.p.id + '|' + inst.text;
  let k = FIT.get(key);
  if (k === undefined) {
    const words = toWords(inst.text), sc = fxScene(inst.look ? createFx(inst.p.id, inst.text, { seed: inst.seed }) : inst), len = (w) => Array.from(w.s).length;
    const want = sc.L ? words.reduce((s, w) => s + wanted(len(w), 1) ** 2, 0) : wanted(words.reduce((s, w) => s + len(w), 0), words.length) ** 2;   // sc.L = una parola alla volta
    const have = area(sc.L || sc.rows);
    k = have > 0 ? Math.sqrt(want / have) / (inst.p.big || 1) : 1;   // big = quanto il preset ingrandisce le lettere quando le disegna
    if (FIT.size > 500) FIT.clear();
    FIT.set(key, k);
  }
  return k;
}
const id1 = (p) => p.id === 'slot';                           // nello slot l'oro c'è anche con una riga sola
// tempo: come i template (intro accelerata nei blocchi corti, poi ferma a introEnd)
export function fxTimes(p, tb, D) {
  const ie = p.intro;
  if (!(D > 0)) return { t: ie, et: tb };
  const k = D >= p.dur ? 1 : Math.min(1, (0.55 * D) / ie);
  return { t: Math.min(ie, tb / k), et: tb };
}
/** Secondo del blocco in cui l'entrata è finita. */
export const fxRest = (p, D) => (D >= p.dur ? p.intro : Math.min(p.intro, 0.55 * D));
// ctx: già con la trasformazione comp -> pixel (origine comp in alto a sinistra)
export function drawFx(ctx, inst, tb, D, quality = 'final') {
  const sc = fxScene(inst), { t, et } = fxTimes(inst.p, tb, D);
  const m = ctx.getTransform();
  const d = Math.hypot(m.a, m.b);
  ctx.save();
  ctx.translate(960, 540);
  glFrame();
  K.gfx = inst.gfx;
  K.begin(ctx, d, quality, inst.seed);
  // parte della comp che si vede davvero nel fotogramma (in verticale è più alta di 1080): per gli effetti a tutto schermo
  // (margine in pixel interi: il livello cade esatto sulla griglia dei pixel e resta nitido)
  const v = ctx.getTransform().inverse(), M = Math.ceil(40 * d), W = ctx.canvas.width + M, H = ctx.canvas.height + M;
  K.view = [v.e - v.a * M, v.f - v.d * M, v.e + v.a * W, v.f + v.d * H];
  K.tb = tb; K.D = D; K.u = D > 0 ? Math.min(1, tb / D) : 1;
  inst.p.draw(K, ctx, sc, t, et);
  ctx.restore();
}
let probe = null;
/** Lettere visibili al secondo tb del blocco: [{si, pts}] in pixel comp con l'origine in alto a sinistra. */
export function fxLetters(inst, tb, D) {
  const s = 0.2;
  if (!probe) probe = new OffscreenCanvas(1920 * s, 1080 * s).getContext('2d');
  probe.setTransform(1, 0, 0, 1, 0, 0); probe.clearRect(0, 0, 1920 * s, 1080 * s); probe.setTransform(s, 0, 0, s, 0, 0);
  K.rec = new Map();
  try { drawFx(probe, inst, tb, D, 'preview'); return [...K.rec].map(([si, pts]) => ({ si, pts: pts.map(([x, y]) => [x + 960, y + 540]) })); } finally { K.rec = null; }
}
