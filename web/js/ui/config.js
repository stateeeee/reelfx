// Vista "Configurazione" (pagina che scorre): formato, video, motore AI, testo/Auto, riepilogo + Start.
// Usa le stesse azioni dell'editor (actions/generate/stage): nessuna logica duplicata.
import { deps } from './deps.js';
import { state, on, notify, fmtTime } from './state.js';
import * as A from './actions.js';
import { runStart, runAuto, UserError } from './generate.js';
import { openPicker, unloadVideo } from './stage.js';
import { retryServer } from './upload.js';

const $ = (s) => document.querySelector(s);
const MODE_KEY = 'reelfx:mode';
let mode = (() => { try { return localStorage.getItem(MODE_KEY) === 'auto' ? 'auto' : 'manual'; } catch (_) { return 'manual'; } })();
let thumbUrl = null;
let ctx = null;   // { setAspect, go, view }

const errMsg = (e) => (e instanceof UserError ? e.message : 'Errore: ' + (e && e.message ? e.message : e));

export function initConfig(context) {
  ctx = context;
  for (const b of document.querySelectorAll('#cfgAspect [data-aspect]')) b.addEventListener('click', () => ctx.setAspect(b.dataset.aspect));
  const drop = $('#cfgDrop');
  drop.addEventListener('click', openPicker);
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPicker(); } });
  $('#cfgChange').addEventListener('click', openPicker);
  $('#cfgRemove').addEventListener('click', () => unloadVideo());
  $('#cfgRetry').addEventListener('click', () => { $('#cfgServerBadge').textContent = 'Verifica…'; retryServer(); });
  for (const b of document.querySelectorAll('#cfgMode [data-mode]')) b.addEventListener('click', () => { mode = b.dataset.mode; try { localStorage.setItem(MODE_KEY, mode); } catch (_) { /* */ } refresh(); });
  $('#cfgTxt').addEventListener('input', (e) => { A.setText(e.target.value); renderChips(); });
  $('#cfgLang').addEventListener('change', (e) => A.setLanguage(e.target.value));
  $('#cfgClearText').addEventListener('click', () => { A.setText(''); $('#cfgTxt').value = ''; renderChips(); $('#cfgTxt').focus(); });
  const txtIn = $('#txtFileInput');
  $('#cfgImport').addEventListener('click', () => txtIn.click());
  txtIn.addEventListener('change', async () => { const f = txtIn.files[0]; txtIn.value = ''; if (f) await importText(f); });
  $('#cfgRunAuto').addEventListener('click', () => generate('auto'));
  $('#cfgStart').addEventListener('click', () => (state.blocks.length ? ctx.go('editor') : generate(mode)));
  $('#cfgOpenEditor').addEventListener('click', () => (state.blocks.length ? generate(mode) : ctx.go('editor')));
  $('#cfgToEditor').addEventListener('click', () => ctx.go('editor'));
  on((k) => {
    if (['blocks', 'selection', 'settings', 'video', 'server', 'busy', 'msg', 'text', 'aspect'].includes(k)) refresh();
  });
  refresh();
}

