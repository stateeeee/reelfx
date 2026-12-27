import { E, clamp, lerp, prog, smooth, hex, css, line, balance, stack, grow } from './kit.js';
// --------------------------------------------------------------------------------------------- HELVETICA (sottotitoli normali)
const F = 'TeXGyreHerosBold';
const HELVETICA = {
  id: 'helvetica', flat: true, name: 'Helvetica', dur: 0.4, intro: 0.12, demo: 'questo è un sottotitolo normale, si legge e basta', plain: true,
  make(k, words, inst) {
    const f = (inst.font && inst.font.main) || F, size = 96, opt = { caps: false, track: -0.012, style: inst.style };
    let n = 1; while (n < 4 && Math.max(...balance(words, n, f, opt).map((r) => line(r, f, size, opt).w)) > 1240 && n < words.length) n++;
    const sc = stack(balance(words, n, f, opt), f, { W: 1e6, max: size, min: size, gap: 0.52, justify: false, H: 1e6, ...opt });
    const over = sc.w / 1700; if (over > 1) return stack(balance(words, n, f, opt), f, { W: 1e6, max: size / over, min: size / over, gap: 0.52, justify: false, H: 1e6, ...opt });
    return sc;
  },
  draw(k, ctx, sc, t, et) {
    const a = smooth(prog(t, 0, 0.1));
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.62)'; ctx.shadowBlur = 12 * k.d; ctx.shadowOffsetY = 3 * k.d;
    for (const r of sc.rows) k.text(ctx, r, r.x, r.y, (g) => ({ fill: g.color || [1, 1, 1] }), { a });
    ctx.restore();
    for (const r of sc.rows) k.text(ctx, r, r.x, r.y, (g) => ({ fill: g.color || [1, 1, 1] }), { a });
  },
};
export const Z = [HELVETICA];
