// ReelFX — effetti After Effects per i layer di testo (SPEC §11).
//
//   applyEffects(effects, src, ev, info) -> { canvas, ox, oy, density }
//
// CONVENZIONE DI SPAZIO (verificata sui frame GT di tools/gt, vedi CAL più sotto):
//   per i layer di testo (rasterizzati in continuo) After Effects applica gli effetti DOPO la trasformazione
//   del layer, cioè nello SPAZIO COMP (pixel della comp 1920x1080):
//     - distanze/raggi/sfocature sono pixel comp e NON scalano con la Scala del layer
//       (TXT13: layer al 228%, ombra distanza 9 -> offset misurato 8.2..9 px comp, non 20);
//     - i parametri punto (Center di CC Light Sweep, Inizio/Fine spettro di Scala sfumatura,
//       Punto di ancoraggio/Posizione di Trasformazione) sono coordinate COMP assolute
//       (TXT21: Center [695.67,376] -> banda misurata a x=695.5 @ y=376, layer al 207%;
//        TXT16 "Here": gradiente misurato G = -0.00020x - 0.00291y + 2.90 == previsto in coordinate comp);
//     - le direzioni (ombra 135°, sweep -30°) sono nello spazio comp (non ruotano col layer).
//   Il canvas ricevuto è invece nello spazio layer (ox, oy, density). Per convertire serve la matrice
//   layer -> comp del layer al tempo corrente: info.layerToComp = [a,b,c,d,e,f] (formato Canvas,
//   x' = a x + c y + e, y' = b x + d y + f; SENZA placement e SENZA layerOffsets di allineamento).
//   Senza info.layerToComp si assume (fallback approssimato) layer = comp traslato al centro comp, scala 1.
//
// NB sui GT: i PNG di tools/gt sono salvati PREMOLTIPLICATI (bordo AA bianco = (a,a,a,a)).

// ----------------------------------------------------------------------------------------------
// Costanti di calibrazione (misurate sui GT con tools in scratchpad: fit erf/gauss su profili)
export const CAL = {
  // Gaussian Blur: sigma(px comp) = 0.285 * Sfocatura (lineare, nessun effetto della scala del layer).
  //   TXT8 "TXTFX" (18.2 -> 6 lineare): b=6 -> 1.75, 8.83 -> 2.50, 11.95 -> 3.45, 13.5 -> 3.95; TXT3 "PUT" b=9 -> 2.51
  //   (sigma misurate con fit erf sui bordi orizzontali, al netto dell'antialiasing ~0.35 px)
  BLUR_SIGMA_PER_UNIT: 0.285,
  // Drop Shadow: sigma = 0.365 * Morbidezza^0.853 (sub-lineare). Misure: 5->1.41 (TXT15), 6->1.72 (TXT22),
  //   7->1.94 (TXT13), 41->8.62 (TXT18), 44->9.24 (TXT17). Offset = Distanza esatta; opacità = valore/255 esatta.
  SHADOW_SIGMA_A: 0.365,
  SHADOW_SIGMA_P: 0.853,
  // Glow: sigma = 0.40 * Raggio (TXT11 r46 -> 18.2, TXT6 r208 -> 83.3). Alpha alone = blur(alpha) (guadagno ~1,
  //   indipendente dall'intensità); colore (non premoltiplicato) dell'alone = min(1, Intensità * colore sorgente
  //   soglia-to per canale): TXT11 I=0.5 -> R 0.50, TXT9 I=0.27 -> B 0.27..0.33, TXT4 I=0.78 -> 0.77, TXT6 I=2.24 -> 1.
  //   Soglia per canale "dura" (canali <= soglia -> 0): TXT9 G=0.49<0.6 -> alone senza G; TXT8 R=.72 -> R/B=.74.
  GLOW_SIGMA_PER_RADIUS: 0.40,
  GLOW_ALPHA_GAIN: 1.0,
  GLOW_PAD_SIGMAS: 2.6,          // margine aggiunto attorno al layer (in sigma)
  GLOW_WORK_SIGMA: 6,            // il blur del glow viene calcolato a bassa risoluzione con sigma <= questo (px)
  // CC Light Sweep: banda attorno alla retta per Center perpendicolare alla normale n = (cos Dir, sin Dir)
  //   (y in basso; Dir=-30 -> banda inclinata di 30° con la cima verso sinistra). Profilo u = 1-|d|/Wh,
  //   semi-larghezza Wh = 2*Width (linear, smooth=smoothstep(u)); sharp = u^2 con Wh = 1.9*Width.
  //   TXT21 smooth: centro 695.5 (param 695.67), normale -30.0°, Wh 99.7, ampiezza 0.24 (=25% * 0.98 luce G).
  //   TXT21 sharp: Wh 94.5 con esponente 2. Light Reception "Add": colore += luce * SweepIntensity/100 * u.
  SWEEP_HALF_WIDTH: { 1: 2.0, 2: 2.0, 3: 1.9 },
  SWEEP_SHARP_EXP: 2,
  //   Bordi (tipo smusso): luce aggiunta sui bordi rivolti verso la sorgente (direzione Dir-90°, cioè lungo la banda
  //   verso l'alto) = EdgeIntensity * GAIN * u; TXT21 (EI 50): eccesso ~0.5 sui bordi rivolti alla luce, ~0.2 sui
  //   laterali, ~0 sui retro; spessore piatto ~1.5-2 * EdgeThickness px. TXT18 (EI 213): sui bordi opposti la luce
  //   della banda sparisce quasi del tutto (eccesso normalizzato -0.26) -> BACK = frazione di banda tolta per unità EI.
  SWEEP_EDGE_GAIN: 1.25,
  SWEEP_EDGE_BACK: 0.25,
  SWEEP_EDGE_SHIFT: 1.5,
  SWEEP_EDGE_OMNI: 0.15,
  SWEEP_EDGE_SOFT: 0.25,
  // Scatterize: spostamento casuale per pixel uniforme in [-Scatter, +Scatter] px comp (stima visiva).
  SCATTER_UNIT: 1.0,
};

// ----------------------------------------------------------------------------------------------
// matrici affini [a,b,c,d,e,f] (come Canvas)
const mul = (A, B) => [
  A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
  A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
  A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
];
const apply = (M, x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
function invert(M) {
  const det = M[0] * M[3] - M[1] * M[2];
  if (!isFinite(det) || Math.abs(det) < 1e-12) return null;
  const a = M[3] / det, b = -M[1] / det, c = -M[2] / det, d = M[0] / det;
  return [a, b, c, d, -(a * M[4] + c * M[5]), -(b * M[4] + d * M[5])];
}
const DEG = Math.PI / 180;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : Array.isArray(v) && typeof v[0] === 'number' ? v[0] : d);

