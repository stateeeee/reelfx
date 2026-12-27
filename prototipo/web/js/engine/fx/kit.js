// Cassetta degli attrezzi dei preset "fx": testo per lettera, curve, casuale deterministico, livelli, sfocature,
// motion blur e shader. Coordinate: pixel della comp 1920x1080 con l'origine al centro del fotogramma.
import { runShader, runPoints, glBlur } from './gl.js';

export const PI2 = Math.PI * 2;
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, u) => a + (b - a) * u;
export const prog = (t, a, b) => (b <= a ? (t >= b ? 1 : 0) : clamp((t - a) / (b - a)));
export const smooth = (u) => u * u * (3 - 2 * u);

// ---------------------------------------------------------------- curve
export function bez(x1, y1, x2, y2) {
  const b = (s, p, q) => 3 * (1 - s) * (1 - s) * s * p + 3 * (1 - s) * s * s * q + s * s * s;
  return (u) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let lo = 0, hi = 1, s = u;
    for (let i = 0; i < 22; i++) { s = (lo + hi) / 2; if (b(s, x1, x2) < u) lo = s; else hi = s; }
    return b(s, y1, y2);
  };
}
export const E = {
  lin: (u) => clamp(u),
  out: bez(0.16, 1, 0.3, 1),        // parte fortissimo, si ferma morbida
  outQ: (u) => 1 - (1 - clamp(u)) ** 3,
  in: bez(0.7, 0, 0.84, 0),
  inQ: (u) => clamp(u) ** 3,
  io: bez(0.76, 0, 0.24, 1),
  back: bez(0.3, 1.65, 0.5, 1),
  snap: bez(0.05, 0.9, 0.1, 1),
};
// molla smorzata: 0 -> 1 con rimbalzo (f = oscillazioni al secondo, z = smorzamento)
export const spring = (t, f = 2.2, z = 6) => (t <= 0 ? 0 : 1 - Math.exp(-z * t) * Math.cos(PI2 * f * t));
export const decay = (t, z = 6) => (t < 0 ? 0 : Math.exp(-z * t));

// ---------------------------------------------------------------- casuale deterministico
export function rnd(...v) {
  let h = 0x811c9dc5 ^ v.length;
  for (const x of v) { h = Math.imul(h ^ (Math.round(x) | 0), 0x01000193); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; }
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export const rr = (a, b, ...v) => a + (b - a) * rnd(...v);
export function noise(x, seed = 0) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return lerp(rnd(i, seed, 77), rnd(i + 1, seed, 77), u) * 2 - 1;
}
// ordine casuale 0..n-1 (posizione di ogni elemento)
export function order(n, seed) {
  const p = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd(i, seed, 5) * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  return p;
}

// ---------------------------------------------------------------- colori
export const css = (c, a = 1) => (typeof c === 'string' ? c : `rgba(${Math.round(clamp(c[0]) * 255)},${Math.round(clamp(c[1]) * 255)},${Math.round(clamp(c[2]) * 255)},${a})`);
export function hex(h) { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; }
export const mixc = (a, b, u) => a.map((x, i) => lerp(x, b[i], u));
export function hsv([r, g, b]) {
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, mx ? d / mx : 0, mx];
}
export function unhsv(h, s, v) {
  h = ((h % 360) + 360) % 360; const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}

// ---------------------------------------------------------------- misure del testo (a 200 px, scalate)
const REF = 200;
const FM = new Map();
let mc = null;
function fm(font) {
  let m = FM.get(font);
  if (m) return m;
  if (!mc) mc = new OffscreenCanvas(8, 8).getContext('2d');
  m = { adv: new Map(), kern: new Map(), box: new Map(), cap: 0, xh: 0 };
  FM.set(font, m);
  const h = gbox(font, 'H');
  m.cap = h[2] / REF; m.xh = gbox(font, 'x')[2] / REF;
  return m;
}
function setRef(font) { mc.font = `${REF}px "${font}"`; mc.fontKerning = 'normal'; mc.textRendering = 'geometricPrecision'; }
function adv(font, ch) {
  const m = fm(font);
  let a = m.adv.get(ch);
  if (a === undefined) {
    setRef(font);
    const t = mc.measureText(ch);
    a = t.width / REF;
    m.adv.set(ch, a);
    m.box.set(ch, [t.actualBoundingBoxLeft, t.actualBoundingBoxRight, t.actualBoundingBoxAscent, t.actualBoundingBoxDescent]);
  }
  return a;
}
function gbox(font, ch) { const m = FM.get(font); if (!m.box.has(ch)) adv(font, ch); return m.box.get(ch); }
function kern(font, a, b) {
  const m = fm(font), k = a + b;
  let v = m.kern.get(k);
  if (v === undefined) { setRef(font); v = mc.measureText(a + b).width / REF - adv(font, a) - adv(font, b); if (Math.abs(v) < 1e-4) v = 0; m.kern.set(k, v); }
  return v;
}
export const capH = (font) => fm(font).cap;
export const xH = (font) => fm(font).xh;
export const inkBox = (font, ch, size) => { adv(font, ch); return gbox(font, ch).map((v) => (v / REF) * size); };

