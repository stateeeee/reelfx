// Stato globale + bus eventi minimale.
export const state = {
  aspect: null,            // id di ui/aspects.js ('16:9', '9:16', '4:5', …, 'custom')
  W: 1920, H: 1080,
  video: null,             // {name, file, url, duration, width, height, fps}
  serverOk: null,          // null = non verificato, true/false
  audio: null,             // traccia audio separata {name, file, url, duration} (sostituisce l'audio del video)
  audioUpload: 'none',     // none | uploading | ok | error
  audioPromise: null,
  health: null,            // risposta di /api/health {demucs, whisper, ffmpeg}
  serverId: null,
  uploadState: 'none',     // none | uploading | ok | error | noserver
  uploadPromise: null,
  blocks: [],              // {id,text,start,end,templateId,position,align,seed}
  selectedId: null,
  selectedTemplate: null,
  position: 'bottom',
  align: 'center',
  language: 'it',
  text: '',
  playing: false,
  exporting: false,        // export MP4 in corso (blocca modifiche, rimozione e cambio video)
  busy: null,              // {label, progress|null}
  msg: null,               // {text, kind}
};
const subs = new Set();
export const on = (fn) => (subs.add(fn), () => subs.delete(fn));
export function emit(kind, data) { for (const fn of [...subs]) fn(kind, data); }
export const getBlock = (id) => state.blocks.find((b) => b.id === id) || null;
export const selectedBlock = () => getBlock(state.selectedId);
export function notify(text, kind = 'info') { state.msg = text ? { text, kind } : null; emit('msg'); }
export function setBusy(busy) { state.busy = busy; emit('busy'); }
export const effPos = (b) => b.position || state.position;
export const effAlign = (b) => b.align || state.align;
export function fmtTime(t) {
  if (!isFinite(t)) t = 0;
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