// ----------------------------------------------------------------------------------------------
// canvas
function mk(w, h, read = false) {
  w = Math.max(1, Math.ceil(w));
  h = Math.max(1, Math.ceil(h));
  let c;
  if (typeof OffscreenCanvas !== 'undefined') c = new OffscreenCanvas(w, h);
  else { c = document.createElement('canvas'); c.width = w; c.height = h; }
  const ctx = c.getContext('2d', read ? { willReadFrequently: true } : undefined);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { c, ctx };
}
// canvas temporanei riusati tra le chiamate (mai restituiti al chiamante). LRU limitato in pixel totali.
const POOL = new Map();
const POOL_MAX_PIXELS = 24e6;
let poolPixels = 0;
function scratch(key, w, h, read = false) {
  w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h));
  const k = `${key}|${w}x${h}|${read ? 1 : 0}`;
  let e = POOL.get(k);
  if (e) {
    POOL.delete(k); POOL.set(k, e); // più recente
    const ctx = e.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.clearRect(0, 0, w, h);
    return e;
  }
  e = mk(w, h, read);
  POOL.set(k, e);
  poolPixels += w * h;
  for (const [kk, v] of POOL) {
    if (poolPixels <= POOL_MAX_PIXELS || POOL.size <= 4) break;
    POOL.delete(kk);
    poolPixels -= v.c.width * v.c.height;
  }
  return e;
}
// nuovo canvas più grande di (l,t,r,b) pixel con l'immagine originale disegnata (opzionale)
function grown(img, l, t, r, b, draw = true) {
  l = Math.max(0, Math.ceil(l)); t = Math.max(0, Math.ceil(t));
  r = Math.max(0, Math.ceil(r)); b = Math.max(0, Math.ceil(b));
  const { c, ctx } = mk(img.canvas.width + l + r, img.canvas.height + t + b);
  if (draw) ctx.drawImage(img.canvas, l, t);
  return { img: { canvas: c, ox: img.ox + l, oy: img.oy + t, density: img.density }, ctx, l, t };
}
function copyOf(img) {
  const { c, ctx } = mk(img.canvas.width, img.canvas.height);
  ctx.drawImage(img.canvas, 0, 0);
  return { img: { canvas: c, ox: img.ox, oy: img.oy, density: img.density }, ctx };
}
const css = (col, a = 1) => {
  const r = Math.round(clamp01(col?.[0] ?? 0) * 255), g = Math.round(clamp01(col?.[1] ?? 0) * 255),
    b = Math.round(clamp01(col?.[2] ?? 0) * 255);
  return `rgba(${r},${g},${b},${clamp01(a)})`;
};

// ----------------------------------------------------------------------------------------------
// spazio: canvas (pixel) <-> comp (pixel AE)
function makeSpace(img, info) {
  const d = img.density || 1;
  let L = info && (info.layerToComp || info.matrix);
  if (!L || L.length < 6) {
    const cw = (info && info.compW) || 1920, ch = (info && info.compH) || 1080;
    L = [1, 0, 0, 1, cw / 2, ch / 2];
  }
  const C = mul(L, [1 / d, 0, 0, 1 / d, -img.ox / d, -img.oy / d]); // canvas -> comp
  const Ci = invert(C);                                              // comp -> canvas
  if (!Ci) return null;
  const k = Math.sqrt(Math.abs(Ci[0] * Ci[3] - Ci[1] * Ci[2]));      // px canvas per px comp (media geometrica)
  return {
    C, Ci, k,
    pt: (x, y) => apply(Ci, x, y),
    vec: (x, y) => [Ci[0] * x + Ci[2] * y, Ci[1] * x + Ci[3] * y],
    len: (l) => l * k,
    // lunghezza comp l lungo gli assi del canvas (layer con scala non uniforme: TXT22 123x100, 100x50)
    axes: (l) => [l * Math.hypot(Ci[0], Ci[2]), l * Math.hypot(Ci[1], Ci[3])],
    // funzione affine f(comp) = n·(P - P0) espressa sul canvas: f = g·p + t0
    affine(nx, ny, px0, py0) {
      const g = [nx * C[0] + ny * C[1], nx * C[2] + ny * C[3]];
      const t0 = nx * (C[4] - px0) + ny * (C[5] - py0);
      return { g, t0 };
    },
  };
}
// gradiente lineare canvas per una funzione affine f = g·p + t0, tra f=f0 e f=f1
function affineGradient(ctx, aff, f0, f1) {
  const { g, t0 } = aff;
  const gg = g[0] * g[0] + g[1] * g[1];
  if (gg < 1e-18) return null;
  const P = (f) => [((f - t0) * g[0]) / gg, ((f - t0) * g[1]) / gg];
  const a = P(f0), b = P(f1);
  return ctx.createLinearGradient(a[0], a[1], b[0], b[1]);
}

