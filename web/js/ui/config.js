// Vista "Configurazione" (pagina che scorre, come l'HTML di riferimento): canvas (8 formati), video, audio,
// sottotitoli (manuale/Auto), export (riepilogo + Start). Usa le stesse azioni dell'editor: nessuna logica duplicata.
import { deps } from './deps.js';
import { state, on, notify, fmtTime } from './state.js';
import * as A from './actions.js';
import { runStart, runAuto, UserError } from './generate.js';
import { openPicker, unloadVideo } from './stage.js';
import { ASPECTS, aspectSize, ratioSvg } from './aspects.js';
import { setAudioFile, removeAudio, setAudioOffset, drawWave } from './audio.js';
import { extractScriptText } from './import-script.js';
import * as vocab from './vocab.js';
import { REOPEN, REINSTALL } from './platform.js';

const $ = (s) => document.querySelector(s);
const MODE_KEY = 'reelfx:mode';
const MAX_TEXT = 20000;   // caratteri importabili: oltre, l'elenco delle frasi bloccherebbe la pagina
let mode = (() => { try { return localStorage.getItem(MODE_KEY) === 'auto' ? 'auto' : 'manual'; } catch (_) { return 'manual'; } })();
let thumbUrl = null, waveUrl = null, gridKey = '';
let ctx = null;   // { setAspect, go, view }

const errMsg = (e) => (e instanceof UserError ? e.message : 'Errore: ' + (e && e.message ? e.message : e));
const lock = () => !!(state.busy || state.exporting);

export function initConfig(context) {
  ctx = context;
  // video
  const drop = $('#cfgDrop');
  drop.addEventListener('click', openPicker);
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPicker(); } });
  $('#cfgChange').addEventListener('click', openPicker);
  $('#cfgRemove').addEventListener('click', () => unloadVideo());
  // audio
  const aIn = $('#audioFileInput'), pickAudio = () => { if (!lock()) aIn.click(); };
  aIn.addEventListener('change', async () => { const f = aIn.files[0]; aIn.value = ''; if (f) await setAudioFile(f); });
  $('#cfgAudioDrop').addEventListener('click', pickAudio);
  $('#cfgAudioDrop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickAudio(); } });
  $('#cfgAudioChange').addEventListener('click', pickAudio);
  $('#cfgAudioRemove').addEventListener('click', () => { stopPreview(); removeAudio(); });
  $('#cfgAudioOffset').addEventListener('change', (e) => { setAudioOffset(e.target.value); e.target.value = shownOffset(); });
  const el = $('#cfgAudioEl'), play = $('#cfgAudioPlay');
  play.addEventListener('click', () => { if (el.paused) el.play().catch(() => {}); else el.pause(); });
  for (const ev of ['play', 'pause', 'ended']) el.addEventListener(ev, () => play.classList.toggle('playing', !el.paused));
  new ResizeObserver(() => { if (state.audio && !$('#cfgAudioLoaded').hidden) drawWave($('#cfgWave')); }).observe($('#sec-audio'));
  // sottotitoli
  for (const b of document.querySelectorAll('#cfgMode [data-mode]')) b.addEventListener('click', () => { mode = b.dataset.mode; try { localStorage.setItem(MODE_KEY, mode); } catch (_) { /* */ } refresh(); });
  $('#cfgTxt').addEventListener('input', (e) => { A.setText(e.target.value); renderChips(); });
  $('#cfgLang').addEventListener('change', (e) => A.setLanguage(e.target.value));
  $('#cfgQuality').addEventListener('change', (e) => { vocab.set({ quality: e.target.value }); refresh(); });
  $('#cfgVocab').addEventListener('input', (e) => vocab.set({ vocab: e.target.value }));
  $('#cfgResetCorr').addEventListener('click', () => { vocab.resetCorrections(); refresh(); });
  $('#cfgClearText').addEventListener('click', () => replaceText(''));
  $('#cfgCancel').addEventListener('click', () => state.busy?.cancel?.());
  const txtIn = $('#txtFileInput');
  $('#cfgImport').addEventListener('click', () => txtIn.click());
  txtIn.addEventListener('change', async () => { const f = txtIn.files[0]; txtIn.value = ''; if (f) await importText(f); });
  $('#cfgRunAuto').addEventListener('click', () => generate('auto'));
  // export
  $('#cfgStart').addEventListener('click', () => (state.blocks.length ? ctx.go('editor') : generate(mode)));
  $('#cfgOpenEditor').addEventListener('click', () => (state.blocks.length ? generate(mode) : ctx.go('editor')));
  on((k) => {
    if (['blocks', 'selection', 'settings', 'video', 'server', 'busy', 'msg', 'text', 'aspect', 'audio', 'offset'].includes(k)) refresh();
  });
  refresh();
}

