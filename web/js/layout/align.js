import { normalizeToken, similarity } from './text.js';
import { distributeEvenly } from './basic.js';

function pairScore(a, b) {
  if (a === b) return 3;
  const minLen = Math.min(a.length, b.length);
  const sim = similarity(a, b);
  if (minLen >= 3 && sim >= 0.6) return 1 + 2 * sim - 1; // 0.2..1 -> 1.. (fuzzy)
  if (minLen >= 2 && sim >= 0.75) return 1 + sim;
  return -1;
}
const GAP_TEXT = -1.2;  // token scritto senza controparte (parola mancante nella trascrizione)
const GAP_AUDIO = -0.7; // parola trascritta in più (ad-lib, rumore)
const MIN_VIS = 0.45;   // secondi minimi per blocco senza match

export function alignBlocks(blockTexts, words, videoDuration) {
  const D = Math.max(0, Number(videoDuration) || 0);
  const texts = blockTexts.map(t => String(t));
  const ws = (words || []).filter(w => Number.isFinite(w.start) && Number.isFinite(w.end) && normalizeToken(w.word));
  if (!texts.length) return [];
  if (!ws.length) return distributeEvenly(texts, D);

  const A = []; // token del testo: { tok, block }
  texts.forEach((t, bi) => {
    for (const w of t.split(/\s+/)) { const n = normalizeToken(w); if (n) A.push({ tok: n, block: bi }); }
  });
  const B = ws.map(w => normalizeToken(w.word));
  const n = A.length, m = B.length;
  if (!n) return distributeEvenly(texts, D);

  // Needleman-Wunsch globale
  const W = m + 1;
  const S = new Float32Array((n + 1) * W);
  const T = new Uint8Array((n + 1) * W); // 1 diag, 2 up (salta token testo), 3 left (salta parola audio)
  for (let i = 1; i <= n; i++) { S[i * W] = i * GAP_TEXT; T[i * W] = 2; }
  for (let j = 1; j <= m; j++) { S[j] = j * GAP_AUDIO; T[j] = 3; }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const d = S[(i - 1) * W + j - 1] + pairScore(A[i - 1].tok, B[j - 1]);
      const u = S[(i - 1) * W + j] + GAP_TEXT;
      const l = S[i * W + j - 1] + GAP_AUDIO;
      let best = d, t = 1;
      if (u > best) { best = u; t = 2; }
      if (l > best) { best = l; t = 3; }
      S[i * W + j] = best; T[i * W + j] = t;
    }
  }
  const match = new Int32Array(n).fill(-1);
  const quality = new Float32Array(n);
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const t = T[i * W + j];
    if (t === 1) { match[i - 1] = j - 1; quality[i - 1] = pairScore(A[i - 1].tok, B[j - 1]); i--; j--; }
    else if (t === 2) i--;
    else j--;
  }

  // testo che non somiglia all'audio (es. parlato non riconosciuto): meglio distribuire uniformemente che inventare tempi
  let goodTok = 0;
  for (let k = 0; k < n; k++) if (match[k] >= 0 && quality[k] > 0) goodTok++;
  const matchRatio = goodTok / n;
  if (matchRatio < 0.25) { const d = distributeEvenly(texts, D); d.matchRatio = matchRatio; return d; }

  // per blocco: parole abbinate; le sostituzioni (score<0) contano solo se il blocco ha anche match reali
  const first = new Array(texts.length).fill(-1), last = new Array(texts.length).fill(-1);
  const good = new Array(texts.length).fill(false);
  for (let k = 0; k < n; k++) if (match[k] >= 0 && quality[k] > 0) good[A[k].block] = true;
  for (let k = 0; k < n; k++) {
    if (match[k] < 0) continue;
    const b = A[k].block;
    if (!good[b]) continue;
    if (first[b] < 0 || match[k] < first[b]) first[b] = match[k];
    if (match[k] > last[b]) last[b] = match[k];
  }

  const res = texts.map((text, b) => ({ text, start: NaN, end: NaN, _m: first[b] >= 0 }));
  let prevIdx = -1;
  for (let b = 0; b < res.length; b++) {
    if (!res[b]._m) continue;
    let f = first[b], l = last[b];
    if (f <= prevIdx) f = Math.min(prevIdx + 1, ws.length - 1); // sicurezza (non dovrebbe accadere)
    if (l < f) l = f;
    res[b].start = ws[f].start; res[b].end = Math.max(ws[l].end, ws[f].start);
    prevIdx = l;
  }

  if (!res.some(r => r._m)) {
    const s = ws[0].start, e = ws[ws.length - 1].end;
    const d = distributeEvenly(texts, e - s);
    return d.map(x => ({ text: x.text, start: x.start + s, end: x.end + s }));
  }

  // interpola i blocchi senza match tra i vicini
  const weight = t => Math.max(1, t.replace(/\s+/g, '').length);
  let b = 0;
  while (b < res.length) {
    if (res[b]._m) { b++; continue; }
    let e = b; while (e < res.length && !res[e]._m) e++;
    const group = res.slice(b, e);
    const hasPrev = b > 0, hasNext = e < res.length;
    const tot = group.reduce((a, g) => a + weight(g.text), 0);
    let lo = hasPrev ? res[b - 1].end : 0;
    let hi = hasNext ? res[e].start : D;
    if (hi < lo) hi = lo;
    // in testa/coda non stirare su silenzi lunghi: ~0.08 s a carattere + 0.4
    const cap = tot * 0.08 * 1.0 + 0.4 * group.length;
    if (!hasPrev && hi - lo > cap) lo = hi - cap;
    if (!hasNext && hi - lo > cap) hi = lo + cap;
    // troppo stretto per essere visibili: prendi tempo dalla coda del blocco precedente (l'inizio conta più della fine),
    // oppure, in testa, dall'inizio del successivo
    const need = MIN_VIS * group.length;
    if (hi - lo < need) {
      const nb = hasPrev ? res[b - 1] : hasNext ? res[e] : null;
      if (nb) {
        const span = hasPrev ? hi - nb.start : nb.end - lo;
        const w = weight(nb.text);
        const keep = Math.max(Math.min(nb.end - nb.start, MIN_VIS), span * w / (w + tot));
        if (hasPrev) {
          const newLo = Math.max(nb.start + keep, hi - need);
          if (newLo < lo) { lo = newLo; nb.end = Math.min(nb.end, lo); }
        } else {
          const newHi = Math.min(nb.end - keep, lo + need);
          if (newHi > hi) { hi = newHi; nb.start = Math.max(nb.start, hi); }
        }
      }
    }
    let acc = lo;
    for (const g of group) {
      const span = (hi - lo) * weight(g.text) / tot;
      g.start = acc; g.end = acc + span; acc += span;
    }
    b = e;
  }

  // monotonia garantita
  let t = 0;
  const out = res.map(r => {
    const start = Math.max(t, r.start);
    const end = Math.max(start, r.end);
    t = end;
    return { text: r.text, start, end };
  });
  out.matchRatio = matchRatio;   // frazione di parole scritte ritrovate nell'audio (0..1)
  return out;
}
