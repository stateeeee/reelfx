import { E, clamp, lerp, prog, smooth, spring, decay, rnd, rr, noise, order, css, hex, mixc, line, balance, nRows, stack, grow, inkBox, capH, PI2 } from './kit.js';

const W1 = [1, 1, 1], BLK = [0, 0, 0];
const number = (sc) => { let n = 0, w = 0; for (const r of sc.rows) { r.w0 = w; w += r.words.length; for (const g of r.g) g.n = n++; } sc.n = n; sc.nw = w; return sc; };
const rowsText = (k, x, sc, f, base) => { for (const r of sc.rows) k.text(x, r, r.x, r.y, f || ((g) => ({ fill: g.color || W1 })), base); };

// --------------------------------------------------------------------------------------------- TUNNEL
const TUNNEL = {
  id: 'tunnel', name: 'Tunnel', dur: 2.4, intro: 0.9, demo: 'sempre più in alto',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 9, two: 20, three: 34, max: 3 }), 'MonaExp900', {}), 'MonaExp900', { W: 860, max: 220, min: 84, gap: 0.12, track: -0.02, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const N = k.q === 'preview' ? 9 : 11, ph = (et * 1.15) % 1, C = k.As(['#ff1540', '#ff2bd1', '#7a2bff', '#1d5bff']), u = E.out(prog(t, 0.05, 0.9));
    const col = (v) => { const x = clamp(v) * 3, i = Math.min(2, Math.floor(x)); return mixc(C[i], C[i + 1], x - i); };
    const L = k.layer(k.view, (x) => {
      for (let i = N - 1; i >= 0; i--) {
        const v = i + ph, z = Math.exp(v * 0.235 * u), a = smooth(clamp(v)) * (1 - v / N) ** 1.25 * u; if (a < 0.01) continue;
        x.save(); x.rotate((v * 2.6 * Math.sin(et * 0.9) * Math.PI) / 180); x.scale(z, z); x.translate(Math.sin(et * 1.3 - v * 0.35) * v * 2.2, Math.cos(et * 1.05 - v * 0.3) * v * 1.8);
        x.globalCompositeOperation = 'destination-out'; rowsText(k, x, sc, null, { fill: W1, stroke: W1, lw: 7 / z }); x.globalCompositeOperation = 'source-over';
        rowsText(k, x, sc, (g) => ({ fill: null, stroke: g.color || col(v / N), lw: lerp(5.2, 3.2, v / N) / Math.sqrt(z), a })); x.restore();
      }
    });
    const S = k.blur(L, 9); k.put(ctx, S, { op: 'lighter', a: 0.7 }); k.put(ctx, L);
    const s = lerp(0.2, 1, E.back(prog(t, 0, 0.42))), b = 1 + 0.02 * Math.sin(et * 7.3);
    ctx.save(); ctx.scale(s * b, s * b); rowsText(k, ctx, sc, null, { fill: null, stroke: BLK, lw: 12 }); rowsText(k, ctx, sc, (g) => ({ fill: g.color || W1, a: clamp(t * 8) })); ctx.restore();
  },
};

// --------------------------------------------------------------------------------------------- POLVERE
const POLVERE = {
  id: 'polvere', mat: true, name: 'Polvere', dur: 2.6, intro: 1.45, demo: 'polvere di stelle',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 9, two: 20, three: 34, max: 3 }), 'Anton', {}), 'Anton', { W: 1040, max: 330, min: 120, gap: 0.13, track: 0.01, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = [sc.box[0] - 420, sc.box[1] - 230, sc.box[2] + 420, sc.box[3] + 160], L = k.layer(sc.box, (x) => rowsText(k, x, sc));
    const area = (sc.box[2] - sc.box[0]) * (sc.box[3] - sc.box[1]), n = Math.round(clamp(area / 4.4, 30000, 150000));
    const P = k.pts('dust', box, n, { uA: L }, { uT: et, uU: t + Math.max(0, et - t), uP: [sc.box[0], sc.box[1], sc.box[2], sc.box[3]], c1: k.A('#ff9d1e'), c2: hex('#fff3d0') });
    k.put(ctx, k.blur(P, 14), { op: 'lighter', a: 0.5 }); k.put(ctx, P);
  },
};

