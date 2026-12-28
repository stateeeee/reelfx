// Motore "AE-lite": interpreta web/templates/templates.json e disegna su Canvas 2D (SPEC §5-§8).
import { evalP, keyValue, EASE_OPTS } from './props.js';
import { computeTextFrame, rasterizeText, glyphBounds, letterQuads, CPSP, TRACKING, RASTER } from './text.js';
import { mul, T, S, R, apply, maxScale } from './matrix.js';
import { applyEffects, GLOW_MODEL } from './effects.js';

let DATA = null;
let BASE = './';
const TPL = new Map();

// Camera di composizione di default di AE (nessun layer camera): zoom = 50mm su 36mm di pellicola
// -> 1920 * 50/36 = 2666.67 px. I layer 3D con z != 0 vengono scalati di zoom/(zoom+z) attorno al centro comp
// e ordinati per profondità (z maggiore = più lontano = disegnato prima).
export const CAMERA = { zoom: 2666.6667 };

const END_TOLERANCE = 0.25; // un layer con out entro 0.25 s dalla fine del template resta visibile fino a fine blocco

export async function loadEngine(baseUrl = './') {
  BASE = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
  const res = await fetch(BASE + 'templates/templates.json');
  if (!res.ok) throw new Error('templates.json non trovato: ' + res.status);
  DATA = await res.json();
  TPL.clear();
  for (const t of DATA.templates) TPL.set(t.id, t);
  const loads = [];
  const missing = [];
  for (const [ps, spec] of Object.entries(DATA.fonts)) {
    // spec = "fonts/x.ttf" oppure { url, variation } (istanza nominata di un font variabile, es. '"opsz" 14, "wght" 800')
    const rel = typeof spec === 'string' ? spec : spec.url;
    const url = BASE + rel.split('/').map(encodeURIComponent).join('/');
    const desc = typeof spec === 'object' && spec.variation ? { variationSettings: spec.variation } : {};
    const ff = new FontFace(ps, `url("${url}")`, desc);
    loads.push(ff.load().then((f) => { document.fonts.add(f); }).catch((e) => { missing.push(ps + ' (' + rel + ')'); }));
    // variante con 'cpsp' per i layer "Tutto maiuscolo" (text.js fontFamily)
    const fc = new FontFace(ps + '__cpsp', `url("${url}")`, { ...desc, featureSettings: '"cpsp" 1' });
    loads.push(fc.load().then((f) => { document.fonts.add(f); }).catch(() => {}));
  }
  await Promise.all(loads);
  await document.fonts.ready;
  if (missing.length) throw new Error('Font mancanti (nessuna sostituzione): ' + missing.join(', '));
  return DATA;
}

export function getTemplates() {
  if (!DATA) return [];
  return DATA.templates.map((t) => ({ id: t.id, name: t.name, preview: t.preview, slotCount: t.slots.length, duration: t.duration }));
}

export function getTemplateData(id) {
  return TPL.get(id);
}

// ---------------------------------------------------------------- istanze
export function createInstance(templateId, pieces, { seed = 0, styles = null } = {}) {
  const tpl = TPL.get(templateId);
  if (!tpl) throw new Error('template sconosciuto: ' + templateId);
  const inst = { tpl, seed, styles, pieces: null, texts: new Map(), layoutCaches: new Map(), placementCache: new Map(), restCache: null,
    fit: new Map(), imgCache: new Map() };
  for (const L of tpl.layers) inst.layoutCaches.set(L.index, new Map());
  setInstanceText(inst, pieces);
  return inst;
}

/** Libera le immagini tenute per i layer (si ricreano al prossimo disegno): su un blocco finito sono solo memoria occupata. */
export function releaseImages(inst) { inst.imgCache.clear(); }

