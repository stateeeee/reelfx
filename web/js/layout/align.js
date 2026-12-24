import { normalizeToken, similarity } from './text.js';
import { distributeEvenly, distributeOnVoice } from './basic.js';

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
const MIN_RATIO = 0.25;      // sotto: il testo non è quello cantato
const MIN_RATIO_LONG = 0.35; // testo più lungo dell'audio: cercando il punto migliore qualche parola comune si trova sempre
const MIN_EDGE = 0.34;       // quota di lettere ritrovate perché un blocco possa fare da primo/ultimo riconosciuto
const MAX_HOLE = 2.5;        // secondi: una parola del blocco più lontana di così dalle altre è un abbinamento casuale
const CHAR_S = 0.08, BLOCK_S = 0.4; // durata stimata di un blocco non riconosciuto

const chars = t => Math.max(1, t.replace(/\s+/g, '').length);

/** Quanti blocchi non riconosciuti tenere prima del primo (o dopo l'ultimo) riconosciuto quando il testo è più lungo
 *  della clip: solo quelli coperti da voce non capita, cioè parole udite e non abbinate oppure secondi di voce.
 *  group va dal blocco più vicino al riconosciuto al più lontano. */
function keepAtEdge(group, heardSec, heardWords, voiceSec) {
  let k = 0, sec = 0, toks = 0;
  for (const t of group) {
    sec += chars(t) * 0.06; toks += t.split(/\s+/).filter(normalizeToken).length;
    if (!(sec <= heardSec * 1.3 && heardWords >= toks * 0.5) && !(sec <= voiceSec)) break;
    k++;
  }
  return k;
}

/** Allinea i blocchi scritti a mano alle parole trascritte. Il testo può essere più lungo dell'audio: i blocchi cantati
 *  fuori dalla clip non vengono restituiti (out.dropped = quanti). out.matchRatio = quota di parole ritrovate nel tratto
 *  cantato; out.unmatched = true se il testo non è quello dell'audio (blocchi distribuiti dove c'è voce).
 *  voice = tratti di voce [[inizio, fine], ...] trovati dal server (facoltativo). */
