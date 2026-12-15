import { mulberry32 } from './text.js';

export function parseManualText(text) {
  return String(text ?? '')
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

export function finalizeTiming(blocks, videoDuration, minDur = 0.6) {
  const D = Math.max(0, Number(videoDuration) || 0);
  const out = blocks.map(b => ({ ...b }));
  const clamp = v => Math.min(D, Math.max(0, Number.isFinite(v) ? v : 0));
  for (const b of out) { b.start = clamp(b.start); b.end = clamp(b.end); if (b.end < b.start) b.end = b.start; }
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
  // se non c'è spazio per tutti a minDur, ripartisci equamente
  if (out.length && out.length * minDur > D + 1e-9) {
    const step = D / out.length;
    out.forEach((b, i) => { b.start = i * step; b.end = (i + 1) * step; });
  }
  let t = 0;
  for (const b of out) { b.start = Math.min(D, Math.max(t, b.start)); b.end = Math.min(D, Math.max(b.start, b.end)); t = b.end; }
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
