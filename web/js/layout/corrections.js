// Correzioni apprese dalle modifiche dell'utente (funzioni pure, nessun DOM/localStorage).
import { normalizeToken } from './text.js';

const MAX_ENTRIES = 300, MAX_HINTS = 150;
// Prudenza: una correzione su una parola corta e comune ("che" → "chi") può valere solo per quella frase.
// Si applica da sola alle trascrizioni successive se la parola è lunga (≥ 5 lettere: nomi, slang) o se è
// stata corretta allo stesso modo almeno 2 volte; prima di allora serve solo come suggerimento a Whisper.
const MIN_LEN_AUTO = 5, MIN_TIMES_AUTO = 2, MAX_CHANGED = 2;
const entry = (v) => (typeof v === 'string' ? { to: v, n: 1 } : v && typeof v.to === 'string' ? { to: v.to, n: +v.n || 1 } : null);
const EDGE = /^([^\p{L}\p{N}]*)([\s\S]*?)([^\p{L}\p{N}]*)$/u;

/** Parole (separate da spazi) con almeno una lettera/cifra. */
function words(text) { return String(text ?? '').split(/\s+/).filter((w) => normalizeToken(w)); }
const strip = (w) => EDGE.exec(w)[2];

/** Impara le differenze parola-per-parola tra il testo vecchio e quello nuovo. Restituisce una nuova mappa. */
export function learnCorrections(oldText, newText, map = {}) {
  const out = { ...map };
  const a = words(oldText), b = words(newText);
  if (!a.length || a.length !== b.length) return out;
  const changed = a.map((_, i) => i).filter((i) => normalizeToken(a[i]) !== normalizeToken(b[i]));
  if (changed.length > MAX_CHANGED) return out;   // frase riscritta, non una correzione di parola
  for (const i of changed) {
    const no = normalizeToken(a[i]), nn = normalizeToken(b[i]);
    // ritorno alla forma originale: la voce "nn → ..." che dava `no` va tolta
    const back = entry(out[nn]);
    if (back && normalizeToken(back.to) === no) { delete out[nn]; continue; }
    const prev = entry(out[no]), to = strip(b[i]);
    delete out[no];   // riinserita in coda = la più recente
    out[no] = { to, n: prev && normalizeToken(prev.to) === nn ? prev.n + 1 : 1 };
  }
  const keys = Object.keys(out);
  for (let i = 0; i < keys.length - MAX_ENTRIES; i++) delete out[keys[i]];
  return out;
}

const isAuto = (key, e) => key.length >= MIN_LEN_AUTO || e.n >= MIN_TIMES_AUTO;

/** Applica la mappa alle parole di Whisper [{word,start,end,prob}]; conserva la punteggiatura ai bordi. */
export function applyCorrections(wordList, map = {}) {
  return (wordList || []).map((w) => {
    const n = normalizeToken(w.word);
    const e = n && Object.prototype.hasOwnProperty.call(map || {}, n) ? entry(map[n]) : null;
    if (!e || !isAuto(n, e)) return { ...w };
    const m = EDGE.exec(String(w.word));
    return { ...w, word: m[1] + e.to + m[3] };
  });
}

/** Parole/nomi da suggerire a Whisper: vocabolario dell'utente poi parole corrette apprese. */
export function hintWords(vocabText, map = {}) {
  const seen = new Set(), out = [];
  const add = (s) => {
    const t = String(s ?? '').trim(), k = t.toLowerCase();
    if (!t || seen.has(k)) return;
    seen.add(k); out.push(t);
  };
  String(vocabText ?? '').split(/[,\n]+/).forEach(add);
  Object.values(map || {}).forEach((v) => { const e = entry(v); if (e) add(e.to); });
  return out.slice(0, MAX_HINTS);
}
