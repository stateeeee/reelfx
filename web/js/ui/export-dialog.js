// Finestra "Cosa vuoi esportare?": tutta la sequenza o solo una parte (15 s, 30 s, libera).
import { state, on, emit, fmtTime } from './state.js';
import { curTime, pause } from './stage.js';
import { parseTime } from '../layout/frames.js';

const $ = (s) => document.querySelector(s);
const MIN = 0.5;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let dlg = null, done = null, back = 0;
let part = false, preset = '15', start = 0, len = 15;   // la scelta resta per l'export successivo; l'inizio segue la testina

const total = () => state.video?.duration || 0;

/** Chiede cosa esportare. Ritorna {start, duration} | null (tutto), oppure false se l'utente annulla. */
export function askRange() {
  if (!dlg) init();
  if (dlg.open) return Promise.resolve(false);
  pause();
  back = curTime();
  if (preset !== 'free' && total() < +preset) preset = 'free';
  setLen(preset === 'free' ? len : +preset);
  start = clamp(back, 0, total() - len);
  render();
  dlg.showModal();
  $('#expGo').focus();
  return new Promise((res) => { done = res; });
}
export const closeRange = () => finish(false);

function finish(v) {
  if (!done) return;
  const cb = done; done = null;
  if (dlg.open) dlg.close();
  if (v === false && part && state.video) emit('seek', back);   // annullato: la testina torna dov'era
  cb(v);
}
function setLen(v) { len = clamp(v, Math.min(MIN, total()), total()); }
/** Nuovi estremi della parte; la testina va all'inizio, così il canvas mostra da dove parte. */
function setPart(s, l) {
  setLen(l); start = clamp(s, 0, total() - len);
  emit('seek', start); render();
}

function render() {
  const D = total(), pct = (v) => (D ? v / D * 100 : 0) + '%';
  for (const b of document.querySelectorAll('#expMode button')) b.classList.toggle('on', (b.dataset.v === 'part') === part);
  $('#expAll').textContent = `Tutta la sequenza · ${+D.toFixed(1)} s`;
  $('#expPart').hidden = !part;
  for (const b of document.querySelectorAll('#expLen button')) {
    b.classList.toggle('on', b.dataset.v === preset);
    b.disabled = b.dataset.v !== 'free' && D < +b.dataset.v;
  }
  $('#expDur').textContent = `Durata · ${+len.toFixed(2)} s`;
  $('#expBlocks').replaceChildren(...state.blocks.map((b) => {
    const u = document.createElement('u'); u.style.left = pct(b.start); u.style.width = `calc(${pct(b.end - b.start)} - 2px)`; return u;
  }));
  $('#expBefore').style.width = pct(start);
  $('#expAfter').style.width = pct(D - start - len);
  $('#expWin').style.left = pct(start); $('#expWin').style.width = pct(len);
  if (document.activeElement !== $('#expFrom')) $('#expFrom').value = fmtTime(start);
  if (document.activeElement !== $('#expTo')) $('#expTo').value = fmtTime(start + len);
}

function init() {
  dlg = $('#expDialog');
  dlg.addEventListener('close', () => finish(false));   // Esc
  // il clic fuori dal riquadro annulla, ma non se il mouse era stato premuto dentro (fine di un trascinamento)
  let outside = false;
  dlg.addEventListener('pointerdown', (e) => { outside = e.target === dlg; });
  dlg.addEventListener('click', (e) => { if (e.target === dlg && outside) finish(false); });
  $('#expCancel').addEventListener('click', () => finish(false));
  $('#expGo').addEventListener('click', () => finish(part ? { start, duration: len } : null));
  for (const b of document.querySelectorAll('#expMode button')) b.addEventListener('click', () => {
    part = b.dataset.v === 'part';
    if (part) setPart(start, len); else { emit('seek', back); render(); }
  });
  for (const b of document.querySelectorAll('#expLen button')) b.addEventListener('click', () => {
    preset = b.dataset.v;
    setPart(start, preset === 'free' ? len : +preset);
  });
  const field = (sel, apply) => {
    const el = $(sel);
    el.addEventListener('focus', () => el.select());
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
    el.addEventListener('blur', () => { const v = parseTime(el.value); if (dlg.open && v !== null) apply(v); render(); });
  };
  field('#expFrom', (v) => {   // 15 e 30 s: la parte si sposta; libera: la fine resta ferma
    if (Math.abs(v - start) < 0.006) return;
    const end = start + len, s = clamp(v, 0, total() - MIN);
    if (preset === 'free' && s < end - MIN) setPart(s, end - s); else setPart(v, len);
  });
  field('#expTo', (v) => {
    if (Math.abs(v - start - len) < 0.006) return;
    preset = 'free'; setPart(start, Math.max(MIN, v - start));
  });
  const strip = $('#expStrip');
  let drag = null;
  const at = (e) => { const r = strip.getBoundingClientRect(); return clamp((e.clientX - r.left) / r.width, 0, 1) * total(); };
  strip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); document.activeElement?.blur();
    strip.setPointerCapture(e.pointerId);
    const t = at(e), side = e.target.dataset.h || '';
    if (!side && (t < start || t > start + len)) setPart(t - len / 2, len);   // clic fuori: la parte si centra lì
    drag = { side, t, s: start, e: start + len };
  });
  strip.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const d = at(e) - drag.t;
    if (!d && !drag.moved) return;
    drag.moved = true;
    if (!drag.side) { setPart(drag.s + d, len); return; }
    preset = 'free';
    if (drag.side === 'l') { const s = clamp(drag.s + d, 0, Math.max(0, drag.e - MIN)); setPart(s, drag.e - s); }
    else setPart(drag.s, Math.min(total(), drag.e + d) - drag.s);
  });
  const up = () => { drag = null; };
  strip.addEventListener('pointerup', up); strip.addEventListener('pointercancel', up);
  on((k) => { if (k === 'video') { back = 0; closeRange(); } });
}