// ----------------------------------------------------------------------------------------------
// casuale deterministico
function hash32(...v) {
  let h = 0x811c9dc5 ^ v.length;
  for (const x of v) {
    h = Math.imul(h ^ (x | 0), 0x01000193);
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  }
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ----------------------------------------------------------------------------------------------
// valori di default (indice 1-based dei parametri) usati se il compilatore non passa un parametro
const DEFAULTS = {
  dropShadow: { 1: [0, 0, 0, 1], 2: 127.5, 3: 135, 4: 5, 5: 0, 6: 0 },
  gaussianBlur: { 1: 0, 2: 1, 3: 0 },
  transform: { 1: [960, 540], 2: [960, 540], 3: 100, 4: 100, 5: 0, 6: 0, 7: 0, 8: 100, 9: 1, 10: 0, 11: 1, 12: 1 },
  glow: { 1: 2, 2: 153, 3: 10, 4: 1, 5: 2, 6: 3, 7: 1, 8: 3, 9: 1, 10: 0, 11: 0.5, 12: [1, 1, 1, 1], 13: [0, 0, 0, 1], 14: 1 },
  gradientRamp: { 1: [960, 0], 2: [0, 0, 0, 1], 3: [960, 1080], 4: [1, 1, 1, 1], 5: 1, 6: 0, 7: 0 },
  strobe: { 1: [1, 1, 1, 1], 2: 0, 3: 0.05, 4: 0.1, 5: 0, 6: 1, 7: 1, 8: 0 },
  lightSweep: { 1: [960, 540], 2: -30, 3: 3, 4: 50, 5: 25, 6: 50, 7: 4, 8: [1, 0.98039, 0.94118, 1], 9: 1 },
  scatterize: { 1: 0, 2: 0, 3: 0, 4: 1 },
};
const TYPE_BY_MN = {
  'ADBE Drop Shadow': 'dropShadow', 'ADBE Gaussian Blur 2': 'gaussianBlur', 'ADBE Geometry2': 'transform',
  'ADBE Glo2': 'glow', 'ADBE Ramp': 'gradientRamp', 'ADBE Strobe': 'strobe', 'CC Light Sweep': 'lightSweep',
  'CC Scatterize': 'scatterize',
};

function paramGetter(fx, type, ev) {
  const mn = fx.mn || Object.keys(TYPE_BY_MN).find((k) => TYPE_BY_MN[k] === type);
  const params = fx.params || {};
  const defs = DEFAULTS[type] || {};
  return (i) => {
    const P = params[`${mn}-${String(i).padStart(4, '0')}`];
    let v;
    if (P !== undefined && P !== null) {
      try { v = ev ? ev(P) : (P.v !== undefined ? P.v : P); } catch (e) { v = undefined; }
    }
    return v === undefined || v === null ? defs[i] : v;
  };
}

// ==============================================================================================
// EFFETTI. Ogni funzione: (img, g, S, info) -> img   (img = {canvas, ox, oy, density})

// ---- Ombra esterna (ADBE Drop Shadow) ---------------------------------------------------------
export function shadowSigma(soft) {
  return soft > 0 ? CAL.SHADOW_SIGMA_A * Math.pow(soft, CAL.SHADOW_SIGMA_P) : 0;
}
// Sfocatura gaussiana con sigma diverse sugli assi del canvas (sx, sy px canvas), disegnata in dst a (x, y).
// Il filtro Canvas è isotropo: si stira il sorgente lungo l'asse con sigma minore, si sfoca, si ristringe.
// tint: se dato, il risultato è la sagoma colorata (per l'ombra) con opacità alpha.
function anisoBlurDraw(dst, src, x, y, sx, sy, tint = null, alpha = 1) {
  const kx = sx < sy ? Math.min(4, sy / sx) : 1, ky = sy < sx ? Math.min(4, sx / sy) : 1;
  const sg = Math.max(sx * kx, sy * ky); // dopo lo stiramento le due sigma coincidono (salvo il limite 4x)
  const px = Math.ceil(3 * sg + 1);
  const w = src.width * kx + 2 * px, h = src.height * ky + 2 * px;
  const T = scratch('aniso', w, h);
  T.ctx.filter = sg > 0.05 ? `blur(${sg}px)` : 'none';
  T.ctx.drawImage(src, px, px, src.width * kx, src.height * ky);
  T.ctx.filter = 'none';
  if (tint) {
    T.ctx.globalCompositeOperation = 'source-in';
    T.ctx.fillStyle = tint;
    T.ctx.fillRect(0, 0, T.c.width, T.c.height);
    T.ctx.globalCompositeOperation = 'source-over';
  }
  const ga = dst.globalAlpha;
  dst.globalAlpha = ga * alpha;
  dst.drawImage(T.c, 0, 0, T.c.width, T.c.height, x - px / kx, y - px / ky, T.c.width / kx, T.c.height / ky);
  dst.globalAlpha = ga;
}
const ANISO_TOL = 0.03;
const isAniso = (a) => Math.abs(a[0] / Math.max(1e-9, a[1]) - 1) > ANISO_TOL;

function dropShadow(img, g, S) {
  const col = g(1);
  const op = clamp01(num(g(2)) / 255);
  const dir = num(g(3)) * DEG;
  const dist = num(g(4));
  const soft = Math.max(0, num(g(5)));
  const only = num(g(6)) >= 0.5;
  if (op <= 0 && !only) return img;
  const [vx, vy] = S.vec(dist * Math.sin(dir), -dist * Math.cos(dir));
  const sig = S.len(shadowSigma(soft));
  const ax = S.axes(shadowSigma(soft));
  if (isAniso(ax)) {
    const pd = 3 * Math.max(ax[0], ax[1]) + 2;
    const o = grown(img, pd - vx, pd - vy, pd + vx, pd + vy, false);
    anisoBlurDraw(o.ctx, img.canvas, o.l + vx, o.t + vy, ax[0], ax[1], css(col, 1), op);
    if (!only) o.ctx.drawImage(img.canvas, o.l, o.t);
    return o.img;
  }
  const pad = 3 * sig + 2;
  const o = grown(img, pad - vx, pad - vy, pad + vx, pad + vy, false);
  const ctx = o.ctx;
  ctx.shadowColor = css(col, op);
  ctx.shadowBlur = sig * 2; // Canvas: sigma = shadowBlur / 2
  ctx.shadowOffsetY = vy;
  if (!only) {
    ctx.shadowOffsetX = vx;
    ctx.drawImage(img.canvas, o.l, o.t);
  } else {
    const far = o.img.canvas.width + img.canvas.width + 64;
    ctx.shadowOffsetX = vx + far;
    ctx.drawImage(img.canvas, o.l - far, o.t);
  }
  return o.img;
}

// ---- Controllo sfocatura (ADBE Gaussian Blur 2) -----------------------------------------------
function gaussianBlur(img, g, S) {
  const sigC = Math.max(0, num(g(1))) * CAL.BLUR_SIGMA_PER_UNIT;
  const dims = num(g(2), 1) | 0; // 1 = orizzontale e verticale, 2 = orizzontale, 3 = verticale
  const sig = S.len(sigC);
  if (sig < 0.08) return img;
  // "Ripeti pixel del bordo": il layer qui non ha bordi (canvas allargato), quindi è ignorato.
  if (dims === 2 || dims === 3) return blur1D(img, sig, dims === 2);
  const ax = S.axes(sigC);
  if (isAniso(ax)) {
    const pd = Math.ceil(3 * Math.max(ax[0], ax[1]) + 1);
    const o = grown(img, pd, pd, pd, pd, false);
    anisoBlurDraw(o.ctx, img.canvas, pd, pd, ax[0], ax[1]);
    return o.img;
  }
  const pad = Math.ceil(3 * sig + 1);
  const o = grown(img, pad, pad, pad, pad, false);
  o.ctx.filter = `blur(${sig}px)`;
  o.ctx.drawImage(img.canvas, pad, pad);
  o.ctx.filter = 'none';
  return o.img;
}
// sfocatura monodirezionale: 3 passate di box blur su ImageData premoltiplicata (raro: nessun template la usa)
function blur1D(img, sig, horiz) {
  const pad = Math.ceil(3 * sig + 1);
  const o = horiz ? grown(img, pad, 0, pad, 0) : grown(img, 0, pad, 0, pad);
  const w = o.img.canvas.width, h = o.img.canvas.height;
  const id = o.ctx.getImageData(0, 0, w, h);
  const d = id.data;
  const n = w * h;
  const f = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const a = d[i * 4 + 3] / 255;
    f[i * 4] = d[i * 4] * a; f[i * 4 + 1] = d[i * 4 + 1] * a; f[i * 4 + 2] = d[i * 4 + 2] * a; f[i * 4 + 3] = d[i * 4 + 3];
  }
  const r = Math.max(1, Math.round(Math.sqrt((12 * sig * sig) / 3 + 1) / 2 - 0.5)); // raggio box per 3 passate
  const len = horiz ? w : h, lines = horiz ? h : w;
  const tmp = new Float32Array(len * 4);
  for (let pass = 0; pass < 3; pass++) {
    for (let L = 0; L < lines; L++) {
      const idx = (i) => (horiz ? (L * w + i) : (i * w + L)) * 4;
      for (let i = 0; i < len; i++) { const k = idx(i); tmp[i * 4] = f[k]; tmp[i * 4 + 1] = f[k + 1]; tmp[i * 4 + 2] = f[k + 2]; tmp[i * 4 + 3] = f[k + 3]; }
      const acc = [0, 0, 0, 0];
      const get = (i, c) => (i < 0 || i >= len ? 0 : tmp[i * 4 + c]);
      for (let c = 0; c < 4; c++) { let s = 0; for (let j = -r; j <= r; j++) s += get(j, c); acc[c] = s; }
      const norm = 1 / (2 * r + 1);
      for (let i = 0; i < len; i++) {
        const k = idx(i);
        for (let c = 0; c < 4; c++) { f[k + c] = acc[c] * norm; acc[c] += get(i + r + 1, c) - get(i - r, c); }
      }
    }
  }
  for (let i = 0; i < n; i++) {
    const a = f[i * 4 + 3];
    const inv = a > 0.01 ? 255 / a : 0;
    d[i * 4] = f[i * 4] * inv; d[i * 4 + 1] = f[i * 4 + 1] * inv; d[i * 4 + 2] = f[i * 4 + 2] * inv; d[i * 4 + 3] = a;
  }
  o.ctx.putImageData(id, 0, 0);
  return o.img;
}

