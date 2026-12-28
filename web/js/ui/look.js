// Sezione "Font e colori": ruota dei colori a sinistra, elenco dei font a destra. Vale per le lettere selezionate sul
// canvas, altrimenti per le clip selezionate, altrimenti per tutto il video.
import { state, on, getBlock, selectedBlocks, effLook } from './state.js';
import * as A from './actions.js';
import { SUB_FONTS } from '../engine/fonts.js';
import { deps } from './deps.js';

const $ = (s) => document.querySelector(s);
const SWATCHES = ['#ffffff', '#ff1a1a', '#ff8a00', '#ffe600', '#22ff5e', '#00c8ff', '#2a5bff', '#a020ff', '#ff3dc8', '#000000'];
let shown = '';   // font in vista nell'elenco
let hue = 0, sat = 0, val = 1;   // posizione della ruota (resta ferma quando il colore è nero o grigio)

function toHsv(h) {
  const n = parseInt(h.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  return [d ? 60 * (mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4) : null, mx ? d / mx : 0, mx];
}
function toHex(h, s, v) {
  const f = (n) => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0'); };
  return '#' + f(5) + f(3) + f(1);
}
/** Valore attuale nell'ambito scelto: "#rrggbb" / id, '' = come il preset, null = valori diversi. */
function current(kind) {
  const L = state.letters, acc = state.lookTarget === 'acc' && !L;
  const all = (list) => (list.every((x) => x === list[0]) ? list[0] : null);
  if (L) {
    const b = getBlock(L.id); if (!b) return '';
    return all(L.si.map((i) => b.marks?.[i]?.[kind] ?? (effLook(b, kind) || '')));
  }
  const key = kind === 'color' ? (acc ? 'acc' : 'color') : acc ? 'accFont' : 'font', sel = selectedBlocks();
  return sel.length ? all(sel.map((b) => effLook(b, key) || '')) : state[key] || '';
}

export function initLook() {
  const wheel = $('#wheel'), list = $('#fontList'), sw = $('#swatches');
  const pick = (e) => {
    const r = wheel.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1;
    hue = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360; sat = Math.min(1, Math.hypot(x, y)); if (val < 0.05) val = 1;
    A.setLook('color', toHex(hue, sat, val));
  };
  wheel.addEventListener('pointerdown', (e) => { wheel.setPointerCapture(e.pointerId); pick(e); });
  wheel.addEventListener('pointermove', (e) => { if (wheel.hasPointerCapture(e.pointerId)) pick(e); });
  $('#lookVal').addEventListener('input', (e) => { val = e.target.value / 100; A.setLook('color', toHex(hue, sat, val)); });
  const hx = $('#lookHex');
  hx.addEventListener('focus', () => hx.select());
  hx.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') hx.blur(); else if (e.key === 'Escape') { hx.dataset.cancel = '1'; hx.blur(); } });
  hx.addEventListener('blur', () => {
    const c = hx.dataset.cancel; delete hx.dataset.cancel;
    let v = hx.value.trim().replace(/^#?/, '#').toLowerCase(); if (/^#[0-9a-f]{3}$/.test(v)) v = '#' + [...v.slice(1)].map((x) => x + x).join('');
    if (!c && /^#[0-9a-f]{6}$/.test(v)) A.setLook('color', v);
    refresh();
  });
  const dot = (v, title) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'sw' + (v ? '' : ' orig'); b.dataset.v = v; b.title = title; b.setAttribute('aria-label', title); if (v) b.style.setProperty('--c', v); b.addEventListener('click', () => A.setLook('color', v)); sw.appendChild(b); };
  dot('', 'Colori originali del preset');
  ['Bianco', 'Rosso', 'Arancio', 'Giallo', 'Verde', 'Azzurro', 'Blu', 'Viola', 'Rosa', 'Nero'].forEach((n, i) => dot(SWATCHES[i], n));
  for (const f of [{ id: '', name: 'Originale del preset' }, ...SUB_FONTS]) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'font-row' + (f.id ? '' : ' orig'); b.dataset.id = f.id; b.textContent = f.name;
    if (f.id) b.style.fontFamily = `"${f.id}"`;
    b.addEventListener('click', (e) => { if (e.detail) b.blur(); A.setLook('font', f.id); });   // col mouse niente contorno da tastiera
    list.appendChild(b);
  }
  for (const b of document.querySelectorAll('#segLook button')) b.addEventListener('click', () => A.setLookTarget(b.dataset.v));
  $('#lookClear').addEventListener('click', () => A.selectLetters(state.letters.id, []));
  let had = false;
  on((k) => {
    if (!['blocks', 'selection', 'settings', 'video', 'busy'].includes(k)) return;
    refresh();
    // appena si scelgono delle lettere la sezione arriva sotto gli occhi
    if (!!state.letters !== had) { had = !!state.letters; if (had) $('#lookSec').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  });
  refresh();
}

function refresh() {
  const L = state.letters, sel = selectedBlocks(), b = L ? getBlock(L.id) : sel[0];
  // ambito
  let who, what;
  if (L && b) { who = L.si.length === 1 ? '1 lettera' : `${L.si.length} lettere`; what = L.si.map((i, k) => (k && i !== L.si[k - 1] + 1 ? ' ' : '') + b.text[i]).join(''); }
  else if (sel.length > 1) { who = `${sel.length} clip selezionate`; what = ''; }
  else if (b) { who = 'Solo questa clip'; what = b.text; }
  else { who = 'Tutto il video'; what = ''; }
  $('#lookWho').textContent = who; $('#lookWhat').textContent = what; $('#lookHint').hidden = !!L;
  $('#lookClear').hidden = !L; $('#segLook').hidden = !!L;
  $('#lookSec').classList.toggle('letters', !!L);
  // un preset tutto bianco non ha una parte colorata: la scelta non serve
  const ts = deps.engine.getTemplates(), flat = sel.length > 0 && sel.every((q) => ts.find((t) => t.id === q.templateId)?.accent === false);
  for (const x of document.querySelectorAll('#segLook button')) {
    const acc = x.dataset.v === 'acc'; x.disabled = acc && flat; x.title = acc && flat ? 'Questo preset è di un colore solo' : '';
    x.classList.toggle('on', flat ? !acc : x.dataset.v === state.lookTarget);
  }
  // colore
  const c = current('color');
  if (c) { const [h, s, v] = toHsv(c); if (h !== null) hue = h; if (v > 0) sat = s; val = v; }
  const wheel = $('#wheel'), dot = $('#wheelDot'), a = hue * Math.PI / 180;
  dot.hidden = !c; dot.style.left = 50 + 50 * sat * Math.sin(a) + '%'; dot.style.top = 50 - 50 * sat * Math.cos(a) + '%'; dot.style.background = c || 'transparent';
  wheel.style.setProperty('--dark', String(c ? Math.min(0.82, 1 - val) : 0));
  const r = $('#lookVal'); r.value = c ? Math.round(val * 100) : 100; r.style.setProperty('--full', toHex(hue, sat, 1));
  const hx = $('#lookHex'); if (document.activeElement !== hx) hx.value = c ? c.toUpperCase() : '';
  hx.placeholder = c === null ? 'Colori misti' : 'Originale'; $('#lookChip').style.background = c || ''; $('#lookChip').classList.toggle('orig', !c);
  for (const s of document.querySelectorAll('#swatches .sw')) s.classList.toggle('on', c === s.dataset.v);
  // font
  const f = current('font');
  let on = null;
  for (const x of document.querySelectorAll('#fontList .font-row')) { const y = x.dataset.id === f; x.classList.toggle('on', y); if (y) on = x; }
  // cambiando selezione l'elenco si sposta sul font in uso
  if (f !== shown) {
    shown = f; const l = $('#fontList');
    if (on) { const r = on.getBoundingClientRect(), q = l.getBoundingClientRect(); if (r.top < q.top || r.bottom > q.bottom) l.scrollTop += r.top - q.top - 6; }
  }
}
