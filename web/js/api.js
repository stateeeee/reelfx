// Client API del server ReelFX (SPEC §9). Tutte le chiamate lanciano Error con messaggio leggibile.
const params = new URLSearchParams(location.search);
const BASE = (params.get('api') || '').replace(/\/$/, '');

async function parse(r) {
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { const j = await r.json(); msg = j.detail || j.error || msg; } catch (_) { /* ignore */ }
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return r.json();
}
const post = (url, body) => fetch(BASE + url, {
  method: 'POST',
  headers: body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
  body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
}).then(parse);

export async function health(timeoutMs = 2500) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(BASE + '/api/health', { cache: 'no-store', signal: ctl.signal });
    const j = await parse(r);
    if (!j || j.ok === false) throw new Error('health non ok');
    return j;
  } finally { clearTimeout(to); }
}

export function upload(file) {
  const fd = new FormData();
  fd.append('file', file, file.name);
  return post('/api/upload', fd);
}
export function uploadAudio(id, file) {
  const fd = new FormData();
  fd.append('file', file, file.name);
  return post(`/api/upload/${id}/audio`, fd);
}
export const deleteAudio = (id) => fetch(`${BASE}/api/upload/${id}/audio`, { method: 'DELETE' }).then(parse);
export const transcribe = (id, language, extra = {}) => post('/api/transcribe', { id, language, ...extra });
export const getJob = (job) => fetch(BASE + '/api/jobs/' + job, { cache: 'no-store' }).then(parse);

/** Interroga il job finché done/error. onProgress({stage, progress, status}).
 *  Tollera errori di rete momentanei (server sotto carico) per ~30 s; se il server è stato riavviato
 *  (job sconosciuto) lancia un errore con .code = 'job-lost' così il chiamante può rilanciare il lavoro. */
export async function pollJob(job, onProgress, { interval = 700, signal } = {}) {
  let fails = 0;
  for (;;) {
    if (signal?.aborted) throw new Error('annullato');
    let j;
    try { j = await getJob(job); fails = 0; }
    catch (e) {
      if (/Job sconosciuto/.test(e.message)) { const err = new Error('il server è stato riavviato durante il lavoro'); err.code = 'job-lost'; throw err; }
      if (++fails > 40) throw new Error('il server non risponde più (' + e.message + '). Controlla la finestra del Terminale di ReelFX.');
      await new Promise((r) => setTimeout(r, 750));
      continue;
    }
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
export const exportFinish = (job) => post(`/api/export/${job}/finish`);
export const exportFileUrl = (job) => `${BASE}/api/export/${job}/file`;
