import { E, clamp, lerp, prog, smooth, spring, decay, rnd, rr, noise, order, css, hex, mixc, line, balance, nRows, stack, grow, inkBox, capH, PI2 } from './kit.js';
import { star } from './presets-b.js';

const W1 = [1, 1, 1], BLK = [0, 0, 0];
const number = (sc) => { let n = 0, w = 0; for (const r of sc.rows) { r.w0 = w; w += r.words.length; for (const g of r.g) g.n = n++; } sc.n = n; sc.nw = w; return sc; };
const rowsText = (k, x, sc, f, base) => { for (const r of sc.rows) k.text(x, r, r.x, r.y, f || ((g) => ({ fill: g.color || W1 })), base); };

// colonne in cui il fondo della lettera ha inchiostro: da li' partono le colature (0..1 della larghezza)
const FEET = new Map();
function feet(font, ch) {
  const key = font + ch; let v = FEET.get(key); if (v) return v;
  const c = new OffscreenCanvas(160, 160), x = c.getContext('2d', { willReadFrequently: true }); x.font = `100px "${font}"`; x.textBaseline = 'alphabetic';
  const w = Math.max(2, Math.ceil(x.measureText(ch).width)); x.fillText(ch, 20, 120);
  const d = x.getImageData(20, 0, Math.min(w, 140), 160).data, W = Math.min(w, 140); v = [];
  let bot = 0; for (let y = 159; y > 0 && !bot; y--) for (let i = 0; i < W; i++) if (d[(y * W + i) * 4 + 3] > 128) { bot = y; break; }
  for (let i = 0; i < W; i++) { let a = 0; for (let y = bot - 5; y <= bot; y++) a = Math.max(a, d[(y * W + i) * 4 + 3]); if (a > 128) v.push((i + 0.5) / w); }
  if (!v.length) v = [0.5];
  FEET.set(key, v); return v;
}
function drips(sc, seed, dens = 0.62, len = 1) {
  const out = [], last = sc.rows[sc.rows.length - 1]; for (const r of sc.rows) for (const g of r.g) { if (rnd(g.n, seed, 41) > dens) continue; const f = feet(g.font, g.ch), m = rnd(g.n, 43, seed) > 0.72 ? 2 : 1;
    for (let j = 0; j < m; j++) { const u = f[Math.floor(rnd(g.n, j, seed, 42) * f.length)]; out.push({ x: r.x + g.x + u * g.a, y: r.y, L: (r === last ? r.size * rr(0.18, 0.95, g.n, j, seed, 44) * len : r.size * rr(0.08, 0.24, g.n, j, seed, 44)), w: r.size * rr(0.030, 0.055, g.n, j, seed, 45), t: rr(0, 0.5, g.n, j, seed, 46), v: rr(0.7, 1.5, g.n, j, 47), c: g }); } }
  return out;
}

// --------------------------------------------------------------------------------------------- GHIACCIO
const GHIACCIO = {
  id: 'ghiaccio', mat: true, name: 'Ghiaccio', dur: 2.4, intro: 1.1, demo: 'diamanti al collo',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 8, two: 18, three: 32 }), 'ArchivoBlack', {}), 'ArchivoBlack', { W: 1020, max: 300, min: 110, gap: 0.16, track: 0.005, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 90, 90), q = sc.rows[0].cap, L = k.layer(box, (x) => rowsText(k, x, sc)), u = prog(t, 0, 1.0);
    const T = k.gl('ice', box, { uA: L, uB: k.soft(L, q * 0.03), uC: k.soft(L, q * 0.08) }, { uT: et, uK: q, uU: u, uM: sc.w });
    k.put(ctx, k.blur(T, 24, { tint: hex('#4fb8ff') }), { op: 'lighter', a: 0.55 });
    k.put(ctx, k.blur(T, 7, { tint: hex('#bfe9ff') }), { op: 'lighter', a: 0.35 }); k.put(ctx, T);
    if (et > 0.35) for (let i = 0; i < 9; i++) { const per = 0.95, ph = (et / per + i * 0.137) % 1, n = Math.floor(et / per + i * 0.137); if (ph > 0.42) continue; const r = sc.rows[Math.floor(rnd(n, i, 2) * sc.rows.length)], g = r.g[Math.floor(rnd(n, i) * r.g.length)]; star(ctx, r.x + g.x + g.a * rr(0.12, 0.88, n, i, 4), r.y - r.cap * rr(0.1, 1, n, i, 6), q * rr(0.22, 0.55, n, i, 5) * Math.sin(Math.PI * ph / 0.42), 1, W1); }
  },
};

