// Pannello destro (SPEC §2.4).
import { deps } from './deps.js';
import { state, on, emit, notify, selectedBlock, selectedBlocks, effScale, effOffX, effOffY, scaleFactor } from './state.js';
import * as A from './actions.js';
import { runExport, cancelExport, pickTarget } from './export.js';
import { checkServer, retryServer } from './upload.js';
import { openPreview } from './preview.js';
import { askRange } from './export-dialog.js';
import { IS_WIN } from './platform.js';

const $ = (s) => document.querySelector(s);
let gridBuilt = false;
// [slider, campo numerico, chiave, valore iniziale, segno]. Posizione: Giù a sinistra e Su a destra, quindi lo slider
// (e il numero) valgono -offY (offY > 0 = più in basso nel fotogramma).
const FINE = [['rngScale', 'valScale', 'scale', 50, 1, 0, 100], ['rngPos', 'valPos', 'offY', 0, -1, -50, 50], ['rngAlign', 'valAlign', 'offX', 0, 1, -50, 50]];
const OPAC = [['rngOpVideo', 'valOpVideo', 'videoOpacity'], ['rngOpText', 'valOpText', 'textOpacity']];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmtFine = (key, v) => (key === 'scale' ? String(Math.round(v)) : (v > 0 ? '+' : '') + (Math.round(v * 10) / 10));
/** Campo numerico accanto allo slider: clic, scrivi, Invio (o clic fuori) applica; Esc annulla; ↑/↓ = ±1. */
function numField(inp, apply) {
  inp.addEventListener('focus', () => inp.select());
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();   // niente scorciatoie della timeline mentre si scrive
    if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); inp.dataset.cancel = '1'; inp.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const v = parseFloat(String(inp.value).replace(',', '.'));
      if (isFinite(v)) { inp.value = String(Math.round((v + (e.key === 'ArrowUp' ? 1 : -1)) * 10) / 10); apply(parseFloat(inp.value)); }
    }
  });
  inp.addEventListener('blur', () => {
    const cancel = inp.dataset.cancel; delete inp.dataset.cancel;
    const v = parseFloat(String(inp.value).replace(',', '.').replace(/^\+/, ''));
    if (!cancel && isFinite(v)) apply(v);
    refresh();
  });
}