export function alignBlocks(blockTexts, words, videoDuration, voice = []) {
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

  // Needleman-Wunsch: saltare l'inizio o la fine del testo non costa nulla (il testo può essere la canzone intera)
  const W = m + 1;
  const S = new Float32Array((n + 1) * W);
  const T = new Uint8Array((n + 1) * W); // 1 diag, 2 up (salta token testo), 3 left (salta parola audio)
  for (let i = 1; i <= n; i++) { T[i * W] = 2; }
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
  let i = 0, j = m;
  for (let k = 1; k <= n; k++) if (S[k * W + m] >= S[i * W + m]) i = k;
  while (i > 0 || j > 0) {
    const t = T[i * W + j];
    if (t === 1) { match[i - 1] = j - 1; quality[i - 1] = pairScore(A[i - 1].tok, B[j - 1]); i--; j--; }
    else if (t === 2) i--;
    else j--;
  }

  // testo che non somiglia all'audio (es. altra canzone, voce non capita): meglio distribuirlo dove c'è voce che
  // inventare tempi. La quota si misura sul tratto cantato, non su tutto il testo.
  let goodTok = 0, lo = n, hi = -1;
  for (let k = 0; k < n; k++) if (match[k] >= 0 && quality[k] > 0) { goodTok++; lo = Math.min(lo, k); hi = k; }
  const matchRatio = goodTok / Math.min(n, Math.max(hi - lo + 1, m));
  if (matchRatio < (n > m * 1.5 ? MIN_RATIO_LONG : MIN_RATIO)) {
    return Object.assign(distributeOnVoice(texts, ws, D), { matchRatio, unmatched: true, dropped: 0 });
  }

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

  // una parola abbinata lontana dal resto del blocco (un "non" detto sull'intro) non deve decidere quando compare
  for (let b = 0, k = 0; b < texts.length; b++) {
    let best = null, cur = null;
    for (; k < n && A[k].block === b; k++) {
      if (match[k] < 0 || !good[b]) continue;
      const w = ws[match[k]], size = quality[k] > 0 ? A[k].tok.length : 0;
      if (!cur || w.start - ws[cur.l].end > MAX_HOLE) cur = { f: match[k], l: match[k], size: 0 };
      cur.l = match[k]; cur.size += size;
      if (!best || cur.size > best.size) best = cur;
    }
    if (best) { first[b] = best.f; last[b] = best.l; }
  }
  // il primo e l'ultimo blocco riconosciuti decidono dove inizia il testo cantato: non bastano una "e" o un "la"
  const got = new Array(texts.length).fill(0), all = new Array(texts.length).fill(0);
  for (let k = 0; k < n; k++) { all[A[k].block] += A[k].tok.length; if (match[k] >= 0 && quality[k] > 0) got[A[k].block] += A[k].tok.length; }
  let fb = 0, lb = texts.length - 1;
  if (first.some((f, b) => f >= 0 && got[b] >= MIN_EDGE * all[b])) {
    for (; first[fb] < 0 || got[fb] < MIN_EDGE * all[fb]; fb++) first[fb] = last[fb] = -1;
    for (; first[lb] < 0 || got[lb] < MIN_EDGE * all[lb]; lb--) first[lb] = last[lb] = -1;
  } else {
    while (first[fb] < 0) fb++;
    while (first[lb] < 0) lb--;
  }
  const t0 = ws[first[fb]].start, t1 = Math.max(ws[last[lb]].end, t0);
  const estimate = texts.reduce((a, t) => a + chars(t) * CHAR_S + BLOCK_S, 0);
  let head = fb, tail = texts.length - 1 - lb;
  if (estimate > D * 1.3) {   // testo più lungo della clip (es. la canzone intera): fuori le righe che qui non si cantano
    const voiceIn = (a, b) => (voice || []).reduce((s, [x, y]) => s + Math.max(0, Math.min(y, b) - Math.max(x, a)), 0);
    const heard = (a, b) => ws.slice(a, b).reduce((s, w) => s + Math.min(1, w.end - w.start), 0);   // parole sparse sul beat pesano poco
    head = keepAtEdge(texts.slice(0, fb).reverse(), heard(0, first[fb]), first[fb], voiceIn(0, t0));
    tail = keepAtEdge(texts.slice(lb + 1), heard(last[lb] + 1, m), m - 1 - last[lb], voiceIn(t1, D));
  }
  const from = fb - head, to = lb + tail + 1;

  const res = texts.slice(from, to).map((text, b) => ({ text, start: NaN, end: NaN, _m: first[b + from] >= 0 }));
  let prevIdx = -1;
  for (let b = 0; b < res.length; b++) {
    if (!res[b]._m) continue;
    let f = first[b + from], l = last[b + from];
    if (f <= prevIdx) f = Math.min(prevIdx + 1, ws.length - 1); // sicurezza (non dovrebbe accadere)
    if (l < f) l = f;
    res[b].start = ws[f].start; res[b].end = Math.max(ws[l].end, ws[f].start);
    prevIdx = l;
  }

  // interpola i blocchi senza match tra i vicini
  let b = 0;
  while (b < res.length) {
    if (res[b]._m) { b++; continue; }
    let e = b; while (e < res.length && !res[e]._m) e++;
    const group = res.slice(b, e);
    const hasPrev = b > 0, hasNext = e < res.length;
    const tot = group.reduce((a, g) => a + chars(g.text), 0);
    let lo = hasPrev ? res[b - 1].end : 0;
    let hi = hasNext ? res[e].start : D;
    if (hi < lo) hi = lo;
    // in testa/coda non stirare su silenzi lunghi: ~0.08 s a carattere + 0.4
    const cap = tot * CHAR_S + BLOCK_S * group.length;
    if (!hasPrev && hi - lo > cap) lo = hi - cap;
    if (!hasNext && hi - lo > cap) hi = lo + cap;
    // troppo stretto per essere visibili: prendi tempo dalla coda del blocco precedente (l'inizio conta più della fine),
    // oppure, in testa, dall'inizio del successivo
    const need = MIN_VIS * group.length;
    if (hi - lo < need) {
      const nb = hasPrev ? res[b - 1] : hasNext ? res[e] : null;
      if (nb) {
        const span = hasPrev ? hi - nb.start : nb.end - lo;
        const w = chars(nb.text);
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
      const span = (hi - lo) * chars(g.text) / tot;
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
  return Object.assign(out, { matchRatio, unmatched: false, dropped: texts.length - out.length });
}
