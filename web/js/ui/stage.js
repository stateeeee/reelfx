// Canvas: video in cover + sottotitoli, play/pausa, selezione, editing inline.
import { state, emit, on, getBlock, selectedBlocks, fmtTime, notify, setBusy, keepsVideoAudio, UNPLACED, LOOK_KEYS } from './state.js';
import { activeBlocks, bboxOf, drawOverlayOpacity, warmOne, lettersOf } from './render.js';
import { select, selectLetters, setBlockText, deleteSelected, copySelected, pasteAt, undo, clearHistory } from './actions.js';
import { loadProject, saveNow } from './project.js';

const $ = (s) => document.querySelector(s);
let canvas, ctx, box, area, empty, inline, video, fileInput, aud;
let pw = 1280, ph = 720, dirty = true, lastLabel = '';
let editing = null;   // {id, done}
let onPlayhead = () => {}, onClip = () => {};
export function setPlayheadCallback(fn) { onPlayhead = fn; }
/** fn('C' | 'V', quanti): avviso di copia/incolla sulla timeline. */
export function setClipCallback(fn) { onClip = fn; }
export const getVideo = () => video;
export const redraw = () => { dirty = true; };
export const curTime = () => (video && state.video ? video.currentTime : 0);

export function initStage() {
  canvas = $('#stage'); ctx = canvas.getContext('2d'); box = $('#canvasBox'); area = $('#canvasArea');
  empty = $('#emptyHint'); inline = $('#inlineEdit'); fileInput = $('#fileInput');
  video = document.createElement('video');
  video.playsInline = true; video.preload = 'auto';
  video.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.appendChild(video);
  aud = document.createElement('audio');   // traccia audio separata (se caricata): il video diventa muto
  aud.preload = 'auto'; aud.hidden = true;
  document.body.appendChild(aud);

  new ResizeObserver(fit).observe(area);
  window.addEventListener('resize', fit);

  video.addEventListener('seeked', redraw);
  video.addEventListener('loadeddata', redraw);
  video.addEventListener('play', () => { state.playing = true; emit('play'); });
  video.addEventListener('pause', () => { state.playing = false; aud.pause(); emit('play'); redraw(); });
  video.addEventListener('seeked', syncAud);
  video.addEventListener('ended', () => { state.playing = false; emit('play'); redraw(); });

  canvas.addEventListener('click', onClick);
  initMarquee();
  canvas.addEventListener('dblclick', onDblClick);
  empty.addEventListener('click', () => openPicker());
  fileInput.addEventListener('change', () => { const f = fileInput.files[0]; fileInput.value = ''; if (f) loadVideoFile(f); });
  $('#btnPlay').addEventListener('click', togglePlay);

  inline.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); closeInline(true); }
    else if (e.key === 'Escape') { e.preventDefault(); closeInline(false); }
  });
  inline.addEventListener('blur', () => closeInline(true));
  document.addEventListener('keydown', onKey);
  // lasciato uno slider, le scorciatoie (Spazio, frecce, Canc) tornano alla timeline
  document.addEventListener('pointerup', () => { if (isRange(document.activeElement)) document.activeElement.blur(); });
  document.addEventListener('keyup', (e) => { if (e.code === 'Space' && !isTextTarget(e.target) && !$('#app').hidden) e.preventDefault(); });

  on((kind, data) => {
    if (kind === 'audio') setAudSource();
    if (kind === 'play') $('#btnPlay').classList.toggle('playing', state.playing);
    if (kind === 'seek') seek(data);
    else if (['blocks', 'selection', 'settings', 'video'].includes(kind)) redraw();
    if (kind === 'video' || kind === 'aspect') { updateEmpty(); fit(); }
  });
  setCanvasSize();
  fit(); updateEmpty();
  requestAnimationFrame(loop);
}