// --------------------------------------------------------------------------------------------- FUMO
const FUMO = {
  id: 'fumo', flat: true, name: 'Fumo', dur: 2.6, intro: 1.5, demo: 'fumo nella stanza',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 11, two: 24, three: 40, max: 3 }), 'PlayfairI800', { caps: false }), 'PlayfairI800', { W: 1080, max: 270, min: 110, gap: 0.40, caps: false, justify: false, track: -0.02, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 260, 250), L = k.layer(box, (x) => rowsText(k, x, sc));
    const T = k.gl('smoke', box, { uA: L, uB: k.soft(L, 9), uC: k.soft(L, 24) }, { uT: et, uU: prog(t, 0, 1.5), uK: sc.w });
    k.put(ctx, T);
  },
};

// --------------------------------------------------------------------------------------------- TERMICO
const TERMICO = {
  id: 'termico', mat: true, name: 'Termico', dur: 2.4, intro: 0.9, demo: 'sangue caldo',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 8, two: 18, three: 32 }), 'ArchivoExp900', {}), 'ArchivoExp900', { W: 1080, max: 250, min: 100, gap: 0.14, track: -0.02, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 130, 130), L = k.layer(box, (x) => rowsText(k, x, sc));
    k.put(ctx, k.gl('thermal', box, { uA: L, uB: k.soft(L, 8), uC: k.soft(L, 34) }, { uT: et, uU: smooth(prog(t, 0, 0.9)) }));
  },
};

// --------------------------------------------------------------------------------------------- COLATA
const COLATA = {
  id: 'colata', name: 'Colata', dur: 2.6, intro: 1.3, demo: 'cola dal bicchiere',
  make(k, words, inst) { const sc = number(stack(balance(words, nRows(words, { one: 8, two: 18, three: 32 }), 'TitanOne', {}), 'TitanOne', { W: 1000, max: 290, min: 110, gap: 0.2, track: 0.01, style: inst.style })); sc.dr = drips(sc, k.seed + 2, 0.85, 1.05); return sc; },
  draw(k, ctx, sc, t, et) {
    const box = [sc.box[0] - 70, sc.box[1] - 70, sc.box[2] + 70, sc.box[3] + 330], u = E.outQ(prog(t, 0, 0.75));
    const L = k.layer(box, (x) => {
      rowsText(k, x, sc, (g) => { const v = E.out(prog(t, 0.02 * g.n, 0.02 * g.n + 0.6)); return { fill: g.color || W1, sy: lerp(0.35, 1, v), sx: lerp(1.25, 1, v), py: 1, dy: (1 - v) * -90, a: clamp(v * 3) }; });
      x.lineCap = 'round';
      for (const d of sc.dr) { const q = Math.max(0, et - 0.45 - d.t), l = d.L * (1 - Math.exp(-0.95 * q * d.v)) ; if (l < 2) continue; x.strokeStyle = css(d.c.color || W1); x.fillStyle = x.strokeStyle; const w = d.w * 1.5; x.beginPath(); x.moveTo(d.x - w * 1.5, d.y - w); x.quadraticCurveTo(d.x - w * 0.5, d.y + w * 0.4, d.x - w * 0.42, d.y + Math.min(l, w * 3)); x.lineTo(d.x - w * 0.42, d.y + l); x.lineTo(d.x + w * 0.42, d.y + l); x.lineTo(d.x + w * 0.42, d.y + Math.min(l, w * 3)); x.quadraticCurveTo(d.x + w * 0.5, d.y + w * 0.4, d.x + w * 1.5, d.y - w); x.closePath(); x.fill(); x.beginPath(); x.ellipse(d.x, d.y + l, w * 0.74, w * 0.98, 0, 0, PI2); x.fill(); }
    });
    const R = lerp(26, 4.2, u), q = sc.rows[0].cap;
    const T = k.gl('goo', box, { uA: L, uB: k.soft(L, R), uC: k.soft(L, q * 0.055), uD: k.soft(L, q * 0.12) }, { uT: et, uK: q, uU: u, c1: k.As(['#ff3fd0', '#5a12d6'])[1], c2: k.A('#ff3fd0') });
    k.put(ctx, k.blur(T, 26), { op: 'lighter', a: 0.45 }); k.put(ctx, T);
  },
};

