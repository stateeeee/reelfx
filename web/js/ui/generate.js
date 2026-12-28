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

async function transcribeOnce(reload = false) {
  setBusy({ label: 'Carico il video sul motore AI…', progress: null });
  await ensureUploaded(reload);
  const { job } = await api.transcribe(state.serverId, state.language, { ...vocab.transcribeExtras(), offset: state.audio?.offset ?? 0 });
  const cancel = () => api.cancelJob(job).catch(() => {});
  return api.pollJob(job, (j) => setBusy({ label: stageLabel(j), progress: typeof j.progress === 'number' ? j.progress : null, cancel }));
}

/** Trascrizione con ripresa automatica: se il server è stato riavviato (video o job persi) ricarica e riprova una volta. */
async function runTranscribe() {
  try { return await transcribeOnce(); }
  catch (e) {
    if (e.code === 'cancelled') throw Object.assign(new UserError('Analisi annullata: i sottotitoli sono rimasti com\'erano.'), { code: 'cancelled' });
    const lostVideo = /Video non trovato/i.test(e.message), lostJob = e.code === 'job-lost', down = e instanceof TypeError;
    if (!lostVideo && !lostJob && !down) throw e;
    if (!(await checkServer())) throw new UserError(`Il motore AI locale si è chiuso: ${REOPEN}, poi premi di nuovo Start.`);
    return transcribeOnce(true);   // se è ripartito non ha più il video
  }
}
/** Una generazione alla volta, e mai durante l'export. */
function begin(label) {
  if (state.busy || state.exporting) throw new UserError('Attendi la fine dell\'operazione in corso.');
  setBusy({ label, progress: null });
}
/** Parole dentro la durata del video (una canzone intera caricata come traccia separata dura di più). */
const within = (words, D) => words.filter((w) => w.start < D).map((w) => ({ ...w, end: Math.min(w.end, D) }));
/** Dove mettere il testo quando non si sa dove si canta: per la durata della canzone, mai sulla sigla del video. */
const songSpan = (D) => { const a = state.audio; return [a ? { start: a.offset, end: a.offset + a.duration } : { start: 0, end: D }]; };
const SPREAD = 'Sono distribuiti in modo uniforme.';

function finish(blocks, noCheckpoint = false) {
  const { layout, engine } = deps;
  const D = state.video.duration;
  let bl = layout.finalizeTiming(blocks, D);
  bl = layout.assignTemplates(bl, engine.getTemplates().filter((t) => !t.plain), newSeed());   // Helvetica si sceglie a mano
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
  let blocks = null, note = '', info = '', failed = false;
  begin('Preparo i blocchi…');
  try {
    if (await ensureServer()) {
      try {
        // il testo non va a Whisper: con la canzone intera nel prompt "sente" le prime righe già sul beat.
        // La trascrizione è la stessa di Ai Analysis (e ne riusa la cache); il testo serve solo all'allineamento.
        const res = await runTranscribe();
        const words = within(cleanWords(res && res.words), D);
        const voice = Array.isArray(res && res.voice) ? res.voice.filter(([s]) => s < D) : [];
        if (words.length) {
          blocks = layout.alignBlocks(texts, words, D, voice);
          const pct = Math.round((blocks.matchRatio ?? 1) * 100);
          if (blocks.unmatched) note = 'Il testo non assomiglia a quello riconosciuto nell\'audio: sottotitoli distribuiti dove c\'è voce. Controlla che sia il testo di questa parte della canzone.';
          else if (pct < 60) note = `Allineato all'audio, ma solo ${pct}% delle parole è stato ritrovato: controlla i tempi nella timeline.`;
          if (blocks.dropped) info = ` Usate le ${blocks.length} frasi cantate in questo video, le altre ${blocks.dropped} del testo sono state saltate.`;
        } else if (voice.length) {
          blocks = layout.distributeOnVoice(texts, voice.map(([start, end]) => ({ start, end })), D);
          note = `${res.failed ? `Le parole non si sono potute riconoscere (${res.failed})` : 'Parole non riconosciute nell\'audio'}: sottotitoli distribuiti dove c'è voce, controlla i tempi nella timeline.`;
        } else { failed = true; note = `I sottotitoli NON sono a tempo: nell'audio non si riconosce nessuna parola. ${SPREAD}`; }
      } catch (e) {
        if (e.code === 'cancelled') throw e;
        failed = true;
        note = `I sottotitoli NON sono a tempo: l'analisi dell'audio non è riuscita (${e.message}). ${SPREAD} Premi di nuovo Start per riprovare.`;
      }
    } else { failed = true; note = `I sottotitoli NON sono a tempo: il motore AI locale non risponde. ${SPREAD} Per riprovare ${REOPEN}, poi premi di nuovo Start.`; }
    if (!blocks) blocks = layout.distributeOnVoice(texts, songSpan(D), D);
    finish(blocks);
  } finally { setBusy(null); }
  notify((note || `${state.blocks.length} sottotitoli generati e sincronizzati con l'audio.`) + info, failed ? 'error' : note ? 'warn' : 'ok');
}

export async function runAuto() {
  const { layout } = deps;
  if (!state.video) throw new UserError('Carica prima un video.');
  begin('Preparo l\'analisi…');
  let res;
  try {
    if (!(await ensureServer())) throw new UserError(`Il motore AI locale non risponde: ${REOPEN}, poi premi di nuovo Start.`);
    res = await runTranscribe();
    const words = applyCorrections(within(cleanWords(res.words), state.video.duration), vocab.get().corrections).map((w) => ({ ...w, word: String(w.word).replace(/[,;]+/g, '').trim() })).filter((w) => w.word);
    if (!words.length) {
      if (res.failed) throw new Error(res.failed);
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
