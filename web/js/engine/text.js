// Layout del testo per carattere + animatori di testo AE (range / expression selector) + rasterizzazione.
// Coordinate in SPAZIO LAYER AE del layer di testo: origine (0,0) = punto di ancoraggio del testo =
// baseline della prima riga, x = punto di giustificazione (centro della riga per "center").
import { evalP } from './props.js';
import { mul, T, S, R, apply } from './matrix.js';

let mctx = null;
function measureCtx() {
  if (!mctx) {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8) : document.createElement('canvas');
    mctx = c.getContext('2d');
  }
  return mctx;
}

// AE con "Tutto maiuscolo" attiva la feature OpenType 'cpsp' (spaziatura maiuscole) del font, come da specifica
// OpenType: verificato su TXT21 (Inter, baselineLocs del dump = larghezza con cpsp). Il motore carica per ogni
// font una seconda FontFace "<PostScript>__cpsp" con featureSettings '"cpsp" 1' (vedi index.js).
export const CPSP = { enabled: true };
export function fontFamily(td) {
  return CPSP.enabled && td.allCaps ? td.font + '__cpsp' : td.font;
}
export function fontString(td, size) {
  return `${size}px "${fontFamily(td)}"`;
}

const metricCache = new Map(); // font|size -> {adv: Map, kern: Map, box: Map}
function metrics(td) {
  const key = fontFamily(td) + '|' + td.size;
  let m = metricCache.get(key);
  if (!m) {
    m = { adv: new Map(), kern: new Map(), box: new Map() };
    metricCache.set(key, m);
  }
  return m;
}
function setFont(ctx, td) {
  ctx.font = fontString(td, td.size);
  if ('fontKerning' in ctx) ctx.fontKerning = 'normal';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  if ('textRendering' in ctx) ctx.textRendering = 'geometricPrecision';
}
function advance(td, ch) {
  const m = metrics(td);
  let a = m.adv.get(ch);
  if (a === undefined) {
    const c = measureCtx();
    setFont(c, td);
    const tm = c.measureText(ch);
    a = tm.width;
    m.adv.set(ch, a);
    m.box.set(ch, [tm.actualBoundingBoxLeft, tm.actualBoundingBoxRight, tm.actualBoundingBoxAscent, tm.actualBoundingBoxDescent]);
  }
  return a;
}
function glyphBox(td, ch) {
  advance(td, ch);
  return metrics(td).box.get(ch);
}
// kerning metrico della coppia (a,b) = W(ab) - W(a) - W(b)
function kern(td, a, b) {
  if (!a || a === ' ' || b === ' ') {
    if (!a) return 0;
  }
  const m = metrics(td);
  const key = a + b;
  let k = m.kern.get(key);
  if (k === undefined) {
    const c = measureCtx();
    setFont(c, td);
    k = c.measureText(a + b).width - advance(td, a) - advance(td, b);
    if (Math.abs(k) < 1e-3) k = 0;
    m.kern.set(key, k);
  }
  return k;
}

// stile per carattere (charRuns del dump): run con start <= i (indice nella stringa sorgente)
export function runAt(td, i) {
  if (!td.runs) return null;
  let r = td.runs[0];
  for (const x of td.runs) if (x.start <= i) r = x;
  return r;
}

