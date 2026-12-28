import { E, clamp, lerp, prog, smooth, spring, decay, rnd, rr, noise, order, css, hex, mixc, line, balance, nRows, stack, grow, inkBox, capH, PI2 } from './kit.js';

const W1 = [1, 1, 1], BLK = [0, 0, 0];
const wordBox = (r, j) => { const gs = r.g.filter((g) => g.w === j); const a = gs[0], b = gs[gs.length - 1]; return { gs, x0: r.x + a.x, x1: r.x + b.x + b.a, cx: r.x + (a.x + b.x + b.a) / 2 }; };
const number = (sc) => { let n = 0; for (const r of sc.rows) for (const g of r.g) g.n = n++; sc.n = n; let w = 0; for (const r of sc.rows) { r.w0 = w; w += r.words.length; } sc.nw = w; return sc; };

// --------------------------------------------------------------------------------------------- TAGLIO
const TAGLIO = {
  id: 'taglio', name: 'Taglio', dur: 2.0, intro: 1.0, demo: 'sangue freddo',
  make(k, words, inst) {
    return number(stack(balance(words, nRows(words, { one: 8, two: 18, three: 32, max: 3 }), 'ArchivoExp900', {}), 'ArchivoExp900', { W: 1180, max: 300, min: 110, gap: 0.1, track: -0.03, style: inst.style }));
  },
  draw(k, ctx, sc, t, et) {
    const red = k.A('#ff1226'), cutT = 0.42, ang = -0.23;
    const u = prog(t, 0, 0.3), e = E.out(u), q = t - cutT;
    const v = q <= 0 ? 0 : E.snap(prog(q, 0, 0.42)), dr = 0.012 * et;
    const c = Math.cos(ang), s = Math.sin(ang), R = 1400;
    const sh = q > 0 ? decay(q, 14) * 14 : 0;
    const body = (x, up, col) => {
      const L = k.layer(grow(sc.box, 90, 90), (y) => {
        y.save(); const n = up ? -1 : 1, off = (up ? 1 : -1) * 30 * v;
        y.translate(off * c + noise(t * 40, 1) * sh, off * s + n * 7 * v + noise(t * 40, 2) * sh);
        const z = 1 + dr; y.scale(z, z);
        for (const r of sc.rows) k.text(y, r, r.x, r.y, (g) => ({ fill: g.color || col, sx: lerp(1.5, 1, e), dx: (1 - e) * (g.x + r.x) * 0.5, a: clamp(u * 3) }));
        y.restore();
        y.globalCompositeOperation = 'destination-in';      // semipiano sopra o sotto la linea di taglio, con bordo morbido
        y.beginPath(); y.moveTo(-R * c, -R * s); y.lineTo(R * c, R * s); y.lineTo(R * c - n * R * s, R * s + n * R * c); y.lineTo(-R * c - n * R * s, -R * s + n * R * c); y.closePath(); y.fillStyle = '#fff'; y.fill();
        y.globalCompositeOperation = 'source-over';
      });
      k.put(x, L);
    };
    if (u < 1) k.mb(ctx, k.view, t, 6, 1 / 60, (x, tt) => { const uu = prog(tt, 0, 0.3), ee = E.out(uu); for (const r of sc.rows) k.text(x, r, r.x, r.y, (g) => ({ fill: g.color || W1, sx: lerp(1.7, 1, ee), dx: (1 - ee) * (g.x + r.x) * 0.7, a: clamp(uu * 3) })); });
    else { body(ctx, true, W1); body(ctx, false, q > 0 ? mixc(W1, red, prog(q, 0, 0.08)) : W1); }
    // lama
    const p = prog(t, cutT - 0.09, cutT + 0.05), f = decay(Math.max(0, q), 9);
    if (p > 0 && f > 0.01) {
      const L = Math.max(760, sc.w * 0.62), a = lerp(-L, L, E.in(clamp(p * 0.9))), b = lerp(-L, L, E.out(p));
      ctx.save(); ctx.rotate(ang); ctx.globalCompositeOperation = 'lighter';
      const x0 = q > 0 ? lerp(a, L, prog(q, 0, 0.25)) : a, x1 = b;
      for (const [h, al, col] of [[46, 0.10, red], [18, 0.32, red], [5, 1, W1]]) {
        const g = ctx.createLinearGradient(-L, 0, L, 0); g.addColorStop(0, css(col, 0)); g.addColorStop(0.5, css(col, al * f)); g.addColorStop(1, css(col, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse((x0 + x1) / 2, 0, Math.abs(x1 - x0) / 2, h * (0.4 + 0.6 * f), 0, 0, PI2); ctx.fill();
      }
      ctx.restore();
    }
  },
};

// --------------------------------------------------------------------------------------------- SIRENA
const SIRENA = {
  id: 'sirena', name: 'Sirena', dur: 2.2, intro: 0.7, demo: 'giro di notte',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 14, two: 26, three: 44, max: 3 }), 'BigShoulders900', {}), 'BigShoulders900', { W: 1120, max: 300, min: 110, gap: 0.14, track: 0.005, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const f = (et * 1.55 + 0.02) % 1, pulse = (x) => { let m = 0; for (const c of [0.02, 0.15, 0.28]) { const d = (x - c) / 0.085; if (d >= 0 && d < 1.5) m = Math.max(m, d < 0.55 ? 1 : Math.exp(-5 * (d - 0.55))); } return m; };
    const on = smooth(prog(t, 0.02, 0.25)), r = (0.24 + 0.76 * pulse(f)) * on, b = (0.24 + 0.76 * pulse((f + 0.5) % 1)) * on;
    const [RED, BLU] = k.As(['#ff0a2a', '#1040ff']);
    const hw = sc.w / 2 + 40;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const [m, col, sx] of [[r, RED, -1], [b, BLU, 1]]) if (m > 0.01) {
      const cx = sx * hw * 0.86, R = 620; const g = ctx.createRadialGradient(cx, 0, 0, cx, 0, R);
      g.addColorStop(0, css(col, 0.78 * m)); g.addColorStop(0.25, css(col, 0.34 * m)); g.addColorStop(1, css(col, 0)); ctx.fillStyle = g; ctx.fillRect(cx - R, -R, 2 * R, 2 * R);
    }
    ctx.restore();
    const box = grow(sc.box, 60, 70), mid = (sc.n - 1) / 2;
    const L = k.layer(box, (x) => { for (const R of sc.rows) k.text(x, R, R.x, R.y, (g) => {
      const d = (Math.abs(g.n - mid) / Math.max(1, mid)) * 0.22, u = prog(t, d, d + 0.34), e = E.back(u);
      return u <= 0 ? null : { sy: e, a: clamp(u * 2.5), fill: g.color || W1, py: 0.5 };
    }); });
    k.glow(ctx, L, RED, 14, r * 0.9, { layers: 2 }); k.glow(ctx, L, BLU, 14, b * 1.0, { layers: 2 });
    // luce che colpisce le lettere dai due lati
    const x = L.x; x.globalCompositeOperation = 'source-atop';
    for (const [m, col, sx] of [[r, RED, -1], [b, BLU, 1]]) if (m > 0.01) { const g = x.createLinearGradient(sx * hw, 0, -sx * hw * 0.35, 0); g.addColorStop(0, css(col, 0.96 * m)); g.addColorStop(0.45, css(col, 0.55 * m)); g.addColorStop(1, css(col, 0)); x.fillStyle = g; x.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]); }
    x.globalCompositeOperation = 'source-over';
    k.put(ctx, L);
  },
};

