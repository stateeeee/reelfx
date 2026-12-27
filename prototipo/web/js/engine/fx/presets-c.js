import { E, clamp, lerp, prog, smooth, spring, decay, rnd, rr, noise, order, css, hex, mixc, line, balance, nRows, stack, grow, inkBox, capH, PI2 } from './kit.js';
import { star } from './presets-b.js';

const W1 = [1, 1, 1], BLK = [0, 0, 0];
const number = (sc) => { let n = 0, w = 0; for (const r of sc.rows) { r.w0 = w; w += r.words.length; for (const g of r.g) g.n = n++; } sc.n = n; sc.nw = w; return sc; };
const wordBox = (r, j) => { const gs = r.g.filter((g) => g.w === j); const a = gs[0], b = gs[gs.length - 1]; return { gs, x0: r.x + a.x, x1: r.x + b.x + b.a, cx: r.x + (a.x + b.x + b.a) / 2, si: a.si }; };
const rrect = (x, x0, y0, w, h, r) => { x.beginPath(); x.roundRect(x0, y0, w, h, r); };
// istanti di inizio di ogni parola nel blocco (peso = lettere), tra 0 e la durata
const wordTimes = (words, D, tail = 0.12) => { const w = words.map((x) => 2 + x.s.length), tot = w.reduce((a, b) => a + b, 0); let a = 0; return w.map((v) => { const t = (a / tot) * D * (1 - tail); a += v; return t; }); };

// --------------------------------------------------------------------------------------------- RITAGLI
const SC_F = ['Anton', 'Abril', 'PlayfairI800', 'BowlbyOne', 'SpecialElite', 'BebasNeue', 'Rozha', 'ArchivoBlack', 'TinosBI', 'CourierPrime700', 'Rubik800', 'DMSerifI', 'LeagueGothic', 'UnifrakturCook'];
const PAPER = [['#f4f0e6', '#111'], ['#0c0c0c', '#fff'], ['#e3162b', '#fff'], ['#f6f3ea', '#d4142a'], ['#ffd400', '#111'], ['#dcd6c6', '#111'], ['#ffffff', '#111'], ['#1446d8', '#fff']];
const rgb3 = (h) => hex(h.length === 4 ? '#' + [...h.slice(1)].map((c) => c + c).join('') : h);
const lumi = (c) => c.reduce((a, v, i) => a + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), 0);
const contrast = (a, b) => { const x = lumi(a) + 0.05, y = lumi(b) + 0.05; return x > y ? x / y : y / x; };
const RITAGLI = {
  id: 'ritagli', flat: true, name: 'Ritagli', dur: 2.2, intro: 1.0, demo: 'fuori di testa',
  make(k, words, inst) {
    const st = inst.style;
    const sc = number(stack(balance(words, nRows(words, { one: 9, two: 20, three: 34 }), 'ArchivoBlack', { track: 0.1 }), 'ArchivoBlack', { W: 1060, max: 210, min: 96, gap: 0.62, track: 0.12, space: 1.1, justify: false, style: null }));
    for (const r of sc.rows) for (const g of r.g) {
      const s = k.seed, i = g.n; let p = PAPER[Math.floor(rnd(i, s, 1) * PAPER.length)]; if (i % 3 === 0) p = PAPER[[0, 6, 5][i % 9 / 3 | 0]];
      const u = st ? st(g.si) : null;
      if (u && u.color) { const ok = PAPER.filter((q) => contrast(rgb3(q[0]), u.color) > 3.4); p = ok[Math.floor(rnd(i, s, 1) * ok.length)] || PAPER[0]; }   // carta su cui il colore scelto si legge
      const f = (u && u.font) || SC_F[Math.floor(rnd(i, s, 2) * SC_F.length)], src = [...r.words[g.w].s][g.ci];
      const ch = rnd(i, s, 3) < 0.62 || f === 'BebasNeue' ? src.toUpperCase() : src.toLowerCase();
      const b = inkBox(f, ch, 100), h = Math.max(1, b[2] + b[3]), w = Math.max(1, b[0] + b[1]); const H = r.cap * rr(0.92, 1.22, i, s, 4), z = Math.min(H / h, (g.a * 1.12) / w);
      g.z = { f, ch, size: 100 * z, w: w * z, h: h * z, l: b[0] * z, d: b[3] * z, paper: hex(p[0].length === 4 ? '#' + [...p[0].slice(1)].map((c) => c + c).join('') : p[0]), ink: u && u.color ? u.color : hex(p[1].length === 4 ? '#' + [...p[1].slice(1)].map((c) => c + c).join('') : p[1]),
        rot: rr(-9, 9, i, s, 5), dy: rr(-0.10, 0.10, i, s, 6) * r.cap, c: Array.from({ length: 8 }, (_, j) => rr(-0.07, 0.07, i, s, 10 + j) * r.cap), px: rr(0.13, 0.24, i, s, 7) * r.cap, py: rr(0.12, 0.22, i, s, 8) * r.cap, news: rnd(i, s, 9) < 0.3 };
    }
    sc.ord = order(sc.n, k.seed + 3);
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const f12 = Math.floor(et * 12 + 1e-6);                          // si muove "a due" come una stop-motion
    const step = Math.min(1.15, 11 / sc.n);
    for (const r of sc.rows) for (const g of r.g) {
      const z = g.z, age = f12 - Math.floor(sc.ord[g.n] * step); if (age < 0 && t < 1) continue;
      const pop = age === 0 ? 1.32 : age === 1 ? 0.94 : 1, tw = Math.floor(f12 / 3), rot = z.rot + rr(-2.6, 2.6, g.n, tw, 21) + (age === 0 ? 12 : 0);
      ctx.save(); ctx.translate(r.x + g.x + g.a / 2 + rr(-2, 2, g.n, tw, 22), r.y - r.cap / 2 + z.dy + rr(-2, 2, g.n, tw, 23)); ctx.rotate((rot * Math.PI) / 180); ctx.scale(pop, pop);
      const w = z.w / 2 + z.px, h = z.h / 2 + z.py, c = z.c;
      const path = () => { ctx.beginPath(); ctx.moveTo(-w + c[0], -h + c[1]); ctx.lineTo(rr(-0.2, 0.2, g.n, 31) * w, -h + c[1] * 0.2 + c[3] * 0.3); ctx.lineTo(w + c[2], -h + c[3]); ctx.lineTo(w + c[4], h + c[5]); ctx.lineTo(-w + c[6], h + c[7]); ctx.closePath(); };
      k.note(ctx, g.si, -w, -h, w, h); path(); ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 14 * k.d; ctx.shadowOffsetY = 7 * k.d; ctx.fillStyle = css(z.paper); ctx.fill(); ctx.restore();
      ctx.save(); path(); ctx.clip();
      if (z.news) { ctx.fillStyle = css(z.ink, 0.20); for (let j = 0; j < 14; j++) for (let q = 0; q < 6; q++) ctx.fillRect(-w + q * w * 0.36, -h + (j + 0.5) * h * 0.15, w * rr(0.12, 0.32, j, q, g.n), h * 0.045); }
      const gr = ctx.createLinearGradient(-w, -h, w, h); gr.addColorStop(0, 'rgba(255,255,255,.16)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,.20)'); ctx.fillStyle = gr; ctx.fillRect(-w * 1.2, -h * 1.2, w * 2.4, h * 2.4);
      ctx.restore();
      ctx.font = `${z.size}px "${z.f}"`; ctx.fillStyle = css(z.ink); ctx.textBaseline = 'alphabetic'; ctx.fillText(z.ch, -z.w / 2 + z.l, z.h / 2 - z.d);
      ctx.restore();
    }
  },
};