// Un elemento per carattere visibile: per emoji composte, bandiere e segni combinanti servono i grafemi,
// per tutto il resto resta Array.from (identico a prima).
const COMPLEX = /[\p{M}\u200d\u{1f1e6}-\u{1f1ff}\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/u;
let segmenter = null;
export function splitChars(s, complex = COMPLEX.test(s)) {
  if (!complex) return Array.from(s);
  segmenter ||= new Intl.Segmenter();
  return Array.from(segmenter.segment(s), (x) => x.segment);
}

export function displayText(td, str) {
  const s = str == null ? td.text : str;
  if (!td.runs) return td.allCaps ? s.toUpperCase() : s;
  return splitChars(s).map((ch, i) => ((runAt(td, i).allCaps) ? ch.toUpperCase() : ch)).join('');
}

// Stile scelto dall'utente per singole lettere ("Font e colori"): sty[i] = {font, color, scale} | null, i = lettera
// della stringa del layer. Un font diverso tiene la stessa altezza delle maiuscole di quello del template.
const capRatio = (td) => glyphBox({ font: td.font, size: 200, allCaps: false }, 'H')[2] / 200;
const ONLY_CAPS = /^Akira/;   // font con le sole maiuscole: cambiando font la scritta resta maiuscola
const tdCache = new WeakMap();
export function tdAt(td, st) {
  if (!st || (!st.font && !(st.scale > 0 && st.scale !== 1))) return td;
  let m = tdCache.get(td); if (!m) tdCache.set(td, (m = new Map()));
  const key = (st.font || '') + '|' + (st.scale || 1);
  let r = m.get(key);
  if (!r) {
    const k = (st.font ? capRatio(td) / (capRatio({ font: st.font }) || 1) : 1) * (st.scale || 1);
    r = { ...td, font: st.font || td.font, size: td.size * k, allCaps: st.font ? false : td.allCaps };
    m.set(key, r);
  }
  return r;
}

// Layout statico: posizioni dei caratteri (senza animatori)
// chars: [{ch, x, y, adv, line, word, isSpace}], lines: [{i0, i1, width, xStart}]
export function layoutText(td, s, complex, sty = null) {
  const chars = [];
  const lines = [];
  const hs = td.hScale || 1;
  const track = ((td.tracking || 0) / 1000) * td.size;
  const leading = td.autoLeading ? td.size * 1.2 : td.leading;
  const rawLines = s.split(/\r\n|\r|\n/);
  let word = -1;
  let lineIdx = 0;
  for (const ln of rawLines) {
    const i0 = chars.length;
    let x = 0;
    let prev = null, ptd = td;
    let inWord = false;
    for (let ch of splitChars(ln, complex)) {
      const tc = sty ? tdAt(td, sty[chars.length + lineIdx]) : td;
      if (tc.font !== td.font && ONLY_CAPS.test(td.font)) ch = ch.toUpperCase();
      const isSpace = /\s/.test(ch);
      if (!isSpace && !inWord) word++;
      inWord = !isSpace;
      const k = prev != null && ptd === tc ? kern(tc, prev, ch) * hs : 0;
      x += k;
      const adv = advance(tc, ch) * hs;
      chars.push({ ch, x, y: lineIdx * leading, adv, line: lineIdx, word: isSpace ? -1 : word, isSpace, td: tc });
      x += adv + track;
      prev = ch; ptd = tc;
    }
    // larghezza riga SENZA il tracking dopo l'ultimo carattere (verificato su TXT1 "LYRICS", tracking -63)
    const width = chars.length > i0 ? x - track : 0;
    let xStart = 0;
    if (td.just === 'center') xStart = -width / 2;
    else if (td.just === 'right') xStart = -width;
    for (let i = i0; i < chars.length; i++) chars[i].x += xStart;
    lines.push({ i0, i1: chars.length, width, xStart });
    lineIdx++;
  }
  return { chars, lines, text: s, nWords: word + 1, nLines: rawLines.length };
}

// ---------------------------------------------------------------- selettori
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const permCache = new Map();
function permutation(n, seed) {
  const key = n + ':' + seed;
  let p = permCache.get(key);
  if (!p) {
    p = Array.from({ length: n }, (_, i) => i);
    const rnd = mulberry32(seed * 2654435761 + n * 97 + 12345);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [p[i], p[j]] = [p[j], p[i]];
    }
    if (permCache.size > 5000) permCache.clear();
    permCache.set(key, p);
  }
  return p;
}

// indice del carattere nelle unità "basedOn" (null = non selezionabile, es. spazio per charsExcludingSpaces)
function unitIndexing(layout, basedOn) {
  const n = layout.chars.length;
  const idx = new Array(n);
  let total = 0;
  if (basedOn === 'chars') {
    for (let i = 0; i < n; i++) idx[i] = i;
    total = n;
  } else if (basedOn === 'charsExcludingSpaces') {
    let k = 0;
    for (let i = 0; i < n; i++) idx[i] = layout.chars[i].isSpace ? null : k++;
    total = k;
  } else if (basedOn === 'words') {
    for (let i = 0; i < n; i++) idx[i] = layout.chars[i].word >= 0 ? layout.chars[i].word : null;
    total = layout.nWords;
  } else {
    for (let i = 0; i < n; i++) idx[i] = layout.chars[i].line;
    total = layout.nLines;
  }
  return { idx, total };
}

