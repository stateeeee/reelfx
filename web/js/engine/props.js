// Valutazione delle proprietà animabili P (SPEC §4): keyframe AE (easing temporale speed/influence,
// interpolazione spaziale lungo la Bézier ist/ost con easing sulla lunghezza d'arco, hold) + espressioni.
import { EXPRESSIONS, flowBezier } from './expressions.js';

const segCache = new WeakMap();

// Bézier cubica temporale nel piano (tempo, valore): restituisce il valore al tempo t.
// p0=(t1,v1) p1=(t1+io*T, v1+so*io*T) p2=(t2-ii*T, v2-si*ii*T) p3=(t2,v2)  (come AE/bodymovin)
export const EASE_OPTS = { clampHandles: true };

function easeValue(t, t1, t2, v1, v2, outEase, inEase, spatial = false) {
  const T = t2 - t1;
  if (T <= 0) return v2;
  let io = (outEase ? outEase[1] : 100 / 6) / 100;
  let ii = (inEase ? inEase[1] : 100 / 6) / 100;
  io = Math.min(Math.max(io, 0.0001), 1);
  ii = Math.min(Math.max(ii, 0.0001), 1);
  const so = outEase ? outEase[0] : (v2 - v1) / T;
  const si = inEase ? inEase[0] : (v2 - v1) / T;
  // AE accorcia una maniglia la cui escursione di valore (velocità·influenza·T) supera il salto tra i due key:
  // la maniglia viene scalata (tempo e valore) fino a toccare il valore dell'altro key. Verificato su TXT19
  // (posizione: speed 8991, infl. 14% -> curva GT coincidente con maniglia ridotta a 1/2.2). Solo per le
  // proprietà spaziali (progresso lungo l'arco): sulle non spaziali (TXT1/2/10 scala) l'overshoot resta.
  const D = v2 - v1;
  if (spatial && EASE_OPTS.clampHandles && Math.abs(D) > 1e-9) {
    const eo = so * io * T, ei = si * ii * T;
    if (eo / D > 1) io *= D / eo;
    if (ei / D > 1) ii *= D / ei;
  }
  const x1 = io, x2 = 1 - ii;               // tempi normalizzati delle maniglie
  const y1 = v1 + so * io * T, y2 = v2 - si * ii * T;
  const u = (t - t1) / T;
  // risolvi x(s) = u (x monotona se x1<=1, x2>=0; bisezione + Newton)
  let s = u;
  for (let it = 0; it < 8; it++) {
    const x = bez(s, 0, x1, x2, 1) - u;
    if (Math.abs(x) < 1e-7) break;
    const dx = dbez(s, 0, x1, x2, 1);
    if (Math.abs(dx) < 1e-6) break;
    const ns = s - x / dx;
    if (ns < 0 || ns > 1) break;
    s = ns;
  }
  if (Math.abs(bez(s, 0, x1, x2, 1) - u) > 1e-5) {
    let lo = 0, hi = 1;
    for (let it = 0; it < 40; it++) {
      s = (lo + hi) / 2;
      if (bez(s, 0, x1, x2, 1) < u) lo = s; else hi = s;
    }
  }
  return bez(s, v1, y1, y2, v2);
}

function bez(s, a, b, c, d) {
  const m = 1 - s;
  return m * m * m * a + 3 * m * m * s * b + 3 * m * s * s * c + s * s * s * d;
}
function dbez(s, a, b, c, d) {
  const m = 1 - s;
  return 3 * m * m * (b - a) + 6 * m * s * (c - b) + 3 * s * s * (d - c);
}

// tabella lunghezza d'arco di un segmento spaziale
function spatialTable(a, b) {
  let tb = segCache.get(a);
  if (tb && tb.b === b) return tb;
  const n = a.v.length;
  const p0 = a.v, p3 = b.v;
  const p1 = p0.map((x, i) => x + ((a.ost && a.ost[i]) || 0));
  const p2 = p3.map((x, i) => x + ((b.ist && b.ist[i]) || 0));
  const N = 96;
  const pts = [], len = [0];
  for (let k = 0; k <= N; k++) {
    const s = k / N;
    const p = [];
    for (let i = 0; i < n; i++) p.push(bez(s, p0[i], p1[i], p2[i], p3[i]));
    pts.push(p);
    if (k > 0) {
      let d = 0;
      for (let i = 0; i < n; i++) d += (p[i] - pts[k - 1][i]) ** 2;
      len.push(len[k - 1] + Math.sqrt(d));
    }
  }
  tb = { b, pts, len, L: len[N] };
  segCache.set(a, tb);
  return tb;
}

function pointAtLength(tb, d) {
  const { pts, len, L } = tb;
  if (d <= 0) return pts[0].slice();
  if (d >= L) return pts[pts.length - 1].slice();
  let lo = 0, hi = len.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (len[mid] < d) lo = mid; else hi = mid;
  }
  const u = (d - len[lo]) / (len[hi] - len[lo] || 1);
  return pts[lo].map((x, i) => x + (pts[hi][i] - x) * u);
}

// valore dei soli keyframe al tempo t
export function keyValue(P, t) {
  const ks = P.k;
  if (!ks || !ks.length) return P.v;
  if (ks.length === 1 || t <= ks[0].t) return ks[0].v;
  const last = ks[ks.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (i < ks.length - 2 && t >= ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1];
  if (a.oi === 'hold') return a.v;
  if (Array.isArray(a.v)) {
    const spatial = P.sp && a.v.length >= 2 &&
      ((a.ost && a.ost.some((x) => Math.abs(x) > 1e-9)) || (b.ist && b.ist.some((x) => Math.abs(x) > 1e-9)) || a.oe.length === 1);
    if (spatial) {
      const tb = spatialTable(a, b);
      if (tb.L < 1e-9) return a.v;
      const d = easeValue(t, a.t, b.t, 0, tb.L, a.oe[0], b.ie[0], true);
      return pointAtLength(tb, d);
    }
    return a.v.map((v1, j) => easeValue(t, a.t, b.t, v1, b.v[j], a.oe[j] || a.oe[0], b.ie[j] || b.ie[0]));
  }
  return easeValue(t, a.t, b.t, a.v, b.v, a.oe[0], b.ie[0]);
}

// ctx: { kt, et, inPoint, frameDuration, textIndex, textTotal, selectorValue }
export function evalP(P, ctx) {
  if (P == null) return undefined;
  const x = P.x;
  if (!x) return keyValue(P, ctx.kt);
  if (x.kind === 'flowBezier') return flowBezier(x.pts, ctx.kt, P.k, keyValue(P, ctx.kt));
  if (x.kind === 'timeMul') return ctx.et * x.k;
  if (x.kind === 'fn') {
    const f = EXPRESSIONS[x.id];
    if (!f) throw new Error('espressione sconosciuta: ' + x.id);
    return f({
      time: ctx.et, value: keyValue(P, ctx.kt), inPoint: ctx.inPoint || 0,
      textIndex: ctx.textIndex || 1, textTotal: ctx.textTotal || 1,
      selectorValue: ctx.selectorValue || [100, 100, 100],
      frameDuration: ctx.frameDuration || 1 / 30,
      numKeys: P.k ? P.k.length : 0,
      key: (i) => ({ time: P.k[i - 1].t, value: P.k[i - 1].v }),
    });
  }
  throw new Error('tipo espressione sconosciuto: ' + x.kind);
}

export function isAnimated(P) {
  return !!(P && (P.k || P.x));
}
