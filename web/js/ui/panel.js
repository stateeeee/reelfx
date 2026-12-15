// Pannello destro (SPEC §2.4).
import { deps } from './deps.js';
import { state, on, emit, selectedBlock, notify, fmtTime } from './state.js';
import * as A from './actions.js';
import { runStart, runAuto, UserError } from './generate.js';
import { runExport } from './export.js';
import { openPicker, unloadVideo } from './stage.js';
import { retryServer } from './upload.js';

const $ = (s) => document.querySelector(s);
let gridBuilt = false, exportUrl = null;

const errMsg = (e) => (e instanceof UserError ? e.message : 'Errore: ' + (e && e.message ? e.message : e));

export function initPanel(onAspectToggle) {
  $('#btnSource').addEventListener('click', openPicker);
  $('#btnAspect').addEventListener('click', onAspectToggle);
  $('#btnRemoveVideo').addEventListener('click', () => unloadVideo());
  $('#btnClearBlocks').addEventListener('click', () => A.clearBlocks());
  $('#btnUndo').addEventListener('click', () => A.undo());
  $('#txt').addEventListener('input', (e) => A.setText(e.target.value));
  $('#lang').addEventListener('change', (e) => A.setLanguage(e.target.value));
  $('#btnRetry').addEventListener('click', () => retryServer());
  $('#btnAuto').addEventListener('click', async () => {
    try { await runAuto(); } catch (e) { notify(errMsg(e), e instanceof UserError ? 'warn' : 'error'); }
  });
  $('#btnStart').addEventListener('click', async () => {
    try { await runStart(); } catch (e) { notify(errMsg(e), e instanceof UserError ? 'warn' : 'error'); }
  });
  $('#btnChange').addEventListener('click', () => A.changeTemplate());
  for (const b of document.querySelectorAll('#segPos button')) b.addEventListener('click', () => A.setPosition(b.dataset.v));
  for (const b of document.querySelectorAll('#segAlign button')) b.addEventListener('click', () => A.setAlign(b.dataset.v));
  $('#btnExport').addEventListener('click', doExport);

  // editor blocco selezionato
  $('#bText').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
  $('#bText').addEventListener('change', (e) => { const b = selectedBlock(); if (b && !A.setBlockText(b.id, e.target.value)) e.target.value = b.text; });
  const timeField = (sel, key) => $(sel).addEventListener('change', (e) => {
    const b = selectedBlock(); if (!b) return;
    const D = state.video?.duration || 0; let v = parseFloat(e.target.value);
    if (!isFinite(v)) { refresh(); return; }
    v = Math.max(0, Math.min(D, v));
    const patch = key === 'start' ? { start: Math.min(v, b.end - 0.1) } : { end: Math.max(v, b.start + 0.1) };
    A.updateBlock(b.id, patch); refresh();
  });
  timeField('#bStart', 'start'); timeField('#bEnd', 'end');
  $('#bDelete').addEventListener('click', () => { const b = selectedBlock(); if (b) A.deleteBlock(b.id); });

  on((k) => {
    if (k === 'text') $('#txt').value = state.text;
    if (['blocks', 'selection', 'settings', 'video', 'server', 'busy', 'msg', 'text', 'aspect', 'history'].includes(k)) refresh();
  });
  $('#lang').value = state.language;
}

export function buildGrid() {
  const grid = $('#grid'); grid.innerHTML = '';
  for (const t of deps.engine.getTemplates()) {
    const c = document.createElement('button');
    c.type = 'button'; c.className = 'card'; c.dataset.id = t.id; c.title = `${t.name} (${t.slotCount} ${t.slotCount === 1 ? 'riga' : 'righe/pezzi'})`;
    c.innerHTML = '<img loading="lazy" alt=""><b></b><em>in uso</em>';
    c.querySelector('img').src = t.preview;
    c.querySelector('b').textContent = t.name;
    c.addEventListener('click', () => A.setSelectedTemplate(state.selectedTemplate === t.id ? null : t.id));
    grid.appendChild(c);
  }
  gridBuilt = true; refresh();
}

