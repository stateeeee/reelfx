// Controllo server e upload in background del video.
import * as api from '../api.js';
import { state, emit, notify } from './state.js';

let watchTimer = null;
/** Verifica il server. Se non risponde lo ricontrolla da solo ogni 3 s (es. pagina aperta prima che il server
 *  fosse pronto, o server riavviato): appena torna, il video già scelto viene caricato senza fare nulla. */
export async function checkServer() {
  try { state.health = await api.health(5000); state.serverOk = true; }
  catch (_) { state.serverOk = false; state.health = null; }
  emit('server');
  if (!state.serverOk && !watchTimer) {
    watchTimer = setInterval(async () => {
      if (state.serverOk) { clearInterval(watchTimer); watchTimer = null; return; }
      try { state.health = await api.health(4000); } catch (_) { return; }
      clearInterval(watchTimer); watchTimer = null;
      state.serverOk = true; emit('server');
      if (state.video && !state.serverId && state.uploadState !== 'uploading') startUpload();
    }, 3000);
  }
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
