// Bootstrap: schermata iniziale, caricamento moduli (reali o ?mock=1), inizializzazione UI.
import { deps } from './ui/deps.js';
import { state, emit, on } from './ui/state.js';
import { saveNow } from './ui/project.js';
import { resetRenderCache } from './ui/render.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const mock = params.get('mock') || '';
deps.mock.engine = mock === '1' || mock === 'engine';
deps.mock.layout = mock === '1' || mock === 'layout';

function bootMsg(t, err) { const e = $('#bootMsg'); e.textContent = t || ''; e.className = err ? 'err' : ''; }

const modulesReady = (async () => {
  const [eng, lay] = await Promise.all([
    import(deps.mock.engine ? './ui/engine-mock.js' : './engine/index.js'),
    import(deps.mock.layout ? './ui/layout-mock.js' : './layout/index.js'),
  ]);
  deps.engine = eng; deps.layout = lay;
  await eng.loadEngine('./');
})();
modulesReady.catch((e) => { console.error(e); bootMsg('Errore nel caricamento del motore o dei font: ' + e.message, true); });
if (deps.mock.engine || deps.mock.layout) document.title += ' (mock)';

for (const btn of document.querySelectorAll('#start [data-aspect]')) btn.addEventListener('click', () => chooseAspect(btn.dataset.aspect));
// scorciatoia per test: ?aspect=9:16
let started = false;

async function chooseAspect(aspect) {
  if (started) return;
  bootMsg('Carico motore e font…');
  try { await modulesReady; } catch (_) { return; }
  started = true;
  setAspect(aspect);
  $('#start').hidden = true; $('#app').hidden = false;
  const stage = await import('./ui/stage.js');
  const tl = await import('./ui/timeline.js');
  const panel = await import('./ui/panel.js');
  const split = await import('./ui/splitter.js');
  const up = await import('./ui/upload.js');
  stage.initStage(); stageMod = stage;
  tl.initTimeline();
  stage.setPlayheadCallback(tl.updatePlayhead);
  split.initSplitter();
  panel.initPanel(() => { setAspect(state.aspect === '16:9' ? '9:16' : '16:9'); });
  panel.buildGrid();
  on((k) => { if (k === 'video') up.startUpload(); });
  up.checkServer();
  window.addEventListener('beforeunload', saveNow);
  const rd = await import('./ui/render.js');
  window.__reelfx = { state, deps, bboxOf: rd.bboxOf, perf: stage.perf };   // utile per debug/test
  window.__ready = true;
}

let stageMod = null;
function setAspect(aspect) {
  const [W, H] = aspect === '16:9' ? [1920, 1080] : [1080, 1920];
  state.aspect = aspect; state.W = W; state.H = H;
  resetRenderCache();
  if (stageMod) { stageMod.setCanvasSize(); stageMod.fit(); }
  emit('aspect');
}

const auto = params.get('aspect');
if (auto === '16:9' || auto === '9:16') chooseAspect(auto);
