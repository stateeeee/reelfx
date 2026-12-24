// Layout finto con la stessa API di layout/index.js (SPEC §12). Solo per sviluppo UI (?mock=1).
export function parseManualText(text) {
  return String(text || '').split(/[,\n]+/).map((s) => s.trim()).filter(Boolean);
}
export function splitPieces(phrase, n) {
  const w = String(phrase).split(/\s+/).filter(Boolean);
  if (n <= 1) return [w.join(' ')];
  const out = []; let i = 0;
  for (let k = 0; k < n; k++) {
    const take = Math.ceil((w.length - i) / (n - k));
    out.push(w.slice(i, i + take).join(' ')); i += take;
  }
  return out;
}
export function segmentTranscript(words, { maxWords = 4, maxChars = 24, pauseGap = 0.35 } = {}) {
  const out = []; let cur = null;
  for (const w of words) {
    const txt = String(w.word).trim(); if (!txt) continue;
    if (cur && (cur.n >= maxWords || (cur.text + ' ' + txt).length > maxChars || w.start - cur.end > pauseGap)) { out.push(cur); cur = null; }
    if (!cur) cur = { text: txt, start: w.start, end: w.end, n: 1 };
    else { cur.text += ' ' + txt; cur.end = w.end; cur.n++; }
  }
  if (cur) out.push(cur);
  return out.map(({ text, start, end }) => ({ text, start, end }));
}
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
export function alignBlocks(texts, words, D) {
  const res = []; let p = 0;
  for (const t of texts) {
    const first = norm(t.split(/\s+/)[0]); let found = -1;
    for (let i = p; i < words.length; i++) if (norm(words[i].word) === first) { found = i; break; }
    if (found < 0) { res.push({ text: t, start: NaN, end: NaN }); continue; }
    const n = t.split(/\s+/).length, last = Math.min(words.length - 1, found + n - 1);
    res.push({ text: t, start: words[found].start, end: words[last].end }); p = last + 1;
  }
  // interpola i mancanti
  for (let i = 0; i < res.length; i++) if (isNaN(res[i].start)) {
    let a = i - 1, b = i + 1; while (b < res.length && isNaN(res[b].start)) b++;
    const t0 = a >= 0 ? res[a].end : 0, t1 = b < res.length ? res[b].start : D, cnt = b - a - 1, k = i - a - 1;
    res[i].start = t0 + (t1 - t0) * k / cnt; res[i].end = t0 + (t1 - t0) * (k + 1) / cnt;
  }
  return res;
}
export function distributeEvenly(texts, D) {
  const tot = texts.reduce((s, t) => s + t.length, 0) || 1; let t0 = 0;
  return texts.map((t) => { const d = D * t.length / tot, o = { text: t, start: t0, end: t0 + d }; t0 += d; return o; });
}
export const distributeOnVoice = (texts, spans, D) => distributeEvenly(texts, D);
export function finalizeTiming(blocks, D) {
  const out = blocks.map((b) => ({ ...b })).sort((a, b) => a.start - b.start);
  for (let i = 0; i < out.length; i++) {
    const b = out[i];
    b.start = Math.max(0, Math.min(b.start, D - 0.6));
    if (i > 0) b.start = Math.max(b.start, out[i - 1].end);
    b.end = Math.min(D, Math.max(b.end, b.start + 0.6));
    if (i + 1 < out.length) b.end = Math.min(b.end, Math.max(out[i + 1].start, b.start + 0.1));
  }
  return out;
}
export function assignTemplates(blocks, templates, seed = 1) {
  let s = seed >>> 0 || 1; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  let bag = [], prev = null;
  return blocks.map((b) => {
    if (!bag.length) { bag = templates.map((t) => t.id).sort(() => rnd() - 0.5); if (bag[bag.length - 1] === prev && bag.length > 1) bag.unshift(bag.pop()); }
    let i = bag.length - 1; if (bag[i] === prev && bag.length > 1) i--;
    const id = bag.splice(i, 1)[0]; prev = id; return { ...b, templateId: id };
  });
}
