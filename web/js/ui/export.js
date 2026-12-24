// Export: overlay trasparente per ogni frame alla risoluzione di output, inviato a lotti al server.
import * as api from '../api.js';
import { state, keepsVideoAudio } from './state.js';
import { drawOverlayOpacity } from './render.js';
import { ensureUploaded } from './upload.js';
import { exportFps, frameCount } from '../layout/frames.js';

const BATCH = 8;
const toBlob = (c) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('memoria insufficiente per creare i frame'))), 'image/png'));

let current = null;   // export in corso: {job, cancelled}
export function cancelExport() {
  if (!current) return;
  current.cancelled = true;
  if (current.job) api.cancelJob(current.job).catch(() => {});
}
// pagina chiusa a metà: il server libera subito i frame ricevuti
window.addEventListener('pagehide', cancelExport);

/** Ritorna {url, name, folder: dove è stato salvato, warning, frames}. */
export async function runExport(onProgress) {
  const me = current = { job: null, cancelled: false };
  const check = () => { if (me.cancelled) throw api.cancelled(); };
  try {
    onProgress('Preparo il video…', 0);
    await ensureUploaded();
    check();
    const v = state.video, W = state.W, H = state.H, dur = v.duration;
    const fps = exportFps(v.fps), N = frameCount(dur, fps);
    const start = () => api.exportStart({ id: state.serverId, width: W, height: H, fps, duration: dur, videoOpacity: state.videoOpacity ?? 100,
      audioOffset: state.audio?.offset ?? 0, videoAudio: keepsVideoAudio(state.audio) });
    let r;
    try { r = await start(); }
    catch (e) {
      if (!/Video non trovato/i.test(e.message)) throw e;
      await ensureUploaded(true);   // server riavviato: ricarica il video e riprova una volta
      check();
      r = await start();
    }
    me.job = r.job;
    await sendFrames(me.job, { W, H, N, fps, check, onProgress });
    onProgress('Codifico il video…', 0.7);
    await api.exportFinish(me.job, N);
    r = await api.pollJob(me.job, (j) => onProgress('Codifico il video…', 0.7 + 0.3 * (typeof j.progress === 'number' ? j.progress : 0)));
    onProgress('Fatto', 1);
    return { url: api.exportFileUrl(me.job), name: r.path, folder: r.folder, warning: r.warning, frames: N };
  } catch (e) {
    if (me.job) api.cancelJob(me.job).catch(() => {});   // il server elimina i frame ricevuti
    throw me.cancelled ? api.cancelled() : e;
  } finally { current = null; }
}

async function sendFrames(job, { W, H, N, fps, check, onProgress }) {
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  let emptyBlob = null, batch = [];
  const flush = async () => { if (batch.length) { const b = batch; batch = []; await api.exportFrames(job, b); } };
  for (let i = 0; i < N; i++) {
    check();
    const t = i / fps;
    const has = state.blocks.some((b) => b.templateId && t >= b.start && t < b.end);
    let blob;
    if (has) {
      ctx.clearRect(0, 0, W, H);
      drawOverlayOpacity(ctx, W, H, t, 'final');
      blob = await toBlob(canvas);
    } else blob = emptyBlob || (ctx.clearRect(0, 0, W, H), emptyBlob = await toBlob(canvas));
    batch.push({ name: `f_${i}.png`, blob });
    if (batch.length >= BATCH) await flush();
    if (i % 4 === 0) { onProgress('Renderizzo i frame…', 0.7 * (i / N)); await new Promise((r) => setTimeout(r)); }
  }
  await flush();
}
