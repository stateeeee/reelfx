// Testi che cambiano tra Mac e Windows.
export const IS_WIN = /Windows/i.test(navigator.userAgent);
/** Come riaccendere il motore AI: lo avvia l'app all'apertura. */
export const REOPEN = IS_WIN ? 'chiudi Reel Syntech e riaprilo dal Desktop' : 'chiudi l\'app e riaprila (oppure avvia "Avvia ReelFX.command")';
export const REINSTALL = IS_WIN ? 'riesegui "Installa ReelFX.bat"' : 'riesegui "Installa ReelFX.command"';