export function setCanvasSize() {
  const sc = 1280 / Math.max(state.W, state.H);
  pw = Math.round(state.W * sc); ph = Math.round(state.H * sc);
  canvas.width = pw; canvas.height = ph;
  redraw();
}
export function fit() {
  if (!area) return;
  const aw = area.clientWidth - 16, ah = area.clientHeight - 16;
  if (aw <= 0 || ah <= 0) return;
  const r = state.W / state.H;
  let w = Math.min(aw, ah * r), h = w / r;
  box.style.width = Math.floor(w) + 'px'; box.style.height = Math.floor(h) + 'px';
  redraw();
}
function updateEmpty() { empty.hidden = !!state.video; }
export function openPicker() { if (!state.busy && !state.exporting) fileInput.click(); }

export async function loadVideoFile(file) {
  if (!file.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name)) { notify('Il file scelto non è un video.', 'error'); return; }
  if (state.busy || state.exporting) { notify('Attendi la fine dell\'operazione in corso prima di cambiare video.', 'warn'); return; }
  saveNow();   // ultime modifiche del video attuale
  setBusy({ label: 'Apro il video…', progress: null });
  try { await openVideo(file); } finally { setBusy(null); }
}
/** Durata vera: i WebM registrati da browser e programmi di cattura dichiarano Infinity finché non si arriva in fondo. */
async function realDuration() {
  if (video.duration === Infinity) {
    await new Promise((res) => {
      const to = setTimeout(res, 8000);
      const chk = () => { if (isFinite(video.duration)) { clearTimeout(to); video.removeEventListener('durationchange', chk); res(); } };
      video.addEventListener('durationchange', chk);
      video.currentTime = 1e9;
    });
    video.currentTime = 0;
  }
  return video.duration;
}
let leftover = null;   // testo del video tolto con Rimuovi: non è "scritto prima di caricare"
const NO_CODEC = 'Il browser non riesce a leggere le immagini di questo video (codec non supportato, ad esempio ProRes): esportalo in H.264 .mp4 e ricaricalo.';
async function openVideo(file) {
  const oldUrl = state.video?.url || null;
  video.pause();
  const url = URL.createObjectURL(file);
  video.src = url;
  let duration;
  try {
    await new Promise((res, rej) => {
      video.onloadedmetadata = res;
      video.onerror = () => rej(new Error(NO_CODEC));
    });
    if (!video.videoWidth || !video.videoHeight) throw new Error(NO_CODEC);   // c'è solo l'audio
    duration = await realDuration();
    if (!isFinite(duration)) throw new Error('Il video non indica la sua durata: esportalo di nuovo in .mp4 e ricaricalo.');
    if (duration < 0.1) throw new Error('Il video è vuoto o troppo corto.');
  } catch (e) {   // il video precedente resta valido
    video.onloadedmetadata = video.onerror = null;
    notify(e.message, 'error'); URL.revokeObjectURL(url);
    if (oldUrl) { video.src = oldUrl; video.currentTime = 0; } else video.removeAttribute('src');
    redraw(); return;
  }
  if (oldUrl) URL.revokeObjectURL(oldUrl);
  video.onloadedmetadata = video.onerror = null;
  if (video.readyState < 2) {   // attende il primo frame (max 4 s)
    await new Promise((res) => { const f = () => { video.removeEventListener('loadeddata', f); res(); }; video.addEventListener('loadeddata', f); setTimeout(f, 4000); });
  }
  const typed = state.video || state.text === leftover ? '' : state.text;   // testo scritto prima di caricare il video: non si perde
  leftover = null;
  state.video = { name: file.name, file, url, duration, width: video.videoWidth, height: video.videoHeight, fps: null };
  state.blocks = []; state.selectedId = null; state.letters = null; state.serverId = null; state.playing = false;
  if (state.audio) Object.assign(state.audio, UNPLACED);   // il punto in cui parte valeva per il video precedente
  clearHistory();
  const saved = loadProject(file, duration);
  if (saved) {
    const D = duration;
    state.blocks = saved.blocks.filter((b) => typeof b?.text === 'string' && b.end > b.start && b.start < D).map((b) => ({ ...b, end: Math.min(b.end, D) }));
    if (!typed.trim()) state.text = saved.text ?? state.text;
    state.position = saved.position || state.position; state.align = saved.align || state.align;
    for (const k of ['scale', 'offX', 'offY', 'videoOpacity', 'textOpacity']) if (typeof saved[k] === 'number') state[k] = saved[k];
    for (const k of LOOK_KEYS) state[k] = saved.look?.[k] || null;
    state.language = saved.language || state.language; state.selectedTemplate = saved.selectedTemplate || null;
    const lost = saved.audioName && !state.audio;   // il file della traccia separata non si può salvare: va ricaricato
    const old = !(saved.v >= 2) && state.blocks.length > 0;
    notify((saved.copied ? `Ripresi i sottotitoli del video con lo stesso nome e la stessa durata (${state.blocks.length} blocchi).`
      : `Progetto ripristinato dal salvataggio automatico (${state.blocks.length} blocchi).`)
      + (lost ? ` Usava la traccia audio "${saved.audioName}": ricaricala nella configurazione, altrimenti vale l'audio del video.` : '')
      + (old ? ' È stato fatto con una versione precedente: se i sottotitoli non sono a tempo premi "Rigenera da capo".' : ''), lost || old ? 'warn' : 'ok');
  } else notify(null);
  video.currentTime = 0;
  emit('video'); emit('blocks'); emit('selection'); emit('settings'); emit('text');
  redraw();
}