// parole della frase con la posizione (si) della prima lettera nella frase
export function toWords(text) {
  const out = []; const re = /\S+/g; let m;
  while ((m = re.exec(text))) out.push({ s: m[0], si: m.index });
  return out;
}

// una riga di testo: lettere con x relativa all'inizio riga (origine = linea di base a sinistra)
// words = [{s, si}], stile = funzione(si) -> {font,color} dell'utente
export function line(words, font, size, { track = 0, caps = true, space = 1, style = null, lower = false, title = false } = {}) {
  const g = []; let x = 0, prev = null, pf = null;
  words.forEach((w, wi) => {
    if (wi > 0) { x += (adv(font, ' ') * space + track) * size; prev = null; }
    Array.from(w.s).forEach((c0, ci) => {
      const st = style ? style(w.si + ci) : null;
      const f = (st && st.font) || font;
      const sz = (f === font ? size : size * (capH(font) / capH(f))) * ((st && st.scale) || 1);       // stessa altezza delle maiuscole
      const c1 = c0 === '…' && f === 'Anton' ? '...' : c0;                      // Anton non ha il glifo "…"
      for (const ch of Array.from(caps || (title && ci === 0 && w.s.length > 1) ? c1.toUpperCase() : lower || title ? c1.toLowerCase() : c1)) {
        if (prev && pf === f) x += kern(f, prev, ch) * sz;
        const a = adv(f, ch) * sz;
        g.push({ ch, x, a, si: w.si + ci, w: wi, ci, font: f, size: sz, color: st && st.color ? st.color : null });
        x += a + track * size; prev = ch; pf = f;
      }
    });
  });
  const wd = g.length ? x - track * size : 0;
  // ingombro reale (inchiostro) ai lati: serve per giustificare righe diverse a filo
  let l = 0, r = wd;
  if (g.length) { const a = g[0], b = g[g.length - 1]; l = -inkBox(a.font, a.ch, a.size)[0]; r = b.x + inkBox(b.font, b.ch, b.size)[1]; }
  return { g, w: wd, il: l, ir: r, size, font, cap: capH(font) * size, words };
}

// divide le parole in n righe consecutive il più possibile uguali di larghezza
export function balance(words, n, font, opt) {
  const N = words.length; n = Math.min(n, N);
  if (n <= 1) return [words];
  const w = (i, j) => line(words.slice(i, j), font, 100, opt).w;
  let best = null;
  const rec = (i, left, acc) => {
    if (left === 1) { const all = [...acc, [i, N]]; const ws = all.map(([a, b]) => w(a, b)); const mx = Math.max(...ws), mn = Math.min(...ws);
      const c = mx + (mx - mn) * 0.35; if (!best || c < best.c) best = { c, all }; return; }
    for (let j = i + 1; j <= N - left + 1; j++) rec(j, left - 1, [...acc, [i, j]]);
  };
  rec(0, n, []);
  return best.all.map(([a, b]) => words.slice(a, b));
}
export function nRows(words, { one = 9, two = 20, three = 34, max = 4 } = {}) {
  const c = words.reduce((a, w) => a + w.s.length + 1, -1);
  return Math.min(max, words.length, c <= one ? 1 : c <= two ? 2 : c <= three ? 3 : 4);
}