// curva di ease dei range selector (Ease High / Ease Low) come lottie TextSelectorProperty
function bezierEasing(x1, y1, x2, y2) {
  if (x1 === 0 && y1 === 0 && x2 === 1 && y2 === 1) return (u) => u;
  const bx = (s) => 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s;
  const by = (s) => 3 * (1 - s) * (1 - s) * s * y1 + 3 * (1 - s) * s * s * y2 + s * s * s;
  return (u) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let lo = 0, hi = 1, s = u;
    for (let i = 0; i < 30; i++) {
      s = (lo + hi) / 2;
      if (bx(s) < u) lo = s; else hi = s;
    }
    return by(s);
  };
}

function shapeValue(shape, ind, s, e, smooth) {
  let m = 0;
  if (shape === 'square') {
    m = Math.max(0, Math.min(ind + 1, e) - Math.max(ind, s));
    m = Math.min(1, m);
    if (smooth !== 100) {
      let sm = smooth * 0.01;
      if (sm === 0) sm = 1e-8;
      const th = 0.5 - sm * 0.5;
      m = m < th ? 0 : Math.min(1, (m - th) / sm);
    }
    return m;
  }
  if (e === s) {
    if (shape === 'rampUp') return ind >= e ? 1 : 0;
    if (shape === 'rampDown') return ind >= e ? 0 : 1;
    return 0;
  }
  const u = Math.max(0, Math.min(1, (ind + 0.5 - s) / (e - s)));
  switch (shape) {
    case 'rampUp': return u;
    case 'rampDown': return 1 - u;
    case 'triangle': return u < 0.5 ? u * 2 : 1 - 2 * (u - 0.5);
    case 'round': {
      const tot = e - s;
      const p = Math.min(Math.max(0, ind + 0.5 - s), tot);
      const x = -tot / 2 + p, a = tot / 2;
      return Math.sqrt(Math.max(0, 1 - (x * x) / (a * a)));
    }
    case 'smooth': {
      const p = Math.min(Math.max(0, ind + 0.5 - s), e - s);
      return (1 + Math.cos(Math.PI + (Math.PI * 2 * p) / (e - s))) / 2;
    }
  }
  return m;
}

function combine(mode, acc, v, first) {
  if (first) {
    if (mode === 'subtract') return acc.map((_, i) => 1 - v[i]);
    return v.slice();
  }
  switch (mode) {
    case 'add': return acc.map((a, i) => a + v[i]);
    case 'subtract': return acc.map((a, i) => a - v[i]);
    case 'intersect': return acc.map((a, i) => a * v[i]);
    case 'min': return acc.map((a, i) => Math.min(a, v[i]));
    case 'max': return acc.map((a, i) => Math.max(a, v[i]));
    case 'difference': return acc.map((a, i) => Math.abs(a - v[i]));
  }
  return acc;
}