/** Toglie il video dal progetto (il salvataggio automatico resta: ricaricando lo stesso file torna tutto). */
export function unloadVideo() {
  if (!state.video || state.busy || state.exporting) return;
  saveNow();
  closeInline(false);
  video.pause();
  URL.revokeObjectURL(state.video.url);
  video.removeAttribute('src'); video.load();
  state.video = null; state.blocks = []; state.selectedId = null; state.letters = null; state.playing = false; leftover = state.text;
  clearHistory();
  notify('Video rimosso. Il progetto resta salvato: ricaricando lo stesso file viene ripristinato.', 'ok');
  emit('video'); emit('blocks'); emit('selection'); emit('play');
  redraw();
}
function setAudSource() {
  aud.pause();
  if (state.audio) { aud.src = state.audio.url; video.muted = true; syncAud(); }
  else { aud.removeAttribute('src'); aud.load(); video.muted = false; }
}
/** Tiene la traccia audio allineata al video (entro 0,12 s); parte a state.audio.offset secondi del video. Dove non c'è
 *  (sigla, coda) si sente l'audio del video, come nell'export. */
function syncAud() {
  if (!state.audio || !aud.src) return;
  const t = video.currentTime - state.audio.offset, dur = isFinite(aud.duration) ? aud.duration : Infinity;
  const inside = t >= 0 && t < dur;
  video.muted = inside || !keepsVideoAudio(state.audio);
  if (video.paused || !inside) {
    const still = Math.max(0, Math.min(t, dur));
    if (!aud.paused) aud.pause();
    if (Math.abs(aud.currentTime - still) > 0.05) aud.currentTime = still;
    return;
  }
  const late = t - aud.currentTime;
  if (Math.abs(late) > 0.12) aud.currentTime = t;
  // i centesimi persi alla partenza si recuperano accelerando appena: un salto si sentirebbe
  aud.playbackRate = Math.abs(late) > 0.02 && Math.abs(late) <= 0.12 ? 1 + Math.max(-0.1, Math.min(0.1, late * 3)) : 1;
  if (aud.paused) aud.play().catch(() => {});
}
export function pause() { if (video && !video.paused) video.pause(); }

