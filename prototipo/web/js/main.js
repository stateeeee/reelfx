// Bootstrap: viste Home → Configurazione → Editor (hash #config, #editor: funziona anche "Indietro" del browser),
// caricamento moduli (reali o ?mock=1), inizializzazione UI una sola volta.
import { deps } from './ui/deps.js';
import { state, emit, on, notify } from './ui/state.js';
import { saveNow } from './ui/project.js';
import { resetRenderCache } from './ui/render.js';
import { aspectSize, isAspect } from './ui/aspects.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const mock = params.get('mock') || '';
deps.mock.engine = mock === '1' || mock === 'engine';
deps.mock.layout = mock === '1' || mock === 'layout';
const ASPECT_KEY = 'reelfx:aspect';
const lsGet = (k) => { try { return localStorage.getItem(k); } catch (_) { return null; } };

function bootMsg(t, err) { const e = $('#bootMsg'); e.textContent = t || ''; e.className = err ? 'err' : ''; }

const modulesReady = (async () => {
  const [eng, lay] = await Promise.all([
    import(deps.mock.engine ? './ui/engine-mock.js' : './engine/all.js'),
    import(deps.mock.layout ? './ui/layout-mock.js' : './layout/index.js'),
  ]);
  deps.engine = eng; deps.layout = lay;
  await eng.loadEngine('./');
})();
modulesReady.catch((e) => { console.error(e); bootMsg('Errore nel caricamento del motore o dei font: ' + e.message, true); });
if (deps.mock.engine || deps.mock.layout) document.title += ' (mock)';

// ---------------------------------------------------------------- inizializzazione (una volta)
let stageMod = null, cfgMod = null, previewMod = null, expMod = null, uiPromise = null;
function ensureUI(aspect) {
  if (uiPromise) return uiPromise;
  uiPromise = (async () => {
    bootMsg('Carico motore e font…');
    await modulesReady;
    setAspect(aspect || lsGet(ASPECT_KEY) || '9:16');
    const stage = await import('./ui/stage.js');
    const tl = await import('./ui/timeline.js');
    const panel = await import('./ui/panel.js');
    const look = await import('./ui/look.js');
    const split = await import('./ui/splitter.js');
    const up = await import('./ui/upload.js');
    const cfg = await import('./ui/config.js'); cfgMod = cfg;
    const au = await import('./ui/audio.js');
    previewMod = await import('./ui/preview.js');
    expMod = await import('./ui/export-dialog.js');
    stage.initStage(); stageMod = stage;
    tl.initTimeline();
    stage.setPlayheadCallback(tl.updatePlayhead);
    stage.setClipCallback(tl.clipToast);
    split.initSplitter();
    panel.initPanel();
    look.initLook();
    panel.buildGrid();
    cfg.initConfig({ setAspect, go, view: () => current });
    initDragDrop(stage, cfg, au);
    on((k) => {
      if (k === 'video') up.startUpload();   // senza video ferma quello in corso
      if (k === 'video' && state.aspect === 'custom') setAspect('custom');   // "Personalizzato" segue la forma del video
    });
    up.checkServer();
    window.addEventListener('beforeunload', (e) => { saveNow(); if (state.exporting) e.preventDefault(); });   // export in corso: il browser chiede conferma
    window.addEventListener('pagehide', saveNow);
    const rd = await import('./ui/render.js');
    window.__reelfx = { state, deps, bboxOf: rd.bboxOf, perf: stage.perf, go };   // utile per debug/test
    window.__ready = true;
    bootMsg('');
    return true;
  })();
  uiPromise.catch((e) => { uiPromise = null; console.error(e); bootMsg('Errore di avvio: ' + e.message, true); });
  return uiPromise;
}

function setAspect(aspect) {
  if (!isAspect(aspect)) return;
  if (state.exporting) { notify('Export in corso: il formato si cambia quando è finito.', 'warn'); return; }
  const [W, H] = aspectSize(aspect, state.video);
  if (state.aspect === aspect && state.W === W && state.H === H) return;
  state.aspect = aspect; state.W = W; state.H = H;
  try { localStorage.setItem(ASPECT_KEY, aspect); } catch (_) { /* quota */ }
  resetRenderCache();
  if (stageMod) { stageMod.setCanvasSize(); stageMod.fit(); }
  emit('aspect');
}