// valori di selezione per carattere di un animatore: array di [mx,my,mz] (null = carattere non toccato)
function animatorMults(anim, layout, pctx) {
  const n = layout.chars.length;
  let acc = null;
  let first = true;
  for (const sel of anim.selectors) {
    if (sel.enabled === false) continue;
    const { idx, total } = unitIndexing(layout, sel.basedOn);
    const vals = new Array(n);
    if (sel.type === 'range') {
      const units = sel.units;
      const div = units === 'index' ? 1 : 100 / Math.max(total, 1e-9);
      const o = evalP(sel.offset, pctx) / div;
      let s = evalP(sel.start, pctx) / div + o;
      let e = evalP(sel.end, pctx) / div + o;
      if (s > e) [s, e] = [e, s];
      const amount = evalP(sel.amount, pctx) / 100;
      const sm = evalP(sel.smoothness, pctx);
      const eh = evalP(sel.easeHigh, pctx), el = evalP(sel.easeLow, pctx);
      let x1 = 0, y1 = 0, x2 = 1, y2 = 1;
      if (el > 0) x1 = el / 100; else y1 = -el / 100;
      if (eh > 0) x2 = 1 - eh / 100; else y2 = 1 + eh / 100;
      const ease = bezierEasing(x1, y1, x2, y2);
      let perm = null;
      if (sel.randomize && total > 1) {
        const seed = Math.round(evalP(sel.seed, pctx));
        perm = permutation(total, seed);
      }
      for (let i = 0; i < n; i++) {
        if (idx[i] == null) { vals[i] = [0, 0, 0]; continue; }
        const ind = perm ? perm[idx[i]] : idx[i];
        const m = ease(shapeValue(sel.shape, ind, s, e, sm)) * amount;
        vals[i] = [m, m, m];
      }
    } else {
      for (let i = 0; i < n; i++) {
        if (idx[i] == null) { vals[i] = [0, 0, 0]; continue; }
        const prev = acc ? acc[i].map((v) => v * 100) : [100, 100, 100];
        const r = evalP(sel.amount, { ...pctx, textIndex: idx[i] + 1, textTotal: total, selectorValue: prev });
        const a = Array.isArray(r) ? r : [r, r, r];
        vals[i] = [a[0] / 100, (a[1] ?? a[0]) / 100, (a[2] ?? a[0]) / 100];
      }
    }
    if (first) acc = vals.map((v) => combine(sel.mode, null, v, true));
    else acc = acc.map((a, i) => combine(sel.mode, a, vals[i], false));
    first = false;
  }
  if (!acc) return null;
  return acc.map((v) => v.map((x) => Math.max(-1, Math.min(1, x))));
}

// ---------------------------------------------------------------- character offset
function offsetChar(ch, off, range) {
  if (!off) return ch;
  const c = ch.codePointAt(0);
  if (ch.length > String.fromCodePoint(c).length) return ch; // grafema composto: non si sfasa
  if (range === 'fullUnicode') return String.fromCodePoint(Math.max(32, c + off));
  const wrap = (base, n) => String.fromCharCode(base + ((((c - base + off) % n) + n) % n));
  if (c >= 65 && c <= 90) return wrap(65, 26);
  if (c >= 97 && c <= 122) return wrap(97, 26);
  if (c >= 48 && c <= 57) return wrap(48, 10);
  return ch;
}