// pila di righe centrata sull'origine. justify: ogni riga alla stessa larghezza (tra min e max)
export function stack(rows, font, { W = 1100, max = 330, min = 90, gap = 0.12, justify = true, H = 760, ...opt } = {}) {
  let ls = rows.map((r, i) => {
    const f = Array.isArray(font) ? font[i % font.length] : font;
    const l = line(r, f, 100, opt);
    return { r, f, k: 100 / Math.max(1, l.ir - l.il) };
  });
  let sizes = ls.map((l) => clamp(l.k * W, min, max));
  if (!justify) { const m = Math.min(...sizes); sizes = sizes.map(() => m); }
  const heights = () => ls.reduce((a, l, i) => a + capH(l.f) * sizes[i], 0) + gapPx() * (ls.length - 1);
  const gapPx = () => gap * (sizes.reduce((a, s) => a + s, 0) / sizes.length);
  const h0 = heights();
  if (h0 > H) sizes = sizes.map((s) => (s * H) / h0);
  const h = heights(); const gp = gapPx();
  let y = -h / 2; let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const out = ls.map((l, i) => {
    const L = line(l.r, l.f, sizes[i], opt);
    y += L.cap;
    const x = -(L.il + L.ir) / 2;
    let asc = L.cap, desc = 0;                                // ingombro vero in alto (accenti) e in basso (p, g, virgole)
    for (const g of L.g) { const b = inkBox(g.font, g.ch, g.size); asc = Math.max(asc, b[2]); desc = Math.max(desc, b[3]); }
    const o = { ...L, x, y, i, asc, desc };
    x0 = Math.min(x0, x + L.il); x1 = Math.max(x1, x + L.ir); y0 = Math.min(y0, y - asc); y1 = Math.max(y1, y + desc);
    y += gp;
    return o;
  });
  return { rows: out, w: x1 - x0, h, box: [x0, y0, x1, y1], cap: [x0, -h / 2, x1, h / 2] };
}

// ---------------------------------------------------------------- superfici
const POOL = [];
let used = 0;
const mk = (w, h) => { const c = new OffscreenCanvas(w, h); const x = c.getContext('2d'); return { c, x, w, h }; };
export function newCanvas(w, h) { return mk(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h))); }
function grab(w, h) {
  w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h));
  let i = -1;
  for (let j = used; j < POOL.length; j++) if (POOL[j].w === w && POOL[j].h === h) { i = j; break; }
  if (i < 0) {
    if (POOL.length > 40) POOL.splice(used, Math.max(0, POOL.length - used - 8));
    POOL.push(mk(w, h)); i = POOL.length - 1;
  }
  const s = POOL[i]; POOL[i] = POOL[used]; POOL[used] = s; used++;
  const x = s.x;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.filter = 'none';
  x.shadowColor = 'transparent'; x.shadowBlur = 0;
  x.clearRect(0, 0, w, h);
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  return s;
}

let lastFont = null, lastCtx = null;
function setFont(ctx, font, size) {
  const f = `${size}px "${font}"`;
  if (lastCtx !== ctx || lastFont !== f) {
    ctx.font = f; ctx.fontKerning = 'none'; ctx.textRendering = 'geometricPrecision';
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'; lastFont = f; lastCtx = ctx;
  }
}