export function setInstanceText(inst, pieces) {
  const tpl = inst.tpl;
  inst.pieces = pieces ? pieces.slice() : null;
  inst.texts.clear();
  const slots = tpl.slots;
  let ps = pieces ? pieces.map((p) => (p == null ? '' : String(p).normalize('NFC').trim())) : null; // NFC: accenti attaccati
  if (ps && ps.length > slots.length) {
    const head = ps.slice(0, slots.length - 1);
    head.push(ps.slice(slots.length - 1).join(' '));
    ps = head;
  }
  slots.forEach((slot, i) => {
    for (const li of slot.layers) {
      const L = tpl.layers.find((l) => l.index === li);
      if (!ps) inst.texts.set(li, L.text.text);
      else if (!ps[i]) inst.texts.set(li, null); // null = layer non disegnato
      else inst.texts.set(li, L.text.font === 'Anton' ? ps[i].replace(/…/g, '...') : ps[i]); // Anton non ha il glifo "…"
    }
  });
  // layer non assegnati a nessuno slot: testo originale (non dovrebbe accadere)
  for (const L of tpl.layers) if (!inst.texts.has(L.index)) inst.texts.set(L.index, ps ? null : L.text.text);
  inst.placementCache.clear();
  inst.restCache = null;
  if (inst.imgCache) inst.imgCache.clear();
  computeFit(inst);
}

// ---------------------------------------------------------------- tempo (§7)
export function instanceTimes(inst, tInBlock, blockDuration) {
  const tpl = inst.tpl;
  const dur = tpl.duration;
  const tb = tInBlock;
  const et = tb;
  const ie = tpl.timing.introEnd;
  const os = tpl.timing.outroStart;
  if (!(blockDuration > 0)) return { kt: ie, et };   // blocco di durata nulla: niente divisione per zero
  if (!(blockDuration >= dur)) {
    // Blocco più corto del template (tipico della trap: frasi da 0.5–1.5 s). Invece di troncare
    // (il testo non comparirebbe mai intero) l'animazione viene accelerata: l'intro finisce entro
    // OPTIONS.shortIntroFrac del blocco, poi il testo resta fermo; l'outro (se c'è) usa lo stesso fattore.
    if (!OPTIONS.compressShort || !(ie > 0)) return { kt: tb, et };
    const k = Math.min(1, (OPTIONS.shortIntroFrac * blockDuration) / ie);   // fattore di velocità (<1 = più veloce)
    if (tb <= ie * k) return { kt: tb / k, et };
    if (os != null) {
      const tail = (dur - os) * k;
      const tailStart = blockDuration - tail;
      if (tb >= tailStart) return { kt: Math.min(dur, os + (tb - tailStart) / k), et };
    }
    return { kt: ie, et };
  }
  if (tb <= ie) return { kt: tb, et };
  if (os != null) {
    const tailStart = blockDuration - (dur - os);
    if (tb >= tailStart) return { kt: Math.min(dur, os + (tb - tailStart)), et };
  }
  return { kt: ie, et };
}

// ---------------------------------------------------------------- rendering layer
function layerVisible(tpl, L, kt, strict) {
  if (L.enabled === false) return false;
  if (kt < L.in - 1e-6) return false;
  const out = !strict && L.out >= tpl.duration - END_TOLERANCE ? Infinity : L.out;
  return kt < out;
}

function layerTransform(L, pctx, fit = 1) {
  const tr = L.transform;
  const a = evalP(tr.anchor, pctx) || [0, 0, 0];
  const p = evalP(tr.position, pctx) || [0, 0, 0];
  const s = evalP(tr.scale, pctx) || [100, 100, 100];
  const r = evalP(tr.rotation, pctx) || 0;
  const o = evalP(tr.opacity, pctx);
  const z = OPTIONS.flat2D || L.flat ? 0 : (p[2] || 0) - (a[2] || 0);
  // fit = riduzione automatica del testo (adattamento al testo dell'utente) attorno al punto di ancoraggio
  let M = mul(T(p[0], p[1]), mul(R(r), mul(S((s[0] / 100) * fit, (s[1] / 100) * fit), T(-a[0], -a[1]))));
  let f = 1;
  if (Math.abs(z) > 1e-6) {
    f = CAMERA.zoom / (CAMERA.zoom + z);
    M = mul(T(960, 540), mul(S(f), mul(T(-960, -540), M)));
  }
  return { M, opacity: o == null ? 100 : o, z, scale: s };
}

function pctxFor(inst, L, kt, et) {
  return { kt, et, inPoint: L.in, frameDuration: inst.tpl.frameDuration, textIndex: 1, textTotal: 1, sty: inst.styles ? inst.styles.get(L.index) || null : null };
}