// ---------------------------------------------------------------- stato del testo a un istante
// Ritorna { glyphs: [{ch, M, opacity, fill, stroke, sw, blur}], layout }
export function computeTextFrame(layer, str, pctx, layoutCache) {
  const td = layer.text;
  const s0 = displayText(td, str);
  let layout = layoutCache.get(s0);
  if (!layout) {
    layout = layoutText(td, s0, undefined, pctx.sty);
    layoutCache.set(s0, layout);
  }
  const anims = layer.animators.filter((a) => a.enabled !== false && a.selectors.length);
  const mults = anims.map((a) => animatorMults(a, layout, pctx));
  const n = layout.chars.length;

  // character offset (cambia i caratteri -> eventuale nuovo layout)
  let chars = layout.chars.map((c) => c.ch);
  let changed = false;
  anims.forEach((a, j) => {
    const P = a.props.charOffset;
    if (!P || !mults[j]) return;
    const v = evalP(P, pctx);
    for (let i = 0; i < n; i++) {
      const off = Math.round(v * mults[j][i][0]);
      if (off) {
        const nc = offsetChar(chars[i], off, a.props.charRange);
        if (nc !== chars[i]) { chars[i] = nc; changed = true; }
      }
    }
  });
  let L = layout;
  if (changed) {
    const s1 = chars.join('');
    L = layoutCache.get(s1);
    if (!L) {
      L = layoutText(td, s1, COMPLEX.test(s0), pctx.sty); // stessa divisione del testo di partenza
      if (layoutCache.size > 400) layoutCache.clear();
      layoutCache.set(s1, L);
    }
    if (L.chars.length !== n) L = layout;
  }

  // valori statici degli animatori per questo frame
  const av = anims.map((a) => {
    const p = a.props;
    const o = {};
    for (const k of ['anchor', 'position', 'scale', 'rotation', 'opacity', 'tracking', 'blur', 'fillColor',
      'strokeColor', 'strokeWidth', 'fillOpacity', 'strokeOpacity', 'skew', 'skewAxis', 'lineAnchor']) {
      if (p[k]) o[k] = evalP(p[k], pctx);
    }
    o.trackingType = p.trackingType || 'beforeAndAfter';
    return o;
  });

  // tracking animato (Quantità tracking dell'animatore in PIXEL del layer, non in millesimi di em come quello del
  // documento: verificato con baselineLocs del dump su TXT5/9/20 (-12 a 134 e 222 px -> -12 px per spazio) e TXT8 (+7)).
  // Lo spazio tra i caratteri k-1 e k riceve "dopo"(k-1) + "prima"(k); il "prima" del primo carattere e il "dopo"
  // dell'ultimo non contano. La riga viene poi ritraslata di -totale * Ancoraggio riga%.
  const dx = new Float64Array(n);
  const size = td.size;
  if (av.some((o) => o.tracking)) {
    for (const ln of L.lines) {
      let acc = 0;
      let anchorPct = 50;
      let prevAfter = 0;
      for (let i = ln.i0; i < ln.i1; i++) {
        let before = 0, after = 0;
        av.forEach((o, j) => {
          if (!o.tracking || !mults[j]) return;
          const t = o.tracking * mults[j][i][0] * TRACK_ANIM_SCALE(size);
          if (o.trackingType === 'before') before += t;
          else if (o.trackingType === 'after') after += t;
          else { before += t / 2; after += t / 2; }
          if (o.lineAnchor != null) anchorPct = o.lineAnchor;
        });
        if (i > ln.i0) acc += prevAfter + before;
        dx[i] = acc;
        prevAfter = after;
      }
      const shift = -acc * (anchorPct / 100);
      for (let i = ln.i0; i < ln.i1; i++) dx[i] += shift;
    }
  }

  // ancoraggi di raggruppamento
  const grouping = layer.moreOptions.anchorGrouping;
  const ga = evalP(layer.moreOptions.groupAlign, pctx) || [0, 0];
  const groupBox = groupBoxes(L, grouping, dx);

  const baseFill = td.fill, baseStroke = td.stroke;
  const glyphs = [];
  for (let i = 0; i < n; i++) {
    const c = L.chars[i];
    if (c.isSpace) continue;
    const gb = groupBox[i];
    const gx = gb.cx + (ga[0] / 100) * (gb.w / 2);
    const gy = c.y + (ga[1] / 100) * GROUP_ALIGN_Y * size;
    let A = [1, 0, 0, 1, 0, 0];
    let op = 100;
    const run = td.runs ? runAt(td, i + L.chars[i].line) : null; // +line: i caratteri a capo contano nell'indice AE
    let fill = run ? (run.fill ? run.fill.slice() : null) : baseFill ? baseFill.slice() : null;
    let stroke = baseStroke ? baseStroke.slice() : null;
    const own = pctx.sty && pctx.sty[i + L.chars[i].line];
    if (own && own.color) { if (fill) fill = own.color.slice(); if (stroke) stroke = own.color.slice(); }
    let sw = td.strokeWidth;
    let blur = 0;
    // ordine lottie/AE: anchor -> scale -> skew -> rotation -> position
    let ax = 0, ay = 0, sx = 1, sy = 1, rot = 0, px = 0, py = 0;
    av.forEach((o, j) => {
      const m = mults[j] ? mults[j][i] : null;
      if (!m) return;
      if (o.anchor) { ax += o.anchor[0] * m[0]; ay += o.anchor[1] * m[1]; }
      if (o.scale) { sx *= 1 + (o.scale[0] / 100 - 1) * m[0]; sy *= 1 + (o.scale[1] / 100 - 1) * m[1]; }
      if (o.rotation) rot += o.rotation * m[0];
      if (o.position) { px += o.position[0] * m[0]; py += o.position[1] * m[1]; }
      if (o.opacity != null) op += (o.opacity - op) * m[0];
      if (o.blur) blur += (Array.isArray(o.blur) ? o.blur[0] : o.blur) * m[0];
      if (o.fillColor && fill) fill = fill.map((v, k) => v + (o.fillColor[k] - v) * m[0]);
      if (o.strokeColor && stroke) stroke = stroke.map((v, k) => v + (o.strokeColor[k] - v) * m[0]);
      if (o.strokeWidth != null) sw += o.strokeWidth * m[0];
    });
    if (ax || ay) A = mul(T(-ax, -ay), A);
    if (sx !== 1 || sy !== 1) A = mul(S(sx, sy), A);
    if (rot) A = mul(R(rot), A);
    if (px || py) A = mul(T(px, py), A);
    // glifo locale -> layer
    let G = T(c.x + dx[i], c.y);
    const hs = td.hScale || 1, vs = td.vScale || 1;
    if (hs !== 1 || vs !== 1) G = mul(G, S(hs, vs));
    if (td.fauxItalic) G = mul(G, [1, 0, -0.2126, 1, 0, 0]);
    const M = mul(T(gx, gy), mul(A, mul(T(-gx, -gy), G)));
    glyphs.push({ ch: L.chars[i].ch, td: L.chars[i].td, i: i + L.chars[i].line, adv: L.chars[i].adv, own: !!(own && own.color), M, opacity: Math.max(0, Math.min(100, op)) / 100, fill, stroke, sw: Math.max(0, sw), blur: Math.max(0, blur) });
  }
  return { glyphs, layout: L };
}

