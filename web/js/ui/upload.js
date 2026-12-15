// Controllo server e upload in background del video.
import * as api from '../api.js';
import { state, emit, notify } from './state.js';

export async function checkServer() {
  try { state.health = await api.health(); state.serverOk = true; }
  catch (_) { state.serverOk = false; state.health = null; }
  emit('server');
  return state.serverOk;
}

export function startUpload() {
  const v = state.video;
  if (!v) return null;
  state.serverId = null;
  state.uploadState = 'uploading';
  emit('server');
  state.uploadPromise = (async () => {
    if (!state.serverOk) await checkServer();
    if (state.video !== v) return;
    if (!state.serverOk) { state.uploadState = 'noserver'; emit('server'); return; }
    try {
      const r = await api.upload(v.file);
      if (state.video !== v) return;
      state.serverId = r.id;
      if (r.fps) v.fps = Number(r.fps);
      if (r.width) v.width = r.width;
      if (r.height) v.height = r.height;
      state.uploadState = 'ok';
    } catch (e) {
      state.uploadState = 'error';
      notify('Upload sul server non riuscito: ' + e.message + '. L\'editing funziona, ma Auto/allineamento/export no.', 'warn');
    }
    emit('server');
  })();
  return state.uploadPromise;
}

export async function retryServer() {
  state.serverOk = null; emit('server');
  await checkServer();
  if (state.serverOk && state.video && !state.serverId) await startUpload();
}
