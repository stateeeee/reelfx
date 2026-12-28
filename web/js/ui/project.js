// Salvataggio automatico del progetto in localStorage: uno per ogni file video (nome + dimensione, così due video
// diversi con lo stesso nome, es. IMG_0001.MOV, non si sovrascrivono). v: 2 = i tempi tengono conto della sigla.
import { state, notify, LOOK_KEYS } from './state.js';

const PREFIX = 'reelfx:project:';
const keyOf = (file) => `${PREFIX}${file.name}|${file.size}`;
let timer = null, warned = false;

const read = (key) => {
  try { const p = JSON.parse(localStorage.getItem(key)); return p && Array.isArray(p.blocks) ? p : null; } catch (_) { return null; }
};
function write(key, value) { try { localStorage.setItem(key, value); return true; } catch (_) { return false; } }
/** Progetti salvati, dal più vecchio. */
function all() {
  let keys = [];
  try { keys = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)); } catch (_) { /* memoria non disponibile */ }
  return keys.map((key) => ({ key, p: read(key) })).filter((o) => o.p).sort((a, b) => (a.p.savedAt || 0) - (b.p.savedAt || 0));
}

export function saveNow() {
  clearTimeout(timer);
  if (!state.video) return;
  const key = keyOf(state.video.file);
  const value = JSON.stringify({
    v: 2, savedAt: Date.now(), duration: state.video.duration,
    blocks: state.blocks, text: state.text, position: state.position, align: state.align,
    scale: state.scale, offX: state.offX, offY: state.offY, videoOpacity: state.videoOpacity, textOpacity: state.textOpacity,
    look: Object.fromEntries(LOOK_KEYS.map((k) => [k, state[k]])),   // Font e colori per tutto il video
    language: state.language, selectedTemplate: state.selectedTemplate, audioName: state.audio?.name || null,
  });
  let ok = write(key, value);
  if (!ok) {   // memoria del browser piena: lascia il posto il progetto più vecchio
    for (const o of all()) {
      if (o.key === key) continue;
      localStorage.removeItem(o.key);
      if ((ok = write(key, value))) break;
    }
  }
  if (!ok && !warned) notify('Il salvataggio automatico non funziona (memoria del browser piena o disattivata): esporta prima di chiudere.', 'warn');
  warned = !ok;
}
export function saveSoon() { clearTimeout(timer); timer = setTimeout(saveNow, 350); }

/** Secondo a cui parte la canzone, se l'utente l'ha scritto a mano per questo video e questa traccia (null = automatico). */
const offsetKey = () => `reelfx:offset:${[state.video.file, state.audio.file].map((f) => `${f.name}|${f.size}`).join('|')}`;
export function savedOffset() {
  let v = null;
  try { v = localStorage.getItem(offsetKey()); } catch (_) { /* memoria non disponibile */ }
  return v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
}
export function saveOffset(v) {
  if (v !== null) write(offsetKey(), String(v));
  else try { localStorage.removeItem(offsetKey()); } catch (_) { /* memoria non disponibile */ }
}

/** Progetto salvato per questo file. Se manca, quello di un video con lo stesso nome e la stessa durata (±1 s), cioè il
 *  video riesportato dal montaggio: si riparte da una copia (.copied), l'originale resta com'è. */
export function loadProject(file, duration) {
  const own = read(keyOf(file));
  if (own) return own;
  const old = PREFIX + file.name;   // chiave delle versioni precedenti: solo il nome
  const same = all().reverse().filter((o) => Math.abs((o.p.duration || 0) - duration) <= 1
    && (o.key === old || (o.key.startsWith(old + '|') && /^\d+$/.test(o.key.slice(old.length + 1)))));
  return same.length ? { ...same[0].p, copied: same[0].key !== old } : null;
}
