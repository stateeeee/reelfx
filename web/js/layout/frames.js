// Frequenza e numero di fotogrammi dell'export (funzioni pure).

/** Frequenza di export: quella del video; valori assurdi o mancanti (registrazioni a frequenza variabile) → 30 o 60. */
export const exportFps = (fps) => (!(fps >= 1) ? 30 : fps > 120 ? 60 : fps);

/** Fotogrammi che coprono tutta la durata (con 29,97 o 23,976 fps l'ultimo restava senza sottotitoli). */
export const frameCount = (duration, fps) => Math.max(1, Math.ceil(duration * fps - 0.01));