// --------------------------------------------------------------------------------------------- VHS
const VHS = {
  id: 'vhs', flat: true, name: 'VHS', dur: 2.4, intro: 0.8, demo: 'ricordi dell’estate',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 10, two: 22, three: 38, max: 3 }), 'BarlowCondI800', {}), 'BarlowCondI800', { W: 1020, max: 300, min: 120, gap: 0.12, track: -0.005, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 170, 90), L = k.layer(box, (x) => rowsText(k, x, sc));
    k.put(ctx, k.gl('vhs', box, { uA: L, uB: k.soft(L, 7) }, { uT: et, uU: prog(t, 0, 0.8) }));
  },
};

// --------------------------------------------------------------------------------------------- GLITCH
const GLITCH = {
  id: 'glitch', name: 'Glitch', dur: 2.2, intro: 0.6, demo: 'fuori controllo',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 8, two: 18, three: 32 }), 'Unbounded900', {}), 'Unbounded900', { W: 1100, max: 230, min: 90, gap: 0.16, track: -0.03, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    let b = clamp(1 - et / 0.5) * 1.0; for (const [a, l, m] of [[0.95, 0.16, 0.8], [1.22, 0.07, 0.5], [1.86, 0.18, 0.9]]) { const c = et % 2.4; if (c >= a && c < a + l) b = Math.max(b, m); }
    const box = grow(sc.box, 220, 90), L = k.layer(box, (x) => rowsText(k, x, sc));
    k.put(ctx, k.gl('glitch', box, { uA: L }, { uT: et, uK: b, uU: prog(t, 0, 0.42), c1: hex('#00f0ff'), c2: hex('#ff0f5b') }));
  },
};

// --------------------------------------------------------------------------------------------- PIXEL
const PIXEL = {
  id: 'pixel', name: 'Pixel', dur: 2.2, intro: 1.0, demo: 'livello finale',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 8, two: 17, three: 30 }), 'Silkscreen700', {}), 'Silkscreen700', { W: 1040, max: 230, min: 90, gap: 0.24, style: inst.style, justify: false })); },
  draw(k, ctx, sc, t, et) {
    const cell = sc.rows[0].size / 8, c = cell, box = grow(sc.box, cell * 5, cell * 6);
    const L = k.layer(box, (x) => rowsText(k, x, sc)), f = Math.floor(et * 15) / 15;
    const u = Math.floor(prog(t, 0, 0.95) * 14) / 14, r0 = sc.rows[0];
    k.put(ctx, k.gl('pixel', box, { uA: L }, { uT: f, uK: c, uU: u, uM: sc.w, uN: sc.h, c1: hex('#2bff4d'), c2: hex('#00c2ff') }));
  },
};

