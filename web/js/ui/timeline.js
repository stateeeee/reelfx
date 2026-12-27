// Timeline sotto il canvas: blocchi trascinabili, playhead trascinabile (dai secondi), riquadro di selezione (dal resto).
import { state, emit, on, getBlock, selectedBlocks } from './state.js';
import { select, selectMany, toggleSelect, updateBlock, setGesture } from './actions.js';
import { IS_WIN } from './platform.js';
import { curTime } from './stage.js';

const $ = (s) => document.querySelector(s);
let tl, track, ruler, head, scroller, inner, zoomEl, drag = null;
let zoom = 1;   // 1 = tutta la durata visibile; come in Premiere, lo slider allarga la timeline
const MIN = 0.2;
const dur = () => (isFinite(state.video?.duration) ? state.video.duration : 0);
const timeAt = (clientX) => { const r = track.getBoundingClientRect(); return Math.max(0, Math.min(dur(), (clientX - r.left) / r.width * dur())); };

export function initTimeline() {
  tl = $('#timeline'); track = $('#tlTrack'); ruler = $('#tlRuler'); head = $('#playhead');
  scroller = $('#tlScroll'); inner = $('#tlInner'); zoomEl = $('#tlZoom');
  zoomEl.addEventListener('input', () => setZoom(zoomFromSlider(+zoomEl.value)));
  zoomEl.addEventListener('dblclick', () => setZoom(1));
  // ⌘/Ctrl + rotella (o pinch sul trackpad) sulla timeline = zoom attorno al puntatore
  tl.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey) || !dur()) return;
    e.preventDefault();
    setZoom(zoom * Math.exp(-e.deltaY * 0.01), e.clientX);
  }, { passive: false });
  tl.addEventListener('pointerdown', onDown);
  tl.addEventListener('pointermove', onMove);
  tl.addEventListener('pointerup', onUp);
  tl.addEventListener('pointercancel', onUp);
  on((k) => {
    if (k === 'video') { zoom = 1; inner.style.width = '100%'; zoomEl.value = 0; scroller.scrollLeft = 0; }
    if (['blocks', 'selection', 'video'].includes(k)) render();
    if (k === 'selection' && zoom > 1 && !drag) revealSelected();
  });
  new ResizeObserver(render).observe(tl);
  render();
}
let toastTimer = null;
/** Conferma di ⌘C/⌘V sopra i blocchi interessati, per un paio di secondi. */
export function clipToast(key, n) {
  const el = $('#tlToast'), first = track.querySelector('.tlblock.sel');
  const what = n === 1 ? '1 sottotitolo' : `${n} sottotitoli`, done = key === 'C' ? 'copiat' : 'incollat';
  el.innerHTML = '<kbd></kbd><span></span>';
  el.querySelector('kbd').textContent = (IS_WIN ? 'Ctrl+' : '⌘') + key;
  el.querySelector('span').textContent = `${what} ${done}${n === 1 ? 'o' : 'i'}${key === 'V' ? ' alla testina' : ''}`;
  el.hidden = false;
  const box = el.parentElement.getBoundingClientRect(), x = first ? first.getBoundingClientRect().left - box.left : 0;
  el.style.left = Math.max(0, Math.min(box.width - el.offsetWidth, x)) + 'px';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}
export function updatePlayhead(t) {
  const D = dur(); head.style.display = D ? '' : 'none';
  if (!D) return;
  head.style.left = (t / D * 100) + '%';
  // in riproduzione, con la timeline ingrandita, la vista segue la testina
  if (zoom > 1 && state.playing && !drag) {
    const x = t / D * inner.clientWidth, v0 = scroller.scrollLeft, w = scroller.clientWidth;
    if (x < v0 || x > v0 + w * 0.92) scroller.scrollLeft = x - w * 0.08;
  }
}