// unità del tracking degli animatori: px (TRACK_PX) oppure millesimi di em (vecchio comportamento, per confronto)
export const TRACKING = { px: true };
function TRACK_ANIM_SCALE(size) { return TRACKING.px ? 1 : size / 1000; }

// frazione della dimensione del font usata per "Allineamento raggruppamento" verticale (100% = GROUP_ALIGN_Y*size)
export let GROUP_ALIGN_Y = 0.9; // calibrato su TXT18 (Impact, raggruppamento parola, allineamento [0,-42%])
export function setGroupAlignY(v) { GROUP_ALIGN_Y = v; }

function groupBoxes(L, grouping, dx) {
  const n = L.chars.length;
  const out = new Array(n);
  const box = (i0, i1) => {
    let a = Infinity, b = -Infinity;
    for (let i = i0; i < i1; i++) {
      const c = L.chars[i];
      if (c.isSpace && grouping !== 'character') continue;
      a = Math.min(a, c.x + dx[i]);
      b = Math.max(b, c.x + dx[i] + c.adv);
    }
    if (!isFinite(a)) { a = L.chars[i0].x; b = a + L.chars[i0].adv; }
    return { cx: (a + b) / 2, w: b - a };
  };
  if (grouping === 'character') {
    for (let i = 0; i < n; i++) out[i] = { cx: L.chars[i].x + dx[i] + L.chars[i].adv / 2, w: L.chars[i].adv };
  } else if (grouping === 'word') {
    let i = 0;
    while (i < n) {
      const w = L.chars[i].word;
      let j = i + 1;
      while (j < n && L.chars[j].word === w && L.chars[j].line === L.chars[i].line) j++;
      const b = box(i, j);
      for (let k = i; k < j; k++) out[k] = b;
      i = j;
    }
  } else if (grouping === 'line') {
    for (const ln of L.lines) {
      if (ln.i1 <= ln.i0) continue;
      const b = box(ln.i0, ln.i1);
      for (let k = ln.i0; k < ln.i1; k++) out[k] = b;
    }
  } else {
    const b = n ? box(0, n) : { cx: 0, w: 0 };
    for (let k = 0; k < n; k++) out[k] = b;
  }
  return out;
}

// ---------------------------------------------------------------- rasterizzazione
function css(rgb, a = 1) {
  return `rgba(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)},${a})`;
}

// bounding box (spazio layer) dei glifi
export function glyphBounds(td, glyphs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of glyphs) {
    if (g.opacity <= 0) continue;
    const b = glyphBox(g.td || td, g.ch);
    const pad = (g.stroke ? g.sw * 2 : 0) + g.blur * 3 + 2;
    const pts = [[-b[0] - pad, -b[2] - pad], [b[1] + pad, -b[2] - pad], [b[1] + pad, b[3] + pad], [-b[0] - pad, b[3] + pad]];
    for (const [x, y] of pts) {
      const [X, Y] = apply(g.M, x, y);
      if (X < x0) x0 = X; if (X > x1) x1 = X;
      if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
    }
  }
  if (!isFinite(x0)) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export const RASTER = { precise: true, skew: 6e-4 };
