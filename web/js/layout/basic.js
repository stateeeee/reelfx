import { mulberry32 } from './text.js';

export function parseManualText(text) {
  return String(text ?? '').normalize('NFC')   // accenti scomposti (macOS/PDF)
    .split(/[,\n\r]+/)
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

export function splitPieces(phrase, slotCount) {
  const k = Math.max(0, Math.floor(slotCount || 0));
  const words = String(phrase ?? '').split(/\s+/).filter(Boolean);
  const n = words.length;
  const out = [];
  if (!k) return out;
  if (n <= k) {
    for (let i = 0; i < k; i++) out.push(i < n ? words[i] : '');
    return out;
  }
  const base = Math.floor(n / k), extra = n % k;
  let p = 0;
  for (let i = 0; i < k; i++) {
    const c = base + (i < extra ? 1 : 0);
    out.push(words.slice(p, p + c).join(' '));
    p += c;
  }
  return out;
}

export function distributeEvenly(blockTexts, videoDuration) {
  const D = Math.max(0, Number(videoDuration) || 0);
  const texts = blockTexts.map(t => String(t));
  const w = texts.map(t => Math.max(1, t.replace(/\s+/g, '').length));
  const tot = w.reduce((a, b) => a + b, 0);
  let acc = 0;
  return texts.map((text, i) => {
    const start = (acc / tot) * D;
    acc += w[i];
    return { text, start, end: i === texts.length - 1 ? D : (acc / tot) * D };
  });
}

/** Come distributeEvenly, ma solo dove si canta: spans = [{start,end}] (parole udite o tratti di voce). Le pause fino a
 *  0.6 s contano come voce; intro, stacchi e code strumentali restano senza sottotitoli. */
export function distributeOnVoice(blockTexts, spans, videoDuration) {
  const D = Math.max(0, Number(videoDuration) || 0);
  const voiced = [];
  const list = (spans || []).map(s => ({ start: Math.max(0, s.start), end: Math.min(D, s.end) }))
    .filter(s => s.end > s.start).sort((a, b) => a.start - b.start);
  for (const s of list) {
    const p = voiced[voiced.length - 1];
    if (p && s.start - p.end <= 0.6) p.end = Math.max(p.end, s.end); else voiced.push(s);
  }
  const tot = voiced.reduce((a, s) => a + s.end - s.start, 0);
  if (!tot) return distributeEvenly(blockTexts, D);
  // secondi di voce -> tempo del video; sul confine tra due tratti un inizio va al tratto dopo, una fine resta a quello prima
  const at = (t, isEnd) => {
    for (const s of voiced) {
      const d = s.end - s.start;
      if (t < d - 1e-6 || (isEnd && t <= d + 1e-6)) return s.start + Math.min(t, d);
      t -= d;
    }
    return voiced[voiced.length - 1].end;
  };
  return distributeEvenly(blockTexts, tot).map(b => ({ text: b.text, start: at(b.start, false), end: at(b.end, true) }));
}

// impone almeno MINVIS secondi tra gli inizi (meno solo se non c'è posto) spostandoli il meno possibile
// (pool adjacent violators su t_i = start_i - i*m); i blocchi corti si allungano nel vuoto che li segue fino a minDur
const MINVIS = 0.25;
function spread(out, D, minDur) {
  const n = out.length, m = Math.min(MINVIS, 0.5 * D / n);
  const pools = []; // { sum, len }: media = valore comune del gruppo
  out.forEach((b, i) => {
    let p = { sum: b.start - i * m, len: 1 };
    while (pools.length && pools[pools.length - 1].sum / pools[pools.length - 1].len > p.sum / p.len) {
      const q = pools.pop();
      p = { sum: p.sum + q.sum, len: p.len + q.len };
    }
    pools.push(p);
  });
  const hi = Math.max(0, D - n * m);
  let i = 0;
  for (const p of pools) {
    const t = Math.min(hi, Math.max(0, p.sum / p.len));
    for (let k = 0; k < p.len; k++, i++) out[i].start = Math.min(D, t + i * m);
  }
  out.forEach((b, j) => {
    const next = j + 1 < n ? out[j + 1].start : D;
    b.end = Math.min(Math.max(b.end, b.start + minDur), next);
  });
  return out;
}

export function finalizeTiming(blocks, videoDuration, minDur = 0.6) {
  const D = Math.max(0, Number(videoDuration) || 0);
  const out = blocks.map(b => ({ ...b }));
  const clamp = v => Math.min(D, Math.max(0, Number.isFinite(v) ? v : 0));
  for (const b of out) { b.start = clamp(b.start); b.end = clamp(b.end); if (b.end < b.start) b.end = b.start; }
  // non c'è spazio per tutti a minDur (rap fitto): distanzia gli inizi il minimo, senza perdere la sincronia
  if (out.length && out.length * minDur > D + 1e-9) return spread(out, D, minDur);
  // niente sovrapposizioni (ordine dato)
  for (let i = 0; i < out.length; i++) {
    if (i > 0 && out[i].start < out[i - 1].end) out[i].start = out[i - 1].end;
    if (out[i].end < out[i].start) out[i].end = out[i].start;
    if (i + 1 < out.length && out[i].end > out[i + 1].start && out[i + 1].start >= out[i].start) out[i].end = out[i + 1].start;
  }
  // durata minima: allunga in avanti usando prima il vuoto fino al blocco successivo; se non basta sposta l'inizio
  // del successivo al massimo di MAXPUSH (così la sincronia con l'audio non scivola oltre ~0.15 s). Un blocco che
  // resta più corto del minimo è accettato: meglio un sottotitolo breve ma a tempo che uno lungo in ritardo.
  const MAXPUSH = 0.15;
  const orig = out.map(b => b.start);
  for (let i = 0; i < out.length; i++) {
    const b = out[i];
    if (b.end - b.start >= minDur) continue;
    let want = b.start + minDur;
    if (i + 1 < out.length) want = Math.min(want, Math.max(b.end, out[i + 1].start, orig[i + 1] + MAXPUSH));
    else want = Math.min(want, Math.max(b.end, D));
    b.end = Math.max(b.end, want);
    if (i + 1 < out.length && out[i + 1].start < b.end) {
      out[i + 1].start = b.end;
      if (out[i + 1].end < out[i + 1].start) out[i + 1].end = out[i + 1].start;
    }
  }
  // se si sfora la durata, ricompatta all'indietro
  for (let i = out.length - 1; i >= 0; i--) {
    const b = out[i];
    const limit = i + 1 < out.length ? out[i + 1].start : D;
    if (b.end > limit) b.end = limit;
    if (i === out.length - 1 && b.end >= D - 1e-9 && b.end - b.start < minDur) b.start = Math.max(0, b.end - minDur);
    if (i > 0 && out[i - 1].end > b.start) out[i - 1].end = b.start;
  }
  let t = 0;
  for (const b of out) { b.start = Math.min(D, Math.max(t, b.start)); b.end = Math.min(D, Math.max(b.start, b.end)); t = b.end; }
  if (out.some(b => b.end - b.start < MINVIS - 1e-9)) spread(out, D, minDur);   // blocchi schiacciati: non si leggerebbero
  return out;
}

export function assignTemplates(blocks, templates, seed) {
  const rng = mulberry32(seed ?? 1);
  const list = (templates || []).map(t => ({ id: t.id, slots: t.slotCount ?? t.slots?.length ?? 1 }));
  if (!list.length) return blocks.map(b => ({ ...b }));
  const shuffle = () => {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  let bag = shuffle();
  let prev = null;
  return blocks.map(b => {
    const words = String(b.text ?? '').split(/\s+/).filter(Boolean).length;
    const pick = () => {
      let idx = bag.findIndex(t => t.id !== prev && t.slots <= words);
      if (idx < 0) idx = bag.findIndex(t => t.id !== prev);
      return idx;
    };
    let idx = pick();
    if (idx < 0) { bag = shuffle(); idx = pick(); }
    let chosen;
    if (idx < 0) { chosen = bag.shift() ?? list[0]; if (!bag.length) bag = shuffle(); } // un solo template
    else { chosen = bag.splice(idx, 1)[0]; if (!bag.length) bag = shuffle(); }
    prev = chosen.id;
    const out = { ...b, templateId: chosen.id };
    if (out.seed === undefined || out.seed === null) out.seed = Math.floor(rng() * 2147483647);
    return out;
  });
}
