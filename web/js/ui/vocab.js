// Impostazioni di trascrizione GLOBALI (valgono per tutti i progetti): vocabolario, correzioni apprese, qualità.
import { learnCorrections, hintWords } from '../layout/corrections.js';

const KEY = 'reelfx:transcription';
const defaults = () => ({ vocab: '', corrections: {}, quality: 'fast' });

export function get() {
  const d = defaults();
  try {
    const j = JSON.parse(localStorage.getItem(KEY));
    if (j && typeof j === 'object') {
      if (typeof j.vocab === 'string') d.vocab = j.vocab;
      if (j.corrections && typeof j.corrections === 'object' && !Array.isArray(j.corrections)) {
        for (const [k, v] of Object.entries(j.corrections)) if (typeof v === 'string' || (v && typeof v.to === 'string')) d.corrections[k] = v;
      }
      if (j.quality === 'precise') d.quality = 'precise';
    }
  } catch (_) { /* JSON corrotto o localStorage assente: default */ }
  return d;
}
export function set(patch) {
  const s = { ...get(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* quota/privato */ }
  return s;
}
export const learn = (oldText, newText) => {
  const s = get();
  const m = learnCorrections(oldText, newText, s.corrections);
  if (JSON.stringify(m) !== JSON.stringify(s.corrections)) set({ corrections: m });
};
export const resetCorrections = () => set({ corrections: {} });
export const correctionCount = () => Object.keys(get().corrections).length;
export function transcribeExtras(lyrics = '') {
  const s = get();
  return { lyrics: String(lyrics || ''), vocab: hintWords(s.vocab, s.corrections), quality: s.quality };
}