// ---------------------------------------------------------------- navigazione
const VIEWS = { start: '#view-landing', config: '#config', editor: '#app' };
let current = null;
const viewFromHash = () => ({ '#config': 'config', '#editor': 'editor' })[location.hash] || 'start';

function show(name) {
  if (name === current) return;
  current = name;
  if (stageMod) stageMod.pause();
  if (cfgMod) cfgMod.stopPreview();
  if (previewMod) previewMod.closePreview();
  if (expMod) expMod.closeRange();
  const land = $(VIEWS.start);
  for (const [k, sel] of Object.entries(VIEWS)) {
    const el = $(sel), on_ = k === name;
    if (k === 'start' && !on_ && !el.hidden) {   // uscita della home come nell'HTML di riferimento (dissolvenza + zoom)
      el.classList.add('exiting');
      setTimeout(() => { if (current !== 'start') { el.hidden = true; } el.classList.remove('exiting'); }, 420);
      continue;
    }
    el.hidden = !on_;
    el.classList.remove('enter'); void el.offsetWidth;
    el.classList.toggle('enter', on_ && k !== 'start');
  }
  if (name === 'start') land.classList.remove('exiting');
  if (name === 'editor' && stageMod) requestAnimationFrame(() => stageMod.fit());
  if (name === 'config') $('#config').scrollTop = 0;
}
/** Cambia vista aggiungendo una voce alla cronologia (il tasto Indietro del browser torna alla vista precedente). */
async function go(name) {
  if (name !== 'start') {
    try { await ensureUI(); } catch (_) { return; }
  }
  const hash = name === 'start' ? '' : '#' + name;
  if (location.hash !== hash) history.pushState(null, '', hash || location.pathname + location.search);
  show(name);
}
window.addEventListener('popstate', async () => {
  const v = viewFromHash();
  if (v !== 'start') { try { await ensureUI(); } catch (_) { return; } }
  show(v);
});
for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => go(b.dataset.go));
$('#btnCrea').addEventListener('click', () => go('config'));

// ---------------------------------------------------------------- trascina e rilascia (video ovunque, testo nella textarea)
function initDragDrop(stage, cfg, au) {
  const ov = $('#dropOverlay');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e) || current === 'start') return; depth++; ov.hidden = false; });
  window.addEventListener('dragleave', () => { if (depth > 0 && --depth === 0) ov.hidden = true; });
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); depth = 0; ov.hidden = true;
    if (current === 'start') return;
    const f = e.dataTransfer?.files?.[0]; if (!f) return;
    if (/\.(txt|md|markdown|pdf|docx)$/i.test(f.name) || /^text\//.test(f.type)) { await cfg.importText(f); return; }
    // sulla card "Carica Audio" un .mp4 vale come traccia audio; altrove i video sono video
    const onAudioCard = !!e.target.closest?.('#sec-audio');
    if (au.isAudioFile(f) && (onAudioCard || !(f.type.startsWith('video/') || /\.(mp4|mov|m4v)$/i.test(f.name)))) { await au.setAudioFile(f); return; }
    if (f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name)) await stage.loadVideoFile(f);
    else notify('Trascina un video (MP4, MOV, …), una traccia audio (WAV, MP3, …) o un testo (.txt, .pdf, .docx).', 'warn');
  });
}

// ---------------------------------------------------------------- avvio
// scorciatoia per test: ?aspect=9:16 apre direttamente l'editor in quel formato
const auto = params.get('aspect');
if (isAspect(auto)) {
  ensureUI(auto).then(() => { history.replaceState(null, '', '#editor'); show('editor'); }, () => {});
} else {
  const v = viewFromHash();
  if (v === 'start') show('start');
  else ensureUI().then(() => show(v), () => show('start'));
}