// Disegna i glifi su un nuovo OffscreenCanvas a densità d. Ritorna { canvas, ox, oy, density } o null.
export function rasterizeText(layer, frame, density, maxDim = 6000) {
  const td = layer.text;
  const bb = glyphBounds(td, frame.glyphs);
  if (!bb) return null;
  let d = density;
  if (bb.w * d > maxDim) d = maxDim / bb.w;
  if (bb.h * d > maxDim) d = Math.min(d, maxDim / bb.h);
  const W = Math.max(1, Math.ceil(bb.w * d) + 2);
  const H = Math.max(1, Math.ceil(bb.h * d) + 2);
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const ox = -bb.x * d + 1, oy = -bb.y * d + 1;
  ctx.font = fontString(td, td.size);
  if ('fontKerning' in ctx) ctx.fontKerning = 'none';
  // Chrome/macOS: i glifi < 256 px device sono maschere CoreText "smussate" (dilatate ~0.5 px: aste più grosse,
  // cap height +0.6 px) e con la linea di base arrotondata al pixel intero. AE copre il contorno esatto.
  //   textRendering 'geometricPrecision' -> niente dilatazione; una inclinazione impercettibile (6e-4) fa
  //   uscire Skia dal caso "allineato agli assi" -> posizionamento sub-pixel anche in verticale.
  //   (misurato: 'H' Inter-Bold 134 px, y=300.25/300.5 -> cima 202.89/203.03, attesa 202.80/203.05;
  //    prima 201.96/202.96 con aste 0.5 px più larghe per lato). TXT22: testo 0.9-1.5 px più alto del GT.
  const precise = RASTER.precise && 'textRendering' in ctx;
  if (precise) ctx.textRendering = 'geometricPrecision';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.lineJoin = td.lineJoin || 'miter';
  ctx.miterLimit = 4;
  const order = layer.moreOptions.fillStroke;
  const drawFill = (g) => {
    if (!g.fill) return;
    ctx.fillStyle = css(g.fill);
    ctx.fillText(g.ch, 0, 0);
  };
  const drawStroke = (g) => {
    if (!g.stroke || g.sw <= 0) return;
    ctx.strokeStyle = css(g.stroke);
    ctx.lineWidth = g.sw;
    ctx.strokeText(g.ch, 0, 0);
  };
  let curTd = td;
  const setup = (g) => {
    const M = g.M;
    if (g.td && g.td !== curTd) { curTd = g.td; ctx.font = fontString(curTd, curTd.size); }
    let b = M[1] * d;
    if (precise && Math.abs(b) < RASTER.skew * Math.abs(M[0] * d) && Math.abs(M[2]) < 1e-9) b = RASTER.skew * M[0] * d;
    ctx.setTransform(M[0] * d, b, M[2] * d, M[3] * d, M[4] * d + ox, M[5] * d + oy);
    ctx.globalAlpha = g.opacity;
    ctx.filter = g.blur > 0.05 ? `blur(${(g.blur * BLUR_SIGMA * d).toFixed(2)}px)` : 'none';
  };
  const visible = frame.glyphs.filter((g) => g.opacity > 0.001);
  if (order === 'allFillsOverStrokes' || order === 'allStrokesOverFills') {
    const passes = order === 'allFillsOverStrokes' ? [drawStroke, drawFill] : [drawFill, drawStroke];
    for (const p of passes) for (const g of visible) { setup(g); p(g); }
  } else {
    for (const g of visible) {
      setup(g);
      if (td.strokeOverFill) { drawFill(g); drawStroke(g); } else { drawStroke(g); drawFill(g); }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.filter = 'none';
  return { canvas, ox, oy, density: d };
}

// sigma (px) della sfocatura per carattere per unità di "Sfocatura" dell'animatore
export let BLUR_SIGMA = 0.5;
export function setBlurSigma(v) { BLUR_SIGMA = v; }

/** Riquadri delle lettere (spazio layer): [{i, pts:[4 punti]}], tutte alte uguali. */
export function letterQuads(td, glyphs) {
  let asc = 0, desc = 0;
  const vis = glyphs.filter((g) => g.opacity > 0.05);
  for (const g of vis) { const b = glyphBox(g.td || td, g.ch); asc = Math.max(asc, b[2]); desc = Math.max(desc, b[3]); }
  return vis.map((g) => ({ i: g.i, pts: [[0, -asc], [g.adv, -asc], [g.adv, desc], [0, desc]].map(([x, y]) => apply(g.M, x, y)) }));
}
