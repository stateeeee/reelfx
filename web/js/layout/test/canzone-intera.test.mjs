// L'artista manda il testo di tutta la canzone, il video ne contiene 15/30 s (con o senza intro strumentale).
import test from 'node:test';
import assert from 'node:assert/strict';
import { alignBlocks, distributeOnVoice, finalizeTiming } from '../index.js';

const STROFA1 = ['cresciuto in mezzo al niente', 'mia madre piange ancora', 'conto le notti in bianco', 'frate non torno indietro',
  'scarpe nuove sul cemento', 'la zona parla piano', 'ho perso troppi amici', 'nessuno ci credeva'];
const RIT = ['brilla questa collana', 'balla sopra il disastro', 'dimmi se resti qui', 'prima che venga giorno'];
const STROFA2 = ['volo sopra la città', 'il telefono che squilla', 'non rispondo a quel numero', 'chiudo gli occhi e vedo il mare',
  'sangue freddo nelle vene', 'due contratti sulla scrivania', 'ora tutti vogliono parlare', 'io rimango quello di prima'];
const CANZONE = [...STROFA1, ...RIT, ...STROFA2, ...RIT];

/** Parole udite delle righe date, dalla posizione t0; ritorna anche l'inizio vero di ogni riga. */
function canta(righe, t0) {
  const words = [], starts = []; let t = t0;
  for (const r of righe) { starts.push(t); for (const word of r.split(' ')) { words.push({ word, start: t, end: t + 0.3, prob: 0.9 }); t += 0.34; } t += 0.3; }
  return { words, starts };
}
const verifica = (r, righe, starts) => {
  assert.deepEqual(r.map((b) => b.text), righe);
  r.forEach((b, i) => assert.ok(Math.abs(b.start - starts[i]) < 0.05, `${b.text}: ${b.start} invece di ${starts[i]}`));
};

test('canzone intera, clip sulla seconda strofa dopo 8 s di beat: solo le righe cantate, a tempo', () => {
  const { words, starts } = canta(STROFA2, 8);
  const r = alignBlocks(CANZONE, words, 30);
  verifica(finalizeTiming(r, 30), STROFA2, starts);
  assert.equal(r.dropped, CANZONE.length - STROFA2.length);
  assert.equal(r.unmatched, false);
  assert.ok(r.matchRatio > 0.95);
});

test('canzone intera, clip dalla seconda riga: la prima, che non si canta, non finisce sul beat', () => {
  const { words, starts } = canta(CANZONE.slice(1, 9), 8);
  verifica(alignBlocks(CANZONE, words, 30), CANZONE.slice(1, 9), starts);
});

test('canzone intera, clip a cavallo tra ritornello e strofa', () => {
  const righe = [...RIT.slice(2), ...STROFA2.slice(0, 5)], { words, starts } = canta(righe, 1);
  verifica(alignBlocks(CANZONE, words, 15), righe, starts);
});

test('parole comuni dette sull\'intro non fanno partire prima il testo', () => {
  const { words, starts } = canta(STROFA2, 9);
  const intro = [{ word: 'la', start: 0.4, end: 0.6 }, { word: 'non', start: 1, end: 1.2 }, { word: 'volo', start: 2, end: 2.3 }];
  verifica(alignBlocks(CANZONE, [...intro, ...words], 30), STROFA2, starts);
});

test('riga non capita da Whisper ma cantata: resta se lì c\'è voce, altrimenti si salta', () => {
  const { words, starts } = canta(STROFA2, 6);
  const senza = words.filter((w) => w.start >= starts[1]);
  assert.equal(alignBlocks(CANZONE, senza, 30, [[6, 25]])[0].text, STROFA2[0]);
  assert.equal(alignBlocks(CANZONE, senza, 30, [])[0].text, STROFA2[1]);
});

test('testo di un\'altra canzone: segnalato e mai sul beat iniziale', () => {
  const { words } = canta(STROFA2, 8);
  const r = alignBlocks([...STROFA1, ...RIT, ...STROFA1], words, 30);
  assert.equal(r.unmatched, true);
  assert.ok(r[0].start >= 8);
});

test('distributeOnVoice: solo sui tratti di voce', () => {
  const r = distributeOnVoice(['aaaa', 'bbbb', 'cccc', 'dddd'], [{ start: 5, end: 7 }, { start: 10, end: 12 }], 20);
  assert.deepEqual(r.map((b) => [b.start, b.end]), [[5, 6], [6, 7], [10, 11], [11, 12]]);
  assert.deepEqual(distributeOnVoice(['a', 'b'], [], 8).map((b) => b.start), [0, 4]);   // nessun tratto: uniforme
});
