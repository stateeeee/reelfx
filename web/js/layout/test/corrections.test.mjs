import test from 'node:test';
import assert from 'node:assert/strict';
import { learnCorrections, applyCorrections, hintWords } from '../corrections.js';

test('learn: impara parola sbagliata -> giusta', () => {
  const m = learnCorrections('sto contando i soldi', 'sto contando i Soldy', {});
  assert.deepEqual(m, { soldi: { to: 'Soldy', n: 1 } });
});
test('learn: la stessa correzione ripetuta incrementa il contatore', () => {
  let m = learnCorrections('che fai', 'chi fai', {});
  m = learnCorrections('che dici', 'chi dici', m);
  assert.deepEqual(m, { che: { to: 'chi', n: 2 } });
});
test('learn: frase riscritta (più di 2 parole cambiate) = niente', () => {
  assert.deepEqual(learnCorrections('io vado a casa', 'tu resti in città', {}), {});
});
test('apply: parola corta corretta una volta sola non si applica, due volte sì', () => {
  const ws = [{ word: 'che' }];
  assert.equal(applyCorrections(ws, { che: { to: 'chi', n: 1 } })[0].word, 'che');
  assert.equal(applyCorrections(ws, { che: { to: 'chi', n: 2 } })[0].word, 'chi');
});
test('learn: ignora maiuscole, accenti e punteggiatura', () => {
  assert.deepEqual(learnCorrections('perche non', 'Perché, non!', {}), {});
});
test('learn: numero di parole diverso = niente', () => {
  assert.deepEqual(learnCorrections('a b', 'a b c', { x: 'y' }), { x: 'y' });
});
test('learn: pulisce la punteggiatura ai bordi', () => {
  assert.deepEqual(learnCorrections('ciao mondo', 'ciao "Mondoo"!', {}), { mondo: { to: 'Mondoo', n: 1 } });
});
test('learn: non muta la mappa e riporto alla forma originale rimuove la voce', () => {
  const m0 = { soldi: 'Soldy' };
  const m1 = learnCorrections('i Soldy', 'i soldi', m0);
  assert.deepEqual(m1, {});
  assert.deepEqual(m0, { soldi: 'Soldy' });
});
test('learn: max 300 voci, scarta le più vecchie', () => {
  let m = {};
  for (let i = 0; i < 305; i++) m = learnCorrections('w' + i + 'a', 'w' + i + 'b', m);
  const k = Object.keys(m);
  assert.equal(k.length, 300);
  assert.equal(k[0], 'w5a');
  assert.equal(k[299], 'w304a');
});
test('apply: sostituisce conservando punteggiatura, non muta', () => {
  const ws = [{ word: ' Soldi,', start: 0, end: 1, prob: 0.9 }, { word: 'ok', start: 1, end: 2, prob: 1 }];
  const out = applyCorrections(ws, { soldi: 'Soldy' });
  assert.equal(out[0].word, ' Soldy,');
  assert.equal(out[0].start, 0);
  assert.equal(out[1].word, 'ok');
  assert.equal(ws[0].word, ' Soldi,');
  assert.notEqual(out, ws);
});
test('apply: parole come "constructor" non vengono toccate', () => {
  assert.equal(applyCorrections([{ word: 'constructor' }], {})[0].word, 'constructor');
});
test('hintWords: vocab + valori mappa, senza duplicati, max 150', () => {
  assert.deepEqual(hintWords('Lazza, Tedua\nlazza,, ', { a: 'Soldy', b: 'tedua' }), ['Lazza', 'Tedua', 'Soldy']);
  const big = Array.from({ length: 200 }, (_, i) => 'p' + i).join(',');
  assert.equal(hintWords(big, {}).length, 150);
});