// --------------------------------------------------------------------------------------------- SPRAY
const SPRAY = {
  id: 'spray', mat: true, name: 'Spray', dur: 2.6, intro: 1.4, demo: 'sui muri della zona',
  make(k, words, inst) { const sc = number(stack(balance(words, nRows(words, { one: 9, two: 20, three: 36, max: 3 }), 'Sedgwick', { caps: false }), 'Sedgwick', { W: 1100, max: 330, min: 130, gap: 0.16, caps: true, style: inst.style, justify: false })); sc.dr = drips(sc, k.seed + 5, 0.6, 0.9); return sc; },
  draw(k, ctx, sc, t, et) {
    const RED = k.A('#ff1430'), box = [sc.box[0] - 160, sc.box[1] - 130, sc.box[2] + 160, sc.box[3] + 330], n = sc.rows.length;
    const L = k.layer(box, (x) => rowsText(k, x, sc, (g) => ({ fill: g.color || W1 })));
    // la bomboletta passa riga per riga: maschera morbida che avanza
    const M = k.layer(box, (x) => { sc.rows.forEach((r, i) => { const u = prog(t, (i / n) * 1.0, ((i + 1) / n) * 1.0 + 0.06); if (u <= 0) return; const px = lerp(r.x - 60, r.x + r.w + 120, E.io(u) * 0.35 + u * 0.65), R = r.cap * 0.95; x.save(); x.fillStyle = '#fff'; x.filter = `blur(${(r.cap * 0.17 * k.d).toFixed(1)}px)`; x.beginPath(); x.rect(r.x - 300, r.y - r.cap * 1.5, px - r.x + 300 - R * 0.35, r.cap * 2.1); x.ellipse(px - R * 0.35, r.y - r.cap * 0.45, R * 0.5, R * 1.05, 0, 0, PI2); x.fill(); x.restore(); }); }, k.d * 0.5);
    const T = k.gl('spray', box, { uA: L, uB: k.soft(L, sc.rows[0].cap * 0.036), uC: k.soft(L, sc.rows[0].cap * 0.15), uD: M }, { uT: et, uK: sc.rows[0].cap, c1: RED });
    k.put(ctx, T);
    for (const d of sc.dr) { const row = sc.rows.findIndex((r) => r.y === d.y), t0 = ((row + (d.x - sc.rows[row].x) / sc.rows[row].w) / n) * 1.0 + 0.12 + d.t * 0.3, q = et - t0; if (q <= 0) continue; const l = d.L * (1 - Math.exp(-1.15 * q * d.v)); if (l < 3) continue; ctx.strokeStyle = css(d.c.color || RED); ctx.lineCap = 'round'; ctx.lineWidth = d.w * 0.72; ctx.beginPath(); ctx.moveTo(d.x, d.y - 8); ctx.lineTo(d.x, d.y + l); ctx.stroke(); ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.ellipse(d.x, d.y + l, d.w * 0.56, d.w * 0.8, 0, 0, PI2); ctx.fill(); }
  },
};

// --------------------------------------------------------------------------------------------- RAGGI
const RAGGI = {
  id: 'raggi', name: 'Raggi', dur: 2.8, intro: 1.4, demo: 'oltre il cielo',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 12, two: 26, three: 42, max: 3 }), 'Gloock', {}), 'Gloock', { W: 1080, max: 230, min: 100, gap: 0.26, track: 0.02, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 520, 380), u = prog(t, 0, 1.4), L = k.layer(box, (x) => rowsText(k, x, sc), k.d * 0.75);
    const lx = lerp(-sc.w * 0.62, sc.w * 0.5, smooth(prog(et, 0, 2.6))), S = k.gl('rays', box, { uA: L }, { uT: et, uP: [lx, -40, 0, 0], uU: u, c1: k.A('#ffcf8a') }, k.d * 0.5);
    k.put(ctx, S, { op: 'lighter', a: 1 });
    rowsText(k, ctx, sc, (g) => { const v = smooth(prog(t, 0.25 + g.n * 0.02, 0.95 + g.n * 0.02)); return { a: v, fill: g.color || mixc([1, 0.86, 0.66], W1, v) }; });
  },
};

