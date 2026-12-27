// Export: overlay trasparente per ogni frame alla risoluzione di output, inviato a lotti al server.
import * as api from '../api.js';
import { state, keepsVideoAudio } from './state.js';
import { drawOverlayOpacity } from './render.js';
import { ensureUploaded } from './upload.js';
import { exportFps, partOf } from '../layout/frames.js';

const BATCH = 8;
const toBlob = (c) => new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('memoria insufficiente per creare i frame'))), 'image/png'));

/** Finestra "Salva con nome" del sistema: va aperta subito al clic (Chrome la rifiuta se passa troppo tempo).
 *  Ritorna il file scelto, o null se il browser non ce l'ha (Safari, Firefox): allora salva il server in Movies/ReelFX.
 *  Se l'utente chiude la finestra lancia l'errore "annullato". */
export async function pickTarget(range = null) {
  if (!window.showSaveFilePicker) return null;
  const stem = state.video.name.replace(/\.[^.]*$/, '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}_\-. ]+/gu, '_');
  const name = [...stem].slice(0, 80).join('').replace(/^[ ._]+|[ ._]+$/g, '') || 'video';
  const part = range ? `_${Math.round(range.start)}-${Math.round(range.start + range.duration)}s` : '';
  try {
    return await window.showSaveFilePicker({
      id: 'export', startIn: 'videos',   // la prima volta Filmati/Video, poi l'ultima cartella usata
      suggestedName: `${name}_reel_${state.W}x${state.H}${part}.mp4`,
      types: [{ description: 'Video MP4', accept: { 'video/mp4': ['.mp4'] } }],
    });
  } catch (e) {
    if (e.name === 'AbortError') throw api.cancelled();
    return null;
  }
}

/** Copia l'MP4 finito dal server al file scelto. */
async function saveTo(target, job, signal) {
  const r = await fetch(api.exportFileUrl(job), { signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  await r.body.pipeTo(await target.createWritable(), { signal });   // il file compare intero solo alla fine
}
/** Il browser crea il file vuoto appena lo si sceglie: se l'export non arriva in fondo va tolto. */
async function dropEmpty(target) {
  try { if (!(await target.getFile()).size) await target.remove(); } catch (_) { /* già spostato o eliminato */ }
}

let current = null;   // export in corso: {job, cancelled, stop: AbortController del salvataggio}
export function cancelExport() {
  if (!current) return;
  current.cancelled = true;
  current.stop.abort();
  if (current.job) api.cancelJob(current.job).catch(() => {});
}
// pagina chiusa a metà: il server libera subito i frame ricevuti
window.addEventListener('pagehide', cancelExport);

/** target = file scelto con pickTarget (null: salva il server nella sua cartella). range = {start, duration} in secondi del
 *  video se se ne esporta solo una parte (null = tutto).
 *  Ritorna {url: copia scaricabile o null, name, folder: dove è stato salvato, warning, frames}. */
export async function runExport(onProgress, target = null, range = null) {
  const me = current = { job: null, cancelled: false, stop: new AbortController() };
  const check = () => { if (me.cancelled) throw api.cancelled(); };
  try {
    onProgress('Preparo il video…', 0);
    await ensureUploaded();
    check();
    const v = state.video, W = state.W, H = state.H, fps = exportFps(v.fps);
    const { start: from, duration: dur, frames: N } = partOf(range, v.duration, fps);
    const start = () => api.exportStart({ id: state.serverId, width: W, height: H, fps, start: from, duration: dur, videoOpacity: state.videoOpacity ?? 100,
      audioOffset: state.audio?.offset ?? 0, videoAudio: keepsVideoAudio(state.audio), saveAs: !!target });
    let r;
    try { r = await start(); }
    catch (e) {
      if (!/Video non trovato/i.test(e.message)) throw e;
      await ensureUploaded(true);   // server riavviato: ricarica il video e riprova una volta
      check();
      r = await start();
    }
    me.job = r.job;
    await sendFrames(me.job, { W, H, N, fps, from, check, onProgress });
    onProgress('Codifico il video…', 0.7);
    await api.exportFinish(me.job, N);
    r = await api.pollJob(me.job, (j) => onProgress('Codifico il video…', 0.7 + 0.28 * (typeof j.progress === 'number' ? j.progress : 0)));
    const res = { url: api.exportFileUrl(me.job), name: r.path, folder: r.folder, warning: r.warning, frames: N };
    if (target) {
      onProgress('Salvo il video…', 0.98);
      try {
        check();
        await saveTo(target, me.job, me.stop.signal);
        res.url = null; res.name = target.name;
      } catch (e) {
        if (me.cancelled) { api.deleteExportFile(me.job).catch(() => {}); throw e; }
        await dropEmpty(target);   // il video è pronto: resta scaricabile dall'app
        const why = e.name === 'QuotaExceededError' ? 'spazio su disco esaurito' : 'cartella non scrivibile o disco scollegato';
        res.warning = `Non riesco a salvare ${target.name} dove hai scelto (${why}): scarica il video con il pulsante qui sotto.`;
      }
      if (!res.url) api.deleteExportFile(me.job).catch(() => {});   // salvato: la copia sul server non serve più
    }
    onProgress('Fatto', 1);
    return res;
  } catch (e) {
    if (target) await dropEmpty(target);
    if (me.job) api.cancelJob(me.job).catch(() => {});   // il server elimina i frame ricevuti
    throw me.cancelled ? api.cancelled() : e;
  } finally { current = null; }
}

async function sendFrames(job, { W, H, N, fps, from, check, onProgress }) {
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  let emptyBlob = null, batch = [];
  const flush = async () => { if (batch.length) { const b = batch; batch = []; await api.exportFrames(job, b); } };
  for (let i = 0; i < N; i++) {
    check();
    const t = from + i / fps;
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