// --------------------------------------------------------------------------------------------- STICKER
const STICKER = {
  id: 'sticker', mat: true, name: 'Sticker', dur: 2.3, intro: 1.0, demo: 'solo noi due',
  make(k, words, inst) { const sc = number(stack(balance(words, nRows(words, { one: 8, two: 17, three: 30 }), 'TitanOne', {}), 'TitanOne', { W: 940, max: 300, min: 110, gap: 0.16, track: 0.005, style: inst.style })); sc.box = grow(sc.box, 34); return sc; },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 60, 70), sw = sc.rows[0].size * 0.17;
    let w = 0;
    for (const r of sc.rows) for (let j = 0; j < r.words.length; j++, w++) {
      const t0 = w * 0.13, tt = t - t0; if (tt <= 0) continue;
      const b = wordBox(r, j), s = spring(tt, 2.1, 8), sub = { ...r, g: b.gs }, cy = r.y - r.cap / 2, bb = [b.x0 - 60, r.y - r.cap - 95, b.x1 + 60, r.y + 80];
      const L = k.layer(bb, (x) => k.text(x, sub, r.x, r.y, (g) => ({ fill: g.color || W1 })));
      const T = k.gl('holo', bb, { uA: L, uB: k.soft(L, 7) }, { uT: et + w * 0.3, uU: tt });
      const rot = (1 - s) * (w % 2 ? 22 : -22) + (w % 2 ? 2.4 : -2.4) + Math.sin(et * 2.1 + w) * 0.8, z = lerp(1.7, 1, clamp(s, 0, 1.2));
      ctx.save(); ctx.translate(b.cx, cy); ctx.rotate((rot * Math.PI) / 180); ctx.scale(z, z); ctx.translate(-b.cx, -cy); ctx.globalAlpha = clamp(tt * 12);
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = (18 + 40 * (1 - clamp(s))) * k.d; ctx.shadowOffsetY = (9 + 60 * (1 - clamp(s))) * k.d; k.text(ctx, sub, r.x, r.y, null, { fill: null, stroke: W1, lw: sw }); ctx.restore();
      k.text(ctx, sub, r.x, r.y, null, { fill: null, stroke: W1, lw: sw });
      k.put(ctx, T); ctx.restore();
    }
  },
};