// --------------------------------------------------------------------------------------------- BRUCIA
const BRUCIA = {
  id: 'brucia', name: 'Brucia', dur: 2.4, intro: 1.4, demo: 'brucio le tappe',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 9, two: 20, three: 34, max: 3 }), 'PirataOne', { caps: false, title: true }), 'PirataOne', { W: 1040, max: 360, min: 140, gap: 0.24, caps: false, title: true, justify: false, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 110, 150), L = k.layer(box, (x) => rowsText(k, x, sc)), u = prog(t, 0, 1.4);
    const T = k.gl('burn', box, { uA: L, uB: k.soft(L, 6) }, { uT: et, uU: u, uK: sc.w });
    k.put(ctx, k.blur(T, 22), { op: 'lighter', a: 0.55 * (1 - 0.65 * u) }); k.put(ctx, T);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 40; i++) { const t0 = rr(0.05, 1.3, i, 1), q = et - t0, life = rr(0.6, 1.3, i, 2); if (q < 0 || q > life) continue; const v = q / life, x = lerp(-sc.w / 2, sc.w / 2, clamp(t0 / 1.3 + rr(-0.14, 0.14, i, 3))) + noise(q * 2.4 + i, i) * 50, y = rr(-0.5, 0.5, i, 4) * sc.h - q * rr(110, 260, i, 5); ctx.fillStyle = css(mixc(hex('#fff0b0'), hex('#ff4a00'), v), (1 - v) * 0.95); ctx.beginPath(); ctx.arc(x, y, rr(1.4, 4.2, i, 6) * (1 - v * 0.6), 0, PI2); ctx.fill(); }
    ctx.restore();
  },
};

// --------------------------------------------------------------------------------------------- RETINO
const RETINO = {
  id: 'retino', name: 'Retino', dur: 2.2, intro: 1.0, demo: 'prima pagina',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 7, two: 16, three: 30 }), 'BowlbyOne', {}), 'BowlbyOne', { W: 1060, max: 330, min: 110, gap: 0.14, track: -0.01, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 60, 60), L = k.layer(box, (x) => rowsText(k, x, sc));
    k.put(ctx, k.gl('dots', box, { uA: L, uB: k.soft(L, 5) }, { uT: et, uU: prog(t, 0, 1.0), uK: 21, uM: sc.w, c1: hex('#ff1a2e') }));
  },
};

// --------------------------------------------------------------------------------------------- SCIA
const SCIA = {
  id: 'scia', name: 'Scia', dur: 2.0, intro: 1.0, demo: 'più veloce di tutti',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 9, two: 20, three: 36, max: 3 }), 'MonaExp900', {}), 'MonaExp900', { W: 1120, max: 250, min: 100, gap: 0.12, track: -0.03, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = [-960, sc.box[1] - 40, 960, sc.box[3] + 40];
    const L = k.layer(box, (x) => { x.save(); x.transform(1, 0, -0.16, 1, 0, 0); rowsText(k, x, sc); x.restore(); });
    const n = sc.rows.length; sc.rows.forEach((r, i) => { const u = E.io(prog(t, i * 0.10, i * 0.10 + 0.62)), y0 = r.y - r.asc - 6, y1 = r.y + r.desc + 6, b = [-960, y0, 960, y1];
      const S = { c: L.c, x0: L.x0, y0: L.y0, w: L.w, h: L.h };
      const hold = smooth(prog(et, i * 0.1 + 0.75, i * 0.1 + 1.15));      // finito l'ingresso resta una scia sottile dietro al testo
      if (hold > 0) k.put(ctx, k.gl('trail', b, { uA: S }, { uT: et + i * 3, uP: [r.x + r.il + r.size * 0.16, i % 2 ? 1 : -1, r.x + r.ir - r.size * 0.16, 0], c1: k.As(['#ff1d3c', '#ff7a18'])[0], c2: k.As(['#ff1d3c', '#ff7a18'])[1] }), { a: 0.75 * hold });
      k.put(ctx, k.gl('slit', b, { uA: S }, { uT: et, uU: u, uP: [r.x + r.il - 40, r.x + r.ir + 60, i % 2, prog(t, i * 0.10 + 0.40, i * 0.10 + 0.92)], c1: k.As(['#ff1d3c', '#ff7a18'])[0], c2: k.As(['#ff1d3c', '#ff7a18'])[1] })); });
  },
};

