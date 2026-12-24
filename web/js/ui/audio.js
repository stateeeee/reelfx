// Traccia audio separata (il brano): sostituisce l'audio del video in anteprima, in Auto/allineamento e nell'export.
import { state, emit, notify, UNPLACED } from './state.js';
import { syncAudio } from './upload.js';
import { saveOffset } from './project.js';

const AUDIO_RE = /\.(wav|mp3|m4a|aac|flac|ogg|oga|opus|mp4)$/i;
export const isAudioFile = (f) => (f.type.startsWith('audio/') || AUDIO_RE.test(f.name));
const PEAKS = 1300, MAX_DECODE = 300 * 1024 ** 2;
let wave = null;   // {url, peaks} forma d'onda della traccia: solo i picchi, non l'audio decodificato (decine di MB)
let picked = 0;    // se si scelgono due file di fila vale l'ultimo

function readDuration(url) {
  return new Promise((res, rej) => {
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => res(a.duration);
    a.onerror = () => rej(new Error('Il browser non riesce a leggere questo file audio.'));
    a.src = url;
  });
}
const locked = () => { if (!state.busy && !state.exporting) return false; notify('Attendi la fine dell\'operazione in corso.', 'warn'); return true; };

export async function setAudioFile(file) {
  if (locked()) return;
  if (!isAudioFile(file)) { notify('Il file scelto non è una traccia audio (WAV, MP3, M4A, FLAC, OGG).', 'error'); return; }
  const me = ++picked, url = URL.createObjectURL(file);
  let duration;
  try { duration = await readDuration(url); }
  catch (e) { URL.revokeObjectURL(url); if (me === picked) notify(e.message, 'error'); return; }
  if (me !== picked || locked()) { URL.revokeObjectURL(url); return; }   // nel frattempo è partita un'analisi o un export
  const old = state.audio;
  state.audio = { name: file.name, file, url, duration, ...UNPLACED };   // la mette a tempo il server (upload.js)
  state.audioUpload = 'none';
  if (old) URL.revokeObjectURL(old.url);
  wave = null;
  emit('audio');
  syncAudio();
  const v = state.video;
  if (v && isFinite(duration) && Math.abs(duration - v.duration) > 1) notify(`Traccia audio caricata. Durata diversa dal video (${duration.toFixed(1)} s contro ${v.duration.toFixed(1)} s): cerco il punto del video in cui parte. L'export dura quanto il video.`, 'ok');
  else notify('Traccia audio caricata: verrà usata al posto dell\'audio del video.', 'ok');
}

export function removeAudio() {
  if (!state.audio || state.busy || state.exporting) return;
  picked++;
  URL.revokeObjectURL(state.audio.url);
  state.audio = null; state.audioUpload = 'none'; wave = null;
  emit('audio');
  syncAudio();
  notify('Traccia audio rimossa: verrà usato l\'audio originale del video.', 'ok');
}

/** Secondo del video a cui parte la canzone, scritto a mano; casella vuota = torna quello trovato dal server. */
export function setAudioOffset(value) {
  const a = state.audio, v = state.video;
  if (!a || !v || locked()) return;
  const n = String(value).trim() === '' ? NaN : Number(value);
  a.manual = Number.isFinite(n);
  a.offset = a.manual ? Math.max(0.1 - a.duration, Math.min(v.duration - 0.1, n)) : a.auto;
  saveOffset(a.manual ? a.offset : null);
  emit('offset');
  if (state.blocks.length) notify('Canzone spostata. Premi "Rigenera da capo" per spostare anche i sottotitoli: l\'analisi è già fatta, ci mette un attimo.', 'warn');
}

/** Volume medio di PEAKS tratti della traccia. */
async function readPeaks(file) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC || file.size > MAX_DECODE) return null;
  const ac = new AC();
  try {
    const data = (await ac.decodeAudioData(await file.arrayBuffer())).getChannelData(0);
    const peaks = new Float32Array(PEAKS), step = Math.max(1, Math.floor(data.length / PEAKS)), ss = Math.max(1, Math.floor(step / 28));
    for (let i = 0; i < PEAKS; i++) {
      let sum = 0, count = 0;
      for (let j = 0; j < step; j += ss) { sum += Math.abs(data[i * step + j] || 0); count++; }
      peaks[i] = sum / count;
    }
    return peaks;
  } catch (_) { return null; }   // formato non decodificabile dal browser: niente forma d'onda
  finally { ac.close?.(); }
}

/** Disegna la forma d'onda della traccia (stesso stile dell'HTML di riferimento). */
export async function drawWave(canvas) {
  const a = state.audio; if (!canvas || !a) return;
  if (!wave || wave.url !== a.url) wave = { url: a.url, peaks: readPeaks(a.file) };
  const peaks = await wave.peaks;
  if (!peaks || state.audio !== a) return;
  const rect = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(200, Math.floor(rect.width * dpr)); canvas.height = Math.max(40, Math.floor(rect.height * dpr));
  const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height);
  const bars = Math.min(130, Math.floor(canvas.width / (4 * dpr))), step = PEAKS / bars;
  const barW = (canvas.width / bars) * 0.56, midY = canvas.height / 2;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < bars; i++) {
    const part = peaks.subarray(Math.floor(i * step), Math.max(Math.floor(i * step) + 1, Math.floor((i + 1) * step)));
    const mean = part.reduce((s, x) => s + x, 0) / part.length;
    const h = Math.max(3 * dpr, Math.min(canvas.height * 0.88, mean * canvas.height * 2.5));
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(i * (canvas.width / bars), midY - h / 2, barW, h, 2 * dpr); else ctx.rect(i * (canvas.width / bars), midY - h / 2, barW, h);
    ctx.fill();
  }
}
