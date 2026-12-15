// Mutazioni dello stato (blocchi, selezione, impostazioni) + autosalvataggio.
import { state, emit, getBlock, notify } from './state.js';
import { saveSoon } from './project.js';

let idc = 0;
export const newId = () => 'b' + (++idc) + Math.random().toString(36).slice(2, 6);
export const newSeed = () => 1 + Math.floor(Math.random() * 100000);

export function syncText() { state.text = state.blocks.map((b) => b.text).join(', '); emit('text'); }

export function setBlocks(arr) {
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
export function changeTemplate() {
  const b = getBlock(state.selectedId);
  if (!b || !state.selectedTemplate) return;
  updateBlock(b.id, { templateId: state.selectedTemplate });
}
export function setPosition(v) {
  const b = getBlock(state.selectedId);
  if (b) updateBlock(b.id, { position: v });
  else { state.position = v; for (const x of state.blocks) x.position = null; emit('blocks'); emit('settings'); saveSoon(); }
  emit('settings');
}
export function setAlign(v) {
  const b = getBlock(state.selectedId);
  if (b) updateBlock(b.id, { align: v });
  else { state.align = v; for (const x of state.blocks) x.align = null; emit('blocks'); emit('settings'); saveSoon(); }
  emit('settings');
}
export function setSelectedTemplate(id) { state.selectedTemplate = id; emit('settings'); saveSoon(); }
export function setText(t) { state.text = t; emit('settings'); saveSoon(); }
export function setLanguage(l) { state.language = l; emit('settings'); saveSoon(); }
export { notify };
