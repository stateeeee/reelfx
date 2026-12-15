// Splitter trascinabile tra canvas e pannello.
import { fit } from './stage.js';
const KEY = 'reelfx:panelW';
export function initSplitter() {
  const sp = document.querySelector('#splitter'), panel = document.querySelector('#panel');
  const clamp = (w) => Math.max(300, Math.min(Math.round(window.innerWidth * 0.62), w));
  const set = (w) => { panel.style.width = clamp(w) + 'px'; fit(); };
  let saved = 0; try { saved = parseInt(localStorage.getItem(KEY), 10); } catch (_) { /* */ }
  set(saved || 420);
  let drag = false;
  sp.addEventListener('pointerdown', (e) => { drag = true; sp.setPointerCapture(e.pointerId); sp.classList.add('drag'); e.preventDefault(); });
  sp.addEventListener('pointermove', (e) => { if (drag) set(window.innerWidth - e.clientX - 27); });
  const up = (e) => { if (!drag) return; drag = false; sp.classList.remove('drag'); try { localStorage.setItem(KEY, parseInt(panel.style.width, 10)); } catch (_) { /* */ } };
  sp.addEventListener('pointerup', up); sp.addEventListener('pointercancel', up);
  window.addEventListener('resize', () => set(parseInt(panel.style.width, 10) || 420));
}