// ---- Trasformazione (ADBE Geometry2) ---------------------------------------------------------
function transformFx(img, g, S, info) {
  const an = g(1), po = g(2);
  const uniform = num(g(11), 1) >= 0.5;
  const sh = num(g(3), 100) / 100;
  const sw = uniform ? sh : num(g(4), 100) / 100;
  const skew = num(g(5)), skewAxis = num(g(6)), rot = num(g(7));
  const op = clamp01(num(g(8), 100) / 100);
  if (Math.abs(sw) < 1e-6 || Math.abs(sh) < 1e-6 || op <= 0) {
    const { c } = mk(1, 1);
    return { canvas: c, ox: img.ox, oy: img.oy, density: img.density };
  }
  // T(p) = Pos + R(rot) * Skew * S * (p - Anchor)   (in coordinate comp)
  let M = [1, 0, 0, 1, -num(an?.[0], 960), -num(an?.[1], 540)];
  M = mul([sw, 0, 0, sh, 0, 0], M);
  if (Math.abs(skew) > 1e-6) {
    const ax = skewAxis * DEG, c = Math.cos(ax), s = Math.sin(ax);
    const Rm = [c, s, -s, c, 0, 0], Rp = [c, -s, s, c, 0, 0];
    const t = Math.tan(Math.max(-85, Math.min(85, skew)) * DEG);
    M = mul(Rm, mul([1, 0, -t, 1, 0, 0], mul(Rp, M)));
  }
  const r = rot * DEG;
  M = mul([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), num(po?.[0], 960), num(po?.[1], 540)], M);
  const Tc = mul(S.Ci, mul(M, S.C)); // canvas -> canvas
  const w = img.canvas.width, h = img.canvas.height;
  const pts = [apply(Tc, 0, 0), apply(Tc, w, 0), apply(Tc, 0, h), apply(Tc, w, h)];
  let x0 = Math.min(...pts.map((p) => p[0])), x1 = Math.max(...pts.map((p) => p[0]));
  let y0 = Math.min(...pts.map((p) => p[1])), y1 = Math.max(...pts.map((p) => p[1]));
  // limita alla comp allargata (evita canvas enormi con scale molto grandi)
  const cw = (info && info.compW) || 1920, ch = (info && info.compH) || 1080;
  const lim = [S.pt(-cw, -ch), S.pt(2 * cw, -ch), S.pt(-cw, 2 * ch), S.pt(2 * cw, 2 * ch)];
  x0 = Math.max(x0, Math.min(...lim.map((p) => p[0]))); x1 = Math.min(x1, Math.max(...lim.map((p) => p[0])));
  y0 = Math.max(y0, Math.min(...lim.map((p) => p[1]))); y1 = Math.min(y1, Math.max(...lim.map((p) => p[1])));
  x0 = Math.floor(x0); y0 = Math.floor(y0);
  if (!(x1 > x0 && y1 > y0)) {
    const { c } = mk(1, 1);
    return { canvas: c, ox: img.ox, oy: img.oy, density: img.density };
  }
  const { c, ctx } = mk(x1 - x0, y1 - y0);
  const F = mul([1, 0, 0, 1, -x0, -y0], Tc);
  ctx.setTransform(F[0], F[1], F[2], F[3], F[4], F[5]);
  ctx.globalAlpha = op;
  ctx.drawImage(img.canvas, 0, 0);
  return { canvas: c, ox: img.ox - x0, oy: img.oy - y0, density: img.density };
}

// ---- Bagliore (ADBE Glo2) -------------------------------------------------------------------
// modello del Glow (interruttori per la calibrazione sui GT)
export const GLOW_MODEL = { swapComposite: true, binary: true };
const GLOW_OPS = { 2: 'source-over', 3: 'lighter', 4: 'multiply', 5: 'screen', 6: 'overlay', 7: 'soft-light',
  8: 'hard-light', 9: 'lighter', 10: 'color-dodge', 11: 'color-dodge', 12: 'color-burn', 13: 'color-burn',
  14: 'lighten', 15: 'darken', 16: 'difference', 17: 'exclusion', 18: 'hue', 19: 'saturation', 20: 'color', 21: 'luminosity' };
