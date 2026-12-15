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
      if (state.audio) await syncAudio();
    } catch (e) {
      state.uploadState = 'error';
      notify('Upload sul server non riuscito: ' + e.message + '. L\'editing funziona, ma Auto/allineamento/export no.', 'warn');
    }
    emit('server');
  })();
  return state.uploadPromise;
}

/** Allinea la traccia audio separata sul server (upload o rimozione) per il video caricato. */
export function syncAudio() {
  const id = state.serverId, a = state.audio;
  if (!id) return null;   // verrà inviata dopo l'upload del video
  state.audioUpload = a ? 'uploading' : 'none'; emit('server');
  state.audioPromise = (async () => {
    try {
      if (a) await api.uploadAudio(id, a.file); else await api.deleteAudio(id);
      if (state.audio === a && state.serverId === id) state.audioUpload = a ? 'ok' : 'none';
    } catch (e) {
      if (state.audio === a) { state.audioUpload = 'error'; notify('Upload della traccia audio non riuscito: ' + e.message, 'warn'); }
    }
    emit('server');
  })();
  return state.audioPromise;
}

export async function retryServer() {
  state.serverOk = null; emit('server');
  await checkServer();
  if (state.serverOk && state.video && !state.serverId) await startUpload();
}