// --------------------------------------------------------------------------------------------- FREQUENZE
const FREQUENZE = {
  id: 'frequenze', name: 'Frequenze', dur: 2.6, intro: 0.9, demo: 'alza il volume',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 8, two: 18, three: 32, max: 3 }), 'ArchivoExp900', {}), 'ArchivoExp900', { W: 1100, max: 280, min: 110, gap: 0.16, track: -0.01, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const BEAT = 0.56, q = et % BEAT, hit = decay(q, 7), S = clamp(sc.rows[0].cap / 13, 7, 15), box = grow(sc.box, 330, 150), L = k.layer(box, (x) => rowsText(k, x, sc)), e = 1 - E.out(prog(t, 0, 0.8));
    const T = k.gl('lines', box, { uA: L }, { uT: et, uU: prog(t, 0, 0.5), uK: S, uM: sc.w, uN: sc.h, uP: [e * 210, hit, 300, 0], c1: k.As(['#ff0f4a', '#ff8a1a'])[0], c2: k.As(['#ff0f4a', '#ff8a1a'])[1] });
    k.put(ctx, k.blur(T, 16), { op: 'lighter', a: 0.4 + 0.5 * hit }); k.put(ctx, T);
  },
};

// --------------------------------------------------------------------------------------------- FILO SPINATO
const wirePath = (x0, x1, y0, y1, amp, f, seed) => { const p = [], n = 220; for (let i = 0; i <= n; i++) { const u = i / n, x = lerp(x0, x1, u); p.push([x, lerp(y0, y1, u) + Math.sin(u * PI2 * f + seed) * amp + noise(u * 6, seed) * amp * 0.35]); } let l = 0; const out = [[...p[0], 0]]; for (let i = 1; i < p.length; i++) { l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); out.push([...p[i], l]); } return { p: out, l }; };
const at = (w, s) => { const p = w.p; let a = 0, b = p.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (p[m][2] < s) a = m; else b = m; } const u = clamp((s - p[a][2]) / Math.max(1e-6, p[b][2] - p[a][2])), dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], l = Math.hypot(dx, dy) || 1; return { x: lerp(p[a][0], p[b][0], u), y: lerp(p[a][1], p[b][1], u), tx: dx / l, ty: dy / l }; };
const FILO = {
  id: 'filo', flat: true, name: 'Filo spinato', dur: 2.4, intro: 1.1, demo: 'fuori dal recinto',
  make(k, words, inst) {
    const sc = number(stack(balance(words, nRows(words, { one: 9, two: 20, three: 34, max: 3 }), 'ArchivoExp900', {}), 'ArchivoExp900', { W: 1080, max: 270, min: 110, gap: 0.16, track: -0.02, style: inst.style }));
    const w = sc.w / 2, h = sc.h / 2; sc.wires = [];
    const n = 2; for (let i = 0; i < n; i++) { const d = i % 2 ? -1 : 1, e = sc.rows.length > 1 ? 0.92 : 0.72; sc.wires.push({ ...wirePath(-w - 260, w + 260, -h * e, h * e, h * 0.16 + 8, 0.85 + 0.2 * i, i * 2.4 + 0.4), d }); }
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 280, 130), D = sc.rows[0].cap, tw = clamp(D * 0.047, 4.4, 9), hits = [0.42, 0.55, 0.68]; let sh = 0; for (const h of hits) sh += t >= h ? decay(t - h, 12) : 0;
    const wire = (x, w, i, s1, front) => {                         // due fili attorcigliati + spine
      const per = tw * 9, amp = tw * 0.95, shk = (s) => Math.sin(s * 0.03 - et * 46) * 7 * sh + Math.sin(et * 2.1 + i + s * 0.004) * 2.2;
      const strand = (ph) => { x.beginPath(); for (let s = 0, j = 0; s <= s1; s += 5, j++) { const q = at(w, s), o = Math.sin((s / per) * PI2 + ph) * amp + shk(s); const px = q.x - q.ty * o, py = q.y + q.tx * o; if (j) x.lineTo(px, py); else x.moveTo(px, py); } };
      x.lineJoin = 'round'; x.lineCap = 'round';
      const pen = (f) => { for (const [lw, c, oy] of [[tw * 2.3, '#050608', 0], [tw * 1.45, '#6f7886', 0], [tw * 0.95, '#aab4c2', -tw * 0.16], [tw * 0.42, '#f7fbff', -tw * 0.34]]) { x.save(); x.translate(oy * 0.6, oy); x.strokeStyle = c; x.lineWidth = lw; f(); x.stroke(); x.restore(); } };
      pen(() => strand(0)); pen(() => strand(Math.PI));
      const step = Math.max(D * 0.66, tw * 15); for (let s = step * (0.35 + 0.2 * i), j = 0; s < s1 - 6; s += step, j++) {
        const q = at(w, s), o = shk(s), cx = q.x - q.ty * o, cy = q.y + q.tx * o, g = E.back(prog(s1 - s, 0, 120)), R = tw * 5.6 * g, a0 = Math.atan2(q.ty, q.tx);
        pen(() => { x.beginPath(); for (const [a, dd] of [[1.02, -1], [1.02 + Math.PI, -1], [2.05, 1], [2.05 + Math.PI, 1]]) { const c = Math.cos(a0 + a), n = Math.sin(a0 + a), ox = q.tx * dd * tw * 1.1, oy = q.ty * dd * tw * 1.1; x.moveTo(cx + ox, cy + oy); x.lineTo(cx + ox + c * R, cy + oy + n * R); } });
        for (let m = -2; m <= 2; m++) pen(() => { const ox = cx + q.tx * m * tw * 1.05, oy = cy + q.ty * m * tw * 1.05; x.beginPath(); x.moveTo(ox + q.ty * tw * 1.7, oy - q.tx * tw * 1.7); x.lineTo(ox - q.ty * tw * 1.7, oy + q.tx * tw * 1.7); });
      }
    };
    const pr = sc.wires.map((w, i) => w.l * E.io(prog(t, 0.22 + i * 0.13, 0.62 + i * 0.13)));
    const W = k.layer(box, (x) => sc.wires.forEach((w, i) => { if (pr[i] > 4) { x.save(); if (w.d < 0) x.scale(-1, 1); wire(x, w, i, pr[i]); x.restore(); } }));
    k.put(ctx, W);
    ctx.save(); ctx.translate(noise(et * 40, 1) * 8 * sh, noise(et * 40, 2) * 8 * sh);
    rowsText(k, ctx, sc, (g) => { const u = E.out(prog(t, g.n * 0.012, g.n * 0.012 + 0.3)); return { fill: g.color || W1, sy: lerp(0.2, 1, u), a: clamp(u * 2), py: 0.5 }; }); ctx.restore();
    // tratti che passano davanti alle lettere
    const F = k.layer(box, (x) => { x.drawImage(W.c, 0, 0, W.c.width, W.c.height, W.x0, W.y0, W.w, W.h); x.globalCompositeOperation = 'destination-in'; x.beginPath(); sc.wires.forEach((w, i) => { const seg = sc.w * 0.27; for (let j = 0; j < 12; j += 2) { const a = -sc.w / 2 - 260 + (j + (i % 2 ? 1 : 0) + 0.35) * seg, s = w.d < 0 ? -1 : 1; for (let q = 0; q < 1; q += 0.05) { const X = a + q * seg, u = clamp((X * s + sc.w / 2 + 260) / (sc.w + 520)), P = at(w, u * w.l); x.moveTo(P.x * s + D * 0.3, P.y); x.arc(P.x * s, P.y, D * 0.24, 0, PI2); } } }); x.fill(); });
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = 9 * k.d; ctx.shadowOffsetY = 7 * k.d; ctx.shadowOffsetX = 3 * k.d; k.put(ctx, F); ctx.restore();
  },
};

export const E4 = [TUNNEL, POLVERE, FREQUENZE, FILO];