export function togglePlay() {
  if (!state.video) return;
  if (video.paused) { if (video.ended || video.currentTime >= state.video.duration - 0.03) video.currentTime = 0; video.play().catch(() => {}); }
  else video.pause();
}
export function seek(t) {
  if (!state.video) return;
  video.currentTime = Math.max(0, Math.min(state.video.duration, t));
  redraw();
}

const isRange = (t) => t?.tagName === 'INPUT' && t.type === 'range';
function isTextTarget(t) {
  return t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range'].includes(t.type)) || t.tagName === 'SELECT');
}
function onKey(e) {
  if (isTextTarget(e.target) || $('#app').hidden || state.exporting || $('#expDialog').open) return;   // scorciatoie solo nell'editor, mai durante l'export
  if (isRange(e.target) && /^(Arrow|Home|End|Page)/.test(e.key)) return;   // da tastiera muovono lo slider
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !e.repeat && /^[cv]$/i.test(e.key)) {
    const k = e.key.toUpperCase(), n = k === 'C' ? copySelected() : pasteAt(curTime());
    if (n) { e.preventDefault(); onClip(k, n); }
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) togglePlay(); }
  else if (e.key === 'Escape') { if (state.letters) selectLetters(state.letters.id, []); else if (state.selected.length) select(null); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected.length) { e.preventDefault(); deleteSelected(); }
  else if (e.key === 'ArrowLeft' && state.video) seek(video.currentTime - (e.shiftKey ? 1 : 0.1));
  else if (e.key === 'ArrowRight' && state.video) seek(video.currentTime + (e.shiftKey ? 1 : 0.1));
}

function toFrame(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * pw / r.width, y: (e.clientY - r.top) * ph / r.height };
}
function hit(e) {
  const p = toFrame(e), pad = 8 * pw / canvas.getBoundingClientRect().width;
  const act = activeBlocks(curTime());
  for (let i = act.length - 1; i >= 0; i--) {
    const bb = bboxOf(act[i], pw, ph);
    if (bb && p.x >= bb.x - pad && p.x <= bb.x + bb.w + pad && p.y >= bb.y - pad && p.y <= bb.y + bb.h + pad) return act[i];
  }
  return null;
}
function onClick(e) {
  if (justDragged) { justDragged = false; return; }
  if (!state.video) { openPicker(); return; }
  const b = hit(e);
  select(b ? b.id : null);
}
function onDblClick(e) {
  if (!state.video) return;
  const b = hit(e);
  if (b) { select(b.id); openInline(b); }
}