// stato di tutti i layer visibili al tempo (kt, et): ordinati per il disegno (primo = più in fondo)
function sceneLayers(inst, kt, et, strict = false, texts = inst.texts, useFit = true) {
  const tpl = inst.tpl;
  const out = [];
  for (const L of tpl.layers) {
    const txt = texts.get(L.index);
    if (txt == null || txt === '') continue;
    if (OPTIONS.onlyLayers && !OPTIONS.onlyLayers.includes(L.index)) continue;
    if (!layerVisible(tpl, L, kt, strict)) continue;
    const pctx = pctxFor(inst, L, kt, et);
    const tr = layerTransform(L, pctx, useFit ? inst.fit.get(L.index) || 1 : 1);
    if (tr.opacity <= 0.001) continue;
    if (Math.abs(tr.scale[0]) < 1e-6 || Math.abs(tr.scale[1]) < 1e-6) continue;
    out.push({ L, pctx, tr, txt });
  }
  return depthSort(out);
}

// Ordine di disegno AE: dal basso (indice più alto) verso l'alto; i layer 3D contigui vengono ordinati per
// profondità (z maggiore = più lontano = prima), un layer 2D ("flat" in templates.json) interrompe il gruppo e
// resta nella sua posizione di pila (TXT5: LYRICS 2D sopra lo script 3D a z=-1).
function depthSort(items) {
  items.sort((a, b) => b.L.index - a.L.index);
  if (OPTIONS.noZSort) return items;
  const res = [];
  let run = [];
  const flush = () => { run.sort((a, b) => (b.tr.z - a.tr.z) || (b.L.index - a.L.index)); res.push(...run); run = []; };
  for (const it of items) {
    if (it.L.flat) { flush(); res.push(it); } else run.push(it);
  }
  flush();
  return res;
}

// Qualità di rendering (drawInstance opts.quality):
//  final   = identico al confronto GT: motion blur fino a 16 campioni, densità di rasterizzazione >= 1 px layer
//  preview = anteprima interattiva: al massimo 3 campioni di motion blur che riusano un solo raster del layer,
//            densità = scala effettiva a schermo (nessun sovracampionamento, max 1.25), effetti semplificati
//            (Glow senza lettura GPU->CPU, Light Sweep con bordo semplice)
export const QUALITY = {
  final: { maxSamples: null, minDensity: 1, maxDensity: 6 },
  preview: { maxSamples: 3, minDensity: 0.25, maxDensity: 1.25, sharedMotionSamples: true },
};

// profilazione (debug): PROF.on = true -> PROF.t[voce] = ms cumulati (solo tempo CPU di registrazione dei comandi)
export const PROF = { on: false, t: {} };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
function prof(k, t0) { PROF.t[k] = (PROF.t[k] || 0) + now() - t0; }

// il layer dipende dal tempo delle espressioni (et) oltre che dal tempo keyframe (kt)?
const ET_DEP = new WeakMap();
function layerUsesExprTime(L) {
  let v = ET_DEP.get(L);
  if (v === undefined) {
    const js = JSON.stringify(L);
    v = /"kind":"(timeMul|fn)"/.test(js) || (L.effects || []).some((e) => e.enabled !== false && (e.type === 'strobe' || e.type === 'scatterize'));
    ET_DEP.set(L, v);
  }
  return v;
}

// Cache dell'immagine finale (testo + effetti) dell'ultimo frame per layer: durante la tenuta (kt fermo) i frame
// successivi riusano il raster senza ricalcolare gli effetti. La chiave contiene tutto ciò da cui dipende.
function renderLayerImage(inst, item, viewScale, q = QUALITY.final) {
  const { L, pctx, txt } = item;
  if (!OPTIONS.layerCache) return renderLayerImageRaw(inst, item, viewScale, q);
  const density = Math.min(q.maxDensity, Math.max(q.minDensity, maxScale(item.tr.M) * viewScale));
  const key = `${pctx.kt}|${layerUsesExprTime(L) ? pctx.et : ''}|${density.toFixed(4)}|${q === QUALITY.preview ? 'p' : 'f'}|${txt}|${inst.fit.get(L.index) || 1}`;
  const c = inst.imgCache.get(L.index);
  if (c && c.key === key) return c.img;
  const img = renderLayerImageRaw(inst, item, viewScale, q);
  inst.imgCache.set(L.index, { key, img });
  return img;
}