function glow(img, g, S, info) {
  const basedOn = num(g(1), 2) | 0;          // 1 = canale alfa, 2 = canali colore
  const thr = clamp01(num(g(2), 153) / 255);
  const radius = Math.max(0, num(g(3)));
  const inten = Math.max(0, num(g(4), 1));
  const compOrig = num(g(5), 2) | 0;         // 1 = sopra, 2 = dietro, 3 = nessuno
  const opn = num(g(6), 3) | 0;              // 1 = nessuna, 3 = aggiungi, ...
  const colors = num(g(7), 1) | 0;           // 1 = originali, 2 = A e B, 3 = A e B mediante B
  const colA = g(12), colB = g(13);
  const dims = num(g(14), 1) | 0;            // 1 = O+V, 2 = orizzontale, 3 = verticale
  const sig = S.len(radius * CAL.GLOW_SIGMA_PER_RADIUS);
  if (sig < 0.25 || (inten <= 0 && compOrig !== 3) || opn === 1) return img;
  const w = img.canvas.width, h = img.canvas.height;
  const pad = Math.ceil(CAL.GLOW_PAD_SIGMAS * sig + 1);
  const W = w + 2 * pad, H = h + 2 * pad;
  // lavoro a bassa risoluzione: fattore f tale che sigma*f <= GLOW_WORK_SIGMA
  const f = Math.min(1, CAL.GLOW_WORK_SIGMA / sig);
  const fx = dims === 3 ? Math.min(1, f * 8) : f;
  const fy = dims === 2 ? Math.min(1, f * 8) : f;
  const sw = Math.max(1, Math.ceil(W * fx)), shh = Math.max(1, Math.ceil(H * fy));
  // riduzione su GPU, poi lettura del solo canvas piccolo
  const src = scratch('glowsrc', sw, shh);
  src.ctx.drawImage(img.canvas, pad * fx, pad * fy, w * fx, h * fy);
  // anteprima: niente lettura GPU->CPU (sincrona, la parte più lenta del motore). La soglia per canale viene
  // applicata al colore del testo (riempimento, o traccia se manca) invece che pixel per pixel: identica sui
  // testi a tinta unita, ignora solo i riflessi di eventuali Light Sweep precedenti.
  if (info && info.quality === 'preview') {
    const base = info.textFill || info.textStroke;
    if (base) {
      const thrCol = basedOn === 1 ? base : base.map((v) => (v * 255 > thr * 255 ? (GLOW_MODEL.binary ? 1 : v) : 0));
      if (basedOn !== 1 && thrCol[0] + thrCol[1] + thrCol[2] <= 0) {
        if (compOrig === 3) return emptyLike(img);
        return img;
      }
      src.ctx.globalCompositeOperation = 'source-in';
      src.ctx.fillStyle = css(thrCol, 1);
      src.ctx.fillRect(0, 0, sw, shh);
      src.ctx.globalCompositeOperation = 'source-over';
      return glowFinish(img, src, sw, shh, pad, fx, fy, sig, dims, colors, inten, colA, colB, compOrig, opn);
    }
  }
  // soglia per canale (valori non premoltiplicati restituiti da getImageData)
  const id = src.ctx.getImageData(0, 0, sw, shh);
  const d = id.data, T = thr * 255;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    if (basedOn === 1) {
      if (d[i + 3] <= T) { d[i] = d[i + 1] = d[i + 2] = 0; d[i + 3] = 0; }
    } else if (GLOW_MODEL.binary) {
      d[i] = d[i] > T ? 255 : 0;
      d[i + 1] = d[i + 1] > T ? 255 : 0;
      d[i + 2] = d[i + 2] > T ? 255 : 0;
    } else {
      if (d[i] <= T) d[i] = 0;
      if (d[i + 1] <= T) d[i + 1] = 0;
      if (d[i + 2] <= T) d[i + 2] = 0;
    }
  }
  src.ctx.putImageData(id, 0, 0);
  return glowFinish(img, src, sw, shh, pad, fx, fy, sig, dims, colors, inten, colA, colB, compOrig, opn);
}
function glowFinish(img, src, sw, shh, pad, fx, fy, sig, dims, colors, inten, colA, colB, compOrig, opn) {
  // sfocatura (premoltiplicata: rgb = blur(colore soglia * alfa), a = blur(alfa)) + intensità sul colore
  // non premoltiplicato con clamp a 1 (= filtro CSS brightness)
  const bl = scratch('glowblur', sw, shh);
  const sx = sig * fx, sy = sig * fy;
  bl.ctx.filter = `blur(${dims === 1 ? sx : Math.max(sx, sy)}px)` + (colors === 1 ? ` brightness(${inten})` : '');
  bl.ctx.drawImage(src.c, 0, 0);
  bl.ctx.filter = 'none';
  if (colors !== 1) {
    // Colori A e B (approssimato): colore A con l'intensità come opacità del colore, B dove il bagliore è debole
    bl.ctx.globalCompositeOperation = 'source-in';
    const gA = colA || [1, 1, 1], gB = colB || [0, 0, 0];
    bl.ctx.fillStyle = css([(gA[0] + gB[0]) / 2, (gA[1] + gB[1]) / 2, (gA[2] + gB[2]) / 2], 1);
    bl.ctx.fillRect(0, 0, sw, shh);
    bl.ctx.globalCompositeOperation = 'source-over';
  }
  const o = grown(img, pad, pad, pad, pad, false);
  const ctx = o.ctx;
  const drawGlow = () => ctx.drawImage(bl.c, 0, 0, sw, shh, 0, 0, sw / fx, shh / fy);
  // "Originale composito": 1 = In primo piano (originale SOPRA il bagliore), 2 = Dietro (originale DIETRO: il
  // bagliore si somma anche sul testo, che si schiarisce: TXT10 "ADD" (0.75,0,1) -> (1,0,1) nei GT), 3 = Nessuno
  if (GLOW_MODEL.swapComposite ? compOrig === 2 : compOrig === 1) {
    ctx.drawImage(img.canvas, pad, pad);
    ctx.globalCompositeOperation = GLOW_OPS[opn] || 'lighter';
    drawGlow();
    ctx.globalCompositeOperation = 'source-over';
  } else if (compOrig === 3) {
    drawGlow();
  } else {
    drawGlow();
    ctx.drawImage(img.canvas, pad, pad);
  }
  return o.img;
}

// ---- Scala sfumatura (ADBE Ramp) -------------------------------------------------------------
function gradientRamp(img, g, S) {
  const p0 = g(1), c0 = g(2), p1 = g(3), c1 = g(4);
  const shape = num(g(5), 1) | 0; // 1 = lineare, 2 = radiale
  const blend = clamp01(num(g(7)) / 100);
  if (blend >= 1) return img;
  const o = copyOf(img);
  const ctx = o.ctx;
  const sx = num(p0?.[0]), sy = num(p0?.[1]), ex = num(p1?.[0]), ey = num(p1?.[1]);
  let grad;
  if (shape === 2) {
    const [cx, cy] = S.pt(sx, sy);
    const r = Math.max(1e-3, S.len(Math.hypot(ex - sx, ey - sy)));
    grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
  } else {
    const vx = ex - sx, vy = ey - sy, vv = vx * vx + vy * vy;
    if (vv < 1e-9) return img;
    grad = affineGradient(ctx, S.affine(vx / vv, vy / vv, sx, sy), 0, 1);
  }
  if (!grad) return img;
  grad.addColorStop(0, css(c0, 1));
  grad.addColorStop(1, css(c1, 1));
  ctx.globalCompositeOperation = 'source-atop';
  ctx.globalAlpha = 1 - blend;
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, o.img.canvas.width, o.img.canvas.height);
  // "Dispersione spettro" (rumore anti-banding) ignorata: vale 0 in tutti i template
  return o.img;
}

