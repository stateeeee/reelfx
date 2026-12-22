// Anteprima "social": il fotogramma fermo sulla timeline (video + sottotitoli, qualità finale) dentro una schermata
// in stile Instagram, per tutti i formati. Reels = schermo intero 9:16 (i formati non verticali hanno le bande nere,
// come nell'app); Feed = post con media ritagliato tra 4:5 e 1.91:1, come fa Instagram.
import { state, notify } from './state.js';
import { renderFrame } from './stage.js';

const $ = (s) => document.querySelector(s);
const USER = 'tuo.profilo';
let mode = null, imgUrl = null, inited = false;

const I = {
  heart: '<svg viewBox="0 0 24 24"><path d="M16.8 3.6c-1.9 0-3.6 1-4.8 2.6-1.2-1.6-2.9-2.6-4.8-2.6A5.1 5.1 0 0 0 2 8.9c0 6.3 8.3 11.3 10 12.4 1.7-1.1 10-6.1 10-12.4a5.1 5.1 0 0 0-5.2-5.3z"/></svg>',
  comment: '<svg viewBox="0 0 24 24"><path d="M20.7 16.7A9.5 9.5 0 1 0 17 20.4L21.5 21.5z"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M22 3 9.2 10.1M22 3l-7 18-3.8-8.7L2 9.4z"/></svg>',
  save: '<svg viewBox="0 0 24 24"><path d="M20 21 12 14.5 4 21V3h16z"/></svg>',
  more: '<svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5.5 5.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M12 8v8M8 12h8"/></svg>',
  reels: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="5"/><path d="M3 8.5h18M8.5 3l3 5.5M14 3l3 5.5"/><path d="m10 12 4.5 2.6L10 17.2z" class="fill"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13.5" r="3.8"/></svg>',
  music: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/></svg>',
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function caption() {
  const t = state.blocks.length ? state.blocks.map((b) => b.text).join(' ') : (state.text || '').replace(/,/g, ' ');
  const c = t.replace(/\s+/g, ' ').trim();
  return c.length > 70 ? c.slice(0, 70).trim() + '…' : c || 'Nuovo reel';
}
const status = () => '<div class="ig-status"><b>9:41</b><span class="ig-status-r"><i class="sig"></i><i class="wifi"></i><i class="bat"></i></span></div>';
const nav = (active) => `<div class="ig-nav">${['home', 'search', 'plus', 'reels'].map((k) => `<span class="${k === active ? 'on' : ''}">${I[k]}</span>`).join('')}<span><i class="ig-av sm"></i></span></div>`;

function reelHtml() {
  const r = state.W / state.H, cover = Math.abs(r - 9 / 16) < 0.06;
  return `${status()}
  <div class="ig-reel-media ${cover ? 'cover' : 'contain'}"><img src="${imgUrl}" alt=""></div>
  <div class="ig-reel-top"><b>Reels</b>${I.camera}</div>
  <div class="ig-reel-side">
    <span>${I.heart}<em>12,4K</em></span><span>${I.comment}<em>318</em></span><span>${I.share}<em>1.204</em></span><span>${I.more}</span>
    <span class="ig-audio-sq"><img src="${imgUrl}" alt=""></span>
  </div>
  <div class="ig-reel-info">
    <div class="ig-user"><i class="ig-av"></i><b>${USER}</b><span class="ig-follow">Segui</span></div>
    <div class="ig-cap">${esc(caption())}</div>
    <div class="ig-music">${I.music}<span>${USER} · Audio originale</span></div>
  </div>
  ${nav('reels')}`;
}
function feedHtml() {
  const r = Math.max(4 / 5, Math.min(1.91, state.W / state.H));
  // con i post verticali le storie non ci stanno sopra al post (come dopo aver scrollato un po' il feed)
  return `${status()}
  <div class="ig-feed-top"><span class="ig-word">Instagram</span><span class="ig-feed-top-r">${I.heart}${I.share}</span></div>
  <div class="ig-stories${r < 1 ? ' off' : ''}"><span class="ig-story me"><i class="ig-av"></i><em>La tua storia</em></span>${[1, 2, 3, 4].map((n) => `<span class="ig-story"><i class="ig-av ring c${n}"></i><em>amico_${n}</em></span>`).join('')}</div>
  <div class="ig-post-head"><i class="ig-av ring"></i><div><b>${USER}</b><small>Audio originale</small></div>${I.more}</div>
  <div class="ig-feed-media" style="aspect-ratio:${r}"><img src="${imgUrl}" alt=""></div>
  <div class="ig-actions"><span>${I.heart}${I.comment}${I.share}</span>${I.save}</div>
  <div class="ig-likes">Piace a <b>12.408 persone</b></div>
  <div class="ig-cap"><b>${USER}</b> ${esc(caption())}</div>
  <div class="ig-mut">Mostra tutti e 318 i commenti</div>
  <div class="ig-mut small">2 ore fa</div>
  ${nav('home')}`;
}
function render() {
  const ph = $('#igPhone');
  ph.className = 'ig-phone ' + mode;
  ph.innerHTML = mode === 'reel' ? reelHtml() : feedHtml();
  for (const b of document.querySelectorAll('#igMode button')) b.classList.toggle('on', b.dataset.v === mode);
}
export function closePreview() {
  if ($('#igModal').hidden) return;
  $('#igModal').hidden = true;
  $('#igPhone').innerHTML = '';
  if (imgUrl) { URL.revokeObjectURL(imgUrl); imgUrl = null; }
}
function init() {
  inited = true;
  $('#igClose').addEventListener('click', closePreview);
  $('#igModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) closePreview(); });
  for (const b of document.querySelectorAll('#igMode button')) b.addEventListener('click', () => { mode = b.dataset.v; render(); });
  // finché l'anteprima è aperta le scorciatoie della timeline non partono; Esc la chiude
  document.addEventListener('keydown', (e) => {
    if ($('#igModal').hidden) return;
    e.stopPropagation();
    if (e.key === 'Escape' || e.code === 'Space') { e.preventDefault(); if (e.key === 'Escape') closePreview(); }
  }, true);
}
export async function openPreview() {
  if (!state.video) return;
  try { await showPreview(); } catch (e) { notify('Anteprima non riuscita: ' + e.message, 'error'); }
}
async function showPreview() {
  if (!inited) init();
  // il fotogramma a piena risoluzione, poi ridotto (lato lungo 1440) per non appesantire la pagina
  const full = renderFrame(state.W, state.H);
  const k = Math.min(1, 1440 / Math.max(full.width, full.height));
  let cv = full;
  if (k < 1) {
    cv = document.createElement('canvas'); cv.width = Math.round(full.width * k); cv.height = Math.round(full.height * k);
    const c = cv.getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(full, 0, 0, cv.width, cv.height);
  }
  const blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('memoria insufficiente'))), 'image/jpeg', 0.92));
  if (imgUrl) URL.revokeObjectURL(imgUrl);
  imgUrl = URL.createObjectURL(blob);
  mode = state.W / state.H <= 0.62 ? 'reel' : 'feed';
  render();
  $('#igModal').hidden = false;
}
