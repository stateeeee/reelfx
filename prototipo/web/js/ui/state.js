// Stato globale + bus eventi minimale.
export const state = {
  aspect: null,            // id di ui/aspects.js ('16:9', '9:16', '4:5', …, 'custom')
  W: 1920, H: 1080,
  video: null,             // {name, file, url, duration, width, height, fps}
  serverOk: null,          // null = non verificato, true/false
  audio: null,             // traccia audio separata {name, file, url, duration, ...UNPLACED} (sostituisce l'audio del video)
  audioUpload: 'none',     // none | uploading | ok | error
  health: null,            // risposta di /api/health {demucs, whisper, ffmpeg, outDir, …}
  serverId: null,
  uploadState: 'none',     // none | uploading | ok | error | noserver
  uploadPromise: null,
  blocks: [],              // {id,text,start,end,templateId,position,align,seed,scale,offX,offY} (null = valore globale)
  selected: [],            // id dei blocchi selezionati (anche più di uno)
  get selectedId() { return this.selected.length === 1 ? this.selected[0] : null; },   // l'unico selezionato, altrimenti null
  set selectedId(id) { this.selected = id == null ? [] : [id]; },
  selectedTemplate: null,
  position: 'bottom',
  align: 'center',
  scale: 50,               // slider Scala 0..100 (50 = dimensione del template)
  offX: 0, offY: 0,        // regolazione fine allineamento/posizione, in % del fotogramma (-50..50)
  videoOpacity: 100,       // opacità del video 0..100 (sotto: nero), anteprima ed export
  textOpacity: 100,        // opacità di tutti i sottotitoli 0..100
  // "Font e colori" per tutto il video (null = come il preset). color/font = tutte le lettere; acc/accFont = le lettere
  // colorate del preset; gfx = fasce, luci e bordi colorati del preset. Stessi campi sul blocco (null = globale, '' = originale)
  color: null, font: null, acc: null, accFont: null, gfx: null,
  lookTarget: 'all',       // 'all' = tutto il testo | 'acc' = solo la parte colorata
  letters: null,           // lettere selezionate sul canvas {id: blocco, si: [posizioni nel testo]}
  language: 'it',
  text: '',
  playing: false,
  exporting: false,        // export MP4 in corso (blocca modifiche, rimozione e cambio video)
  busy: null,              // {label, progress|null, cancel?: funzione che annulla}
  msg: null,               // {text, kind}
};
/** Posizione della traccia separata nel video. offset = secondo del video a cui parte (negativo: il video parte a canzone
 *  già iniziata); auto = quello trovato dal server; manual = scritto dall'utente; found = la canzone è nell'audio del video. */
export const UNPLACED = Object.freeze({ offset: 0, auto: 0, manual: false, found: false });
/** Dove la traccia separata non c'è (sigla, coda) si sente l'audio del video? Se la canzone non è stata né trovata né
 *  spostata il suo audio non c'entra (es. la presa diretta della camera): resta il silenzio. */
export const keepsVideoAudio = (a) => !!a && (a.found || a.offset !== 0);
const subs = new Set();
export const on = (fn) => (subs.add(fn), () => subs.delete(fn));
export function emit(kind, data) { for (const fn of [...subs]) fn(kind, data); }
export const getBlock = (id) => state.blocks.find((b) => b.id === id) || null;
export const selectedBlock = () => getBlock(state.selectedId);
export const selectedBlocks = () => state.blocks.filter((b) => state.selected.includes(b.id));
export function notify(text, kind = 'info') { state.msg = text ? { text, kind } : null; emit('msg'); }
export function setBusy(busy) { state.busy = busy; emit('busy'); }
export const effPos = (b) => b.position || state.position;
export const effAlign = (b) => b.align || state.align;
export const effScale = (b) => b.scale ?? state.scale;
export const effOffX = (b) => b.offX ?? state.offX;
export const effOffY = (b) => b.offY ?? state.offY;
export const LOOK_KEYS = ['color', 'font', 'acc', 'accFont', 'gfx'];
export const effLook = (b, k) => (b[k] ?? state[k]) || null;
/** Stile di ogni lettera di un blocco per il motore, null se è tutto come il preset. b.marks = {posizione: {color, font, scale}} */
export function lookOf(b) {
  const v = Object.fromEntries(LOOK_KEYS.map((k) => [k, effLook(b, k)])), marks = b.marks && Object.keys(b.marks).length ? b.marks : null;
  if (!marks && !LOOK_KEYS.some((k) => v[k])) return null;
  const pick = (m, key, all, acc) => (m && m[key] !== undefined ? m[key] || null : acc || all);
  return {
    key: JSON.stringify([v, marks]), gfx: v.gfx,
    get(si, hot) {
      const m = marks && marks[si], color = pick(m, 'color', v.color, hot && v.acc), font = pick(m, 'font', v.font, hot && v.accFont), scale = (m && m.scale) || 1;
      return color || font || scale !== 1 ? { color, font, scale } : null;
    },
  };
}
/** Slider Scala (0..100, 50 = 1×) → fattore: 0 = 1/3×, 100 = 3×. */
export const scaleFactor = (v) => Math.pow(3, (v - 50) / 50);
export function fmtTime(t) {
  if (!isFinite(t)) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