// --- Area sulle lettere (come in Premiere): si trascina sul canvas, le lettere toccate restano selezionate e
// "Font e colori" (e Scala) valgono solo per loro. Maiusc = aggiunge a quelle già selezionate, Esc = toglie.
let area2 = null, justDragged = false;
function initMarquee() {
  let down = null;
  canvas.addEventListener('pointerdown', (e) => { justDragged = false; if (e.button === 0 && state.video && !state.exporting && !editing) down = { ...toFrame(e), cx: e.clientX, cy: e.clientY, id: e.pointerId, add: e.shiftKey }; });
  canvas.addEventListener('pointermove', (e) => {
    if (!down) return;
    if (!area2) {
      if (Math.hypot(e.clientX - down.cx, e.clientY - down.cy) < 5) return;
      if (!video.paused) video.pause();
      try { canvas.setPointerCapture(down.id); } catch (_) { /* puntatore già rilasciato */ }
      const t = curTime(), act = activeBlocks(t);
      area2 = { x0: down.x, y0: down.y, x1: down.x, y1: down.y, keep: down.add && state.letters ? state.letters : null,
        sets: act.map((b) => { state.posing = b.id; return { id: b.id, list: lettersOf(b, pw, ph, t) }; }), hit: null };
    }
    const p = toFrame(e); area2.x1 = Math.max(0, Math.min(pw, p.x)); area2.y1 = Math.max(0, Math.min(ph, p.y));
    area2.hit = touched(area2); state.posing = area2.hit ? area2.hit.id : area2.sets[area2.sets.length - 1]?.id ?? null;
    redraw();
  });
  const end = (e) => {
    down = null; if (!area2) return;
    const h = area2.hit, keep = area2.keep; area2 = null; justDragged = e.type === 'pointerup';
    if (h) selectLetters(h.id, [...h.si, ...(keep && keep.id === h.id ? keep.si : [])]);
    else if (state.letters) selectLetters(state.letters.id, []);
    updatePose(); redraw();
  };
  canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
}
/** Lettere toccate dal riquadro: almeno il 40% della lettera, oppure il riquadro sta quasi tutto dentro la lettera. */
function touched(a) {
  const X0 = Math.min(a.x0, a.x1), X1 = Math.max(a.x0, a.x1), Y0 = Math.min(a.y0, a.y1), Y1 = Math.max(a.y0, a.y1);
  let best = null;
  for (const s of a.sets) {
    const si = new Set();
    for (const q of s.list) {
      const xs = q.pts.map((p) => p[0]), ys = q.pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const ox = Math.min(X1, x1) - Math.max(X0, x0), oy = Math.min(Y1, y1) - Math.max(Y0, y0);
      if (ox > 0 && oy > 0 && (ox >= 0.4 * (x1 - x0) || ox >= 0.8 * (X1 - X0)) && (oy >= 0.25 * (y1 - y0) || oy >= 0.8 * (Y1 - Y0))) si.add(q.si);
    }
    if (si.size && (!best || si.size > best.si.length)) best = { id: s.id, si: [...si] };
  }
  return best;
}
function updatePose() { state.posing = area2 ? state.posing : state.letters && video.paused ? state.letters.id : null; }
/** Evidenzia le lettere scelte (dietro al testo, così i colori si vedono veri). */
function drawPicked(t) {
  const pick = area2 ? area2.hit : state.letters; if (!pick) return;
  const b = getBlock(pick.id); if (!b || t < b.start || t >= b.end) return;
  const on = new Set([...pick.si, ...(area2?.keep?.id === pick.id ? area2.keep.si : [])]);
  ctx.save(); ctx.beginPath();
  for (const q of lettersOf(b, pw, ph, t)) {
    if (!on.has(q.si)) continue;
    const [A, B, C, D] = q.pts, h = Math.hypot(D[0] - A[0], D[1] - A[1]) || 1, w = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, m = h * 0.07, n = h * 0.012;
    const vx = ((D[0] - A[0]) / h) * m, vy = ((D[1] - A[1]) / h) * m, ux = ((B[0] - A[0]) / w) * n, uy = ((B[1] - A[1]) / w) * n;
    ctx.moveTo(A[0] - vx - ux, A[1] - vy - uy); ctx.lineTo(B[0] - vx + ux, B[1] - vy + uy); ctx.lineTo(C[0] + vx + ux, C[1] + vy + uy); ctx.lineTo(D[0] + vx - ux, D[1] + vy - uy); ctx.closePath();
  }
  ctx.fillStyle = 'rgba(46,124,255,.62)'; ctx.fill('nonzero'); ctx.restore();
}
function drawArea() {
  if (!area2) return;
  const x = Math.min(area2.x0, area2.x1), y = Math.min(area2.y0, area2.y1), w = Math.abs(area2.x1 - area2.x0), h = Math.abs(area2.y1 - area2.y0), k = pw / canvas.getBoundingClientRect().width;
  ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x, y, w, h);
  ctx.lineWidth = 3 * k; ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.strokeRect(x, y, w, h); ctx.lineWidth = 1.5 * k; ctx.strokeStyle = '#fff'; ctx.strokeRect(x, y, w, h); ctx.restore();
}

