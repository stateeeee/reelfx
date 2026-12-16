// Export: overlay trasparente per ogni frame alla risoluzione di output, inviato a lotti al server.
import * as api from '../api.js';
import { state, setBusy } from './state.js';
import { drawOverlayOpacity } from './render.js';

const BATCH = 8;
const toBlob = (c) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob fallito'))), 'image/png'));

export async function runExport(onProgress) {
  const v = state.video;
  if (state.uploadPromise) await state.uploadPromise;
  if (!state.serverId) throw new Error('Video non caricato sul server.');
  if (state.audioPromise) await state.audioPromise;
  if (state.audio && state.audioUpload !== 'ok') throw new Error('Traccia audio non caricata sul server.');
  const fps = v.fps || 30, dur = v.duration, W = state.W, H = state.H;
  const N = Math.max(1, Math.floor(dur * fps + 1e-6));
  const { job } = await api.exportStart({ id: state.serverId, width: W, height: H, fps, duration: dur, videoOpacity: state.videoOpacity ?? 100 });
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  let emptyBlob = null, batch = [];
  const flush = async () => { if (batch.length) { const b = batch; batch = []; await api.exportFrames(job, b); } };
  for (let i = 0; i < N; i++) {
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
  onProgress('Codifico il video…', 0.7);
  const fin = await api.exportFinish(job);
  const jid = fin.job || job;
  await api.pollJob(jid, (j) => onProgress('Codifico il video…', 0.7 + 0.3 * (typeof j.progress === 'number' ? j.progress : 0)));
  onProgress('Fatto', 1);
  return { job: jid, url: api.exportFileUrl(jid), name: v.name.replace(/\.[^.]+$/, '') + '_reel_' + state.W + 'x' + state.H + '.mp4', frames: N };
}
export { setBusy };
