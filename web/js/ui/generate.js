// Pipeline Start (testo manuale) e Auto (trascrizione). Usa SOLO le API pubbliche di SPEC §5/§12/§9.
import { deps } from './deps.js';
import { state, setBusy, notify } from './state.js';
import * as api from '../api.js';
import { newId, newSeed, setBlocks, syncText, checkpoint } from './actions.js';
import * as vocab from './vocab.js';
import { applyCorrections } from '../layout/corrections.js';
import { checkServer, ensureUploaded } from './upload.js';
import { REOPEN } from './platform.js';

export class UserError extends Error {}

function stageLabel(j) {
  const s = String(j.stage || '').toLowerCase();
  if (/upload|load|carica|extract|ffmpeg|audio|decod/.test(s)) return 'Carico il video…';
  if (/demucs|separ|vocal|voce|stem/.test(s)) return 'Separo la voce…';
  if (/whisper|transcr|trascr|asr/.test(s)) return 'Trascrivo…';
  if (j.status === 'queued') return 'In coda…';
  return j.stage ? String(j.stage) : 'Elaboro…';
}

/** Toglie dai risultati di Whisper le "parole" senza lettere ("...") e le allucinazioni (probabilità ~0, durata enorme). */
export function cleanWords(words) {
  return (words || []).filter((w) => {
    const t = String(w.word ?? '');
    if (!/[\p{L}\p{N}]/u.test(t)) return false;
    const p = typeof w.prob === 'number' ? w.prob : 1, d = (w.end ?? 0) - (w.start ?? 0);
    if (p < 0.03 || (d > 2.5 && p < 0.3)) return false;
    return true;
  });
}

/** Server acceso? Se all'apertura della pagina non rispondeva, riprova adesso invece di arrendersi. */
async function ensureServer() {
  if (state.serverOk) return true;
  setBusy({ label: 'Cerco il motore AI locale…', progress: null });
  return checkServer();
}

async function transcribeOnce(lyrics, reload = false) {
  setBusy({ label: 'Carico il video sul motore AI…', progress: null });
  await ensureUploaded(reload);
  const { job } = await api.transcribe(state.serverId, state.language, vocab.transcribeExtras(lyrics));
  const cancel = () => api.cancelJob(job).catch(() => {});
  return api.pollJob(job, (j) => setBusy({ label: stageLabel(j), progress: typeof j.progress === 'number' ? j.progress : null, cancel }));
}

/** Trascrizione con ripresa automatica: se il server è stato riavviato (video o job persi) ricarica e riprova una volta. */
async function runTranscribe(lyrics = '') {
  try { return await transcribeOnce(lyrics); }
  catch (e) {
    if (e.code === 'cancelled') throw Object.assign(new UserError('Analisi annullata: i sottotitoli sono rimasti com\'erano.'), { code: 'cancelled' });
    const lostVideo = /Video non trovato/i.test(e.message), lostJob = e.code === 'job-lost', down = e instanceof TypeError;
    if (!lostVideo && !lostJob && !down) throw e;
    if (!(await checkServer())) throw new UserError(`Il motore AI locale si è chiuso: ${REOPEN}, poi premi di nuovo Start.`);
    return transcribeOnce(lyrics, true);   // se è ripartito non ha più il video
  }
}
/** Una generazione alla volta, e mai durante l'export. */
function begin(label) {
  if (state.busy || state.exporting) throw new UserError('Attendi la fine dell\'operazione in corso.');
  setBusy({ label, progress: null });
}
/** Parole dentro la durata del video (una canzone intera caricata come traccia separata dura di più). */
const within = (words, D) => words.filter((w) => w.start < D).map((w) => ({ ...w, end: Math.min(w.end, D) }));

function finish(blocks, noCheckpoint = false) {
  const { layout, engine } = deps;
  const D = state.video.duration;
  let bl = layout.finalizeTiming(blocks, D);
  bl = layout.assignTemplates(bl, engine.getTemplates(), newSeed());
  setBlocks(bl.map((b) => ({
    id: newId(), text: b.text, start: b.start, end: b.end, templateId: b.templateId,
    position: null, align: null, scale: null, offX: null, offY: null, seed: newSeed(),
  })), { snapshot: !noCheckpoint });
}

export async function runStart() {
  const { layout } = deps;
  if (!state.video) throw new UserError('Carica prima un video (clicca sul canvas o su "Carica video").');
  const texts = layout.parseManualText(state.text);
  if (!texts.length) throw new UserError('Scrivi il testo nella casella: le virgole separano i blocchi.');
  const D = state.video.duration;
  let blocks = null, note = '';
  begin('Preparo i blocchi…');
  try {
    if (await ensureServer()) {
      try {
        const res = await runTranscribe(state.text);
        const words = within(cleanWords(res && res.words), D);
        if (words.length) {
          blocks = layout.alignBlocks(texts, words, D);
          if (blocks.matchRatio !== undefined && blocks.matchRatio < 0.25) note = 'Il testo non assomiglia a quello riconosciuto nell\'audio: distribuzione uniforme.';
          else if (blocks.matchRatio !== undefined && blocks.matchRatio < 0.6) note = `Allineato all'audio, ma solo ${Math.round(blocks.matchRatio * 100)}% delle parole è stato ritrovato: controlla i tempi nella timeline.`;
        } else note = 'Nessuna parola riconosciuta nell\'audio: distribuzione uniforme.';
      } catch (e) {
        if (e.code === 'cancelled') throw e;
        note = `Allineamento all'audio non riuscito (${e.message}): distribuzione uniforme.`;
      }
    } else note = 'Server non disponibile: i blocchi sono distribuiti uniformemente sulla durata.';
    if (!blocks) blocks = layout.distributeEvenly(texts, D);
    finish(blocks);
  } finally { setBusy(null); }
  notify(note || `${state.blocks.length} sottotitoli generati e sincronizzati con l'audio.`, note ? 'warn' : 'ok');
}

export async function runAuto() {
  const { layout } = deps;
  if (!state.video) throw new UserError('Carica prima un video.');
  begin('Preparo l\'analisi…');
  let res;
  try {
    if (!(await ensureServer())) throw new UserError(`Il motore AI locale non risponde: ${REOPEN}, poi premi di nuovo Start.`);
    res = await runTranscribe('');
    const words = applyCorrections(within(cleanWords(res.words), state.video.duration), vocab.get().corrections).map((w) => ({ ...w, word: String(w.word).replace(/[,;]+/g, '').trim() })).filter((w) => w.word);
    if (!words.length) {
      throw new UserError('Nessuna parola riconosciuta nell\'audio (es. ritornello molto effettato o solo beat). Passa a "Manual", scrivi il testo e premi Start: le frasi verranno allineate all\'audio.');
    }
    setBusy({ label: 'Creo i blocchi…', progress: 1 });
    const segs = layout.segmentTranscript(words, { maxWords: 4, maxChars: 24, pauseGap: 0.35 });
    checkpoint();   // annulla: torna a testo E blocchi di prima
    state.text = segs.map((s) => s.text).join(', ');
    finish(segs, true);
    syncText();
  } finally { setBusy(null); }
  notify(`Trascrizione completata: ${state.blocks.length} blocchi.` + (res && res.warning ? ` (${res.warning})` : ''), res && res.warning ? 'warn' : 'ok');
}