function openInline(b) {
  if (!video.paused) video.pause();
  const bb = bboxOf(b, pw, ph); if (!bb) return;
  const k = box.clientWidth / pw;
  const w = Math.max(220, Math.min(box.clientWidth - 8, bb.w * k + 30));
  const cx = (bb.x + bb.w / 2) * k, cy = (bb.y + bb.h / 2) * k;
  inline.style.width = w + 'px';
  inline.style.left = Math.max(4, Math.min(box.clientWidth - w - 4, cx - w / 2)) + 'px';
  inline.style.top = Math.max(4, Math.min(box.clientHeight - 40, cy - 17)) + 'px';
  inline.value = b.text; inline.hidden = false;
  editing = { id: b.id };
  inline.focus(); inline.select();
}
function closeInline(commit) {
  if (!editing) return;
  const { id } = editing; editing = null;
  const val = inline.value; inline.hidden = true;
  if (commit && getBlock(id) && val.trim() !== getBlock(id).text) setBlockText(id, val);
  redraw();
}

/** Video "cover" su fondo nero, con l'opacità del video (slider Opacità › Video). */
function drawCover(c = ctx, w = pw, h = ph) {
  c.fillStyle = '#000'; c.fillRect(0, 0, w, h);
  if (!state.video || video.readyState < 2) return;
  const vw = video.videoWidth, vh = video.videoHeight; if (!vw || !vh) return;
  const a = Math.max(0, Math.min(1, (state.videoOpacity ?? 100) / 100));
  if (a <= 0) return;
  const s = Math.max(w / vw, h / vh), sw = w / s, sh = h / s;
  c.save(); c.globalAlpha = a; c.imageSmoothingQuality = 'high';
  c.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, w, h);
  c.restore();
}
/** Fotogramma completo (video + sottotitoli, qualità finale) al tempo corrente della timeline, alla risoluzione richiesta. */
export function renderFrame(W = state.W, H = state.H) {
  if (!video.paused) video.pause();
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');
  drawCover(c, W, H);
  if (state.video) drawOverlayOpacity(c, W, H, curTime(), 'final');
  return cv;
}
function draw() {
  const t = curTime();
  drawCover();
  if (!state.video) return;
  updatePose();
  drawPicked(t);
  drawOverlayOpacity(ctx, pw, ph, t);
  drawArea();
  const b = selectedBlocks().find((x) => x.templateId && t >= x.start && t < x.end);
  if (b) {
    const bb = bboxOf(b, pw, ph);
    if (bb) {
      ctx.save(); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(2, pw / 640); ctx.setLineDash([pw / 100, pw / 160]);
      const p = pw / 100; ctx.strokeRect(bb.x - p, bb.y - p, bb.w + 2 * p, bb.h + 2 * p); ctx.restore();
    }
  }
}
export const perf = { draws: 0, ms: 0, max: 0, reset() { this.draws = 0; this.ms = 0; this.max = 0; } };
function loop() {
  let d = 0;
  if (dirty || (state.video && !video.paused)) {
    dirty = false; const t0 = performance.now();
    try { draw(); } catch (e) { console.error(e); }
    d = performance.now() - t0; perf.draws++; perf.ms += d; if (d > perf.max) perf.max = d;
  }
  // pre-riscalda i template (uno per frame): in pausa tutti i blocchi (prima i più vicini), in play solo i prossimi 2 s e solo se il frame è stato leggero
  if (state.video && state.blocks.length && !editing && (video.paused || d < 10)) {
    try { const ct = video.currentTime; if (!warmOne(ct, pw, ph, 3) && video.paused) warmOne(ct, pw, ph); } catch (e) { console.error(e); }
  }
  if (state.audio && state.video) syncAud();
  if (state.video) {
    const t = video.currentTime, lab = fmtTime(t) + ' / ' + fmtTime(state.video.duration);
    if (lab !== lastLabel) { lastLabel = lab; $('#timeLabel').textContent = lab; }
    onPlayhead(t);
  }
  requestAnimationFrame(loop);
}