const maxZoom = () => Math.max(2, dur() / 1.5);   // al massimo ~1,5 s visibili
const zoomFromSlider = (v) => Math.pow(maxZoom(), v / 100);
/** Imposta lo zoom tenendo fermo il punto sotto clientX (o la testina, se visibile, altrimenti il centro). */
export function setZoom(z, clientX = null) {
  const D = dur();
  z = Math.max(1, Math.min(maxZoom(), z || 1));
  const r = scroller.getBoundingClientRect();
  let ax;
  if (clientX != null) ax = clientX - r.left;
  else {
    const hx = (parseFloat(head.style.left) || 0) / 100 * inner.clientWidth - scroller.scrollLeft;
    ax = D && hx >= 0 && hx <= r.width ? hx : r.width / 2;
  }
  const frac = (scroller.scrollLeft + ax) / (inner.clientWidth || 1);
  zoom = z;
  inner.style.width = (z * 100) + '%';
  scroller.scrollLeft = frac * inner.clientWidth - ax;
  const sv = Math.round(Math.log(z) / Math.log(maxZoom()) * 100);
  if (+zoomEl.value !== sv) zoomEl.value = sv;
  render();
}

export function render() {
  const D = dur();
  track.innerHTML = ''; ruler.innerHTML = '';
  tl.classList.toggle('empty', !D);
  if (!D) return;
  const w = track.clientWidth || 600;
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s / D * w >= 56) || 600;
  for (let i = 0, t = 0; t <= D + 1e-6; t = ++i * step) {
    const m = document.createElement('span'); m.className = 'tick'; m.style.left = (t / D * 100) + '%';
    m.textContent = t >= 60 ? `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}` : +t.toFixed(2) + 's';
    ruler.appendChild(m);
  }
  for (const b of state.blocks) {
    const el = document.createElement('div');
    el.className = 'tlblock' + (state.selected.includes(b.id) ? ' sel' : '');
    el.dataset.id = b.id;
    el.style.left = (b.start / D * 100) + '%';
    el.style.width = Math.max(0.3, (b.end - b.start) / D * 100) + '%';
    el.title = `${b.text}\n${b.start.toFixed(2)} – ${b.end.toFixed(2)} s`;
    el.innerHTML = '<i class="h hl" data-h="l"></i><span></span><i class="h hr" data-h="r"></i>';
    el.querySelector('span').textContent = b.text;
    track.appendChild(el);
  }
}

function revealSelected() {
  const b = selectedBlocks()[0], D = dur(); if (!b || !D) return;
  const W = inner.clientWidth, x0 = b.start / D * W, x1 = b.end / D * W, v0 = scroller.scrollLeft, w = scroller.clientWidth;
  if (x0 < v0 || x1 > v0 + w) scroller.scrollLeft = Math.max(0, x0 - w * 0.1);
}