// --------------------------------------------------------------------------------------------- KARAOKE
const KARAOKE = {
  id: 'karaoke', name: 'Karaoke', dur: 1.2, intro: 0.3, demo: 'questa notte è nostra', word: true,
  make(k, words, inst) { const sc = number(stack(balance(words, nRows(words, { one: 12, two: 26, three: 42 }), 'Montserrat800', { caps: false }), 'Montserrat800', { W: 1040, max: 170, min: 84, gap: 0.62, caps: false, justify: false, track: -0.02, space: 1.25, style: inst.style })); sc.words = words; return sc; },
  draw(k, ctx, sc, t, et) {
    const col = k.A('#7c3aff'), T = wordTimes(sc.words, k.D), hi = []; let cur = 0; T.forEach((x, i) => { if (k.tb >= x) cur = i; });
    const boxes = []; for (const r of sc.rows) r.words.forEach((_, j) => { const b = wordBox(r, j); boxes.push({ x0: b.x0 - r.size * 0.17, x1: b.x1 + r.size * 0.17, y0: r.y - r.cap - r.size * 0.27, y1: r.y + r.size * 0.27, r, j }); });
    const a = boxes[Math.max(0, cur - 1)], b = boxes[cur], q = k.tb - T[cur], e = cur ? E.out(prog(q, 0, 0.20)) : 1, same = a.r === b.r, m = (x, y) => (same ? lerp(x, y, e) : y);
    const pop = 1 + 0.10 * decay(q, 11) * (q > 0 ? 1 : 0), ap = E.back(prog(k.tb, 0, 0.22)), y0 = m(a.y0, b.y0), y1 = m(a.y1, b.y1), lead = same ? E.out(prog(q, 0, 0.13)) : 1, x0 = lerp(a.x0, b.x0, same ? e : 1), x1 = lerp(a.x1, b.x1, lead);
    ctx.save(); const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; ctx.translate(cx, cy); ctx.scale(pop * ap, pop * ap); ctx.translate(-cx, -cy); ctx.fillStyle = css(col); rrect(ctx, x0, y0, x1 - x0, y1 - y0, b.r.size * 0.22); ctx.fill(); ctx.restore();
    for (const r of sc.rows) k.text(ctx, r, r.x, r.y, (g) => { const w = r.w0 + g.w, on = w < cur ? 1 : w === cur ? 1 : 0, bx = boxes[w], z = w === cur ? pop : 1, u = E.out(prog(t, w * 0.02, w * 0.02 + 0.22)), gc = r.x + g.x + g.a / 2; return { a: (on ? 1 : 0.5) * u, s: z, dx: (gc - (bx.x0 + bx.x1) / 2) * (z - 1), dy: (1 - u) * 20, fill: g.color || W1 }; });
  },
};

// --------------------------------------------------------------------------------------------- PAROLA PER PAROLA
const PAROLA = {
  id: 'parola', name: 'Parola', hl: 'word', dur: 1.0, intro: 0.2, demo: 'non mi fermo più', word: true,
  make(k, words, inst) {
    const F = 'Montserrat900', L = words.map((w) => { const l0 = line([w], F, 100, { track: -0.02, style: inst.style }); const s = clamp((980 / (l0.ir - l0.il)) * 100, 120, 250); return line([w], F, s, { track: -0.02, style: inst.style }); });
    const w = Math.max(...L.map((l) => l.ir - l.il)), c = Math.max(...L.map((l) => l.cap)); return { L, words, box: [-w / 2 - 14, -c / 2 - 14, w / 2 + 14, c / 2 + 14] };
  },
  draw(k, ctx, sc, t, et) {
    const T = wordTimes(sc.words, k.D, 0.16), Y = k.A('#ffe600'); let c = 0; T.forEach((x, i) => { if (k.tb >= x) c = i; });
    const l = sc.L[c], q = k.tb - T[c], s = lerp(0.55, 1, spring(q + 0.018, 3.4, 13)), last = c === sc.L.length - 1, col = last ? Y : W1, x = -(l.il + l.ir) / 2, y = l.cap / 2;
    ctx.save(); ctx.rotate(((c % 2 ? 1 : -1) * 2.2 * decay(q, 9) * Math.PI) / 180); ctx.scale(s, s * (1 + 0.10 * decay(q, 12)));
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 26 * k.d; ctx.shadowOffsetY = 10 * k.d; k.text(ctx, l, x, y, null, { fill: null, stroke: BLK, lw: l.size * 0.17 }); ctx.restore();
    k.text(ctx, l, x, y, null, { fill: null, stroke: BLK, lw: l.size * 0.17 });
    k.text(ctx, l, x, y, (g) => ({ fill: g.color || col })); ctx.restore();
  },
};

