// Mutazioni dello stato (blocchi, selezione, impostazioni) + autosalvataggio.
import { state, emit, getBlock, notify } from './state.js';
import { saveSoon } from './project.js';

let idc = 0;
export const newId = () => 'b' + (++idc) + Math.random().toString(36).slice(2, 6);
export const newSeed = () => 1 + Math.floor(Math.random() * 100000);

// --- Annulla (⌘Z / Ctrl+Z): istantanee di blocchi+testo prima di ogni modifica.
// Le modifiche ravvicinate (trascinamento nella timeline) diventano un solo passo.
const hist = [];
let lastPush = 0;
export function checkpoint(coalesce = false) {
  const now = Date.now();
  if (coalesce && hist.length && now - lastPush < 800) { lastPush = now; return; }
  hist.push(JSON.stringify({ blocks: state.blocks, text: state.text }));
  if (hist.length > 80) hist.shift();
  lastPush = now; emit('history');
}
export const canUndo = () => hist.length > 0;
export function clearHistory() { hist.length = 0; emit('history'); }
export function undo() {
  const s = hist.pop(); if (!s) return false;
  const o = JSON.parse(s);
  state.blocks = o.blocks; state.text = o.text;
  if (!state.blocks.some((b) => b.id === state.selectedId)) state.selectedId = null;
  emit('blocks'); emit('selection'); emit('text'); emit('history'); saveSoon();
  return true;
}

export function syncText() { state.text = state.blocks.map((b) => b.text).join(', '); emit('text'); }

export function setBlocks(arr) {
  checkpoint();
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
  checkpoint(true);
  Object.assign(b, patch);
  emit('blocks'); saveSoon();
}
export function setBlockText(id, text) {
  text = String(text).replace(/[,\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return false;
  updateBlock(id, { text }); syncText();
  return true;
}
export function deleteBlock(id) {
  setBlocks(state.blocks.filter((b) => b.id !== id)); syncText();
}
export function clearBlocks() {
  if (!state.blocks.length) return;
  setBlocks([]);
  notify('Sottotitoli eliminati (⌘Z / Annulla per recuperarli).', 'ok');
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
export function setText(t) { state.text = t; emit('settings'); saveSoon(); }
export function setLanguage(l) { state.language = l; emit('settings'); saveSoon(); }
export { notify };