function renderLayerImageRaw(inst, item, viewScale, q = QUALITY.final) {
  const { L, pctx, txt } = item;
  let t0 = PROF.on ? now() : 0;
  const frame = computeTextFrame(L, txt, pctx, inst.layoutCaches.get(L.index));
  if (PROF.on) { prof('layout', t0); t0 = now(); }
  if (!frame.glyphs.length) return null;
  const density = Math.min(q.maxDensity, Math.max(q.minDensity, maxScale(item.tr.M) * viewScale));
  let img = rasterizeText(L, frame, density);
  const nOwn = frame.glyphs.filter((g) => g.own).length, mixed = nOwn > 0 && nOwn < frame.glyphs.length;
  if (PROF.on) { prof('raster', t0); t0 = now(); }
  if (!img) return null;
  if (L.effects && L.effects.length && !OPTIONS.noEffects) {
    const ev = (P) => evalP(P, pctx);
    const info = { time: pctx.kt, exprTime: pctx.et, fps: inst.tpl.fps, compW: inst.tpl.width, compH: inst.tpl.height,
      layerIndex: L.index, seed: inst.seed, frameDuration: inst.tpl.frameDuration, layerToComp: item.tr.M,
      quality: q === QUALITY.preview ? 'preview' : 'final', textFill: nOwn ? (mixed ? null : frame.glyphs[0].fill) : L.text.fill, textStroke: nOwn ? null : L.text.stroke };
    let fxs = OPTIONS.skipFx ? L.effects.filter((e) => !OPTIONS.skipFx.includes(e.type)) : L.effects;
    // sfumatura del template (Scala sfumatura): le lettere con un colore dell'utente restano di quel colore
    const ramp = nOwn ? fxs.findIndex((e) => e.type === 'gradientRamp' && e.enabled !== false) : -1;
    if (ramp >= 0 && !mixed) fxs = fxs.filter((_, i) => i !== ramp);
    else if (ramp >= 0) {
      img = applyEffects(fxs.slice(0, ramp + 1), img, ev, info) || img;
      const top = rasterizeText(L, { glyphs: frame.glyphs.filter((g) => g.own) }, density);
      if (top) { const c = new OffscreenCanvas(img.canvas.width, img.canvas.height), x = c.getContext('2d'); x.drawImage(img.canvas, 0, 0); x.drawImage(top.canvas, img.ox - top.ox, img.oy - top.oy); img = { ...img, canvas: c }; }
      fxs = fxs.slice(ramp + 1);
    }
    if (PROF.on) {
      for (const fx of fxs) { t0 = now(); img = applyEffects([fx], img, ev, info) || img; prof('fx:' + fx.type, t0); }
    } else img = applyEffects(fxs, img, ev, info) || img;
  }
  return img;
}

function drawImageAt(ctx, img, M, opacity) {
  const d = img.density;
  const F = mul(M, mul(S(1 / d), T(-img.ox, -img.oy)));
  ctx.save();
  ctx.setTransform(F[0], F[1], F[2], F[3], F[4], F[5]);
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img.canvas, 0, 0);
  ctx.restore();
}

// Opzioni globali del motore. motionBlur: sfocatura di movimento AE (campionamento temporale dell'otturatore)
// sui layer con "motionBlur": true in templates.json. Disattivabile per un'anteprima più veloce.
export const OPTIONS = { motionBlur: true, maxMotionSamples: 16, forceMotionBlur: null, shutterPhase: null, layerCache: true, compressShort: true, shortIntroFrac: 0.55 };
export function setEngineOptions(o) {
  Object.assign(OPTIONS, o || {});
  if (o && 'cpsp' in o) CPSP.enabled = !!o.cpsp;
  if (o && 'trackingPx' in o) TRACKING.px = !!o.trackingPx;
  if (o && 'autoFit' in o) FIT.enabled = !!o.autoFit;
  if (o && o.glow) Object.assign(GLOW_MODEL, o.glow);
  if (o && 'preciseText' in o) RASTER.precise = !!o.preciseText;
  if (o && 'clampHandles' in o) EASE_OPTS.clampHandles = !!o.clampHandles;
}

