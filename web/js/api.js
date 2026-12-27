// Client API del server ReelFX (SPEC §9). Tutte le chiamate lanciano Error con messaggio leggibile
// (TypeError = il server non risponde).
import { REOPEN } from './ui/platform.js';

const MAX_UPLOAD = 4 * 1024 ** 3;

async function call(url, opt) {
  let r;
  try { r = await fetch(url, opt); }
  catch (e) { if (e.name === 'AbortError') throw e; throw new TypeError('il motore AI locale non risponde'); }
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { const j = await r.json(); msg = j.detail || j.error || msg; } catch (_) { /* ignore */ }
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return r.json();
}
const post = (url, body) => call(url, {
  method: 'POST',
  headers: body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
  body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
});
/** Il file è il corpo della richiesta (niente multipart: sul disco finisce una copia sola). */
function send(url, file, signal) {
  if (file.size > MAX_UPLOAD) return Promise.reject(new Error('file troppo grande (max 4 GB)'));
  const name = file.name.toWellFormed ? file.name.toWellFormed() : file.name;
  return call(`${url}?name=${encodeURIComponent(name)}`, { method: 'POST', body: file, signal, headers: { 'Content-Type': 'application/octet-stream' } });
}

export async function health(timeoutMs = 2500) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const j = await call('/api/health', { cache: 'no-store', signal: ctl.signal });
    if (!j || j.ok === false) throw new Error('health non ok');
    return j;
  } finally { clearTimeout(to); }
}

export const upload = (file, signal) => send('/api/upload', file, signal);
export const uploadAudio = (id, file) => send(`/api/upload/${id}/audio`, file);
export const deleteAudio = (id) => call(`/api/upload/${id}/audio`, { method: 'DELETE' });
export const transcribe = (id, language, extra = {}) => post('/api/transcribe', { id, language, ...extra });
export const getJob = (job) => call('/api/jobs/' + job, { cache: 'no-store' });
/** Ferma un lavoro (keepalive: la richiesta parte anche se la pagina si sta chiudendo). */
export const cancelJob = (job) => call(`/api/jobs/${job}/cancel`, { method: 'POST', keepalive: true });

export function cancelled() { const e = new Error('annullato'); e.code = 'cancelled'; return e; }

/** Interroga il job finché done/error. onProgress({stage, progress, status}).
 *  Tollera errori di rete momentanei (server sotto carico) per ~30 s; se il server è stato riavviato
 *  (job sconosciuto) lancia un errore con .code = 'job-lost' così il chiamante può rilanciare il lavoro;
 *  se il lavoro è stato annullato .code = 'cancelled'. */
export async function pollJob(job, onProgress, { interval = 700 } = {}) {
  let fails = 0;
  for (;;) {
    let j;
    try { j = await getJob(job); fails = 0; }
    catch (e) {
      if (/Job sconosciuto/.test(e.message)) { const err = new Error('il motore AI è stato riavviato durante il lavoro'); err.code = 'job-lost'; throw err; }
      if (++fails > 40) throw new TypeError(`il motore AI locale non risponde più: ${REOPEN}`);
      await new Promise((r) => setTimeout(r, 750));
      continue;
    }
    if (j.status === 'cancelled') throw cancelled();
    if (onProgress) onProgress(j);
    if (j.status === 'done') return j.result ?? j;
    if (j.status === 'error') throw new Error(j.error || 'errore sul server');
    await new Promise((r) => setTimeout(r, interval));
  }
}

export const exportStart = (p) => post('/api/export/start', p);
export function exportFrames(job, files) {
  const fd = new FormData();
  for (const f of files) fd.append('files', f.blob, f.name);
  return post(`/api/export/${job}/frames`, fd);
}
export const exportFinish = (job, frames) => post(`/api/export/${job}/finish?frames=${frames}`);
export const exportFileUrl = (job) => `/api/export/${job}/file`;
export const deleteExportFile = (job) => call(`/api/export/${job}/file`, { method: 'DELETE' });