export function initPanel() {
  $('#btnClearBlocks').addEventListener('click', () => A.clearBlocks());
  $('#btnRetry').addEventListener('click', () => retryServer());
  $('#btnShortcut').addEventListener('click', () => {
    const box = $('#shortcutBox'); box.hidden = !box.hidden;
    $('#btnShortcut').setAttribute('aria-expanded', String(!box.hidden));
    $('#btnShortcut').classList.toggle('on', !box.hidden);
  });
  $('#btnPreview').addEventListener('click', () => openPreview());
  for (const b of document.querySelectorAll('#segPos button')) b.addEventListener('click', () => A.setPosition(b.dataset.v));
  for (const b of document.querySelectorAll('#segAlign button')) b.addEventListener('click', () => A.setAlign(b.dataset.v));
  $('#btnExport').addEventListener('click', doExport);
  $('#btnCancel').addEventListener('click', () => { if (state.exporting) cancelExport(); else state.busy?.cancel?.(); });
  // slider Scala e regolazioni fini (doppio clic = valore iniziale)
  for (const [id, vid, key, def, sign, lo, hi] of FINE) {
    const r = $('#' + id);
    const set = (v) => { if (key === 'scale' && state.letters) A.setLetterScale(scaleFactor(v)); else A.setFine(key, sign * v); };   // lettere scelte sul canvas: la scala vale per loro
    r.addEventListener('input', () => set(parseFloat(r.value)));
    r.addEventListener('dblclick', () => { r.value = def; set(sign * def); });
    numField($('#' + vid), (v) => set(clamp(Math.round(v * 10) / 10, lo, hi)));
  }
  for (const [id, vid, key] of OPAC) {
    const r = $('#' + id);
    r.addEventListener('input', () => A.setOpacity(key, parseFloat(r.value)));
    r.addEventListener('dblclick', () => { r.value = 100; A.setOpacity(key, 100); });
    numField($('#' + vid), (v) => A.setOpacity(key, v));
  }

  // editor blocco selezionato
  $('#bText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
  $('#bText').addEventListener('change', (e) => { const b = selectedBlock(); if (b && !A.setBlockText(b.id, e.target.value)) e.target.value = b.text; });
  const timeField = (sel, key) => $(sel).addEventListener('change', (e) => {
    const b = selectedBlock(); if (!b) return;
    const v = parseFloat(e.target.value);
    if (!isFinite(v)) { refresh(); return; }
    // come nella timeline: un blocco non si sovrappone ai vicini
    const others = state.blocks.filter((x) => x.id !== b.id);
    const lo = Math.max(0, ...others.filter((x) => x.start < b.start).map((x) => Math.min(x.end, b.start)));
    const hi = Math.min(state.video?.duration || 0, ...others.filter((x) => x.start > b.start).map((x) => Math.max(x.start, b.end)));
    A.updateBlock(b.id, key === 'start' ? { start: clamp(v, lo, Math.max(lo, b.end - 0.1)) } : { end: clamp(v, Math.min(hi, b.start + 0.1), hi) });
    refresh();
  });
  timeField('#bStart', 'start'); timeField('#bEnd', 'end');
  $('#bDelete').addEventListener('click', () => { const b = selectedBlock(); if (b) A.deleteBlock(b.id); });

  on((k) => {
    if (['blocks', 'selection', 'settings', 'video', 'server', 'busy', 'msg', 'text', 'aspect', 'history'].includes(k)) refresh();
  });
}

const label = (t) => (t.name ? `${t.n} · ${t.name}` : String(t.n));
export function buildGrid() {
  const grid = $('#grid'); grid.innerHTML = '';
  for (const t of deps.engine.getTemplates()) {
    const c = document.createElement('button');
    c.type = 'button'; c.className = 'card'; c.dataset.id = t.id; c.title = label(t);
    c.innerHTML = '<img loading="lazy" alt=""><b></b><em>in uso</em>';
    c.querySelector('img').src = t.preview;
    c.querySelector('b').textContent = label(t);
    c.addEventListener('click', () => {
      // con un sottotitolo selezionato il template si applica subito; senza selezione resta il template scelto per Change
      if (state.selected.length && !state.busy && !state.exporting) { A.setSelectedTemplate(t.id); A.changeTemplate(); }
      else if (t.plain && state.blocks.length && !state.busy && !state.exporting) { A.setAllTemplate(t.id); notify(`Tutti i sottotitoli sono in Helvetica. Per tornare indietro: ${IS_WIN ? 'Ctrl+Z' : '⌘Z'}.`, 'ok'); }   // sottotitoli normali per tutto il video
      else A.setSelectedTemplate(state.selectedTemplate === t.id ? null : t.id);
    });
    grid.appendChild(c);
  }
  gridBuilt = true; refresh();
}

async function doExport() {
  if (state.exporting || state.busy) return;
  const range = await askRange();   // tutta la sequenza (null) o solo una parte
  if (range === false || state.exporting || state.busy || !state.video) return;
  state.exporting = true; emit('busy');
  const prog = $('#expProg'), st = $('#expStatus'), link = $('#expLink');
  let target;
  try { target = await pickTarget(range); }   // dove salvarlo: si chiede subito, poi l'export va avanti da solo
  catch (_) { state.exporting = false; emit('busy'); return; }   // finestra chiusa: come se non avesse premuto Export
  try {
    link.hidden = true; prog.hidden = false; prog.value = 0; st.textContent = 'Avvio…';
    const r = await runExport((label, p) => { st.textContent = `${label} ${Math.round(p * 100)}%`; prog.value = p; }, target, range);
    st.textContent = `Export completato (${r.frames} frame). ` + (r.warning || (target ? `Salvato come ${r.name} nella cartella che hai scelto.` : `Salvato in ${r.folder} come ${r.name}`));
    if (r.url) { link.href = r.url; link.download = r.name; link.textContent = r.warning ? 'Scarica il video' : 'Scarica una copia'; link.hidden = false; }
  } catch (e) {
    st.textContent = e.code === 'cancelled' ? 'Export annullato.' : 'Export fallito: ' + e.message; prog.hidden = true;
    if (e instanceof TypeError) checkServer();
  }
  state.exporting = false; emit('busy');
}

function refresh() {
  // one = l'unico selezionato (si può modificare); con più blocchi i comandi mostrano i valori del primo e valgono per tutti
  const one = selectedBlock(), many = selectedBlocks(), b = many[0] || null, busy = !!state.busy;
  $('#btnClearBlocks').disabled = !state.blocks.length || busy || state.exporting;
  $('#blocksCount').textContent = state.blocks.length ? `(${state.blocks.length})` : '';
  // upload / server
  const ban = $('#serverBanner');
  ban.hidden = state.serverOk !== false;
  // msg
  const m = $('#msgBar'); m.hidden = !state.msg; m.textContent = state.msg ? state.msg.text : ''; m.className = 'msg ' + (state.msg ? state.msg.kind : '');
  // busy
  const bs = $('#autoStatus');
  bs.hidden = !busy; if (busy) { $('#autoLabel').textContent = state.busy.label; const p = $('#autoProg'); if (state.busy.progress == null) p.removeAttribute('value'); else p.value = state.busy.progress; }
  $('#btnCancel').hidden = !(state.exporting || state.busy?.cancel);
  // griglia
  if (gridBuilt) for (const c of document.querySelectorAll('#grid .card')) {
    c.classList.toggle('sel', c.dataset.id === state.selectedTemplate);
    c.classList.toggle('use', many.some((x) => x.templateId === c.dataset.id));
  }
  // posizione/allineamento
  const pos = b ? (b.position || state.position) : state.position, al = b ? (b.align || state.align) : state.align;
  for (const x of document.querySelectorAll('#segPos button')) x.classList.toggle('on', x.dataset.v === pos);
  for (const x of document.querySelectorAll('#segAlign button')) x.classList.toggle('on', x.dataset.v === al);
  const lk = state.letters && b ? (b.marks?.[state.letters.si[0]]?.scale || 1) : null;
  const fine = { scale: lk ? Math.round((50 + (50 * Math.log(lk)) / Math.log(3)) * 10) / 10 : b ? effScale(b) : state.scale, offY: b ? effOffY(b) : state.offY, offX: b ? effOffX(b) : state.offX };
  for (const [id, vid, key, , sign] of FINE) {
    const r = $('#' + id), v = sign * fine[key] + 0;   // + 0: niente "-0"
    if (r.value !== String(v)) r.value = v;
    const inp = $('#' + vid);
    if (document.activeElement !== inp) inp.value = fmtFine(key, v);
  }
  for (const [id, vid, key] of OPAC) {
    const r = $('#' + id), v = state[key] ?? 100;
    if (r.value !== String(v)) r.value = v;
    const inp = $('#' + vid);
    if (document.activeElement !== inp) inp.value = String(v);
  }
  $('#scopeHint').textContent = lk ? 'La scala vale solo per le lettere selezionate, il resto per tutta la clip.' : many.length > 1 ? `Vale per i ${many.length} blocchi selezionati.` : b ? 'Vale solo per il blocco selezionato.' : 'Nessun blocco selezionato: vale per tutti.';
  // editor blocco
  $('#blockEd').hidden = !one;
  if (one) {
    if (document.activeElement !== $('#bText')) $('#bText').value = b.text;
    if (document.activeElement !== $('#bStart')) $('#bStart').value = b.start.toFixed(2);
    if (document.activeElement !== $('#bEnd')) $('#bEnd').value = b.end.toFixed(2);
    const t = deps.engine.getTemplates().find((x) => x.id === b.templateId);
    $('#bTpl').textContent = t ? label(t) : '—';
  }
  $('#btnPreview').disabled = !state.video || !!state.exporting;
  $('#btnPreview').title = state.video ? 'Anteprima su Instagram del fotogramma fermo sulla timeline' : 'Carica un video';
  const canExp = !!state.video && state.blocks.length > 0 && !!state.serverOk && !state.exporting && !busy;
  $('#btnExport').disabled = !canExp;
  $('#btnExport').title = canExp ? '' : (!state.video ? 'Carica un video' : !state.blocks.length ? 'Genera prima i sottotitoli dalla configurazione' : !state.serverOk ? 'Il motore AI locale è spento' : 'Attendi la fine dell\'operazione in corso');
}
export { refresh };