// --------------------------------------------------------------------------------------------- SLOT
const REEL = 'ABCDEFHILMNOPRGSTUVZ7Q$€';      // i vicini della lettera finale non hanno gambe che entrano nella finestra
const SLOT = {
  id: 'slot', name: 'Slot', hl: 'row', dur: 2.3, intro: 1.35, demo: 'soldi facili',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 9, two: 20, three: 34 }), 'BebasNeue', {}), 'BebasNeue', { W: 1000, max: 360, min: 130, gap: 0.24, track: 0.035, justify: false, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const hero = sc.rows[sc.rows.length - 1];
    for (const r of sc.rows) {
      const up = r.asc - r.cap, H = r.cap * 1.22 + up, pad = r.cap * 0.17, y0 = r.y - r.asc - pad, y1 = r.y + pad, box = [r.x + r.il - 24, y0, r.x + r.ir + 24, y1];
      const L = k.layer(box, (x) => {
        for (const g of r.g) {
          const stop = 0.42 + (g.n / Math.max(1, sc.n - 1)) * 0.62, u = prog(t, 0, stop), N = 7 + Math.floor(rnd(g.n, 5) * 4);
          let p; if (t < stop) p = N * (1 - (1 - u) ** 1.7) - 0; else { const q = t - stop; p = N + 0.17 * Math.exp(-9 * q) * Math.sin(PI2 * 3.2 * q); }
          const v = t < stop ? (N * 1.7 * (1 - u) ** 0.7) / stop : 0;     // celle al secondo
          const K = t < stop ? Math.min(k.q === 'preview' ? 4 : 9, Math.max(1, Math.ceil(v * 0.9))) : 1, shut = 1 / 50;
          for (let m = 0; m < K; m++) {
            const pp = p + (K > 1 ? v * shut * (m / K) : 0), i0 = Math.floor(pp);
            for (let i = i0; i <= i0 + 1; i++) { const off = (pp - i) * H, ch = i === N ? g.ch : REEL[Math.floor(rnd(i, g.n, 7) * (i === N - 1 || i === N + 1 ? 14 : REEL.length))]; if (Math.abs(off) > H) continue; k.text(x, { ...r, g: [g] }, r.x, r.y, () => ({ dy: off, gh: Math.abs(off) > H / 2, ch: i === N ? undefined : ch, a: 1 / K * (K > 1 ? 1.35 : 1), fill: g.color || W1 })); }
          }
        }
        // rulli in ombra sopra e sotto + oro
        x.globalCompositeOperation = 'source-atop'; const fl = (g) => 0;
        if (r === hero && !r.g.some((g) => g.color)) { const G = x.createLinearGradient(0, r.y - r.cap, 0, r.y); for (const [p, c] of [[0, '#fff2b0'], [0.42, '#ffc93a'], [0.5, '#8a4b00'], [0.56, '#ffb21e'], [1, '#fff0a8']]) G.addColorStop(p, c); x.fillStyle = G; x.fillRect(box[0], y0, box[2] - box[0], y1 - y0); }
        x.globalCompositeOperation = 'destination-in'; const M = x.createLinearGradient(0, y0, 0, y1), e = pad / (y1 - y0); M.addColorStop(0, 'rgba(0,0,0,0)'); M.addColorStop(e * 0.9, 'rgba(0,0,0,1)'); M.addColorStop(1 - e * 0.9, 'rgba(0,0,0,1)'); M.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = M; x.fillRect(box[0], y0, box[2] - box[0], y1 - y0);
        x.globalCompositeOperation = 'source-over';
      });
      k.put(ctx, L);
    }
    const q = et - 1.06, fl = q > 0 ? decay(q, 5) : 0;                    // jackpot
    if (fl > 0.02) { const L = k.layer(grow([hero.x + hero.il, hero.y - hero.cap, hero.x + hero.ir, hero.y], 30), (x) => k.text(x, hero, hero.x, hero.y, null, { fill: W1 })); k.glow(ctx, L, k.A('#ffb31a'), 22, fl * 0.95, { layers: 2 }); k.put(ctx, L, { a: fl * 0.8 }); }
    if (t >= 1.0) for (let i = 0; i < 4; i++) { const per = 0.9, ph = (et / per + i * 0.27) % 1, n = Math.floor(et / per + i * 0.27); if (ph < 0.4) { const g = hero.g[Math.floor(rnd(n, i, 3) * hero.g.length)]; star(ctx, hero.x + g.x + g.a * rr(0.15, 0.85, n, i), hero.y - hero.cap * rr(0.1, 1, n, i, 2), hero.cap * 0.34 * Math.sin(Math.PI * ph / 0.4), 1, hex('#fff1c0')); } }
  },
};