/** Importa testo da .txt/.md: ogni riga diventa un blocco (le virgole restano separatori). */
export async function importText(file) {
  if (!/\.(txt|md|markdown|text)$/i.test(file.name) && !/^text\//.test(file.type)) { notify('Importa un file di testo (.txt o .md).', 'warn'); return; }
  let t = await file.text();
  t = t.replace(/^﻿/, '').replace(/^#+\s*/gm, '').replace(/[*_`>]/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(',\n');
  A.setText(t); $('#cfgTxt').value = t; renderChips();
  notify(`Testo importato da ${file.name}.`, 'ok');
}

async function generate(m) {
  try {
    if (m === 'auto') await runAuto(); else await runStart();
    if (ctx.view() === 'config') ctx.go('editor');   // se nel frattempo è andato altrove, non lo sposta
  } catch (e) { notify(errMsg(e), e instanceof UserError ? 'warn' : 'error'); }
}

function renderChips() {
  const texts = deps.layout ? deps.layout.parseManualText(state.text) : [];
  $('#cfgCount').textContent = texts.length === 1 ? '1 blocco' : `${texts.length} blocchi`;
  const box = $('#cfgChips'); box.textContent = '';
  for (const [i, t] of texts.slice(0, 200).entries()) {
    const p = document.createElement('span'); p.className = 'phrase-pill';
    const n = document.createElement('span'); n.className = 'phrase-idx'; n.textContent = i + 1;
    p.append(n, document.createTextNode(t)); box.appendChild(p);
  }
}

function badge(el, text, kind) { el.textContent = text; el.className = 'glass-badge' + (kind ? ' ' + kind : ''); }

function refresh() {
  const busy = !!state.busy, v = state.video;
  // formato
  for (const b of document.querySelectorAll('#cfgAspect [data-aspect]')) b.classList.toggle('selected', b.dataset.aspect === state.aspect);
  $('#cfgAspectBadge').textContent = state.aspect || '—';
  // video
  $('#cfgDrop').hidden = !!v; $('#cfgLoaded').hidden = !v;
  if (v) {
    if (thumbUrl !== v.url) {
      thumbUrl = v.url; const th = $('#cfgThumb');
      th.onloadeddata = () => { th.onloadeddata = null; th.currentTime = Math.min(0.5, (th.duration || 1) / 2); };
      th.src = v.url;
    }
    $('#cfgVideoName').textContent = v.name;
    $('#cfgVideoDur').textContent = fmtTime(v.duration);
    $('#cfgVideoRes').textContent = v.width && v.height ? `${v.width}×${v.height}` : '—';
    const up = { uploading: ['Upload…', 'warn'], ok: ['Sul server', 'ok'], error: ['Upload fallito', 'err'], noserver: ['Solo anteprima', 'warn'], none: ['', ''] }[state.uploadState] || ['', ''];
    badge($('#cfgUpload'), up[0], up[1]);
    badge($('#cfgVideoBadge'), 'Caricato', 'ok');
  } else {
    if (thumbUrl) { thumbUrl = null; $('#cfgThumb').removeAttribute('src'); $('#cfgThumb').load(); }
    badge($('#cfgVideoBadge'), 'In attesa');
  }
  const lock = busy || state.exporting;
  $('#cfgRemove').disabled = lock; $('#cfgChange').disabled = lock;
  // motore AI
  const h = state.health, sOk = state.serverOk;
  badge($('#cfgServerBadge'), sOk == null ? 'Verifica…' : sOk ? 'Attivo' : 'Spento', sOk == null ? '' : sOk ? 'ok' : 'err');
  for (const el of document.querySelectorAll('[data-eng]')) {
    const k = el.dataset.eng;
    if (k === 'server') badge(el, sOk == null ? '…' : sOk ? 'Attivo' : 'Non raggiungibile', sOk == null ? '' : sOk ? 'ok' : 'err');
    else if (!sOk || !h) badge(el, '—');
    else if (k === 'whisper' && h.whisper && h.whisperModel === false) badge(el, 'Modello da scaricare', 'warn');
    else badge(el, h[k] ? 'Pronto' : 'Mancante', h[k] ? 'ok' : 'err');
  }
  const missing = sOk && h ? ['ffmpeg', 'demucs', 'whisper'].filter((k) => !h[k]) : [];
  $('#cfgServerHint').textContent = sOk === false ? 'Avvia "Avvia ReelFX.command" e premi Riprova. Senza server funzionano anteprima ed editing.'
    : missing.length ? `Manca: ${missing.join(', ')} — riesegui "Installa ReelFX.command".`
      : h && h.whisperModel === false ? 'Il modello Whisper (~1.6 GB) non è ancora scaricato: lo scarica "Installa ReelFX.command" oppure il primo Auto (serve internet).'
      : 'Serve per Auto, allineamento del testo all\'audio ed export.';
  // sottotitoli
  for (const b of document.querySelectorAll('#cfgMode [data-mode]')) b.classList.toggle('active', b.dataset.mode === mode);
  $('#cfgManual').hidden = mode !== 'manual'; $('#cfgAuto').hidden = mode !== 'auto';
  $('#cfgSubsBadge').textContent = mode === 'auto' ? 'Auto' : 'Manuale';
  if (document.activeElement !== $('#cfgTxt') && $('#cfgTxt').value !== state.text) { $('#cfgTxt').value = state.text; }
  renderChips();
  if (document.activeElement !== $('#cfgLang')) $('#cfgLang').value = state.language;
  $('#cfgRunAuto').disabled = busy || !v || sOk === false;
  $('#cfgRunAuto').title = !v ? 'Carica prima un video' : sOk === false ? 'Auto richiede il server' : '';
  // avanzamento + messaggi
  $('#cfgBusy').hidden = !busy;
  if (busy) {
    $('#cfgBusyLabel').textContent = state.busy.label;
    const p = state.busy.progress, fill = $('#cfgBusyFill');
    fill.classList.toggle('indet', p == null);
    if (p != null) fill.style.width = Math.round(p * 100) + '%';
    $('#cfgBusyPct').textContent = p == null ? '' : Math.round(p * 100) + '%';
  }
  const m = $('#cfgMsg'); m.hidden = !state.msg; m.textContent = state.msg ? state.msg.text : ''; m.className = 'msg ' + (state.msg ? state.msg.kind : '');
  // riepilogo
  $('#sumAspect').textContent = state.aspect === '16:9' ? '16:9 · 1920×1080' : state.aspect === '9:16' ? '9:16 · 1080×1920' : '—';
  $('#sumVideo').textContent = v ? `${v.name} (${fmtTime(v.duration)})` : 'Non caricato';
  $('#sumServer').textContent = sOk == null ? 'Verifica…' : sOk ? 'Attivo' : 'Spento';
  $('#sumSubs').textContent = state.blocks.length ? `${state.blocks.length} generati` : (mode === 'auto' ? 'Auto' : `Manuale (${deps.layout ? deps.layout.parseManualText(state.text).length : 0})`);
  const has = state.blocks.length > 0;
  $('#cfgStartLabel').textContent = busy ? state.busy.label : has ? `Apri l'editor (${state.blocks.length} sottotitoli)` : mode === 'auto' ? 'Start · Auto: trascrivi e genera' : 'Start · genera i sottotitoli';
  $('#cfgStart').disabled = busy || state.exporting;
  $('#cfgOpenEditor').textContent = has ? 'Rigenera da capo con i template casuali' : 'Apri l\'editor senza generare';
  $('#cfgOpenEditor').disabled = busy;
  $('#cfgToEditor').hidden = !v;
}
export { refresh as refreshConfig };
