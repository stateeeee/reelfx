// Mutazioni dello stato (blocchi, selezione, impostazioni) + autosalvataggio.
import { state, emit, getBlock, notify } from './state.js';
import { saveSoon } from './project.js';
import { learn } from './vocab.js';

let idc = 0;
export const newId = () => 'b' + (++idc) + Math.random().toString(36).slice(2, 6);
export const newSeed = () => 1 + Math.floor(Math.random() * 100000);

// --- Annulla (⌘Z / Ctrl+Z): istantanee di blocchi+testo prima di ogni modifica.
// Le modifiche ravvicinate con la stessa chiave (un trascinamento, una digitazione) diventano un solo passo.
const hist = [];
let lastKey = null, lastPush = 0;
let gesture = null;   // durante un trascinamento nella timeline tutte le modifiche sono un solo passo
export function setGesture(g) { gesture = g; }
const locked = () => !!(state.busy || state.exporting);
export function checkpoint(key = null) {
  const now = Date.now();
  if (key && key === lastKey && hist.length && now - lastPush < 1500) { lastPush = now; return; }
  hist.push(JSON.stringify({ blocks: state.blocks, text: state.text, position: state.position, align: state.align }));
  if (hist.length > 80) hist.shift();
  lastKey = key; lastPush = now; emit('history');
}
export const canUndo = () => hist.length > 0;
export function clearHistory() { hist.length = 0; emit('history'); }
export function undo() {
  if (locked()) return false;
  const s = hist.pop(); if (!s) return false;
  const o = JSON.parse(s);
  state.blocks = o.blocks; state.text = o.text;
  if (o.position) state.position = o.position;
  if (o.align) state.align = o.align;
  lastKey = null;
  if (!state.blocks.some((b) => b.id === state.selectedId)) state.selectedId = null;
  emit('blocks'); emit('selection'); emit('text'); emit('settings'); emit('history'); saveSoon();
  return true;
}

export function syncText() { state.text = state.blocks.map((b) => b.text).join(', '); emit('text'); }

export function setBlocks(arr, { snapshot = true } = {}) {
  if (snapshot) checkpoint();
  state.blocks = arr;
  if (!arr.some((b) => b.id === state.selectedId)) state.selectedId = null;
  emit('blocks'); emit('selection'); saveSoon();
}
export function select(id, { seek = false } = {}) {
  state.selectedId = id;
  emit('selection');
  const b = getBlock(id);
  if (seek && b) emit('seek', b.start + 0.001);
}
export function updateBlock(id, patch) {
  const b = getBlock(id); if (!b) return;
  if (Object.keys(patch).every((k) => b[k] === patch[k])) return;   // nessun cambiamento: niente passo di annulla
  checkpoint(gesture || `block:${id}:${Object.keys(patch).join()}`);
  Object.assign(b, patch);
  emit('blocks'); saveSoon();
}
export function setBlockText(id, text) {
  text = String(text).replace(/[,\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return false;
  const old = getBlock(id);
  if (old && old.text !== text) learn(old.text, text);
  updateBlock(id, { text }); syncText();
  return true;
}
export function deleteBlock(id) {
  setBlocks(state.blocks.filter((b) => b.id !== id)); syncText();
}
export function clearBlocks() {
  if (!state.blocks.length) return;
  setBlocks([]);
  notify('Sottotitoli eliminati (⌘Z / Ctrl+Z per recuperarli).', 'ok');
}
export function changeTemplate() {
  const b = getBlock(state.selectedId);
  if (!b || !state.selectedTemplate) return;
  updateBlock(b.id, { templateId: state.selectedTemplate });
}
export function setPosition(v) {
  const b = getBlock(state.selectedId);
  if (b) updateBlock(b.id, { position: v });
  else { checkpoint(); state.position = v; for (const x of state.blocks) x.position = null; emit('blocks'); emit('settings'); saveSoon(); }
  emit('settings');
}
export function setAlign(v) {
  const b = getBlock(state.selectedId);
  if (b) updateBlock(b.id, { align: v });
  else { checkpoint(); state.align = v; for (const x of state.blocks) x.align = null; emit('blocks'); emit('settings'); saveSoon(); }
  emit('settings');
}
export function setSelectedTemplate(id) { state.selectedTemplate = id; emit('settings'); saveSoon(); }
export function setText(t) { if (t === state.text) return; checkpoint('text'); state.text = t; emit('settings'); saveSoon(); }
export function setLanguage(l) { state.language = l; emit('settings'); saveSoon(); }
export { notify };