// --------------------------------------------------------------------------------------------- 808
const S808 = {
  id: 'cassa808', name: '808', dur: 2.6, intro: 0.6, demo: 'senza freni',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 9, two: 19, three: 32 }), 'HubotExp900', {}), 'HubotExp900', { W: 900, max: 230, min: 96, gap: 0.13, track: -0.02, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const BEAT = 0.857, [C, C2] = k.As(['#a21bff', '#ff1f5a']); const nb = Math.floor(et / BEAT), q = et - nb * BEAT, hit = decay(q, 6.5), box = grow(sc.box, 330, 300);
    const L = k.layer(box, (x) => {
      for (let b = Math.max(0, nb - 1); b <= nb; b++) for (let i = 0; i < 4; i++) {
        const a = et - b * BEAT - i * 0.075; if (a <= 0) continue; const u = a / 1.05; if (u >= 1) continue;
        const R = 18 + 250 * E.outQ(u), al = Math.min(1, 1.5 * (1 - u) ** 1.3 * (1 - i * 0.16)), w = lerp(12, 2.5, u); if (al < 0.02) continue;
        const Z = k.layer(box, (y) => { for (const r of sc.rows) k.text(y, r, r.x, r.y, null, { fill: null, stroke: W1, lw: 2 * R }); y.globalCompositeOperation = 'destination-out'; for (const r of sc.rows) k.text(y, r, r.x, r.y, null, { fill: W1, stroke: W1, lw: 2 * R - 2 * w }); y.globalCompositeOperation = 'source-in'; y.fillStyle = css(mixc(C2, C, u)); y.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]); }, k.d * 0.6);
        k.put(x, Z, { a: al });
      }
    }, k.d * 0.6);
    k.put(ctx, L);
    const s = (1 + 0.085 * hit) * lerp(0.6, 1, E.out(prog(t, 0, 0.35)));
    const T = k.layer(grow(sc.box, 60), (x) => { x.scale(s, s * (1 + 0.05 * hit)); for (const r of sc.rows) k.text(x, r, r.x, r.y, (g) => ({ fill: g.color || W1, dx: rr(-1, 1, g.n, Math.floor(et * 60)) * 5 * hit * hit, dy: rr(-1, 1, g.n, Math.floor(et * 60), 2) * 5 * hit * hit })); });
    k.glow(ctx, T, C, 20, 0.35 + 0.75 * hit, { layers: 2 }); k.put(ctx, T, { a: clamp(t * 9) });
  },
};

// --------------------------------------------------------------------------------------------- ECO
const ECO = {
  id: 'eco', name: 'Eco', dur: 2.4, intro: 1.0, demo: 'fino all’alba',
  make(k, words, inst) { const sc = number(stack(balance(words, nRows(words, { one: 16, two: 30, three: 60, max: 2 }), 'MonaExp900', {}), 'MonaExp900', { W: 1180, max: 230, min: 80, gap: 0.12, track: -0.02, style: inst.style })); return sc; },
  draw(k, ctx, sc, t, et) {
    const C = k.A('#c6ff00'), st = sc.h + sc.rows[0].size * 0.13, N = sc.rows.length > 1 ? 2 : 3;
    for (let n = N; n >= 1; n--) for (const d of [-1, 1]) {
      const u = spring(t - 0.12 - (n - 1) * 0.07, 1.6, 6.5), off = d * n * st * u * (1 + 0.10 * Math.sin(et * 2.4 - n * 0.7) * smooth(prog(et, 0.8, 1.6))); if (t < 0.12) continue;
      const wob = 26 * n * Math.sin(et * 1.9 - n * 0.6) * smooth(prog(et, 0.5, 1.6));
      ctx.save(); ctx.translate(wob * d, off); for (const r of sc.rows) k.text(ctx, r, r.x, r.y, null, { fill: null, stroke: C, lw: 4.6, a: [0, 1, 0.68, 0.36][n] * clamp(t * 5) }); ctx.restore();
    }
    for (const r of sc.rows) k.text(ctx, r, r.x, r.y, (g) => { const u = E.out(prog(t, g.n * 0.012, g.n * 0.012 + 0.3)); return { sy: u, a: clamp(u * 2), fill: g.color || W1 }; });
  },
};

