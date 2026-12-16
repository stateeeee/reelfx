// Salvataggio automatico del progetto in localStorage, per nome del video.
import { state } from './state.js';
const key = (name) => 'reelfx:project:' + name;
let timer = null;

export function saveNow() {
  if (!state.video) return;
  try {
    localStorage.setItem(key(state.video.name), JSON.stringify({
      v: 1, savedAt: Date.now(), duration: state.video.duration,
      blocks: state.blocks, text: state.text, position: state.position, align: state.align,
      scale: state.scale, offX: state.offX, offY: state.offY, videoOpacity: state.videoOpacity, textOpacity: state.textOpacity,
      language: state.language, selectedTemplate: state.selectedTemplate,
    }));
  } catch (_) { /* quota */ }
}
export function saveSoon() { clearTimeout(timer); timer = setTimeout(saveNow, 350); }
export function loadProject(name) {
  try { const s = localStorage.getItem(key(name)); return s ? JSON.parse(s) : null; } catch (_) { return null; }
}
