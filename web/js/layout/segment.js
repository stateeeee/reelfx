const STRONG = /[.!?…]+["'»”)]*$/;
const WEAK = /[,;:]+["'»”)]*$/;

function clean(w) { return String(w ?? '').normalize('NFC').trim(); }
function chars(ws) { return ws.map(w => clean(w.word).replace(/,/g, '')).join(' ').length; }

// Parole "deboli": non conviene chiudere un blocco su di esse (articoli, preposizioni, congiunzioni, clitici).
const WEAK_END = new Set(('il lo la le gli i l un uno una un di a da in con su per tra fra e ed o ma che non mi ti si ci vi ne ' +
  'quella quello questa questo quel quei quelle del dello della dei degli delle al allo alla ai agli alle dal dalla nel nella sul sulla come se mio mia miei tuo tua ' +
  'el los las de en por y the an of to on and or but my your').split(' '));
// Aferesi ('sto, 'na, 'cause…): parole a sé anche se iniziano con l'apostrofo
const APHAERESIS = new Set('sto sta sti ste na no n nu mo ndo o cause em til bout'.split(' '));
// w.join (dal server) dice se la parola continua la precedente; le cache vecchie non ce l'hanno
function joinsPrev(w, word, start, prev) {
  if (!/^['’]/.test(word)) return false;
  if (typeof w.join === 'boolean') return w.join;
  return start - prev.end < 0.3 && !APHAERESIS.has(word.slice(1).toLowerCase().replace(/[^\p{L}]+$/u, ''));
}
const normW = (w) => w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');

/** Spezza una corsa di parole contigue in blocchi bilanciati (programmazione dinamica): preferisce tagliare sulle
 *  pause più lunghe/punteggiatura e non chiudere su articoli/preposizioni. Ritorna array di array di parole. */
function splitRun(run, maxWords, maxChars) {
  const n = run.length;
  if (n <= 1) return [run];
  const k = Math.ceil(n / maxWords), target = n / k;
  const lenChars = (a, b) => { let c = 0; for (let i = a; i < b; i++) c += run[i].word.length + 1; return c - 1; };
  const bCost = (j) => {   // costo di un taglio dopo la parola j (0-based), j < n-1
    const w = run[j], nx = run[j + 1], gap = Math.max(0, nx.start - w.end);
    let c = -Math.min(gap, 0.4) * 8;
    if (WEAK_END.has(normW(w.word))) c += 7;
    if (WEAK.test(w.word)) c -= 3;
    return c;
  };
  const best = new Array(n + 1).fill(Infinity), from = new Array(n + 1).fill(-1);
  best[0] = 0;
  for (let j = 1; j <= n; j++) {
    for (let i = Math.max(0, j - maxWords); i < j; i++) {
      if (best[i] === Infinity) continue;
      const size = j - i;
      if (size > 1 && lenChars(i, j) > maxChars) continue;
      let c = best[i] + 0.6 * (size - target) ** 2 + (size === 1 ? 1.5 : 0) + (j < n ? bCost(j - 1) : 0);
      if (c < best[j]) { best[j] = c; from[j] = i; }
    }
  }
  if (best[n] === Infinity) { // parole lunghissime: taglio greedy di sicurezza
    const out = []; for (let i = 0; i < n; i += maxWords) out.push(run.slice(i, i + maxWords)); return out;
  }
  const out = []; for (let j = n; j > 0; j = from[j]) out.unshift(run.slice(from[j], j));
  return out;
}

export function segmentTranscript(words, opts = {}) {
  const maxWords = opts.maxWords ?? 4, maxChars = opts.maxChars ?? 24, pauseGap = opts.pauseGap ?? 0.35;
  const ws = [];
  for (const w of (words || [])) {
    const word = clean(w.word);
    if (!word || !Number.isFinite(w.start) || !Number.isFinite(w.end)) continue;
    const o = { word, start: w.start, end: Math.max(w.end, w.start) };
    // Whisper separa a volte l'apostrofo ("c" + "'è"): riattacca alla parola precedente
    const prev = ws[ws.length - 1];
    if (prev && joinsPrev(w, word, o.start, prev)) { prev.word += word; prev.end = o.end; continue; }
    ws.push(o);
  }
  // corse contigue: si interrompono su pause lunghe e punteggiatura forte
  const chunks = []; // { ws, strongEnd }
  let run = [];
  const flushRun = (strong) => {
    if (!run.length) return;
    const parts = splitRun(run, maxWords, maxChars);
    parts.forEach((p, i) => chunks.push({ ws: p, strong: strong && i === parts.length - 1 }));
    run = [];
  };
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    if (run.length && w.start - run[run.length - 1].end > pauseGap) flushRun(false);
    run.push(w);
    if (STRONG.test(w.word)) flushRun(true);
  }
  flushRun(false);

  // accorpa blocchi di 1 parola al vicino più vicino nel tempo
  const gapBetween = (a, b) => b.ws[0].start - a.ws[a.ws.length - 1].end;
  const maxW = maxWords + 1, maxC = Math.round(maxChars * 1.4), mergeGap = Math.max(pauseGap * 2.5, 0.8);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (c.ws.length !== 1) continue;
      const prev = chunks[i - 1], next = chunks[i + 1];
      const okPrev = prev && !prev.strong && gapBetween(prev, c) <= mergeGap && prev.ws.length + 1 <= maxW && chars([...prev.ws, ...c.ws]) <= maxC;
      const okNext = next && !c.strong && gapBetween(c, next) <= mergeGap && next.ws.length + 1 <= maxW && chars([...c.ws, ...next.ws]) <= maxC;
      if (!okPrev && !okNext) continue;
      const usePrev = okPrev && (!okNext || gapBetween(prev, c) <= gapBetween(c, next));
      if (usePrev) { prev.ws = [...prev.ws, ...c.ws]; prev.strong = c.strong; chunks.splice(i, 1); }
      else { next.ws = [...c.ws, ...next.ws]; chunks.splice(i, 1); }
      changed = true; break;
    }
  }

  const blocks = chunks.map(c => ({
    text: c.ws.map(w => w.word).join(' ').replace(/\s*,\s*/g, ' ').replace(/[,;:.…]+(?=\s|$)/g, '').replace(/\s+/g, ' ').trim(),
    start: c.ws[0].start, end: c.ws[c.ws.length - 1].end,
  })).filter(b => b.text);

  // durata minima sensata (0.4 s) senza invadere il blocco successivo
  const minDur = 0.4;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const limit = i + 1 < blocks.length ? blocks[i + 1].start : Infinity;
    if (b.end - b.start < minDur) b.end = Math.max(b.end, Math.min(b.start + minDur, limit));
  }
  return blocks;
}
