// Timeline sotto il canvas: blocchi trascinabili, playhead trascinabile.
import { state, emit, on, getBlock } from './state.js';
import { select, updateBlock, setGesture } from './actions.js';
import { curTime } from './stage.js';

const $ = (s) => document.querySelector(s);
let tl, track, ruler, head, drag = null;
const MIN = 0.2;
const dur = () => state.video?.duration || 0;
const timeAt = (clientX) => { const r = track.getBoundingClientRect(); return Math.max(0, Math.min(dur(), (clientX - r.left) / r.width * dur())); };

export function initTimeline() {
  tl = $('#timeline'); track = $('#tlTrack'); ruler = $('#tlRuler'); head = $('#playhead');
  tl.addEventListener('pointerdown', onDown);
  tl.addEventListener('pointermove', onMove);
  tl.addEventListener('pointerup', onUp);
  tl.addEventListener('pointercancel', onUp);
  on((k) => { if (['blocks', 'selection', 'video'].includes(k)) render(); });
  new ResizeObserver(render).observe(tl);
  render();
}
export function updatePlayhead(t) {
  const D = dur(); head.style.display = D ? '' : 'none';
  if (D) head.style.left = (t / D * 100) + '%';
}

export function render() {
  const D = dur();
  track.innerHTML = ''; ruler.innerHTML = '';
  tl.classList.toggle('empty', !D);
  if (!D) return;
  const w = track.clientWidth || 600;
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
  const step = steps.find((s) => s / D * w >= 56) || 600;
  for (let t = 0; t <= D + 1e-6; t += step) {
    const m = document.createElement('span'); m.className = 'tick'; m.style.left = (t / D * 100) + '%';
    m.textContent = t >= 60 ? `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}` : t + 's';
    ruler.appendChild(m);
  }
  for (const b of state.blocks) {
    const el = document.createElement('div');
    el.className = 'tlblock' + (b.id === state.selectedId ? ' sel' : '');
    el.dataset.id = b.id;
    el.style.left = (b.start / D * 100) + '%';
    el.style.width = Math.max(0.3, (b.end - b.start) / D * 100) + '%';
    el.title = `${b.text}\n${b.start.toFixed(2)} – ${b.end.toFixed(2)} s`;
    el.innerHTML = '<i class="h hl" data-h="l"></i><span></span><i class="h hr" data-h="r"></i>';
    el.querySelector('span').textContent = b.text;
    track.appendChild(el);
  }
}

function neighbours(id) {
  const others = state.blocks.filter((b) => b.id !== id).sort((a, b) => a.start - b.start);
  return others;
}
function onDown(e) {
  if (!dur() || e.button !== 0) return;
  tl.setPointerCapture(e.pointerId);
  const el = e.target.closest('.tlblock');
  if (el) {
    const b = getBlock(el.dataset.id); if (!b) return;
    select(b.id, { seek: true });
    const mode = e.target.dataset.h === 'l' ? 'l' : e.target.dataset.h === 'r' ? 'r' : 'move';
    // bordo condiviso: se il vicino è attaccato (blocchi contigui, come dopo Auto) il suo bordo si sposta insieme
    const o = neighbours(b.id);
    const link = mode === 'l' ? o.filter((x) => x.start < b.start + 1e-6 && Math.abs(x.end - b.start) < 0.05).pop()
      : mode === 'r' ? o.find((x) => x.start >= b.end - 1e-6 && Math.abs(x.start - b.end) < 0.05) : null;
    const prev = [...o].reverse().find((x) => x.start < b.start + 1e-6), next = o.find((x) => x.start >= b.end - 1e-6);
    const nb = (x) => x ? { id: x.id, s0: x.start, e0: x.end } : null;
    setGesture('drag' + e.timeStamp);
    drag = { mode, id: b.id, x0: e.clientX, s0: b.start, e0: b.end, moved: false, link: link ? { id: link.id, s0: link.start, e0: link.end } : null, prev: nb(prev), next: nb(next) };
  } else {
    drag = { mode: 'scrub' };
    emit('seek', timeAt(e.clientX));
  }
}
function onMove(e) {
  if (!drag) return;
  if (drag.mode === 'scrub') { emit('seek', timeAt(e.clientX)); return; }
  const dx = e.clientX - drag.x0;
  if (!drag.moved && Math.abs(dx) < 3) return;
  drag.moved = true;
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
  drag = null; setGesture(null);
}