function layerHasMB(L) {
  if (OPTIONS.forceMotionBlur != null) return !!OPTIONS.forceMotionBlur;
  return OPTIONS.motionBlur && !!L.motionBlur;
}

// item del layer L a un tempo campione (null se non visibile)
function itemAt(inst, L, txt, kt, et, strict) {
  if (!layerVisible(inst.tpl, L, kt, strict)) return null;
  const pctx = pctxFor(inst, L, kt, et);
  const tr = layerTransform(L, pctx, inst.fit.get(L.index) || 1);
  if (tr.opacity <= 0.001 || Math.abs(tr.scale[0]) < 1e-6 || Math.abs(tr.scale[1]) < 1e-6) return null;
  return { L, pctx, tr, txt };
}

// spostamento massimo (px frame) dei glifi tra due item
function displacement(inst, a, b, P) {
  if (!a || !b) return 0;
  const fa = computeTextFrame(a.L, a.txt, a.pctx, inst.layoutCaches.get(a.L.index)).glyphs;
  const fb = computeTextFrame(b.L, b.txt, b.pctx, inst.layoutCaches.get(b.L.index)).glyphs;
  const n = Math.min(fa.length, fb.length);
  const size = a.L.text.size;
  let m = 0;
  const MA = mul(P, a.tr.M), MB = mul(P, b.tr.M);
  for (let i = 0; i < n; i++) {
    for (const [x, y] of [[0, 0], [size * 0.6, -size * 0.7]]) {
      const pa = apply(MA, ...apply(fa[i].M, x, y));
      const pb = apply(MB, ...apply(fb[i].M, x, y));
      m = Math.max(m, Math.hypot(pa[0] - pb[0], pa[1] - pb[1]));
    }
    if (Math.abs(fa[i].opacity - fb[i].opacity) > 0.02) m = Math.max(m, 4);
  }
  return m;
}

function hasVisibleGlyphs(inst, item) {
  const g = computeTextFrame(item.L, item.txt, item.pctx, inst.layoutCaches.get(item.L.index)).glyphs;
  return g.some((x) => x.opacity > 0.01 && Math.abs(x.M[0] * x.M[3] - x.M[1] * x.M[2]) > 1e-6);
}

// canvas di accumulo del motion blur (frame intero), riusato tra layer e frame
let ACC = null;
function accumulator(W, H) {
  if (!ACC || ACC.acc.width !== W || ACC.acc.height !== H) {
    const acc = new OffscreenCanvas(W, H);
    ACC = { acc, actx: acc.getContext('2d') };
  }
  const actx = ACC.actx;
  actx.setTransform(1, 0, 0, 1, 0, 0);
  actx.globalAlpha = 1;
  actx.globalCompositeOperation = 'source-over';
  actx.clearRect(0, 0, W, H);
  return ACC;
}