function neighbours(id) {
  const others = state.blocks.filter((b) => b.id !== id).sort((a, b) => a.start - b.start);
  return others;
}
function onDown(e) {
  if (!dur() || e.button !== 0) return;
  if (e.target === scroller) return;   // barra di scorrimento della timeline ingrandita
  tl.setPointerCapture(e.pointerId);
  const el = e.target.closest('.tlblock');
  if (el) {
    const b = getBlock(el.dataset.id); if (!b) return;
    if (e.shiftKey || e.metaKey || e.ctrlKey) { toggleSelect(b.id); return; }   // aggiunge o toglie dalla selezione
    select(b.id, { seek: true });
    if (state.exporting) return;   // durante l'export si può guardare, non spostare
    const mode = e.target.dataset.h === 'l' ? 'l' : e.target.dataset.h === 'r' ? 'r' : 'move';
    // bordo condiviso: se il vicino è attaccato (blocchi contigui, come dopo Auto) il suo bordo si sposta insieme
    const o = neighbours(b.id);
    const link = mode === 'l' ? o.filter((x) => x.start < b.start + 1e-6 && Math.abs(x.end - b.start) < 0.05).pop()
      : mode === 'r' ? o.find((x) => x.start >= b.end - 1e-6 && Math.abs(x.start - b.end) < 0.05) : null;
    const prev = [...o].reverse().find((x) => x.start < b.start + 1e-6), next = o.find((x) => x.start >= b.end - 1e-6);
    const nb = (x) => x ? { id: x.id, s0: x.start, e0: x.end } : null;
    setGesture('drag' + e.timeStamp);
    drag = { mode, id: b.id, x0: e.clientX, s0: b.start, e0: b.end, moved: false, link: link ? { id: link.id, s0: link.start, e0: link.end } : null, prev: nb(prev), next: nb(next) };
  } else if (e.target.closest('#tlRuler')) {
    drag = { mode: 'scrub' };
    emit('seek', timeAt(e.clientX));
  } else drag = { mode: 'band', x0: e.clientX, t0: timeAt(e.clientX), had: e.shiftKey ? state.selected : [], moved: false };
}
/** Riquadro di selezione: i blocchi toccati tra dove si è premuto e il mouse (con Shift si aggiungono a quelli di prima). */
function moveBand(e) {
  const r = scroller.getBoundingClientRect();   // timeline ingrandita: ai bordi scorre
  if (e.clientX > r.right - 16) scroller.scrollLeft += 14; else if (e.clientX < r.left + 16) scroller.scrollLeft -= 14;
  const t = timeAt(e.clientX), a = Math.min(drag.t0, t), b = Math.max(drag.t0, t), D = dur(), band = $('#tlBand');
  band.hidden = false;
  band.style.left = (a / D * 100) + '%'; band.style.width = ((b - a) / D * 100) + '%';
  selectMany([...new Set([...drag.had, ...state.blocks.filter((x) => x.start < b && x.end > a).map((x) => x.id)])]);
}
function onMove(e) {
  if (!drag) return;
  if (drag.mode === 'scrub') { emit('seek', timeAt(e.clientX)); return; }
  const dx = e.clientX - drag.x0;
  if (!drag.moved && Math.abs(dx) < 3) return;
  drag.moved = true;
  if (drag.mode === 'band') { moveBand(e); return; }
  const D = dur(), dt = dx / track.getBoundingClientRect().width * D;
  const o = neighbours(drag.id);
  const prevEnd = Math.max(0, ...o.filter((x) => x.start < drag.s0 + 1e-6).map((x) => x.end));
  const nextStart = Math.min(D, ...o.filter((x) => x.start >= drag.e0 - 1e-6).map((x) => x.start));
  let s = drag.s0, en = drag.e0;
  if (drag.mode === 'move') {
    // il blocco si sposta tenendo la durata; i vicini attaccati vengono accorciati (mai sotto MIN) e tornano com'erano se si rientra
    const len = drag.e0 - drag.s0, { prev, next } = drag;
    const lo = prev ? prev.s0 + MIN : 0, hi = next ? next.e0 - MIN : D;
    s = Math.max(lo, Math.min(hi - len, drag.s0 + dt)); en = s + len;
    if (prev) updateBlock(prev.id, { end: Math.min(prev.e0, s) });
    if (next) updateBlock(next.id, { start: Math.max(next.s0, en) });
  } else if (drag.mode === 'l') {
    s = Math.min(drag.e0 - MIN, drag.s0 + dt);
    s = Math.max(drag.link ? drag.link.s0 + MIN : prevEnd, s);
    if (drag.link) updateBlock(drag.link.id, { end: s });
  } else {
    en = Math.max(drag.s0 + MIN, drag.e0 + dt);
    en = Math.min(drag.link ? drag.link.e0 - MIN : nextStart, en);
    if (drag.link) updateBlock(drag.link.id, { start: en });
  }
  updateBlock(drag.id, { start: s, end: en });
  if (drag.mode !== 'move') emit('seek', drag.mode === 'l' ? s + 0.001 : en - 0.001);
}
function onUp(e) {
  if (tl.hasPointerCapture(e.pointerId)) tl.releasePointerCapture(e.pointerId);
  if (drag?.mode === 'band' && !drag.moved && e.type === 'pointerup') {   // clic semplice: sposta la testina
    if (state.selected.length > 1) select(null);
    emit('seek', timeAt(e.clientX));
  }
  $('#tlBand').hidden = true;
  drag = null; setGesture(null);
}