// --------------------------------------------------------------------------------------------- SCORRE
const SCORRE = {
  id: 'scorre', name: 'Scorre', dur: 2.4, intro: 0.8, demo: 'non dormo mai',
  make(k, words, inst) {
    const n = nRows(words, { one: 19, two: 99, max: 2 }), sc = number(stack(balance(words, n, 'Anton', {}), 'Anton', { W: 1020, max: 250, min: 60, gap: 0.15, style: inst.style }));
    const s = n > 1 ? clamp(sc.rows[0].size, 80, 130) : sc.rows[0].size; sc.tk = line(words, 'Anton', s, { style: inst.style }); sc.pit = sc.tk.cap + s * 0.24; sc.bh = sc.h / 2 + s * (n > 1 ? 0.14 : 0.085); return sc;
  },
  draw(k, ctx, sc, t, et) {
    const r = sc.tk, per = r.w + r.size * 0.42, RED = k.A('#ff1530'), u = E.out(prog(t, 0, 0.6)), M = sc.rows.length > 1 ? 5 : 4;
    ctx.save(); ctx.rotate((-5.5 * Math.PI) / 180);
    for (let n = -M; n <= M; n++) {
      if (n === 0) continue; const m = Math.abs(n), dir = n % 2 ? 1 : -1, y = Math.sign(n) * (sc.bh + sc.pit * (m - 0.5)) + r.cap / 2, v = 250 + 40 * m, sh = (((et * v + 9000 + (1 - u) * 900) * dir) % per + per) % per, a = [0, 0.62, 0.34, 0.18, 0.08, 0.05][m] * u, solid = m === 2;
      for (let x = -1300 - per + sh; x < 1300; x += per) k.text(ctx, r, x, y, null, solid ? { fill: W1, a: a * 0.5 } : { fill: null, stroke: W1, lw: 2.6, a });
    }
    const e = E.out(prog(t, 0.05, 0.45)); ctx.fillStyle = css(RED); ctx.fillRect(-1300 * e, -sc.bh, 2600 * e, sc.bh * 2);
    for (const R of sc.rows) k.text(ctx, R, R.x, R.y, (g) => { const q = E.out(prog(t, 0.16 + g.n * 0.016, 0.5 + g.n * 0.016)); return { dy: (1 - q) * 60, a: q, fill: g.color || W1 }; });
    ctx.restore();
  },
};

// --------------------------------------------------------------------------------------------- PAPARAZZI
const PAPARAZZI = {
  id: 'paparazzi', flat: true, name: 'Paparazzi', dur: 2.4, intro: 1.05, demo: 'tutti mi guardano',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 10, two: 22, three: 36, max: 3 }), 'BodoniI900', {}), 'BodoniI900', { W: 1060, max: 270, min: 110, gap: 0.2, track: -0.015, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const FL = []; for (let i = 0; i < 24; i++) { const t0 = i < 5 ? [0.05, 0.22, 0.38, 0.62, 0.86][i] : 1.02 + (i - 5) * 0.27 + rr(-0.07, 0.07, i, 3); FL.push({ t: t0, x: rr(-1, 1, i, 1) * (sc.w / 2 + 160), y: (rnd(i, 2) < 0.5 ? -1 : 1) * (sc.h / 2) * rr(0.5, 1.6, i, 4), s: rr(0.7, 1.35, i, 5) }); }
    const lit = (f) => { const q = et - f.t; return q < 0 ? 0 : q < 0.03 ? 1 : decay(q - 0.03, 17); };
    let sum = 0, lx = 0, ly = 0; for (const f of FL) { const v = lit(f); if (v > 0.02) { sum += v * f.s; lx += f.x * v; ly += f.y * v; } }
    const box = grow(sc.box, 80, 80);
    const L = k.layer(box, (x) => { for (const r of sc.rows) k.text(x, r, r.x, r.y, (g) => { const w = r.w0 + g.w, i = Math.min(3, Math.floor((w / Math.max(1, sc.nw)) * 4)), on = et >= FL[i].t; return on ? { fill: g.color || W1 } : null; }); });
    if (sum > 0.03) { const m = Math.max(0.001, sum), ax = clamp(lx / m / 400, -1.4, 1.4), ay = clamp(ly / m / 200, -1.4, 1.4); k.put(ctx, k.blur(L, 5, { tint: BLK }), { dx: -ax * 26, dy: -ay * 20, a: 0.7 * clamp(sum) }); }
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const f of FL) { const v = lit(f); if (v < 0.02) continue; const R = 470 * f.s * (0.7 + 0.3 * v), g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, R); g.addColorStop(0, `rgba(255,255,255,${v})`); g.addColorStop(0.07, `rgba(235,242,255,${0.75 * v})`); g.addColorStop(0.28, `rgba(190,212,255,${0.20 * v})`); g.addColorStop(1, 'rgba(160,190,255,0)'); ctx.fillStyle = g; ctx.fillRect(f.x - R, f.y - R, 2 * R, 2 * R); star(ctx, f.x, f.y, 330 * f.s * v, v, W1, 0.12); }
    ctx.restore();
    k.glow(ctx, L, hex('#dfe8ff'), 12, 0.18 + 0.85 * clamp(sum), { layers: 2 }); k.put(ctx, L);
  },
};