function drawScene(ctx, inst, kt, et, placementMatrix, layerOffsets, strict = false, q = QUALITY.final) {
  const maxSamples = q.maxSamples ? Math.min(q.maxSamples, OPTIONS.maxMotionSamples) : OPTIONS.maxMotionSamples;
  const base = ctx.getTransform ? ctx.getTransform() : null;
  const B = base ? [base.a, base.b, base.c, base.d, base.e, base.f] : [1, 0, 0, 1, 0, 0];
  const P = mul(B, placementMatrix);
  const viewScale = maxScale(P);
  const tpl = inst.tpl;
  const shutter = ((tpl.shutterAngle ?? 180) / 360) * tpl.frameDuration;
  const phase = (((OPTIONS.shutterPhase ?? tpl.shutterPhase) ?? 0) / 360) * tpl.frameDuration;
  for (const item of sceneLayers(inst, kt, et, strict)) {
    const dx = layerOffsets ? layerOffsets[item.L.index] || 0 : 0;
    const PL = mul(P, T(dx, 0));
    let K = 1;
    // AE: se al tempo del frame il layer non ha glifi visibili, il frame resta vuoto (verificato sui GT a t=0)
    if (layerHasMB(item.L) && ctx.canvas && hasVisibleGlyphs(inst, item)) {
      const a = itemAt(inst, item.L, item.txt, kt + phase, et + phase, strict);
      const b = itemAt(inst, item.L, item.txt, kt + phase + shutter, et + phase + shutter, strict);
      const d = displacement(inst, a || item, b || item, PL);
      K = Math.max(1, Math.min(maxSamples, Math.ceil(d / 2.5)));
    }
    if (K === 1) {
      const img = renderLayerImage(inst, item, viewScale, q);
      if (img) drawImageAt(ctx, img, mul(PL, item.tr.M), item.tr.opacity / 100);
      continue;
    }
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const { acc, actx } = accumulator(W, H);
    actx.globalCompositeOperation = 'lighter';
    // anteprima: un solo raster (testo + effetti) al tempo del frame, ripetuto con la trasformazione del layer di
    // ciascun campione (sfoca il movimento del layer; le animazioni per carattere restano nitide)
    const shared = q.sharedMotionSamples ? renderLayerImage(inst, item, viewScale, q) : null;
    if (q.sharedMotionSamples && !shared) continue;
    for (let k = 0; k < K; k++) {
      const off = phase + shutter * ((k + 0.5) / K);
      const it = itemAt(inst, item.L, item.txt, kt + off, et + off, strict);
      if (!it) continue;
      const img = shared || renderLayerImage(inst, it, viewScale, q);
      if (!img) continue;
      drawImageAt(actx, img, mul(PL, it.tr.M), it.tr.opacity / 100 / K);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(acc, 0, 0);
    ctx.restore();
  }
}

export function drawInstance(ctx, inst, tInBlock, blockDuration, placement, opts = {}) {
  const { kt, et } = instanceTimes(inst, tInBlock, blockDuration);
  const pm = placement ? placement.matrix : [1, 0, 0, 1, 0, 0];
  const q = QUALITY[opts && opts.quality] || QUALITY.final;
  drawScene(ctx, inst, kt, et, pm, placement ? placement.layerOffsets : null, false, q);
}

// ---------------------------------------------------------------- placement (§8)
// bbox a riposo (kt = et = introEnd) in coordinate comp, per layer
function restBoxes(inst) {
  if (inst.restCache) return inst.restCache;
  inst.restCache = boxesAt(inst, inst.tpl.timing.introEnd);
  return inst.restCache;
}

// bbox (coordinate comp) dei layer al tempo t; ax = x comp del punto di ancoraggio
function boxesAt(inst, t, texts = inst.texts, useFit = true) {
  const boxes = [];
  for (const item of sceneLayers(inst, t, t, false, texts, useFit)) {
    const frame = computeTextFrame(item.L, item.txt, item.pctx, inst.layoutCaches.get(item.L.index));
    const glyphs = frame.glyphs.map((g) => ({ ...g, blur: 0, sw: g.sw, opacity: Math.max(g.opacity, 0) }));
    const bb = glyphBounds(item.L.text, glyphs.filter((g) => g.opacity > 0.01));
    if (!bb) continue;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of [[bb.x, bb.y], [bb.x + bb.w, bb.y], [bb.x, bb.y + bb.h], [bb.x + bb.w, bb.y + bb.h]]) {
      const [X, Y] = apply(item.tr.M, x, y);
      x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
    }
    const an = evalP(item.L.transform.anchor, item.pctx) || [0, 0, 0];
    const ax = apply(item.tr.M, an[0], an[1])[0];
    boxes.push({ index: item.L.index, x0, y0, x1, y1, ax });
  }
  return boxes;
}

