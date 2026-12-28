import { E, clamp, lerp, prog, smooth, spring, decay, rnd, rr, noise, order, css, hex, mixc, line, balance, nRows, stack, grow, inkBox, capH, PI2 } from './kit.js';

const W1 = [1, 1, 1], RED = hex('#ff1020'), BLK = [0, 0, 0];
const F = { fill: W1 };
const all = (sc, fn) => { let n = 0; for (const r of sc.rows) for (const g of r.g) fn(r, g, n++); return n; };

// --------------------------------------------------------------------------------------------- SLAM
const SLAM = {
  id: 'slam', name: 'Slam', hl: 'word', dur: 1.9, intro: 1.0, demo: 'sto contando i soldi',
  make(k, words, inst) {
    const sc = stack(balance(words, nRows(words, { one: 7, two: 15, three: 30 }), 'Anton', {}), 'Anton', { W: 1020, max: 400, min: 120, gap: 0.075, style: inst.style });
    sc.n = words.length;
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const step = Math.min(0.2, 0.62 / Math.max(1, sc.n - 1)), len = 0.17;
    const hit = (w) => w * step + len;
    let sx = 0, sy = 0, rot = 0;
    for (let w = 0; w < sc.n; w++) { const q = decay(t - hit(w), 13); if (t >= hit(w)) { sx += q * noise(t * 38 + w * 9, 3) * 26; sy += q * noise(t * 38 + w * 9, 8) * 30; rot += q * noise(t * 30, w) * 1.6; } }
    ctx.save();
    const z = 1 + 0.018 * et;
    ctx.translate(sx, sy); ctx.rotate((rot * Math.PI) / 180); ctx.scale(z, z);
    let wi = 0;
    for (const r of sc.rows) for (let j = 0; j < r.words.length; j++, wi++) {
      const w = wi, t0 = w * step; if (t < t0) continue;
      const gs = r.g.filter((g) => g.w === j), x0 = gs[0].x, x1 = gs[gs.length - 1].x + gs[gs.length - 1].a;
      const cx = r.x + (x0 + x1) / 2, cy = r.y - r.cap / 2;
      const last = w === sc.n - 1, col = last ? k.A('#ff1020') : W1;
      const sub = { ...r, g: gs };
      const one = (x, tt) => {
        const u = prog(tt, t0, t0 + len), s = lerp(4.2, 1, u ** 2.6);
        x.save(); x.translate(cx, cy); x.scale(s, s); x.rotate(((1 - u) * (w % 2 ? 7 : -7) * Math.PI) / 180); x.translate(-cx, -cy);
        k.text(x, sub, r.x, r.y, (g) => ({ fill: g.color || col }), { a: smooth(clamp(u * 1.4)) });
        x.restore();
      };
      if (t < t0 + len) k.mb(ctx, k.view, t, 8, 1 / 55, one);
      else {
        const q = t - hit(w);
        // onda d'urto: contorno che si apre
        const v = prog(q, 0, 0.3);
        if (v < 1) {
          ctx.save(); ctx.translate(cx, cy); const s = 1 + 0.32 * E.out(v); ctx.scale(s, s); ctx.translate(-cx, -cy);
          k.text(ctx, sub, r.x, r.y, null, { fill: null, stroke: col, lw: 5, a: 0.55 * (1 - v) ** 1.5 }); ctx.restore();
        }
        k.text(ctx, sub, r.x, r.y, (g) => ({ fill: g.color || col }));
        const fl = decay(q, 16);
        if (fl > 0.02) k.text(ctx, sub, r.x, r.y, null, { fill: W1, a: fl });
      }
    }
    ctx.restore();
  },
};