export function stopPreview() { const el = $('#cfgAudioEl'); if (el && !el.paused) el.pause(); }

/** Sostituisce tutto il testo come se fosse digitato: ⌘Z / Ctrl+Z nella casella lo riporta com'era. */
function replaceText(t) {
  const ta = $('#cfgTxt');
  const visible = mode === 'manual' && ctx.view() === 'config';
  if (visible) { ta.focus(); ta.select(); }
  A.setText(t, null);
  if (visible) document.execCommand(t ? 'insertText' : 'delete', false, t);
  if (ta.value !== t) ta.value = t;   // casella non visibile: niente annulla del browser
  renderChips();
}

/** Importa lo script da .txt/.md/.pdf/.docx: ogni riga diventa una frase (le virgole restano separatori). */
export async function importText(file) {
  const e = ((file.name.match(/\.([^.]+)$/) || [, ''])[1]).toLowerCase();
  if (!['txt', 'md', 'markdown', 'text', 'pdf', 'docx'].includes(e) && !/^text\//.test(file.type)) { notify('Importa un file .txt, .md, .pdf o .docx.', 'warn'); return; }
  try {
    let t = await extractScriptText(file);
    if (!['pdf', 'docx'].includes(e)) t = t.replace(/^#+\s*/gm, '').replace(/[*_`>]/g, '');
    t = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(',\n');
    if (!t) { notify(`In ${file.name} non c'è testo da importare (se è un PDF scansionato contiene solo immagini).`, 'warn'); return; }
    const cut = t.length > MAX_TEXT;
    replaceText(cut ? t.slice(0, MAX_TEXT) : t);
    notify(cut ? `${file.name} è molto lungo: importati i primi ${MAX_TEXT.toLocaleString('it')} caratteri.` : `Testo importato da ${file.name}.`, cut ? 'warn' : 'ok');
  } catch (err) { notify(errMsg(err), 'error'); }
}

async function generate(m) {
  try {
    if (m === 'auto') await runAuto(); else await runStart();
    if (ctx.view() === 'config') ctx.go('editor');   // se nel frattempo è andato altrove, non lo sposta
  } catch (e) { notify(errMsg(e), e instanceof UserError ? 'warn' : 'error'); }
}

function renderGrid() {
  const v = state.video, key = state.aspect + '|' + (v ? v.width + 'x' + v.height : '');
  if (key === gridKey) return;
  gridKey = key;
  const grid = $('#cfgAspect'); grid.textContent = '';
  for (const a of ASPECTS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'canvas-card' + (state.aspect === a.id ? ' selected' : ''); b.dataset.aspect = a.id;
    const icon = document.createElement('div'); icon.className = 'canvas-icon-wrap'; icon.innerHTML = ratioSvg(a);   // SVG statico
    const name = document.createElement('div'); name.className = 'canvas-name'; name.textContent = a.name;
    const sub = document.createElement('div'); sub.className = 'canvas-sub';
    sub.textContent = a.custom && v ? `${v.width}×${v.height}` : a.sub;
    b.append(icon, name, sub);
    b.addEventListener('click', () => ctx.setAspect(a.id));
    grid.appendChild(b);
  }
}

function renderChips() {
  const texts = deps.layout ? deps.layout.parseManualText(state.text) : [];
  $('#cfgCount').textContent = texts.length === 1 ? '1 frase' : `${texts.length} frasi`;
  const box = $('#cfgChips'); box.textContent = '';
  for (const [i, t] of texts.slice(0, 200).entries()) {
    const p = document.createElement('span'); p.className = 'phrase-pill';
    const n = document.createElement('span'); n.className = 'phrase-idx'; n.textContent = i + 1;
    p.append(n, document.createTextNode(t)); box.appendChild(p);
  }
}

const shownOffset = () => (state.audio ? String(Math.round(state.audio.offset * 100) / 100) : '');
function badge(el, text, kind) { el.textContent = text; el.className = 'glass-badge' + (kind ? ' ' + kind : ''); }
const UP = { uploading: ['Upload…', 'warn'], ok: ['Pronto', 'ok'], error: ['Upload fallito', 'err'], noserver: ['Solo anteprima', 'warn'], none: ['', ''] };

function refresh() {
  const busy = !!state.busy, v = state.video, au = state.audio, L = lock();
  // canvas
  renderGrid();
  const [W, H] = aspectSize(state.aspect, v);
  $('#cfgAspectBadge').textContent = state.aspect === 'custom' ? 'Personalizzato' : (state.aspect || '—');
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
    const up = UP[state.uploadState] || UP.none;
    badge($('#cfgUpload'), up[0], up[1]);
    badge($('#cfgVideoBadge'), 'Caricato', 'ok');
  } else {
    if (thumbUrl) { thumbUrl = null; $('#cfgThumb').removeAttribute('src'); $('#cfgThumb').load(); }
    badge($('#cfgVideoBadge'), 'In attesa');
  }
  $('#cfgRemove').disabled = L; $('#cfgChange').disabled = L;
  // audio
  $('#cfgAudioDrop').hidden = !!au; $('#cfgAudioLoaded').hidden = !au;
  if (au) {
    const el = $('#cfgAudioEl');
    if (waveUrl !== au.url) { waveUrl = au.url; el.src = au.url; requestAnimationFrame(() => drawWave($('#cfgWave'))); }
    $('#cfgAudioName').textContent = au.name;
    $('#cfgAudioDur').textContent = fmtTime(au.duration);
    const st = v ? (state.audioUpload === 'none' && state.uploadState !== 'ok' ? UP[state.uploadState] || UP.none : UP[state.audioUpload] || UP.none) : ['Pronto', 'ok'];
    badge($('#cfgAudioState'), st[0], st[1]);
    badge($('#cfgAudioBadge'), 'Caricato', 'ok');
    const off = $('#cfgAudioOffset');
    $('#cfgAudioSync').hidden = !v;
    if (document.activeElement !== off) off.value = shownOffset();
    off.disabled = L;
    $('#cfgAudioSyncNote').textContent = state.audioUpload === 'uploading' ? 'Cerco la canzone nel video…'
      : au.manual ? 'Scritto da te. Svuota la casella per tornare a quello automatico.'
        : au.found ? 'Trovato da solo, confrontando la canzone con l\'audio del video.'
          : 'Canzone non trovata nell\'audio del video: se c\'è una sigla, scrivi tu il secondo giusto.';
  } else {
    if (waveUrl) { waveUrl = null; const el = $('#cfgAudioEl'); el.pause(); el.removeAttribute('src'); el.load(); }
    badge($('#cfgAudioBadge'), v ? 'Audio del video' : 'In attesa');
  }
  $('#cfgAudioRemove').disabled = L; $('#cfgAudioChange').disabled = L;
  // sottotitoli
  for (const b of document.querySelectorAll('#cfgMode [data-mode]')) b.classList.toggle('active', b.dataset.mode === mode);
  $('#cfgManual').hidden = mode !== 'manual'; $('#cfgAuto').hidden = mode !== 'auto';
  $('#cfgSubsBadge').textContent = mode === 'auto' ? 'Ai Analysis' : 'Manual';
  if (document.activeElement !== $('#cfgTxt') && $('#cfgTxt').value !== state.text) $('#cfgTxt').value = state.text;
  renderChips();
  if (document.activeElement !== $('#cfgLang')) $('#cfgLang').value = state.language;
  { const vs = vocab.get();
    if (document.activeElement !== $('#cfgQuality')) $('#cfgQuality').value = vs.quality;
    if (document.activeElement !== $('#cfgVocab') && $('#cfgVocab').value !== vs.vocab) $('#cfgVocab').value = vs.vocab;
    const n = Object.keys(vs.corrections).length;
    $('#cfgCorrCount').textContent = String(n); $('#cfgResetCorr').disabled = busy || !n;
  }
  const sOk = state.serverOk;
  $('#cfgRunAuto').disabled = busy || !v;   // con il server spento resta cliccabile: lo ricerca e spiega cosa fare
  $('#cfgRunAuto').title = !v ? 'Carica prima un video' : sOk === false ? `Il motore AI locale non risponde: ${REOPEN}` : '';
  $('#cfgBusy').hidden = !busy;
  if (busy) {
    $('#cfgBusyLabel').textContent = state.busy.label;
    const p = state.busy.progress, fill = $('#cfgBusyFill');
    fill.classList.toggle('indet', p == null);
    if (p != null) fill.style.width = Math.round(p * 100) + '%';
    $('#cfgBusyPct').textContent = p == null ? '' : Math.round(p * 100) + '%';
    $('#cfgCancel').hidden = !state.busy.cancel;
  }
  const m = $('#cfgMsg'); m.hidden = !state.msg; m.textContent = state.msg ? state.msg.text : ''; m.className = 'info-glass-box msg ' + (state.msg ? state.msg.kind : '');
  // export
  $('#sumAspect').textContent = `${state.aspect === 'custom' ? 'Personalizzato' : state.aspect || '—'} · ${W}×${H}`;
  $('#sumVideo').textContent = v ? `${v.name} (${fmtTime(v.duration)})` : 'Non caricato';
  $('#sumAudio').textContent = au ? au.name : 'Dal video';
  const nManual = deps.layout ? deps.layout.parseManualText(state.text).length : 0;
  $('#sumSubs').textContent = state.blocks.length ? `${state.blocks.length} generati` : mode === 'auto' ? 'Ai Analysis' : `Manual (${nManual})`;
  const has = state.blocks.length > 0;
  $('#cfgStartLabel').textContent = busy ? state.busy.label : has ? `Apri l'editor (${state.blocks.length} sottotitoli)` : 'Start Editing Reel';
  $('#cfgStart').disabled = L;
  $('#cfgOpenEditor').textContent = has ? 'Rigenera da capo' : 'Apri l\'editor senza generare';
  $('#cfgOpenEditor').disabled = L;
  const h = state.health;
  const miss = sOk && h ? ['ffmpeg', 'demucs', 'whisper'].filter((k) => !h[k]) : [];
  $('#cfgServerLine').textContent = sOk == null ? 'Motore AI locale: verifica…'
    : sOk === false ? `Motore AI locale spento: anteprima ed editing funzionano; per Ai Analysis, sincronizzazione ed export MP4 ${REOPEN}.`
      : miss.length ? `Motore AI locale attivo, ma manca: ${miss.join(', ')} (${REINSTALL}).`
        : h && h.whisperModel === false ? 'Motore AI locale attivo · il modello Whisper (~1.6 GB) verrà scaricato al primo Auto.'
          : '';
}
export { refresh as refreshConfig };