// ---------------------------------------------------------------- adattamento al testo dell'utente
// Un layer il cui testo nuovo (a riposo) è più largo di quello originale viene rimpicciolito attorno al suo punto
// di ancoraggio quanto basta per restare dentro la larghezza originale del gruppo +10% (5% per lato) e per non
// invadere i layer vicini sulla stessa riga; minimo 45%. Gli echi dello stesso slot ricevono lo stesso fattore.
// Con i testi originali (o testi non più larghi) il fattore è 1: rendering identico ai GT.
export const FIT = { enabled: true, groupMargin: 0.05, minScale: 0.45, neighborGapKeep: 0.3 };
function computeFit(inst) {
  inst.fit = new Map();
  if (!FIT.enabled || !inst.pieces) return;
  const tpl = inst.tpl;
  const t = tpl.timing.introEnd;
  const origTexts = new Map(tpl.layers.map((L) => [L.index, L.text.text]));
  let changed = !!inst.styles;
  for (const [i, txt] of inst.texts) if (txt != null && txt !== origTexts.get(i)) changed = true;
  if (!changed) return;
  const ob = new Map(boxesAt(inst, t, origTexts, false).map((b) => [b.index, b]));
  const nb = boxesAt(inst, t, inst.texts, false);
  if (!ob.size || !nb.length) return;
  let gx0 = Infinity, gx1 = -Infinity;
  for (const b of ob.values()) { gx0 = Math.min(gx0, b.x0); gx1 = Math.max(gx1, b.x1); }
  const m = FIT.groupMargin * (gx1 - gx0);
  const nbm = new Map(nb.map((b) => [b.index, b]));
  const drawn = new Set(nb.map((b) => b.index));
  const raw = new Map();
  for (const n of nb) {
    const o = ob.get(n.index);
    if (!o) continue;
    if (n.x1 - n.x0 <= o.x1 - o.x0 + 0.5) continue;
    let lo = gx0 - m, hi = gx1 + m;
    const ho = o.y1 - o.y0, wo = o.x1 - o.x0;
    for (const q of ob.values()) {
      if (q.index === o.index || !drawn.has(q.index)) continue;
      if (sameSlot(tpl, q.index, o.index)) continue;
      const ov = Math.min(o.y1, q.y1) - Math.max(o.y0, q.y0);
      if (ov < 0.3 * Math.min(ho, q.y1 - q.y0)) continue;
      const dc = (q.x0 + q.x1) / 2 - (o.x0 + o.x1) / 2;
      if (Math.abs(dc) < 0.25 * Math.min(wo, q.x1 - q.x0)) continue; // sovrapposti/centrati: solo il limite di gruppo
      // limite rispetto al box NUOVO del vicino (che può essersi accorciato: TXT11 "place" sopra "LYRICS"):
      // si concede la stessa invasione/distanza dell'originale (distanza positiva ridotta al 30%).
      const qn = nbm.get(q.index) || q;
      if (dc > 0) {
        const gap = q.x0 - o.x1;
        hi = Math.min(hi, Math.max(o.x1, qn.x0 - (gap > 0 ? FIT.neighborGapKeep * gap : gap)));
      } else {
        const gap = o.x0 - q.x1;
        lo = Math.max(lo, Math.min(o.x0, qn.x1 + (gap > 0 ? FIT.neighborGapKeep * gap : gap)));
      }
    }
    let f = 1;
    const ax = Math.min(Math.max(n.ax, n.x0), n.x1);
    if (n.x1 > hi + 0.5) f = Math.min(f, n.x1 - ax > 1e-6 ? (hi - ax) / (n.x1 - ax) : 1);
    if (n.x0 < lo - 0.5) f = Math.min(f, ax - n.x0 > 1e-6 ? (ax - lo) / (ax - n.x0) : 1);
    if (!(f > 0)) f = FIT.minScale;
    raw.set(n.index, Math.max(FIT.minScale, Math.min(1, f)));
  }
  for (const slot of tpl.slots) {
    let f = 1;
    for (const li of slot.layers) if (raw.has(li)) f = Math.min(f, raw.get(li));
    if (f < 1) for (const li of slot.layers) inst.fit.set(li, f);
  }
}
function sameSlot(tpl, a, b) {
  return tpl.slots.some((s) => s.layers.includes(a) && s.layers.includes(b));
}