// --------------------------------------------------------------------------------------------- GOTICO
const GOTICO = {
  id: 'gotico', name: 'Gotico', dur: 2.2, intro: 1.15, demo: 'figli della notte',
  make(k, words, inst) {
    const sc = stack(balance(words, nRows(words, { one: 11, two: 24, three: 40, max: 3 }), 'UnifrakturCook', { caps: false, title: true }), 'UnifrakturCook',
      { W: 1080, max: 330, min: 130, gap: 0.3, caps: false, title: true, style: inst.style, justify: false });
    let n = 0; for (const r of sc.rows) for (const g of r.g) g.n = n++;
    sc.ord = order(n, k.seed); sc.n = n;
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 90, 150);
    const L = k.layer(box, (x) => {
      for (const r of sc.rows) k.text(x, r, r.x, r.y, (g) => {
        const u = prog(t, (sc.ord[g.n] / sc.n) * 0.55, (sc.ord[g.n] / sc.n) * 0.55 + 0.5);
        return u <= 0 ? null : { a: E.outQ(u), blur: 26 * (1 - E.outQ(u)), s: lerp(1.35, 1, E.out(u)), fill: g.color || W1 };
      });
    });
    const fl = 0.78 + 0.22 * noise(et * 9, 4) + 0.12 * noise(et * 23, 9);
    const on = smooth(prog(t, 0.1, 0.9));
    k.glow(ctx, L, k.A('#e00010'), 17, 0.95 * on * fl, { layers: 2 });
    k.glow(ctx, L, k.A('#ff2a10'), 5, 0.8 * on * fl, { layers: 1 });
    const T = k.gl('gothic', box, { uA: L }, { uT: et, uU: prog(et, 0.55, 1.5) });
    k.put(ctx, T);
  },
};

// --------------------------------------------------------------------------------------------- CROMO
const CROMO = {
  id: 'cromo', mat: true, name: 'Cromo', dur: 2.4, intro: 0.95, demo: 'lusso nero',
  make(k, words, inst) {
    return stack(balance(words, nRows(words, { one: 8, two: 17, three: 30 }), 'MonaExp900', {}), 'MonaExp900', { W: 1240, max: 250, min: 90, gap: 0.12, track: -0.02, style: inst.style });
  },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 120, 90);
    const N = sc.rows.reduce((a, r) => a + r.g.length, 0);
    let i0 = 0;
    const L = k.layer(box, (x) => {
      for (const r of sc.rows) {
        k.text(x, r, r.x, r.y, (g, i) => {
          const a = ((i0 + i) / N) * 0.42, u = prog(t, a, a + 0.5), e = E.out(u);
          return u <= 0 ? null : { sx: lerp(2.6, 1, e), sy: lerp(0.25, 1, e), a: clamp(u * 3), fill: g.color || W1, dx: (1 - e) * 60 };
        });
        i0 += r.g.length;
      }
    });
    const q = sc.rows[0].cap;
    const T = k.gl('chrome', box, { uA: L, uB: k.soft(L, q * 0.028), uC: k.soft(L, q * 0.075), uD: k.soft(L, q * 0.16) }, { uT: et, uK: q });
    k.glow(ctx, L, hex('#7fb0ff'), 26, 0.2, { layers: 1 });
    k.put(ctx, T);
  },
};

// --------------------------------------------------------------------------------------------- FUOCO
const FUOCO = {
  id: 'fuoco', mat: true, name: 'Fuoco', dur: 2.4, intro: 0.9, demo: 'occhi rossi',
  make(k, words, inst) {
    return stack(balance(words, nRows(words, { one: 7, two: 16, three: 30 }), 'Anton', {}), 'Anton', { W: 1000, max: 340, min: 120, gap: 0.16, style: inst.style });
  },
  draw(k, ctx, sc, t, et) {
    const box = [sc.box[0] - 130, sc.box[1] - 230, sc.box[2] + 130, sc.box[3] + 60];
    const L = k.layer(box, (x) => { for (const r of sc.rows) k.text(x, r, r.x, r.y, (g) => ({ fill: g.color || W1 })); });
    const T = k.gl('fire', box, { uA: L, uB: k.soft(L, 10) }, { uT: et, uU: prog(t, 0, 0.9) });
    const G = k.blur(T, 30, { tint: hex('#ff4a08') });
    k.put(ctx, G, { a: 0.42, op: 'lighter' });
    k.put(ctx, T);
  },
};

export const A = [SLAM, GOTICO, CROMO, FUOCO];
