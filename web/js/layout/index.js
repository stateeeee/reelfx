// API layout (SPEC §12): funzioni pure, nessun DOM.
export { parseManualText, splitPieces, distributeEvenly, distributeOnVoice, finalizeTiming, assignTemplates } from './basic.js';
export { segmentTranscript } from './segment.js';
export { alignBlocks } from './align.js';
export { normalizeToken } from './text.js';
