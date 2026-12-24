// Controllo server e upload in background del video e della traccia audio separata.
import * as api from '../api.js';
import { state, emit, notify } from './state.js';
import { savedOffset } from './project.js';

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

let upload = null;          // AbortController dell'upload in corso
let uploadError = '';
/** Carica il video attuale (l'upload di un video precedente si interrompe). Senza video ferma soltanto. */
export function startUpload() {
  upload?.abort();
  const v = state.video, me = upload = new AbortController();
  const current = () => upload === me && state.video === v;
  state.serverId = null; uploadError = '';
  if (!v) { state.uploadState = 'none'; state.uploadPromise = null; emit('server'); return null; }
  state.uploadState = 'uploading';
  emit('server');
  state.uploadPromise = (async () => {
    if (!state.serverOk) await checkServer();
    if (!current()) return;
    if (!state.serverOk) { state.uploadState = 'noserver'; emit('server'); return; }
    try {
      const r = await api.upload(v.file, me.signal);
      if (!current()) return;
      state.serverId = r.id;
      if (r.fps) v.fps = Number(r.fps);
      if (r.width) v.width = r.width;
      if (r.height) v.height = r.height;
      state.uploadState = 'ok';
      emit('server');
      await syncAudio();
    } catch (e) {
      if (!current()) return;   // riguarda un video che non c'è più
      uploadError = e.message;
      if (e instanceof TypeError) { state.uploadState = 'noserver'; checkServer(); }
      else { state.uploadState = 'error'; notify(`Caricamento sul motore AI non riuscito: ${e.message}. Anteprima e modifiche funzionano; Ai Analysis ed export riproveranno a caricarlo.`, 'warn'); }
    }
    emit('server');
  })();
  return state.uploadPromise;
}

// Traccia audio separata: il server deve avere esattamente quella scelta (o nessuna). Una richiesta alla volta: se nel
// frattempo la scelta cambia si riparte da quella nuova, quindi alla fine vale sempre l'ultima.
let onServer = { id: null, audio: null };   // cosa ha il server
let syncing = null, audioError = '';
const audioReady = () => state.serverId === onServer.id ? state.audio === onServer.audio : !state.audio;
export function syncAudio() {
  if (!state.serverId) return null;   // partirà dopo l'upload del video
  return (syncing ??= sync().finally(() => { syncing = null; }));
}
/** Il server ha cercato la canzone nell'audio del video (r = {offset, found}); il secondo scritto dall'utente ha la precedenza. */
function placed(a, r) {
  if (state.audio !== a || !state.video) return;
  const mine = savedOffset();
  a.auto = Number(r.offset) || 0; a.found = !!r.found;
  a.manual = mine !== null; a.offset = mine ?? a.auto;
  const s = Math.abs(a.offset).toFixed(1).replace('.', ',');
  if (a.offset > 0) notify(`Canzone a tempo con il video: parte a ${s} s${a.manual ? ' (scritto da te)' : ', prima resta l\'audio del video'}.`, 'ok');
  else if (a.offset < 0) notify(`Canzone a tempo con il video: il video parte dal secondo ${s} della canzone.`, 'ok');
  else if (!a.found && !a.manual) notify('Non trovo questa canzone nell\'audio del video, quindi parte insieme al video. Se il video ha una sigla, scrivi in "Carica Audio" a che secondo parte la canzone.', 'warn');
}
async function sync() {
  audioError = '';
  while (state.serverId && !audioReady()) {
    const id = state.serverId, a = state.audio;
    state.audioUpload = a ? 'uploading' : 'none'; emit('server');
    try {
      if (a) placed(a, await api.uploadAudio(id, a.file)); else await api.deleteAudio(id);
      onServer = { id, audio: a };
    } catch (e) {
      if (state.serverId !== id || state.audio !== a) continue;
      audioError = e.message;
      state.audioUpload = 'error'; emit('server');
      if (e instanceof TypeError) checkServer();
      else if (!/Video non trovato/i.test(e.message)) notify('Caricamento della traccia audio non riuscito: ' + e.message, 'warn');
      return;
    }
  }
  state.audioUpload = state.audio ? (state.serverId ? 'ok' : 'none') : 'none'; emit('server');
}

/** Video e traccia audio pronti sul server; se un caricamento era fallito riprova. force = il server ha perso il video. */
export async function ensureUploaded(force = false) {
  if (state.uploadPromise) await state.uploadPromise;
  if (force || !state.serverId) await startUpload();
  if (!state.serverId) throw (state.uploadState === 'noserver' ? new TypeError('il motore AI locale non risponde') : new Error('video non caricato sul motore AI: ' + uploadError));
  if (!audioReady()) await syncAudio();
  if (!audioReady() && /Video non trovato/i.test(audioError)) await startUpload();   // il server non ha più il video: si ricarica tutto
  if (!audioReady()) throw new Error('traccia audio non caricata sul motore AI: ' + audioError);
}

export async function retryServer() {
  state.serverOk = null; emit('server');
  await checkServer();
  if (state.serverOk && state.video && !state.serverId) await startUpload();
}
