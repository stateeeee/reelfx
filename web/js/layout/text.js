// Utilità di testo pure (nessuna dipendenza).

/** Normalizza per il confronto: minuscole, senza accenti, senza punteggiatura/apostrofi. */
export function normalizeToken(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[’‘`´']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Spezza un testo in parole (spazi) e ne restituisce i token normalizzati non vuoti, con la parola originale. */
export function tokenize(text) {
  const out = [];
  for (const w of String(text ?? '').split(/\s+/)) {
    if (!w) continue;
    const n = normalizeToken(w);
    if (n) out.push(n);
  }
  return out;
}

export function editDistance(a, b) {
  if (a === b) return 0;
  const n = a.length, m = b.length;
  if (!n) return m;
  if (!m) return n;
  let prev = new Array(m + 1), cur = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      const c = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m];
}

/** Similarità 0..1 tra due token normalizzati. */
export function similarity(a, b) {
  if (a === b) return 1;
  const L = Math.max(a.length, b.length);
  if (!L) return 1;
  return 1 - editDistance(a, b) / L;
}

export function mulberry32(seed) {
  let a = (seed >>> 0) || 0x9e3779b9;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