// ---- Luce stroboscopio (ADBE Strobe) ---------------------------------------------------------
const STROBE_OPS = { 1: 'source-over', 2: 'lighter', 3: 'difference', 4: 'multiply', 5: 'difference', 9: 'lighten',
  10: 'darken', 11: 'darken', 12: 'lighten', 13: 'screen' };
export function strobeOn(t, period, duration, prob, seed) {
  if (!(period > 0)) return false;
  const k = Math.floor(t / period + 1e-9);
  const phase = t - k * period;
  let on = phase < duration - 1e-9 || duration >= period;
  if (on && prob > 0) on = hash32(seed, k, 7919) < prob;
  return on;
}
function strobe(img, g, S, info) {
  const col = g(1);
  const blend = clamp01(num(g(2)) / 100);
  const dur = Math.max(0, num(g(3), 0.05));
  const per = Math.max(0, num(g(4), 0.1));
  const prob = clamp01(num(g(5)) / 100);
  const kind = num(g(6), 1) | 0;   // 1 = solo colore, 2 = rende il layer trasparente
  const opr = num(g(7), 1) | 0;    // 1 = copia
  const rseed = num(g(8)) | 0;
  const t = info && info.exprTime != null ? info.exprTime : (info ? info.time : 0) || 0;
  const seed = ((info && info.seed) | 0) * 131 + rseed * 7 + ((info && info.layerIndex) | 0);
  if (!strobeOn(t, per, dur, prob, seed)) return img;
  if (kind === 2) {
    const { c, ctx } = mk(img.canvas.width, img.canvas.height);
    ctx.globalAlpha = blend;
    ctx.drawImage(img.canvas, 0, 0);
    return { canvas: c, ox: img.ox, oy: img.oy, density: img.density };
  }
  const o = copyOf(img);
  const W = o.img.canvas.width, H = o.img.canvas.height;
  if (opr === 1) {
    o.ctx.globalCompositeOperation = 'source-atop';
    o.ctx.globalAlpha = 1 - blend;
    o.ctx.fillStyle = css(col, 1);
    o.ctx.fillRect(0, 0, W, H);
    return o.img;
  }
  const t2 = copyOf(img);
  t2.ctx.globalCompositeOperation = STROBE_OPS[opr] || 'source-over';
  t2.ctx.fillStyle = css(col, 1);
  t2.ctx.fillRect(0, 0, W, H);
  t2.ctx.globalCompositeOperation = 'destination-in';
  t2.ctx.drawImage(img.canvas, 0, 0);
  o.ctx.globalCompositeOperation = 'source-atop';
  o.ctx.globalAlpha = 1 - blend;
  o.ctx.drawImage(t2.img.canvas, 0, 0);
  return o.img;
}

// ---- CC Light Sweep ---------------------------------------------------------------------------
export function sweepProfile(shape, u) {
  u = clamp01(u);
  if (shape === 2) return u * u * (3 - 2 * u);
  if (shape === 3) return Math.pow(u, CAL.SWEEP_SHARP_EXP);
  return u;
}
// gradiente lineare (canvas) della banda: alpha = amp * profilo(d)
function sweepGradient(ctx, S, cx, cy, dirDeg, Wh, shape, col, amp) {
  const n = dirDeg * DEG;
  const grad = affineGradient(ctx, S.affine(Math.cos(n), Math.sin(n), cx, cy), -Wh, Wh);
  if (!grad) return null;
  const N = 32;
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    const dv = -1 + 2 * s;
    grad.addColorStop(s, css(col, amp * sweepProfile(shape, 1 - Math.abs(dv))));
  }
  return grad;
}
// regione (bbox in pixel canvas) dove la banda |d| < Wh interseca il canvas
function bandRect(S, w, h, cx, cy, dirDeg, Wh, margin) {
  const n = dirDeg * DEG;
  const { g, t0 } = S.affine(Math.cos(n), Math.sin(n), cx, cy);
  let poly = [[0, 0], [w, 0], [w, h], [0, h]];
  const clip = (sign, lim) => { // mantiene sign*(g·p + t0) <= lim
    const out = [];
    const f = (p) => sign * (g[0] * p[0] + g[1] * p[1] + t0) - lim;
    for (let i = 0; i < poly.length; i++) {
      const A = poly[i], B = poly[(i + 1) % poly.length];
      const fa = f(A), fb = f(B);
      if (fa <= 0) out.push(A);
      if ((fa <= 0) !== (fb <= 0)) { const t = fa / (fa - fb); out.push([A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])]); }
    }
    poly = out;
  };
  clip(1, Wh); if (poly.length) clip(-1, Wh);
  if (!poly.length) return null;
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - margin)), y0 = Math.max(0, Math.floor(Math.min(...ys) - margin));
  const x1 = Math.min(w, Math.ceil(Math.max(...xs) + margin)), y1 = Math.min(h, Math.ceil(Math.max(...ys) + margin));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