export class Kit {
  begin(ctx, d, q, seed) { this.ctx = ctx; this.d = d; this.q = q; this.seed = seed; used = 0; lastCtx = null; ctx.__inv = ctx.getTransform().inverse(); }
  // colore della "parte colorata" del preset: quello scelto dall'utente oppure quello di serie
  A(def) { return this.gfx || hex(def); }
  // tavolozza di più colori: con un colore dell'utente la prima tinta diventa quella, le altre tengono la stessa distanza
  As(defs) {
    if (!this.gfx) return defs.map(hex);
    const h = hsv(this.gfx), h0 = hsv(hex(defs[0]))[0];
    return defs.map((d) => { const x = hsv(hex(d)); let dh = x[0] - h0; if (dh > 180) dh -= 360; if (dh < -180) dh += 360; return unhsv(h[0] + dh * 0.45, h[1], h[2]); });
  }
  // registra il riquadro di una lettera (per selezionarla sul canvas): x0..y1 nello spazio attuale di ctx
  note(ctx, si, x0, y0, x1, y1) {
    if (!this.rec) return;
    const m = (ctx.__inv || new DOMMatrix()).multiply(ctx.getTransform());
    this.rec.set(si, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]));
  }

  // disegna le lettere di una riga; f(g, i) -> stile o null (non disegnata)
  // stile: dx,dy spostamento · s|sx,sy scala · r gradi · k inclinazione · a opacità · fill · stroke,lw · blur · ch · py perno (0 = base, .5 = mezzo)
  text(ctx, L, x, y, f, base = {}) {
    lastCtx = null;
    for (let i = 0; i < L.g.length; i++) {
      const g = L.g[i];
      const st = f ? f(g, i) : base;
      if (!st) continue;
      const a = st.a ?? base.a ?? 1;
      if (a <= 0.003) continue;
      ctx.save();
      const cx = x + g.x + g.a / 2, py = (st.py ?? base.py ?? 0.5) * L.cap;
      ctx.translate(cx + (st.dx || 0), y - py + (st.dy || 0));
      if (st.r) ctx.rotate((st.r * Math.PI) / 180);
      const sx = (st.sx ?? 1) * (st.s ?? 1), sy = (st.sy ?? 1) * (st.s ?? 1);
      if (Math.abs(sx) < 1e-4 || Math.abs(sy) < 1e-4) { ctx.restore(); continue; }
      if (st.k) ctx.transform(1, 0, -st.k, 1, 0, 0);
      if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      ctx.globalAlpha *= clamp(a);
      if (st.blur > 0.2) ctx.filter = `blur(${(st.blur * this.d).toFixed(2)}px)`;
      setFont(ctx, st.font || g.font, g.size);
      if (this.rec && (st.fill !== undefined ? st.fill : base.fill) && a > 0.2 && !st.gh) this.note(ctx, g.si, -g.a / 2, py - (L.asc || L.cap), g.a / 2, py + (L.desc || 0));
      const ch = st.ch ?? g.ch;
      const ox = st.ch ? -adv(st.font || g.font, st.ch) * g.size / 2 : -g.a / 2;
      const stroke = st.stroke ?? base.stroke, lw = st.lw ?? base.lw ?? 0, fill = st.fill !== undefined ? st.fill : base.fill;
      const over = st.over ?? base.over;
      const doS = () => { if (stroke && lw > 0) { ctx.lineJoin = st.join || base.join || 'round'; ctx.miterLimit = 3; ctx.strokeStyle = css(stroke); ctx.lineWidth = lw; ctx.strokeText(ch, ox, py); } };
      if (!over) doS();
      if (fill) { ctx.fillStyle = typeof fill === 'object' && !Array.isArray(fill) ? fill : css(fill); ctx.fillText(ch, ox, py); }
      if (over) doS();
      ctx.restore();
      lastCtx = null;
    }
  }

  // livello fuori schermo in coordinate comp: box = [x0,y0,x1,y1], den = densità (px per px comp)
  layer(box, fn, den = this.d) {
    const [x0, y0, x1, y1] = box;
    let d = den; const mxd = 4096 / Math.max(1, x1 - x0, y1 - y0); if (d > mxd) d = mxd;
    const s = grab((x1 - x0) * d, (y1 - y0) * d);
    s.x.setTransform(d, 0, 0, d, -x0 * d, -y0 * d); s.x.__inv = s.x.getTransform().inverse();
    const L = { c: s.c, x: s.x, x0, y0, w: s.w / d, h: s.h / d, d, box };
    if (fn) { lastCtx = null; const D = this.d; this.d = d; fn(s.x); this.d = D; }
    return L;
  }
  put(ctx, L, { dx = 0, dy = 0, a = 1, op = null, s = 1, r = 0, sx = null, sy = null, ox = 0, oy = 0, blur = 0 } = {}) {
    if (!L || a <= 0.002) return;
    ctx.save();
    if (op) ctx.globalCompositeOperation = op;
    ctx.globalAlpha *= clamp(a);
    if (blur > 0.2) ctx.filter = `blur(${(blur * this.d).toFixed(2)}px)`;
    if (dx || dy || s !== 1 || r || sx != null || sy != null) {
      ctx.translate(ox + dx, oy + dy); if (r) ctx.rotate((r * Math.PI) / 180); ctx.scale(sx ?? s, sy ?? s); ctx.translate(-ox, -oy);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(L.c, 0, 0, L.sw || L.c.width, L.sh || L.c.height, L.x0, L.y0, L.w, L.h);
    ctx.restore();
  }
  // copia sfocata (a bassa risoluzione: veloce anche con raggi grandi). r = sigma in px comp
  blur(L, r, { tint = null, pad = 2.6 } = {}) {
    const sg = r * this.d; const k = Math.min(1, 5 / Math.max(0.01, sg)); const d = this.d * k;
    const p = r * pad;
    return this.layer([L.x0 - p, L.y0 - p, L.x0 + L.w + p, L.y0 + L.h + p], (x) => {
      if (sg > 0.15) x.filter = `blur(${(r * d).toFixed(2)}px)`;
      x.drawImage(L.c, 0, 0, L.sw || L.c.width, L.sh || L.c.height, L.x0, L.y0, L.w, L.h);
      x.filter = 'none';
      if (tint) { x.globalCompositeOperation = 'source-in'; x.fillStyle = css(tint); x.fillRect(L.x0 - p, L.y0 - p, L.w + 2 * p, L.h + 2 * p); x.globalCompositeOperation = 'source-over'; }
    }, d);
  }
  // bagliore: più aloni sommati (sotto al testo)
  glow(ctx, L, color, r, a = 1, { op = 'lighter', layers = 2 } = {}) {
    if (a <= 0.004) return;
    for (let i = 0; i < layers; i++) { const B = this.blur(L, r * (i ? 2.6 : 1), { tint: color }); this.put(ctx, B, { a: a * (i ? 0.75 : 1), op }); }
  }
  tint(L, color) {
    return this.layer([L.x0, L.y0, L.x0 + L.w, L.y0 + L.h], (x) => {
      x.drawImage(L.c, 0, 0, L.sw || L.c.width, L.sh || L.c.height, L.x0, L.y0, L.w, L.h);
      x.globalCompositeOperation = 'source-in'; x.fillStyle = color instanceof CanvasGradient ? color : css(color);
      x.fillRect(L.x0, L.y0, L.w, L.h);
    }, L.d);
  }
  // sfocatura di movimento: media di K disegni di fn(ctx, t) tra t e t+shutter dentro il riquadro box
  mb(ctx, box, t, K, shutter, fn) {
    if (this.q === 'preview') K = Math.min(K, 4);
    if (K <= 1) { fn(ctx, t); return; }
    const A = this.layer(box);
    A.x.save(); A.x.setTransform(1, 0, 0, 1, 0, 0); A.x.globalCompositeOperation = 'lighter';
    for (let i = 0; i < K; i++) {
      const u0 = used;
      const S = this.layer(box, (x) => fn(x, t + shutter * (i / K)));
      A.x.globalAlpha = 1 / K; A.x.drawImage(S.c, 0, 0);
      used = u0;
    }
    A.x.restore();
    this.put(ctx, A);
  }
  // shader a tutto livello: tex = {uA: livello, ...} con lo stesso box
  gl(name, box, tex, u = {}, den = this.d) {
    let d = den; if (this.q === 'preview') d = Math.min(d, 1.25);
    const w = Math.max(1, Math.ceil((box[2] - box[0]) * d)), h = Math.max(1, Math.ceil((box[3] - box[1]) * d));
    const c = runShader(name, w, h, tex, { uBox: [box[0], box[1], box[2] - box[0], box[3] - box[1]], uDen: d, ...u });
    const s = grab(w, h);
    s.x.drawImage(c, 0, c.height - h, w, h, 0, 0, w, h);
    return { c: s.c, x: s.x, x0: box[0], y0: box[1], w: w / d, h: h / d, d, box };
  }
}
Kit.prototype.pts = function (name, box, n, tex, u = {}, den = this.d) {
  let d = den; if (this.q === 'preview') { d = Math.min(d, 1.25); n = Math.round(n * 0.6); }
  const w = Math.max(1, Math.ceil((box[2] - box[0]) * d)), h = Math.max(1, Math.ceil((box[3] - box[1]) * d));
  const c = runPoints(name, w, h, n, tex, { uBox: [box[0], box[1], box[2] - box[0], box[3] - box[1]], uDen: d, ...u });
  const s = grab(w, h); s.x.drawImage(c, 0, c.height - h, w, h, 0, 0, w, h);
  return { c: s.c, x: s.x, x0: box[0], y0: box[1], w: w / d, h: h / d, d, box };
};
Kit.prototype.soft = function (L, r) { return glBlur(L, r, this.d); };
export const grow = (b, x, y = x) => [b[0] - x, b[1] - y, b[2] + x, b[3] + y];