// --------------------------------------------------------------------------------------------- CCTV
const CCTV = {
  id: 'cctv', name: 'Videosorveglianza', dur: 2.4, intro: 1.2, demo: 'visto da nessuno',
  make(k, words, inst) { const sc = number(stack(balance(words, nRows(words, { one: 18, two: 34, three: 54, max: 3 }), 'SpaceMono700', {}), 'SpaceMono700', { W: 1180, max: 150, min: 70, gap: 0.62, justify: false, style: inst.style })); const x0 = Math.min(...sc.rows.map((r) => r.x)); for (const r of sc.rows) r.x = x0; const s = sc.rows[0].size; const ex = Math.max(0, s * 6.4 - sc.w) / 2; sc.f = [sc.box[0] - s * 0.7 - ex, sc.cap[1] - s * 1.25, sc.box[2] + s * 0.7 + ex, sc.cap[3] + s * 1.25]; sc.txt = sc.box; sc.box = sc.f; return sc; },
  draw(k, ctx, sc, t, et) {
    const G = hex('#e9ffe9'), GR = hex('#36ff6a'), s = sc.rows[0].size, e = E.out(prog(t, 0, 0.35)), f = sc.f, cx = (f[0] + f[2]) / 2, cy = (f[1] + f[3]) / 2, z = lerp(1.5, 1, e), L0 = s * 0.6;
    const box = grow(f, 40, 40);
    const L = k.layer(box, (x) => {
      x.save(); x.translate(cx, cy); x.scale(z, z); x.translate(-cx, -cy); x.globalAlpha = e; x.strokeStyle = css(W1); x.lineWidth = 5; x.lineCap = 'butt';
      for (const [px, py, a, b] of [[f[0], f[1], 1, 1], [f[2], f[1], -1, 1], [f[0], f[3], 1, -1], [f[2], f[3], -1, -1]]) { x.beginPath(); x.moveTo(px + a * L0, py); x.lineTo(px, py); x.lineTo(px, py + b * L0); x.stroke(); }
      const sm = s * 0.36; x.font = `${sm}px "SpaceMono700"`; x.fillStyle = css(W1); x.textBaseline = 'alphabetic';
      if (Math.floor(et * 1.7) % 2 === 0) { x.fillStyle = css(hex('#ff1f2f')); x.beginPath(); x.arc(f[0] + s * 0.45, f[1] + s * 0.42, sm * 0.30, 0, PI2); x.fill(); } x.fillStyle = css(W1); x.fillText('REC', f[0] + s * 0.72, f[1] + s * 0.54);
      const fr = Math.floor(et * 25), p2 = (n) => String(n).padStart(2, '0'), tc = `03:47:${p2(12 + Math.floor(fr / 25))}:${p2(fr % 25)}`; x.fillText(tc, f[2] - s * 0.45 - x.measureText(tc).width, f[3] - s * 0.32); x.fillText('CAM 04', f[0] + s * 0.45, f[3] - s * 0.32); x.restore();
      const typed = Math.floor(prog(t, 0.22, 1.12) * sc.n + 1e-6); let last = null;
      for (const r of sc.rows) k.text(x, r, r.x, r.y, (g) => { if (g.n >= typed) return null; last = { r, g }; const age = typed - g.n; return { fill: g.color || W1, ch: age <= 1 && t < 1.12 && g.n > 0 ? '█▓#%&/'[Math.floor(rnd(g.n, Math.floor(et * 30)) * 6)] : undefined }; });
      const c = last || { r: sc.rows[0], g: { x: 0, a: 0 } }; if (t > 0.2 && (t < 1.12 || Math.floor(et * 2.4) % 2 === 0)) { x.fillStyle = css(W1); x.fillRect(c.r.x + c.g.x + c.g.a + s * 0.08, c.r.y - c.r.cap - s * 0.06, s * 0.5, c.r.cap + s * 0.12); }
    });
    const T = k.gl('crt', box, { uA: L, uB: k.soft(L, 9) }, { uT: et });
    k.put(ctx, T);
  },
};