// maschera dei bordi illuminati, limitata al rettangolo rc (coordinate canvas; il ctx del risultato è traslato di -rc)
function edgeMask(img, S, thickC, dirDeg, rc, preview = false) {
  const t = Math.max(0.5, S.len(thickC * CAL.SWEEP_EDGE_SHIFT));
  const la = (dirDeg - 90) * DEG;
  const [lx, ly] = S.vec(Math.cos(la), Math.sin(la));
  const ll = Math.hypot(lx, ly) || 1;
  const prep = (key) => { const e = scratch(key, rc.w, rc.h); e.ctx.setTransform(1, 0, 0, 1, -rc.x, -rc.y); return e; };
  // anteprima: solo il bordo rivolto verso la luce, senza sfumatura né bordo omnidirezionale (2 passate invece di ~15)
  if (preview) {
    const m = prep('sw_m');
    m.ctx.drawImage(img.canvas, 0, 0);
    m.ctx.globalCompositeOperation = 'destination-out';
    m.ctx.drawImage(img.canvas, (-lx / ll) * t, (-ly / ll) * t);
    m.ctx.globalCompositeOperation = 'source-over';
    return m;
  }
  // bordo rivolto verso la luce: alpha(p) * (1 - alpha(p + t*L))
  const e1 = prep('sw_e1');
  e1.ctx.drawImage(img.canvas, 0, 0);
  e1.ctx.globalCompositeOperation = 'destination-out';
  e1.ctx.drawImage(img.canvas, (-lx / ll) * t, (-ly / ll) * t);
  // bordo in tutte le direzioni: alpha - erosione(alpha)   (e2 = img - erosione)
  const e2 = prep('sw_e2');
  e2.ctx.drawImage(img.canvas, 0, 0);
  e2.ctx.globalCompositeOperation = 'destination-in';
  const r = t * 0.7;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    e2.ctx.drawImage(img.canvas, Math.cos(a) * r, Math.sin(a) * r);
  }
  e2.ctx.globalCompositeOperation = 'source-out';
  e2.ctx.drawImage(img.canvas, 0, 0); // = img * (1 - erosione)
  const m = prep('sw_m');
  m.ctx.setTransform(1, 0, 0, 1, 0, 0);
  m.ctx.filter = `blur(${Math.max(0.3, (t * CAL.SWEEP_EDGE_SOFT) / CAL.SWEEP_EDGE_SHIFT)}px)`;
  m.ctx.globalAlpha = 1 - CAL.SWEEP_EDGE_OMNI;
  m.ctx.drawImage(e1.c, 0, 0);
  m.ctx.globalCompositeOperation = 'lighter';
  m.ctx.globalAlpha = CAL.SWEEP_EDGE_OMNI;
  m.ctx.drawImage(e2.c, 0, 0);
  m.ctx.filter = 'none';
  m.ctx.globalAlpha = 1;
  m.ctx.globalCompositeOperation = 'destination-in';
  m.ctx.setTransform(1, 0, 0, 1, -rc.x, -rc.y);
  m.ctx.drawImage(img.canvas, 0, 0);
  m.ctx.globalCompositeOperation = 'source-over';
  return m;
}
// maschera (alpha) = max(R,G,B) non premoltiplicato, sul rettangolo rc. Calcolata a metà risoluzione
// (lettura CPU 4x più piccola; ombre/aloni scuri sono morbidi) e riportata a piena risoluzione in 'sw_valf'.
function valueMask(img, rc) {
  const q = 2;
  const sw = Math.max(1, Math.ceil(rc.w / q)), sh = Math.max(1, Math.ceil(rc.h / q));
  const v = scratch('sw_val', sw, sh, true);
  v.ctx.imageSmoothingQuality = 'low';
  v.ctx.drawImage(img.canvas, rc.x, rc.y, sw * q, sh * q, 0, 0, sw, sh);
  const id = v.ctx.getImageData(0, 0, sw, sh);
  const d = id.data;
  let any = false;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const m = Math.max(d[i], d[i + 1], d[i + 2]);
    if (m < 245) any = true;
    d[i] = d[i + 1] = d[i + 2] = 255;
    d[i + 3] = m;
  }
  if (!any) return null; // tutto luminoso: nessuna modulazione
  v.ctx.putImageData(id, 0, 0);
  const f = scratch('sw_valf', rc.w, rc.h);
  f.ctx.drawImage(v.c, 0, 0, sw, sh, 0, 0, sw * q, sh * q);
  return f;
}
// bordo opposto alla luce: alpha(p) * (1 - alpha(p - t*L)), sfumato
function backEdgeMask(img, S, thickC, dirDeg, rc) {
  const t = Math.max(0.5, S.len(thickC * CAL.SWEEP_EDGE_SHIFT));
  const la = (dirDeg - 90) * DEG;
  const [lx, ly] = S.vec(Math.cos(la), Math.sin(la));
  const ll = Math.hypot(lx, ly) || 1;
  const e = scratch('sw_back', rc.w, rc.h);
  e.ctx.setTransform(1, 0, 0, 1, -rc.x, -rc.y);
  e.ctx.drawImage(img.canvas, 0, 0);
  e.ctx.globalCompositeOperation = 'destination-out';
  e.ctx.drawImage(img.canvas, (lx / ll) * t, (ly / ll) * t);
  return e;
}
function lightSweep(img, g, S, info) {
  const ctr = g(1);
  const dir = num(g(2), -30);
  const shape = num(g(3), 3) | 0;            // 1 linear, 2 smooth, 3 sharp
  const width = Math.max(0, num(g(4), 50));
  const sweepI = Math.max(0, num(g(5), 25)) / 100;
  const edgeI = Math.max(0, num(g(6), 50)) / 100;
  const edgeT = Math.max(0, num(g(7), 4));
  const col = g(8) || [1, 1, 1];
  const recv = num(g(9), 1) | 0;             // 1 add, 2 composite, 3 cutout
  const Wh = width * (CAL.SWEEP_HALF_WIDTH[shape] || 2);
  if (Wh <= 0) return recv === 3 ? emptyLike(img) : img;
  const cx = num(ctr?.[0], 960), cy = num(ctr?.[1], 540);
  const w = img.canvas.width, h = img.canvas.height;
  const margin = S.len(edgeT * CAL.SWEEP_EDGE_SHIFT) + 3;
  const rc = bandRect(S, w, h, cx, cy, dir, Wh, margin);
  if (!rc) return recv === 3 ? emptyLike(img) : img; // banda fuori dal layer
  const o = copyOf(img);
  const ctx = o.ctx;
  const mode = recv === 2 ? 'source-atop' : 'lighter';
  // la luce è proporzionale alla "luminosità" V = max(R,G,B) non premoltiplicata del pixel: i pixel neri
  // semitrasparenti (ombra esterna / alone scuro applicati PRIMA dello sweep) non vengono illuminati.
  // (TXT18: ombra nera alpha .74 dentro la banda -> luce misurata ~0.03 invece di 0.5)
  // Costa una lettura GPU->CPU (~2 ms): si calcola solo se prima nello stack c'è un effetto che produce
  // pixel scuri (Drop Shadow / Glow); il testo stesso si assume chiaro (tutti i template lo sono).
  // (in anteprima si salta: la lettura sincrona costa più di tutto il resto dell'effetto)
  const V = info && info._darkBefore && info.quality !== 'preview' ? valueMask(img, rc) : null;
  // banda di luce: gradiente (alpha = intensità * profilo) mascherato dall'alpha del layer, sommato
  if (sweepI > 0) {
    const L = scratch('sw_light', rc.w, rc.h);
    L.ctx.setTransform(1, 0, 0, 1, -rc.x, -rc.y);
    const gr = sweepGradient(L.ctx, S, cx, cy, dir, Wh, shape, col, Math.min(1, sweepI));
    if (gr) {
      L.ctx.fillStyle = gr;
      L.ctx.fillRect(rc.x, rc.y, rc.w, rc.h);
      L.ctx.globalCompositeOperation = 'destination-in';
      L.ctx.drawImage(img.canvas, 0, 0);
      if (V) { L.ctx.setTransform(1, 0, 0, 1, 0, 0); L.ctx.drawImage(V.c, 0, 0); }
      if (edgeI > 0 && edgeT > 0 && CAL.SWEEP_EDGE_BACK > 0 && !(info && info.quality === 'preview')) {
        // lato in ombra dello smusso: toglie parte della luce della banda
        const B = backEdgeMask(img, S, edgeT, dir, rc);
        L.ctx.setTransform(1, 0, 0, 1, 0, 0);
        L.ctx.globalCompositeOperation = 'destination-out';
        L.ctx.globalAlpha = Math.min(1, edgeI * CAL.SWEEP_EDGE_BACK);
        L.ctx.drawImage(B.c, 0, 0);
        L.ctx.globalAlpha = 1;
      }
      ctx.globalCompositeOperation = mode;
      for (let left = sweepI; left > 1e-3; left -= 1) {
        ctx.globalAlpha = Math.min(1, left / Math.min(1, sweepI));
        ctx.drawImage(L.c, rc.x, rc.y);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  // bordi illuminati
  if (edgeI > 0 && edgeT > 0) {
    const E = edgeMask(img, S, edgeT, dir, rc, !!(info && info.quality === 'preview'));
    const band = sweepGradient(E.ctx, S, cx, cy, dir, Wh, shape, [1, 1, 1], 1);
    if (band) {
      E.ctx.globalCompositeOperation = 'destination-in';
      E.ctx.fillStyle = band;
      E.ctx.fillRect(rc.x, rc.y, rc.w, rc.h);
      if (V) { E.ctx.setTransform(1, 0, 0, 1, 0, 0); E.ctx.drawImage(V.c, 0, 0); E.ctx.setTransform(1, 0, 0, 1, -rc.x, -rc.y); }
      E.ctx.globalCompositeOperation = 'source-in';
      E.ctx.fillStyle = css(col, 1);
      E.ctx.fillRect(rc.x, rc.y, rc.w, rc.h);
      ctx.globalCompositeOperation = mode;
      for (let left = edgeI * CAL.SWEEP_EDGE_GAIN; left > 1e-3; left -= 1) {
        ctx.globalAlpha = Math.min(1, left);
        ctx.drawImage(E.c, rc.x, rc.y);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  if (recv === 3) {
    // Cutout: il layer resta visibile solo dentro la banda
    const band = sweepGradient(ctx, S, cx, cy, dir, Wh, shape, [1, 1, 1], 1);
    if (band) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = band;
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  return o.img;
}
function emptyLike(img) {
  const { c } = mk(1, 1);
  return { canvas: c, ox: img.ox, oy: img.oy, density: img.density };
}

// ---- CC Scatterize ---------------------------------------------------------------------------
const RAND_MASK = (1 << 16) - 1;
let RAND_TABLE = null;
function randTable() { // coppie (dx, dy) uniformi in [-1, 1]
  if (!RAND_TABLE) {
    RAND_TABLE = new Float32Array((RAND_MASK + 1) * 2);
    for (let i = 0; i < RAND_TABLE.length; i++) RAND_TABLE[i] = hash32(i, 977) * 2 - 1;
  }
  return RAND_TABLE;
}
function scatterize(img, g, S, info) {
  const amt = Math.max(0, num(g(1)));
  const rTw = num(g(2)), lTw = num(g(3));
  const s = S.len(amt * CAL.SCATTER_UNIT);
  if (s < 0.5) return img;
  const pad = Math.ceil(s + 1);
  const w = img.canvas.width, h = img.canvas.height;
  const src = scratch('scat_src', w, h, true);
  src.ctx.drawImage(img.canvas, 0, 0);
  const sd = src.ctx.getImageData(0, 0, w, h).data;
  const W = w + 2 * pad, H = h + 2 * pad;
  const out = mk(W, H, true);
  const od = out.ctx.createImageData(W, H);
  const dd = od.data;
  const seed = (((info && info.seed) | 0) * 31 + ((info && info.layerIndex) | 0)) | 0;
  const RT = randTable();
  const sh = (seed * 2654435761) >>> 0;
  // torsione (approssimata): ruota il vettore di spostamento in funzione della posizione orizzontale
  const twist = (rTw - lTw) * DEG;
  for (let y = 0; y < H; y++) {
    const ry = Math.imul(y, 0x9e3779b1) ^ sh;
    for (let x = 0; x < W; x++) {
      const hsh = (Math.imul(x, 0x85ebca6b) ^ ry) >>> 0;
      const j = ((hsh ^ (hsh >>> 15)) & RAND_MASK) << 1;
      let dx = RT[j] * s, dy = RT[j + 1] * s;
      if (twist) {
        const a = twist * ((x / W) * 2 - 1);
        const c = Math.cos(a), sn = Math.sin(a);
        const tx = dx * c - dy * sn; dy = dx * sn + dy * c; dx = tx;
      }
      const sx = Math.round(x - pad + dx), sy = Math.round(y - pad + dy);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const si = (sy * w + sx) * 4;
      if (sd[si + 3] === 0) continue;
      const di = (y * W + x) * 4;
      dd[di] = sd[si]; dd[di + 1] = sd[si + 1]; dd[di + 2] = sd[si + 2]; dd[di + 3] = sd[si + 3];
    }
  }
  out.ctx.putImageData(od, 0, 0);
  return { canvas: out.c, ox: img.ox + pad, oy: img.oy + pad, density: img.density };
}

// ==============================================================================================
const HANDLERS = { dropShadow, gaussianBlur, transform: transformFx, glow, gradientRamp, strobe, lightSweep, scatterize };

export function applyEffects(effects, src, ev, info) {
  if (!effects || !effects.length || !src || !src.canvas) return src;
  let img = { canvas: src.canvas, ox: src.ox || 0, oy: src.oy || 0, density: src.density || 1 };
  const inf = Object.assign({}, info || {}, { _darkBefore: false });
  for (const fx of effects) {
    if (!fx || fx.enabled === false) continue;
    const type = fx.type || TYPE_BY_MN[fx.mn];
    const fn = HANDLERS[type];
    if (!fn) continue;
    const S = makeSpace(img, info);
    if (!S) return img;
    const g = paramGetter(fx, type, ev);
    try {
      const r = fn(img, g, S, inf);
      if (r && r.canvas) img = r;
      if (type === 'dropShadow' || type === 'glow') inf._darkBefore = true;
    } catch (e) {
      if (typeof console !== 'undefined') console.warn('[effects]', type, e);
    }
  }
  return img;
}

// esposto per test/diagnostica
export const _internal = { makeSpace, hash32 };