// --------------------------------------------------------------------------------------------- FULMINE
function bolt(x0, y0, x1, y1, seed, rough = 0.22, n = 6) {
  let p = [[x0, y0], [x1, y1]], amp = Math.hypot(x1 - x0, y1 - y0) * rough;
  for (let i = 0; i < n; i++) { const q = [p[0]]; for (let j = 0; j < p.length - 1; j++) { const a = p[j], b = p[j + 1], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, o = (rnd(seed, i, j) - 0.5) * 2 * amp; q.push([(a[0] + b[0]) / 2 - (dy / l) * o, (a[1] + b[1]) / 2 + (dx / l) * o], b); } p = q; amp *= 0.52; }
  return p;
}
const FULMINE = {
  id: 'fulmine', name: 'Fulmine', dur: 2.2, intro: 0.8, demo: 'alta tensione',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 7, two: 16, three: 30 }), 'SairaXC900', {}), 'SairaXC900', { W: 940, max: 420, min: 140, gap: 0.1, track: 0.01, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const [C, C2] = k.As(['#3d7bff', '#9fd0ff']), box = grow(sc.box, 150, 150), f = Math.floor(et * 20);
    const act = (i) => { const per = [0.62, 0.81, 0.97, 1.13][i % 4], q = (et + i * 0.31) % per; return q < 0.17 ? 1 - q / 0.22 : 0; };
    let e = 0; for (let i = 0; i < 4; i++) e = Math.max(e, act(i)); const st = et < 0.5 ? 1 : 0; e = Math.max(e, st * (rnd(f, 3) > 0.35 ? 1 : 0.3));
    const L = k.layer(box, (x) => rowsText(k, x, sc, (g) => { const a = rr(0, 0.42, g.n, 8, k.seed); if (t < a) return null; const q = t - a; return { fill: g.color || W1, a: q < 0.22 ? (rnd(g.n, f, 5) > 0.4 ? 1 : 0.12) : 1, dx: q < 0.22 ? rr(-10, 10, g.n, f) : 0 }; }));
    const Z = k.layer(box, (x) => { x.lineJoin = 'round'; x.lineCap = 'round';
      const draw = (p, w) => { x.beginPath(); p.forEach((q, i) => (i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.lineWidth = w; x.stroke(); };
      for (let i = 0; i < 5; i++) { const a = i < 4 ? act(i) : 0, on = a > 0 || (st && rnd(f, i, 6) > 0.35); if (!on) continue; const n = Math.floor(et * (i % 2 ? 24 : 18)) + i * 100, r = sc.rows[i % sc.rows.length], s = i % 2 ? 1 : -1, y = r.y - r.cap * rr(0, 1, n, i, 7), x0 = -sc.w / 2 - rr(20, 110, i, Math.floor(n / 4)), x1 = sc.w / 2 + rr(20, 110, i, Math.floor(n / 4), 2); x.strokeStyle = css(W1, Math.max(0.35, a || 0.8)); const p = bolt(x0, y, x1, r.y - r.cap * rr(0, 1, n, i, 8), n, 0.11, 7); draw(p, 4.6);
        for (let b = 0; b < 3; b++) { const m = p[Math.floor(rr(0.12, 0.88, n, b, 9) * p.length)]; x.strokeStyle = css(W1, 0.55 * Math.max(0.35, a || 0.8)); draw(bolt(m[0], m[1], m[0] + rr(-170, 170, n, b, 10), m[1] + s * rr(60, 190, n, b, 11), n + b * 7, 0.2, 5), 2.2); } }
    });
    k.glow(ctx, L, C, 16, 0.28 + 0.75 * e, { layers: 2 }); k.put(ctx, L);
    k.put(ctx, k.blur(Z, 13, { tint: C }), { op: 'lighter', a: 1 }); k.put(ctx, k.blur(Z, 4, { tint: C2 }), { op: 'lighter', a: 1 }); k.put(ctx, Z, { op: 'lighter' });
  },
};

export const D = [GHIACCIO, FUMO, TERMICO, COLATA, VHS, GLITCH, PIXEL, SPRAY, RAGGI, BRUCIA, RETINO, SCIA, FULMINE];