async function doExport() {
  if (state.exporting) return;
  state.exporting = true; exportUrl = null; emit('busy');
  const prog = $('#expProg'), st = $('#expStatus'), link = $('#expLink');
  link.hidden = true; prog.hidden = false; prog.value = 0; st.textContent = 'Avvio…';
  try {
    const r = await runExport((label, p) => { st.textContent = `${label} ${Math.round(p * 100)}%`; prog.value = p; });
    st.textContent = `Export completato (${r.frames} frame). Salvato anche in ~/Movies/ReelFX/`;
    link.href = r.url; link.download = r.name; link.textContent = 'Scarica ' + r.name; link.hidden = false; exportUrl = r.url;
  } catch (e) { st.textContent = 'Export fallito: ' + e.message; prog.hidden = true; }
  state.exporting = false; emit('busy');
}

function refresh() {
  const b = selectedBlock(), busy = !!state.busy;
  $('#srcName').textContent = state.video ? `${state.video.name} (${fmtTime(state.video.duration)})` : 'nessun video';
  $('#btnAspect').textContent = `Canvas ${state.aspect || ''} · cambia`;
  $('#btnRemoveVideo').disabled = !state.video || busy || state.exporting;
  $('#btnClearBlocks').disabled = !state.blocks.length || busy || state.exporting;
  $('#blocksCount').textContent = state.blocks.length ? `(${state.blocks.length})` : '';
  $('#btnUndo').disabled = !A.canUndo() || busy || state.exporting;
  if (document.activeElement !== $('#lang')) $('#lang').value = state.language;
  if (document.activeElement !== $('#txt')) $('#txt').value = state.text;
  // upload / server
  const ban = $('#serverBanner');
  const up = { uploading: 'Carico il video sul server…', ok: 'Video caricato sul server.', error: 'Upload fallito.', noserver: 'Server non raggiungibile.', none: '' }[state.uploadState];
  $('#uploadStatus').textContent = state.video ? up : '';
  ban.hidden = state.serverOk !== false;
  // msg
  const m = $('#msgBar'); m.hidden = !state.msg; m.textContent = state.msg ? state.msg.text : ''; m.className = 'msg ' + (state.msg ? state.msg.kind : '');
  // busy
  const bs = $('#autoStatus');
  bs.hidden = !busy; if (busy) { $('#autoLabel').textContent = state.busy.label; const p = $('#autoProg'); if (state.busy.progress == null) p.removeAttribute('value'); else p.value = state.busy.progress; }
  $('#btnAuto').disabled = busy || !state.video; $('#btnStart').disabled = busy || !state.video;
  $('#btnAuto').title = state.serverOk === false ? 'Server non raggiungibile' : 'Separa la voce, trascrive e crea i sottotitoli';
  // griglia
  if (gridBuilt) for (const c of document.querySelectorAll('#grid .card')) {
    c.classList.toggle('sel', c.dataset.id === state.selectedTemplate);
    c.classList.toggle('use', !!b && b.templateId === c.dataset.id);
  }
  // posizione/allineamento
  const pos = b ? (b.position || state.position) : state.position, al = b ? (b.align || state.align) : state.align;
  for (const x of document.querySelectorAll('#segPos button')) x.classList.toggle('on', x.dataset.v === pos);
  for (const x of document.querySelectorAll('#segAlign button')) x.classList.toggle('on', x.dataset.v === al);
  $('#scopeHint').textContent = b ? 'Vale solo per il blocco selezionato.' : 'Nessun blocco selezionato: vale per tutti.';
  // editor blocco
  $('#blockEd').hidden = !b;
  if (b) {
    if (document.activeElement !== $('#bText')) $('#bText').value = b.text;
    if (document.activeElement !== $('#bStart')) $('#bStart').value = b.start.toFixed(2);
    if (document.activeElement !== $('#bEnd')) $('#bEnd').value = b.end.toFixed(2);
    const t = deps.engine.getTemplates().find((x) => x.id === b.templateId);
    $('#bTpl').textContent = t ? t.name : '—';
  }
  $('#btnChange').disabled = !(b && state.selectedTemplate);
  $('#btnChange').title = b && state.selectedTemplate ? 'Applica il template scelto al blocco selezionato' : 'Seleziona un blocco e un template';
  const canExp = !!state.video && state.blocks.length > 0 && state.serverOk && state.uploadState === 'ok' && !state.exporting;
  $('#btnExport').disabled = !canExp;
  $('#btnExport').title = canExp ? '' : (!state.video ? 'Carica un video' : !state.blocks.length ? 'Genera prima i sottotitoli (Start)' : 'Richiede il server e il video caricato');
}
export { refresh };
