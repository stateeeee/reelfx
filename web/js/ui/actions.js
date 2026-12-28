// Mutazioni dello stato (blocchi, selezione, impostazioni) + autosalvataggio.
import { state, emit, getBlock, selectedBlocks, notify, LOOK_KEYS } from './state.js';
import { saveSoon } from './project.js';
import { learn } from './vocab.js';
import { pasteBlocks } from '../layout/paste.js';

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
  hist.push(JSON.stringify({ blocks: state.blocks, text: state.text, position: state.position, align: state.align, scale: state.scale, offX: state.offX, offY: state.offY, videoOpacity: state.videoOpacity, textOpacity: state.textOpacity, look: LOOK_KEYS.map((k) => state[k]) }));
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
  if (o.look) LOOK_KEYS.forEach((k, i) => { state[k] = o.look[i]; });
  lastKey = null;
  pruneSelection();
  emit('blocks'); emit('selection'); emit('text'); emit('settings'); emit('history'); saveSoon();
  return true;
}

export function syncText() { state.text = state.blocks.map((b) => b.text).join(', '); emit('text'); }

const pruneSelection = () => { state.selected = state.selected.filter(getBlock); if (state.letters && !getBlock(state.letters.id)) state.letters = null; };
export function setBlocks(arr, { snapshot = true } = {}) {
  if (frozen()) return;
  if (snapshot) checkpoint();
  state.blocks = arr;
  pruneSelection();
  emit('blocks'); emit('selection'); saveSoon();
}
export function selectMany(ids) {
  if (ids.length === state.selected.length && ids.every((id) => state.selected.includes(id))) return;
  commitField();
  state.letters = null;
  state.selected = ids.filter(getBlock);
  emit('selection');
}
export const toggleSelect = (id) => selectMany(state.selected.includes(id) ? state.selected.filter((x) => x !== id) : [...state.selected, id]);
export function select(id, { seek = false } = {}) {
  if (id !== state.selectedId) commitField();
  state.letters = null;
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
/** Stessa modifica a tutti i blocchi selezionati (un solo passo di annulla). */
function updateSelected(patch) {
  const list = selectedBlocks(), keys = Object.keys(patch);
  if (list.length === 1) { updateBlock(list[0].id, patch); return; }
  if (list.every((b) => keys.every((k) => b[k] === patch[k])) || frozen()) return;
  checkpoint(`many:${state.selected.join()}:${keys.join()}`);
  for (const b of list) Object.assign(b, patch);
  emit('blocks'); saveSoon();
}
export function setBlockText(id, text) {
  text = String(text).normalize('NFC').replace(/[,\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text || frozen()) return false;
  const old = getBlock(id);
  if (old && old.text !== text) learn(old.text, text);
  if (old && old.text !== text) { state.letters = null; updateBlock(id, { text, marks: null }); } else updateBlock(id, { text });
  syncText();
  return true;
}
export function deleteBlock(id) {
  if (frozen()) return;
  setBlocks(state.blocks.filter((b) => b.id !== id)); syncText();
}
export function deleteSelected() {
  if (!state.selected.length || frozen()) return;
  const gone = state.selected;
  setBlocks(state.blocks.filter((b) => !gone.includes(b.id))); syncText();
}
// --- Copia e incolla (⌘C/⌘V, Ctrl su Windows): i blocchi copiati restano finché l'app è aperta, anche cambiando video.
let clipboard = [];
/** Ritorna quanti sottotitoli ha copiato. */
export function copySelected() {
  const list = selectedBlocks();
  if (list.length) clipboard = JSON.parse(JSON.stringify(list));
  return list.length;
}
/** Incolla al secondo at, al posto di quello che c'è. Ritorna quanti sottotitoli ha incollato. */
export function pasteAt(at) {
  if (!clipboard.length || !state.video || frozen()) return 0;
  const r = pasteBlocks(state.blocks, clipboard, at, state.video.duration, newId);
  if (!r.pasted.length) { notify('Qui il video è finito: sposta la testina più indietro e incolla di nuovo.', 'warn'); return 0; }
  setBlocks(r.blocks); syncText();
  selectMany(r.pasted);
  if (r.lost) notify(`${r.lost === 1 ? 'Un sottotitolo copiato non ci stava' : r.lost + ' sottotitoli copiati non ci stavano'} prima della fine del video.`, 'warn');
  return r.pasted.length;
}
export function clearBlocks() {
  if (!state.blocks.length || frozen()) return;
  setBlocks([]);
  notify('Sottotitoli eliminati (⌘Z / Ctrl+Z per recuperarli).', 'ok');
}
export function changeTemplate() {
  if (state.selected.length && state.selectedTemplate) updateSelected({ templateId: state.selectedTemplate });
}
// Posizione/Allineamento (pulsanti) e Scala/regolazioni fini (slider): valgono solo per i blocchi selezionati,
// senza selezione valgono per tutti (e tolgono le impostazioni dei singoli blocchi). Il pulsante azzera la regolazione fine.
function setSetting(patch, gestureKey) {
  if (state.selected.length) updateSelected(patch);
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
// --- Font e colori -----------------------------------------------------------------------------------------------
/** Seleziona lettere sul canvas (si = posizioni nel testo del blocco); lista vuota = nessuna lettera. */
export function selectLetters(id, si) {
  if (id !== state.selectedId) { commitField(); state.selectedId = id; }
  state.letters = si.length ? { id, si: [...new Set(si)].sort((a, b) => a - b) } : null;
  emit('selection');
}
/** kind: 'color' | 'font'; v = "#rrggbb" / id del font / '' = come il preset.
 *  Vale per le lettere selezionate, altrimenti per i blocchi selezionati, altrimenti per tutto il video. */
export function setLook(kind, v) {
  if (frozen()) return;
  const L = state.letters, sel = selectedBlocks(), acc = state.lookTarget === 'acc' && !L;
  checkpoint(`look:${kind}:${acc}:${L ? L.id + L.si.join() : state.selected.join()}`);
  if (L) {
    const b = getBlock(L.id), marks = { ...(b.marks || {}) };
    for (const i of L.si) marks[i] = { ...(marks[i] || {}), [kind]: v };
    b.marks = marks;
  } else {
    const patch = kind === 'color' ? (acc ? { acc: v, gfx: v } : { color: v, acc: '', ...(v ? {} : { gfx: '' }) }) : acc ? { accFont: v } : { font: v, accFont: '' };
    // "Tutto il testo" vale anche per le lettere cambiate a mano; "Solo la parte colorata" le lascia come le ha scelte l'utente
    const clean = (b) => {
      if (acc || !b.marks) return;
      const m = {};
      for (const [i, { [kind]: _, ...rest }] of Object.entries(b.marks)) if (Object.keys(rest).length) m[i] = rest;
      b.marks = Object.keys(m).length ? m : null;
    };
    if (sel.length) for (const b of sel) { Object.assign(b, patch); clean(b); }
    else { for (const [k, x] of Object.entries(patch)) { state[k] = x || null; for (const b of state.blocks) b[k] = null; } state.blocks.forEach(clean); }
  }
  emit('blocks'); emit('settings'); saveSoon();
}
export function setLookTarget(t) { state.lookTarget = t; emit('settings'); }
/** Dimensione delle sole lettere selezionate (1 = come le altre). */
export function setLetterScale(v) {
  const L = state.letters; if (!L || frozen()) return;
  checkpoint('lscale:' + L.id + L.si.join());
  const b = getBlock(L.id), marks = { ...(b.marks || {}) };
  for (const i of L.si) marks[i] = { ...(marks[i] || {}), scale: v };
  b.marks = marks; emit('blocks'); emit('settings'); saveSoon();
}
/** Stesso preset per tutti i sottotitoli (Helvetica senza selezione). */
export function setAllTemplate(id) {
  if (!state.blocks.length || frozen()) return;
  checkpoint(); state.selectedTemplate = id; for (const b of state.blocks) b.templateId = id;
  emit('blocks'); emit('settings'); saveSoon();
}
export { notify };
