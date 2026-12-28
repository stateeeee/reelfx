import { prog, smooth, balance, stack, nRows } from './kit.js';
// --------------------------------------------------------------------------------------------- HELVETICA (sottotitoli normali)
const F = 'TeXGyreHerosBold';
const HELVETICA = {
  id: 'helvetica', flat: true, name: 'Helvetica', dur: 0.4, intro: 0.12, demo: 'questo è un sottotitolo normale, si legge e basta', plain: true,
  make(k, words, inst) {
    // la grandezza finale la decide fxFit (come tutti i preset): qui conta solo in quante righe dividere la frase
    const opt = { caps: false, track: -0.012, style: inst.style }, rows = balance(words, nRows(words, { one: 11, two: 26, three: 45 }), F, opt);
    return stack(rows, F, { W: 1e6, max: 96, min: 96, gap: 0.52, justify: false, H: 1e6, ...opt });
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
