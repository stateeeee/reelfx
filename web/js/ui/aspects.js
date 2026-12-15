// Formati del canvas (stessi 8 dell'HTML di riferimento). Il motore scala i template di larghezza/1920 come il plugin.
export const ASPECTS = [
  { id: '16:9', name: '16:9', sub: 'Landscape', W: 1920, H: 1080 },
  { id: '9:16', name: '9:16', sub: 'Reel / Shorts', W: 1080, H: 1920 },
  { id: '4:3', name: '4:3', sub: 'Classico', W: 1440, H: 1080 },
  { id: '4:5', name: '4:5', sub: 'Feed Verticale', W: 1080, H: 1350 },
  { id: '5:4', name: '5:4', sub: 'Orizzontale', W: 1350, H: 1080 },
  { id: '3:4', name: '3:4', sub: 'Ritratto', W: 1080, H: 1440 },
  { id: '1:1', name: '1:1', sub: 'Quadrato', W: 1080, H: 1080 },
  { id: 'custom', name: 'Personalizzato', sub: 'Forma del video', custom: true },
];
export const isAspect = (id) => ASPECTS.some((a) => a.id === id);

/** Dimensioni di export [W, H] (pari). "Personalizzato" = dimensioni reali del video caricato
 *  (arrotondate al pari, lato lungo max 4096 come accetta il server). Senza video: 1920×1080 provvisorio. */
export const CUSTOM_MAX = 4096;
export function aspectSize(id, video) {
  const a = ASPECTS.find((x) => x.id === id) || ASPECTS[1];
  if (!a.custom) return [a.W, a.H];
  if (!video || !video.width || !video.height) return [1920, 1080];
  const s = Math.min(1, CUSTOM_MAX / Math.max(video.width, video.height));
  return [Math.max(16, Math.round(video.width * s / 2) * 2), Math.max(16, Math.round(video.height * s / 2) * 2)];
}

/** Icona SVG del rapporto (come nell'HTML di riferimento). */
export function ratioSvg(a) {
  if (a.custom) return '<svg width="30" height="24" viewBox="0 0 30 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-dasharray="3 2.5"><rect x="2" y="2" width="26" height="20" rx="3"/></svg>';
  const max = 28, r = a.W / a.H;
  const rw = r >= 1 ? max : Math.max(10, Math.round(max * r)), rh = r >= 1 ? Math.max(10, Math.round(max / r)) : max;
  const x = Math.round((32 - rw) / 2), y = Math.round((32 - rh) / 2);
  return `<svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="${x}" y="${y}" width="${rw}" height="${rh}" rx="3"/></svg>`;
}