// --------------------------------------------------------------------------------------------- DOPPIO
const DOPPIO = {
  id: 'doppio', name: 'Doppia visione', dur: 2.6, intro: 1.2, demo: 'gira la stanza',
  make(k, words, inst) { return number(stack(balance(words, nRows(words, { one: 9, two: 19, three: 32 }), 'Syne800', {}), 'Syne800', { W: 1080, max: 250, min: 100, gap: 0.14, track: -0.03, style: inst.style })); },
  draw(k, ctx, sc, t, et) {
    const box = grow(sc.box, 230, 170), u = E.out(prog(t, 0, 1.2)), am = lerp(150, 30, u), bl = lerp(20, 0, E.outQ(prog(t, 0, 0.75)));
    const L = k.layer(box, (x) => { for (const r of sc.rows) k.text(x, r, r.x, r.y, (g) => ({ fill: g.color || W1 })); });
    const V = k.gl('drunk', box, { uA: L }, { uT: et, uK: lerp(26, 7, u) });
    const cols = k.As(['#ff2ad4', '#3b5bff', '#8c2bff']), S = bl > 0.4 ? k.blur(V, bl) : V;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    cols.forEach((c, i) => { const a = et * (1.25 + i * 0.21) + i * 2.1; k.put(ctx, k.tint(S, c), { dx: Math.cos(a) * am, dy: Math.sin(a * 1.27) * am * 0.42, a: 0.85 * clamp(t * 3), op: 'lighter', s: 1 + 0.03 * Math.sin(a) }); });
    ctx.restore();
    k.glow(ctx, V, k.A('#a030ff'), 30, 0.30 * u, { layers: 1 });
    k.put(ctx, S, { a: 0.94 * smooth(prog(t, 0.15, 0.8)) });
  },
};

// --------------------------------------------------------------------------------------------- NEON
const NEON = {
  id: 'neon', name: 'Neon', dur: 2.4, intro: 1.1, demo: 'luci della città',
  make(k, words, inst) { const sc = number(stack(balance(words, nRows(words, { one: 11, two: 24, three: 40, max: 3 }), 'TiltNeon', { caps: true }), 'TiltNeon', { W: 1060, max: 260, min: 110, gap: 0.34, track: 0.03, justify: false, style: inst.style })); return sc; },
  draw(k, ctx, sc, t, et) {
    const C = k.As(['#ff2bd1', '#21d4ff', '#ff2bd1']), fr = Math.floor(et * 30);
    const lit = (n) => { const a = rr(0.02, 0.62, n, 7, k.seed); if (t < a) return 0; if (t < a + 0.30) return rnd(n, Math.floor((t - a) * 26), 4) > 0.42 ? 1 : 0.06; if (n === Math.floor(sc.n * 0.6) && et > 1.2) { const q = (et * 1.3) % 1; if (q < 0.16) return rnd(fr, 9) > 0.5 ? 1 : 0.18; } return 0.93 + 0.07 * rnd(fr, n, 2); };
    const s = sc.rows[0].size;
    sc.rows.forEach((r, i) => {
      const col = C[i % 3], box = grow([r.x + r.il, r.y - r.cap, r.x + r.ir, r.y], 90, 90);
      k.text(ctx, r, r.x, r.y, () => ({ fill: [0.13, 0.09, 0.13], a: 0.95 * clamp(t * 8) }));           // tubo spento
      const L = k.layer(box, (x) => k.text(x, r, r.x, r.y, (g) => ({ a: lit(g.n), fill: g.color || col })));
      const G1 = k.blur(L, s * 0.035), G2 = k.blur(L, s * 0.12), G3 = k.blur(L, s * 0.34);
      k.put(ctx, G3, { op: 'lighter', a: 0.8 }); k.put(ctx, G2, { op: 'lighter', a: 0.95 }); k.put(ctx, G1, { op: 'lighter', a: 1 }); k.put(ctx, L);
      k.text(ctx, r, r.x, r.y, (g) => { const v = lit(g.n); return v > 0.5 ? { a: v, fill: mixc(g.color || col, W1, 0.80) } : null; });
      // anima bianca piu' sottile: il colore resta sul bordo del tubo
      k.text(ctx, r, r.x, r.y, (g) => { const v = lit(g.n); return v > 0.5 ? { a: v * 0.9, fill: null, stroke: g.color || col, lw: s * 0.018 } : null; });
    });
  },
};

export const C = [RITAGLI, STICKER, KARAOKE, PAROLA, SLOT, S808, ECO, SCORRE, PAPARAZZI, CCTV, DOPPIO, NEON];
