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
/** Durante l'export i sottotitoli non si toccano: i frame si disegnano dallo stato attuale. */
function frozen() {
  if (state.exporting) notify('Export in corso: aspetta la fine, o annullalo, prima di modificare.', 'warn');
  return state.exporting;
}
/** Conferma il campo in cui si sta scrivendo prima di cambiare selezione: altrimenti il testo di un blocco finirebbe in quello nuovo. */
function commitField() {
  const el = document.activeElement;
  if (el && /^(INPUT|TEXTAREA)$/.test(el.tagName)) el.blur();
}
export function checkpoint(key = null) {
  const now = Date.now();
  if (key && key === lastKey && hist.length && now - lastPush < 1500) { lastPush = now; return; }
  hist.push(JSON.stringify({ blocks: state.blocks, text: state.text, position: state.position, align: state.align, scale: state.scale, offX: state.offX, offY: state.offY, videoOpacity: state.videoOpacity, textOpacity: state.textOpacity }));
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
  for (const k of ['scale', 'offX', 'offY', 'videoOpacity', 'textOpacity']) if (typeof o[k] === 'number') state[k] = o[k];
  lastKey = null;
  if (!state.blocks.some((b) => b.id === state.selectedId)) state.selectedId = null;
  emit('blocks'); emit('selection'); emit('text'); emit('settings'); emit('history'); saveSoon();
  return true;
}

export function syncText() { state.text = state.blocks.map((b) => b.text).join(', '); emit('text'); }

export function setBlocks(arr, { snapshot = true } = {}) {
  if (frozen()) return;
  if (snapshot) checkpoint();
  state.blocks = arr;
  if (!arr.some((b) => b.id === state.selectedId)) state.selectedId = null;
  emit('blocks'); emit('selection'); saveSoon();
}
export function select(id, { seek = false } = {}) {
  if (id !== state.selectedId) commitField();
  state.selectedId = id;
  emit('selection');
  const b = getBlock(id);
  if (seek && b) emit('seek', b.start + 0.001);
}
export function updateBlock(id, patch) {
  const b = getBlock(id); if (!b) return;
  if (Object.keys(patch).every((k) => b[k] === patch[k])) return;   // nessun cambiamento: niente passo di annulla
  if (frozen()) return;
  checkpoint(gesture || `block:${id}:${Object.keys(patch).join()}`);
  Object.assign(b, patch);
  emit('blocks'); saveSoon();
}
export function setBlockText(id, text) {
  text = String(text).normalize('NFC').replace(/[,\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text || frozen()) return false;
  const old = getBlock(id);
  if (old && old.text !== text) learn(old.text, text);
  updateBlock(id, { text }); syncText();
  return true;
}
export function deleteBlock(id) {
  if (frozen()) return;
  setBlocks(state.blocks.filter((b) => b.id !== id)); syncText();
}
export function clearBlocks() {
  if (!state.blocks.length || frozen()) return;
  setBlocks([]);
  notify('Sottotitoli eliminati (⌘Z / Ctrl+Z per recuperarli).', 'ok');
}
export function changeTemplate() {
  const b = getBlock(state.selectedId);
  if (!b || !state.selectedTemplate) return;
  updateBlock(b.id, { templateId: state.selectedTemplate });
}
// Posizione/Allineamento (pulsanti) e Scala/regolazioni fini (slider): con un blocco selezionato valgono solo per lui,
// senza selezione valgono per tutti (e tolgono le impostazioni dei singoli blocchi). Il pulsante azzera la regolazione fine.
function setSetting(patch, gestureKey) {
  const b = getBlock(state.selectedId);
  if (b) updateBlock(b.id, patch);
  else {
    if (Object.keys(patch).every((k) => state[k] === patch[k] && state.blocks.every((x) => x[k] == null)) || frozen()) return;
    checkpoint(gestureKey);
    for (const k of Object.keys(patch)) { state[k] = patch[k]; for (const x of state.blocks) x[k] = null; }
    emit('blocks'); saveSoon();
  }
  emit('settings');
}
export const setPosition = (v) => setSetting({ position: v, offY: 0 });
export const setAlign = (v) => setSetting({ align: v, offX: 0 });
/** key: 'scale' | 'offX' | 'offY' (trascinare lo slider = un solo passo di annulla) */
export const setFine = (key, v) => setSetting({ [key]: v }, 'fine:' + key);
/** Opacità globali (key: 'videoOpacity' | 'textOpacity', 0..100): valgono per tutto il reel, anche nell'export. */
export function setOpacity(key, v) {
  v = Math.max(0, Math.min(100, Math.round(v)));
  if (state[key] === v || frozen()) return;
  checkpoint('op:' + key);
  state[key] = v; emit('settings'); saveSoon();
}
export function setSelectedTemplate(id) { state.selectedTemplate = id; emit('settings'); saveSoon(); }
/** key null = passo di annulla a sé (Elimina, Importa script); la digitazione continua è un passo solo. */
export function setText(t, key = 'text') { if (t === state.text) return; checkpoint(key); state.text = t; emit('settings'); saveSoon(); }
export function setLanguage(l) { state.language = l; emit('settings'); saveSoon(); }
export { notify };