export function computePlacement(inst, frameW, frameH, position = 'center', align = 'center') {
  const key = `${frameW}|${frameH}|${position}|${align}`;
  const cached = inst.placementCache.get(key);
  if (cached) return cached;
  const boxes = restBoxes(inst);
  const layerOffsets = {};
  let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
  for (const b of boxes) { gx0 = Math.min(gx0, b.x0); gy0 = Math.min(gy0, b.y0); gx1 = Math.max(gx1, b.x1); gy1 = Math.max(gy1, b.y1); }
  if (!boxes.length) { gx0 = 960; gx1 = 960; gy0 = 540; gy1 = 540; }
  // allineamento sinistra/destra: ogni riga (layer che si sovrappongono in verticale) viene traslata come un blocco
  if ((align === 'left' || align === 'right') && boxes.length) {
    const rows = [];
    for (const b of [...boxes].sort((a, c) => a.y0 - c.y0)) {
      const h = b.y1 - b.y0;
      const row = rows.find((r) => Math.min(r.y1, b.y1) - Math.max(r.y0, b.y0) > 0.5 * Math.min(h, r.y1 - r.y0));
      if (row) { row.items.push(b); row.y0 = Math.min(row.y0, b.y0); row.y1 = Math.max(row.y1, b.y1); row.x0 = Math.min(row.x0, b.x0); row.x1 = Math.max(row.x1, b.x1); }
      else rows.push({ items: [b], y0: b.y0, y1: b.y1, x0: b.x0, x1: b.x1 });
    }
    for (const r of rows) {
      const dx = align === 'left' ? gx0 - r.x0 : gx1 - r.x1;
      for (const b of r.items) layerOffsets[b.index] = dx;
    }
    // echi senza box (es. invisibili a riposo) seguono il loro slot
    for (const slot of inst.tpl.slots) {
      const known = slot.layers.find((li) => li in layerOffsets);
      if (known != null) for (const li of slot.layers) if (!(li in layerOffsets)) layerOffsets[li] = layerOffsets[known];
    }
  }
  const bw = gx1 - gx0, bh = gy1 - gy0;
  let s = frameW / 1920;
  if (bw * s > 0.9 * frameW) s = (0.9 * frameW) / bw;
  if (bh * s > 0.9 * frameH) s = Math.min(s, (0.9 * frameH) / bh);
  let tx, ty;
  if (align === 'left') tx = 0.06 * frameW - gx0 * s;
  else if (align === 'right') tx = 0.94 * frameW - gx1 * s;
  else tx = frameW / 2 - 960 * s;
  // con "centro" la comp resta centrata; se il gruppo esce dai margini lo si rientra
  if (align === 'center') {
    const l = gx0 * s + tx, r = gx1 * s + tx;
    if (l < 0.05 * frameW) tx += 0.05 * frameW - l;
    else if (r > 0.95 * frameW) tx -= r - 0.95 * frameW;
  }
  const vertical = frameH > frameW;
  if (position === 'top') ty = 0.14 * frameH - gy0 * s;
  else if (position === 'bottom') ty = (vertical ? 0.78 : 0.88) * frameH - gy1 * s;
  else ty = frameH / 2 - ((gy0 + gy1) / 2) * s;
  const matrix = [s, 0, 0, s, tx, ty];
  const bbox = { x: gx0 * s + tx, y: gy0 * s + ty, w: bw * s, h: bh * s };
  const res = { matrix, layerOffsets, bbox, scale: s };
  inst.placementCache.set(key, res);
  return res;
}

// ---------------------------------------------------------------- harness
const harnessInst = new Map();
export function renderTemplateFrame(ctx, templateId, t, pieces = null) {
  const key = templateId + '|' + JSON.stringify(pieces);
  let inst = harnessInst.get(key);
  if (!inst) {
    inst = createInstance(templateId, pieces);
    harnessInst.set(key, inst);
  }
  // visibilità AE stretta (in <= t < out), come i frame di riferimento
  drawScene(ctx, inst, t, t, [1, 0, 0, 1, 0, 0], null, true);
}

/** Lettere visibili al tempo (tInBlock, blockDuration), in coordinate comp: [{layer, i, pts}] */
export function letterBoxes(inst, tInBlock, blockDuration) {
  const { kt, et } = instanceTimes(inst, tInBlock, blockDuration), out = [];
  for (const item of sceneLayers(inst, kt, et)) {
    const frame = computeTextFrame(item.L, item.txt, item.pctx, inst.layoutCaches.get(item.L.index));
    for (const q of letterQuads(item.L.text, frame.glyphs)) out.push({ layer: item.L.index, i: q.i, pts: q.pts.map(([x, y]) => apply(item.tr.M, x, y)) });
  }
  return out;
}
/** Secondo del blocco in cui l'animazione d'entrata è finita (tutte le lettere al loro posto). */
export function restTime(inst, D) {
  const ie = inst.tpl.timing.introEnd;
  return D >= inst.tpl.duration ? ie : Math.min(ie, OPTIONS.shortIntroFrac * D);
}
export { keyValue, evalP };
