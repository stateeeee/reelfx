// Traccia audio separata (il brano): sostituisce l'audio del video in anteprima, in Auto/allineamento e nell'export.
import { state, emit, notify } from './state.js';
import { syncAudio } from './upload.js';

const AUDIO_RE = /\.(wav|mp3|m4a|aac|flac|ogg|oga|opus|mp4)$/i;
export const isAudioFile = (f) => (f.type.startsWith('audio/') || AUDIO_RE.test(f.name));
let decoded = null;   // {url, buffer} per la forma d'onda

function readDuration(url) {
  return new Promise((res, rej) => {
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => res(a.duration);
    a.onerror = () => rej(new Error('Il browser non riesce a leggere questo file audio.'));
    a.src = url;
  });
}

export async function setAudioFile(file) {
  if (state.busy || state.exporting) { notify('Attendi la fine dell\'operazione in corso.', 'warn'); return; }
  if (!isAudioFile(file)) { notify('Il file scelto non è una traccia audio (WAV, MP3, M4A, FLAC, OGG).', 'error'); return; }
  const url = URL.createObjectURL(file);
  let duration;
  try { duration = await readDuration(url); } catch (e) { URL.revokeObjectURL(url); notify(e.message, 'error'); return; }
  const old = state.audio;
  state.audio = { name: file.name, file, url, duration };
  state.audioUpload = 'none';
  if (old) URL.revokeObjectURL(old.url);
  decoded = null;
  emit('audio');
  syncAudio();
  const v = state.video;
  if (v && isFinite(duration) && Math.abs(duration - v.duration) > 1) notify(`Traccia audio caricata. Durata diversa dal video (${duration.toFixed(1)} s contro ${v.duration.toFixed(1)} s): parte insieme al video e l'export dura quanto il video.`, 'warn');
  else notify('Traccia audio caricata: verrà usata al posto dell\'audio del video.', 'ok');
}

export function removeAudio() {
  if (!state.audio || state.busy || state.exporting) return;
  URL.revokeObjectURL(state.audio.url);
  state.audio = null; state.audioUpload = 'none'; decoded = null;
  emit('audio');
  syncAudio();
  notify('Traccia audio rimossa: verrà usato l\'audio originale del video.', 'ok');
}

/** Disegna la forma d'onda della traccia (stesso stile dell'HTML di riferimento). */
export async function drawWave(canvas) {
  const a = state.audio; if (!canvas || !a) return;
  try {
    if (!decoded || decoded.url !== a.url) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const ac = new AC();
      const buffer = await ac.decodeAudioData(await a.file.arrayBuffer());
      ac.close?.();
      if (state.audio !== a) return;
      decoded = { url: a.url, buffer };
    }
  } catch (_) { return; }   // formato non decodificabile dal browser: niente forma d'onda
  const rect = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(200, Math.floor(rect.width * dpr)); canvas.height = Math.max(40, Math.floor(rect.height * dpr));
  const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height);
  const data = decoded.buffer.getChannelData(0);
  const bars = Math.min(130, Math.floor(canvas.width / (4 * dpr))), step = Math.max(1, Math.floor(data.length / bars));
  const barW = (canvas.width / bars) * 0.56, midY = canvas.height / 2;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < bars; i++) {
    let sum = 0, count = 0; const start = i * step, ss = Math.max(1, Math.floor(step / 28));
    for (let j = 0; j < step; j += ss) { sum += Math.abs(data[start + j] || 0); count++; }
    const h = Math.max(3 * dpr, Math.min(canvas.height * 0.88, (sum / Math.max(1, count)) * canvas.height * 2.5));
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(i * (canvas.width / bars), midY - h / 2, barW, h, 2 * dpr); else ctx.rect(i * (canvas.width / bars), midY - h / 2, barW, h);
    ctx.fill();
  }
}
