// Frequenza e numero di fotogrammi dell'export (funzioni pure).

/** Frequenza di export: quella del video; valori assurdi o mancanti (registrazioni a frequenza variabile) → 30 o 60. */
export const exportFps = (fps) => (!(fps >= 1) ? 30 : fps > 120 ? 60 : fps);

/** Fotogrammi che coprono tutta la durata (con 29,97 o 23,976 fps l'ultimo restava senza sottotitoli). */
export const frameCount = (duration, fps) => Math.max(1, Math.ceil(duration * fps - 0.01));

/** Parte da esportare (range = {start, duration} in secondi, null = tutto): inizio portato su un fotogramma del video. */
export function partOf(range, total, fps) {
  const start = range ? Math.max(0, Math.floor(range.start * fps + 1e-4) / fps) : 0;
  const duration = range ? Math.min(range.duration, total - start) : total;
  return { start, duration, frames: frameCount(duration, fps) };
}

/** "8", "0:08.50" o "1:05,5" → secondi; null se non è un tempo. */
export function parseTime(s) {
  const m = /^(?:(\d+):)?(\d+(?:[.,]\d*)?)$/.exec(String(s).trim());
  return m ? (m[1] ? +m[1] * 60 : 0) + parseFloat(m[2].replace(',', '.')) : null;
}