// --------------------------------------------------------------------------------------------- NASTRO
const NASTRO = {
  id: 'nastro', name: 'Nastro', dur: 2.0, intro: 1.0, demo: 'fuori di testa',
  make(k, words, inst) {
    const sc = number(stack(balance(words, Math.min(4, Math.max(1, nRows(words, { one: 7, two: 14, three: 24 }))), 'ArchivoExp900', {}), 'ArchivoExp900', { W: 960, max: 190, min: 96, gap: 0.46, track: -0.025, style: inst.style }));
    sc.rows.forEach((r, i) => {
      r.px = r.size * 0.3; r.py = r.size * 0.165; r.ang = [-3.2, 2.1, -1.6, 2.6][i % 4]; r.ox = rr(-46, 46, i, k.seed, 3);
      r.edge = [0, 1].map((s) => Array.from({ length: 13 }, (_, j) => rr(-9, 9, j, i, s, k.seed)));
    });
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const [T1, T2] = k.As(['#e8ff14', '#ff1630']), COL = [T1, W1, T2, W1];
    sc.rows.forEach((r, i) => {
      const t0 = i * 0.13, u = prog(t, t0, t0 + 0.42), e = E.out(u); if (u <= 0) return;
      const dir = i % 2 ? -1 : 1, x0 = r.x + r.il - r.px, x1 = r.x + r.ir + r.px, y0 = r.y - r.cap - r.py, y1 = r.y + r.py;
      ctx.save();
      ctx.translate(r.ox + dir * et * 7, 0); ctx.rotate((r.ang * Math.PI) / 180); ctx.transform(1, 0, -0.08, 1, 0, 0);
      const a = dir > 0 ? x0 : lerp(x1, x0, e), b = dir > 0 ? lerp(x0, x1, e) : x1;
      ctx.beginPath(); const H = y1 - y0;
      r.edge[0].forEach((v, j) => { const y = y0 + (H * j) / 12; if (j) ctx.lineTo(a + v, y); else ctx.moveTo(a + v, y); });
      r.edge[1].forEach((v, j) => ctx.lineTo(b + v, y1 - (H * j) / 12)); ctx.closePath();
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 22 * k.d; ctx.shadowOffsetY = 9 * k.d; ctx.fillStyle = css(COL[i % 4]); ctx.fill(); ctx.restore();
      ctx.clip();
      // pieghe della plastica
      ctx.save(); for (let j = 0; j < 7; j++) { const xx = lerp(x0, x1, rnd(j, i, 8)), w = rr(10, 60, j, i, 9); const g = ctx.createLinearGradient(xx, 0, xx + w, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${rr(0.10, 0.34, j, i, 1)})`); g.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = g; ctx.fillRect(xx, y0, w, H); } ctx.restore();
      k.text(ctx, r, r.x, r.y, (g, j) => { const q = E.out(prog(t, t0 + 0.12 + j * 0.018, t0 + 0.5 + j * 0.018)); return { dy: (1 - q) * H * 1.05, fill: g.color || (i % 4 === 2 ? W1 : BLK), k: 0 }; });
      ctx.restore();
    });
  },
};

// --------------------------------------------------------------------------------------------- ELASTICO
const ELASTICO = {
  id: 'elastico', name: 'Elastico', hl: 'row', dur: 2.2, intro: 1.1, demo: 'non mi fermo più',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 11, two: 22, three: 40, max: 3 }), 'Anton', {}), 'Anton', { W: 1060, max: 300, min: 120, gap: 0.13, justify: true, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const G = k.A('#39ff14');
    sc.rows.forEach((r, ri) => {
      const up = ri < sc.rows.length / 2;                 // righe alte: base ferma, tirate verso l'alto; righe basse: al contrario
      k.text(ctx, r, r.x, r.y, (g, i) => {
        const a = i * 0.036 + ri * 0.07, tt = t - a; if (tt <= 0) return null;
        const s = spring(tt, 1.9, 6.2), sy = Math.max(0.05, lerp(5.2, 1, s)), amp = smooth(prog(et, 1.0, 1.8));
        const w = 1 + amp * 0.16 * Math.sin(PI2 * et * 0.95 - i * 0.62 - ri);
        const cap = r.cap, y = up ? 0 : 1;
        return { sy: sy * w, sx: lerp(0.42, 1, clamp(s)), py: up ? 0 : 1, a: clamp(tt * 14), fill: g.color || (ri === sc.rows.length - 1 && sc.rows.length > 1 ? G : W1) };
      });
    });
  },
};

// --------------------------------------------------------------------------------------------- CERCHIATO
function handLoop(b, seed, turns = 1.18) {               // giro di pennarello attorno al riquadro b
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, rx = (b.x1 - b.x0) / 2, ry = (b.y1 - b.y0) / 2, pts = [];
  const N = 90;
  for (let i = 0; i <= N; i++) { const u = i / N, a = -2.3 + u * turns * PI2, gr = 1 + 0.10 * u + 0.035 * noise(u * 5, seed);
    pts.push([cx + Math.cos(a) * rx * gr + noise(u * 9, seed + 1) * 6, cy + Math.sin(a) * ry * gr * (1 + 0.05 * Math.sin(a * 2)) + noise(u * 9, seed + 2) * 5, 0.62 + 0.38 * Math.abs(Math.sin(a + 0.6)) + 0.12 * noise(u * 22, seed + 4)]); }
  return pts;
}
function brush(ctx, pts, u, w, col) {                    // tratto a larghezza variabile, disegnato fino alla frazione u
  const n = Math.max(0, Math.min(pts.length - 1, u * (pts.length - 1))); if (n < 0.5) return;
  const Lp = [], Rp = [];
  for (let i = 0; i <= Math.floor(n); i++) { const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)]; const dx = q[0] - o[0], dy = q[1] - o[1], l = Math.hypot(dx, dy) || 1;
    const e = Math.min(1, i / 4 + 0.25, (n - i) / 5 + 0.3), h = (w / 2) * p[2] * e; Lp.push([p[0] - (dy / l) * h, p[1] + (dx / l) * h]); Rp.unshift([p[0] + (dy / l) * h, p[1] - (dx / l) * h]); }
  ctx.beginPath(); [...Lp, ...Rp].forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fillStyle = css(col); ctx.fill();
}
const CERCHIATO = {
  id: 'cerchiato', name: 'Cerchiato', dur: 2.2, intro: 1.35, demo: 'questa notte è nostra',
  make(k, words, inst) {
    const sc = number(stack(balance(words, nRows(words, { one: 11, two: 26, three: 44, max: 3 }), 'InterTight800', { caps: false }), 'InterTight800', { W: 1000, max: 210, min: 100, gap: 0.42, caps: false, justify: false, track: -0.035, style: inst.style }));
    let best = null; sc.rows.forEach((r) => r.words.forEach((w, j) => { if (!best || w.s.length >= best.len) best = { len: w.s.length, r, j }; }));
    const b = wordBox(best.r, best.j), p = best.r.size;
    sc.hero = best; sc.hb = { x0: b.x0 - p * 0.20, x1: b.x1 + p * 0.20, y0: best.r.y - best.r.cap - p * 0.22, y1: best.r.y + p * 0.25 };
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const RED = k.A('#ff1b2d'), pose = Math.floor(et * 8) % 3;
    for (const r of sc.rows) k.text(ctx, r, r.x, r.y, (g) => {
      const a = (r.w0 + g.w) * 0.12 + g.ci * 0.012, u = prog(t, a, a + 0.4), e = E.out(u);
      return u <= 0 ? null : { dy: (1 - e) * 46, a: clamp(u * 2.6), blur: (1 - e) * 10, fill: g.color || W1 };
    });
    const t0 = Math.min(0.62, sc.nw * 0.12 + 0.06), u = E.io(prog(t, t0, t0 + 0.55));
    if (u > 0) { ctx.save(); ctx.globalCompositeOperation = 'source-over'; brush(ctx, handLoop(sc.hb, 11 + pose * 7, 1.22), u, sc.hero.r.size * 0.115, RED); ctx.restore(); }
    const v = E.out(prog(t, t0 + 0.5, t0 + 0.72));
    if (v > 0) { const y = sc.hb.y1 + sc.hero.r.size * 0.17, w = sc.hb.x1 - sc.hb.x0, pts = []; for (let i = 0; i <= 40; i++) { const q = i / 40; pts.push([sc.hb.x0 + w * (0.12 + 0.74 * q), y + Math.sin(q * 3.1) * -9 + noise(q * 6, pose + 30) * 5, 0.8 + 0.3 * noise(q * 12, pose)]); } brush(ctx, pts, v, sc.hero.r.size * 0.095, RED); }
  },
};

// --------------------------------------------------------------------------------------------- CATENA
const CATENA = {
  id: 'catena', mat: true, name: 'Catena', dur: 2.6, intro: 1.4, demo: 'tutto oro',
  make(k, words, inst) {
    const rows = balance(words, nRows(words, { one: 10, two: 22, three: 40, max: 3 }), 'Anton', {});
    const sc = number(stack(rows, 'Anton', { W: 1060, max: 300, min: 120, gap: 0.62, track: 0.055, justify: false, style: inst.style }));
    sc.y0 = sc.box[1]; sc.box = [sc.box[0] - 30, sc.box[1] - 60, sc.box[2] + 30, sc.box[3]];
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const box = [sc.box[0] - 330, sc.box[1] - 170, sc.box[2] + 330, sc.box[3] + 90];
    const drop = 1 - E.out(prog(t, 0, 0.55)), chain = css(k.gfx ? k.gfx.map((v) => v * 0.98) : W1);
    const L = k.layer(box, (x) => {
      sc.rows.forEach((r, ri) => {
        const y0 = r.y - r.cap - r.size * 0.20, hw = r.w / 2 + 150, sag = r.size * 0.20, dy = -drop * (520 + ri * 90);
        const Y = (px) => y0 - sag + sag * 2 * (1 - (px / hw) ** 2) * 0.5 + dy;
        const g0 = r.g;
        // maglie
        const step = r.size * 0.105; let i = 0;
        for (let px = -hw; px <= hw; px += step * 0.86, i++) {
          const sl = Math.atan2(Y(px + 4) - Y(px - 4), 8), al = 1 - smooth(clamp((Math.abs(px) - hw * 0.72) / (hw * 0.28)));
          x.save(); x.globalAlpha = al; x.translate(px, Y(px)); x.rotate(sl); x.strokeStyle = chain; x.lineWidth = r.size * 0.026;
          if (i % 2) { x.beginPath(); x.ellipse(0, 0, step * 0.62, step * 0.36, 0, 0, PI2); x.stroke(); } else { x.lineWidth = r.size * 0.036; x.lineCap = 'round'; x.beginPath(); x.moveTo(-step * 0.5, 0); x.lineTo(step * 0.5, 0); x.stroke(); }
          x.restore();
        }
        // lettere appese
        g0.forEach((g, j) => {
          const gx = r.x + g.x + g.a / 2, ay = Y(gx), tt = Math.max(0, t - 0.12 - j * 0.02);
          const th = 34 * Math.exp(-2.6 * tt) * Math.cos(PI2 * 1.25 * tt - j * 0.42) + 2.2 * Math.sin(et * 2.3 - j * 0.55);
          x.save(); x.translate(gx, ay); x.rotate((th * Math.PI) / 180);
          const top = y0 + r.size * 0.20 - (y0 - sag + sag * (1 - (gx / hw) ** 2)) ;
          x.strokeStyle = chain; x.lineWidth = r.size * 0.024; x.beginPath(); x.ellipse(0, r.size * 0.075, r.size * 0.042, r.size * 0.075, 0, 0, PI2); x.stroke();
          x.translate(-gx, -ay);
          k.text(x, { ...r, g: [g] }, r.x, r.y + dy + (Y(gx) - dy - y0) , () => ({ fill: g.color || W1 }));
          x.restore();
        });
      });
    });
    const q = sc.rows[0].cap;
    const T = k.gl('gold', box, { uA: L, uB: k.soft(L, q * 0.02), uC: k.soft(L, q * 0.05), uD: k.soft(L, q * 0.11) }, { uT: et, uK: q });
    k.glow(ctx, L, hex('#ff9a1a'), 24, 0.22, { layers: 1 });
    k.put(ctx, T);
    // scintille di luce
    for (let i = 0; i < 6; i++) { const per = 1.15, ph = (et / per + i * 0.29) % 1, a = Math.sin(Math.PI * clamp(ph / 0.34)); if (ph > 0.34 || t < 0.6) continue; const n = Math.floor(et / per + i * 0.29), r = sc.rows[Math.floor(rnd(n, i, 2) * sc.rows.length)], g = r.g[Math.floor(rnd(n, i) * r.g.length)]; star(ctx, r.x + g.x + g.a * rr(0.2, 0.8, n, i, 4), r.y - r.cap * rr(0.25, 0.95, n, i, 6), q * 0.34 * a, a, W1); }
  },
};
export function star(ctx, x, y, R, a, col, rot = 0) {     // bagliore a 4 punte
  if (R < 0.5 || a <= 0.01) return;
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha *= clamp(a);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.5); g.addColorStop(0, css(col, 0.9)); g.addColorStop(0.3, css(col, 0.25)); g.addColorStop(1, css(col, 0)); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, R * 0.5, 0, PI2); ctx.fill();
  ctx.fillStyle = css(col);
  for (const [A, B] of [[R, R * 0.045], [R * 0.045, R * 1.15]]) { ctx.beginPath(); ctx.moveTo(-A, 0); ctx.quadraticCurveTo(0, 0, 0, -B); ctx.quadraticCurveTo(0, 0, A, 0); ctx.quadraticCurveTo(0, 0, 0, B); ctx.quadraticCurveTo(0, 0, -A, 0); ctx.fill(); }
  ctx.beginPath(); ctx.ellipse(0, 0, R, R * 0.016, 0, 0, PI2); ctx.ellipse(0, 0, R * 0.016, R * 1.1, 0, 0, PI2); ctx.fill();
  ctx.restore();
}

// --------------------------------------------------------------------------------------------- ESPLOSIONE
const ESPLOSIONE = {
  id: 'esplosione', name: 'Esplosione', hl: 'row', dur: 2.0, intro: 0.95, demo: 'tutto o niente',
  make(k, words, inst) {
    const sc = number(stack(balance(words, nRows(words, { one: 7, two: 16, three: 30 }), 'SofiaXC900', {}), 'SofiaXC900', { W: 1000, max: 380, min: 130, gap: 0.1, style: inst.style }));
    for (const r of sc.rows) for (const g of r.g) { const a = rnd(g.n, 1, k.seed) * PI2, d = rr(700, 1500, g.n, 2, k.seed); g.sx = Math.cos(a) * d; g.sy = Math.sin(a) * d * 0.62; g.sr = rr(-260, 260, g.n, 3, k.seed); g.ss = rr(1.8, 5.5, g.n, 4, k.seed); g.sd = rr(0, 0.1, g.n, 5, k.seed); }
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const Y = k.A('#ffb300'), hit = 0.56, last = sc.rows[sc.rows.length - 1];
    const one = (x, tt) => { for (const r of sc.rows) k.text(x, r, r.x, r.y, (g) => {
      const u = prog(tt, g.sd, hit + g.sd), e = 1 - (1 - u) ** 3.4, q = 1 - e;
      return { dx: g.sx * q, dy: g.sy * q, r: g.sr * q, s: lerp(1, g.ss, q), a: clamp(u * 6), fill: g.color || (r === last && sc.rows.length > 1 ? Y : W1) };
    }); };
    const q = t - hit, sh = q > 0 ? decay(q, 11) : 0, z = 1 + 0.05 * sh + 0.014 * et;
    ctx.save(); ctx.translate(noise(t * 42, 1) * 16 * sh, noise(t * 42, 2) * 16 * sh); ctx.scale(z, z);
    if (t < hit + 0.1) k.mb(ctx, k.view, t, 9, 1 / 45, one); else one(ctx, t);
    ctx.restore();
    // schegge risucchiate e lampo
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 46; i++) { const u = prog(t, rr(0, 0.22, i, 1), rr(0.3, hit, i, 2)); if (u <= 0 || u >= 1) continue; const a = rnd(i, 3) * PI2, d = rr(500, 1300, i, 4), p = 1 - u ** 1.5, p2 = Math.min(1, p + 0.10), c = Math.cos(a), s = Math.sin(a) * 0.62;
      ctx.strokeStyle = css(i % 3 ? W1 : Y, 0.7 * u); ctx.lineWidth = rr(1.5, 5, i, 5); ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(c * d * p, s * d * p); ctx.lineTo(c * d * p2, s * d * p2); ctx.stroke(); }
    if (q > -0.05) { const f = q < 0 ? 1 + q / 0.05 : decay(q, 9); const R = 900, g = ctx.createRadialGradient(0, 0, 0, 0, 0, R); g.addColorStop(0, `rgba(255,236,190,${0.75 * f})`); g.addColorStop(0.35, `rgba(255,170,40,${0.28 * f})`); g.addColorStop(1, 'rgba(255,140,0,0)'); ctx.fillStyle = g; ctx.scale(1, 0.55); ctx.fillRect(-R, -R, 2 * R, 2 * R); }
    ctx.restore();
  },
};

// --------------------------------------------------------------------------------------------- BLOCCO 3D
const BLOCCO = {
  id: 'blocco', name: 'Blocco 3D', dur: 2.3, intro: 1.1, demo: 'vengo dal basso',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 8, two: 17, three: 30 }), 'DelaGothic', {}), 'DelaGothic', { W: 980, max: 260, min: 100, gap: 0.2, track: -0.02, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const RED = k.A('#ff1a1a'), a = (0.98 + 0.30 * Math.sin(et * 1.9)) , N = k.q === 'preview' ? 22 : 40;
    sc.rows.forEach((r, i) => {
      const tt = t - i * 0.12; if (tt <= 0) return;
      const s = spring(tt, 1.7, 6), D = r.size * 0.42 * spring(tt - 0.1, 1.5, 5), dx = Math.cos(a) * D * (i % 2 ? -1 : 1), dy = Math.sin(a) * D;
      const rows = (x, f, base) => k.text(x, r, r.x, r.y, f, base);
      ctx.save(); const cy = r.y - r.cap / 2; ctx.translate(0, cy); ctx.scale(lerp(1.25, 1, clamp(s)), Math.max(0.02, s)); ctx.rotate(((1 - s) * (i % 2 ? 10 : -10) * Math.PI) / 180); ctx.translate(0, -cy);
      ctx.globalAlpha = clamp(tt * 10);
      for (let j = N; j >= 1; j--) { const u = j / N, sh = lerp(0.98, 0.44, u); ctx.save(); ctx.translate(dx * u, dy * u); rows(ctx, (g) => ({ fill: (g.color || RED).map((v) => v * sh) })); ctx.restore(); }
      rows(ctx, (g) => ({ fill: g.color || W1, stroke: null }));
      ctx.restore();
    });
  },
};

export const B = [TAGLIO, SIRENA, NASTRO, ELASTICO, CERCHIATO, CATENA, ESPLOSIONE, BLOCCO];
