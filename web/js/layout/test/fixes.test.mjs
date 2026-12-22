import test from 'node:test';
import assert from 'node:assert/strict';
import { parseManualText, segmentTranscript, alignBlocks, finalizeTiming } from '../index.js';
import { mulberry32 } from '../text.js';

const invariants = (r, n, D, info = '') => {
  assert.equal(r.length, n);
  let prev = 0;
  for (const b of r) {
    assert.ok(Number.isFinite(b.start) && Number.isFinite(b.end), info);
    assert.ok(b.start >= prev - 1e-9, `sovrapposizione ${info} ${JSON.stringify(b)} prev=${prev}`);
    assert.ok(D > 0 ? b.end > b.start : b.end === b.start, `durata nulla ${info} ${JSON.stringify(b)}`);
    prev = b.end;
  }
  assert.ok(prev <= D + 1e-9, info);
};

test('finalizeTiming: rap fitto, 28 blocchi da 8 s su 15 s restano a tempo', () => {
  const inp = Array.from({ length: 28 }, (_, i) => ({ text: 't' + i, start: 8 + i * 0.25, end: 8 + i * 0.25 + 0.2 }));
  const r = finalizeTiming(inp, 15);
  invariants(r, 28, 15);
  // 28 blocchi × 0.25 s = 7 s: ci stanno tutti spostando ogni inizio di pochissimo
  r.forEach((b, i) => assert.ok(Math.abs(b.start - inp[i].start) <= 0.05, `${i}: ${b.start} vs ${inp[i].start}`));
  // con dei vuoti tra le frasi i blocchi corti si allungano, senza coprire il successivo
  const gaps = Array.from({ length: 28 }, (_, i) => ({ text: 't' + i, start: i * 0.53, end: i * 0.53 + 0.1 }));
  finalizeTiming(gaps, 15).forEach((b, i) => { assert.ok(Math.abs(b.start - gaps[i].start) < 1e-9); assert.ok(b.end - b.start > 0.5); });
});

test('finalizeTiming: affollato solo in un punto, gli altri blocchi non si muovono', () => {
  const inp = [{ start: 1, end: 3 }, { start: 8, end: 8 }, { start: 8, end: 8 }, { start: 8, end: 8.1 }, { start: 12, end: 13 }];
  const r = finalizeTiming(inp, 20);
  invariants(r, 5, 20);
  assert.equal(r[0].start, 1); assert.equal(r[4].start, 12);
  for (const b of r) assert.ok(b.end - b.start >= 0.25 - 1e-9, JSON.stringify(r));
});

test('finalizeTiming: vuoto e durata 0', () => {
  assert.deepEqual(finalizeTiming([], 10), []);
  assert.deepEqual(finalizeTiming([], 0), []);
  invariants(finalizeTiming([{ start: 1, end: 2 }, { start: 3, end: 4 }], 0), 2, 0);
});

test('finalizeTiming: fuzz sugli invarianti', () => {
  const rng = mulberry32(7);
  for (let it = 0; it < 5000; it++) {
    const n = 1 + Math.floor(rng() * 40), D = 0.2 + rng() * 40;
    const inp = Array.from({ length: n }, () => ({ start: rng() * D * 1.4 - 0.2 * D, end: rng() * D * 1.4 - 0.2 * D }));
    if (it % 2) inp.sort((a, b) => a.start - b.start);
    if (it % 97 === 0) inp[0].start = NaN;
    invariants(finalizeTiming(inp, D), n, D, 'iter ' + it);
  }
});

const w = (word, start, end, extra = {}) => ({ word, start, end, ...extra });

test('alignBlocks: 3 ad-lib senza match tra blocchi contigui sono visibili', () => {
  const said = 'sto contando tutti quanti dentro la mia macchina'.split(' ');
  const words = said.map((s, i) => w(s, 1 + i * 0.4, 1.4 + i * 0.4));
  const texts = ['sto contando tutti quanti', 'skrt', 'brr', 'pah', 'dentro la mia macchina'];
  const r = alignBlocks(texts, words, 10);
  for (const b of r.slice(1, 4)) assert.ok(b.end - b.start >= 0.15 - 1e-9, JSON.stringify(r));
  for (const b of finalizeTiming(r, 10)) assert.ok(b.end - b.start >= 0.25 - 1e-9, JSON.stringify(b));
  assert.equal(r[0].start, 1);
  assert.equal(r[4].start, words[4].start);
  assert.equal(r[4].end, words[7].end);
  for (let i = 1; i < r.length; i++) assert.ok(r[i].start >= r[i - 1].end - 1e-9);
});

test('alignBlocks: ad-lib in testa prende tempo dall\'inizio del successivo', () => {
  const words = 'dentro la mia macchina'.split(' ').map((s, i) => w(s, i * 0.4, 0.4 + i * 0.4));
  const r = alignBlocks(['skrt', 'dentro la mia macchina'], words, 5);
  assert.ok(r[0].end - r[0].start >= 0.25, JSON.stringify(r));
  assert.ok(r[1].start >= r[0].end - 1e-9);
  assert.equal(r[1].end, words[3].end);
});

test('segmentTranscript: aferesi separate, continuazioni unite', () => {
  const mk = (list, join) => list.map((s, i) => w(s, i * 0.3, i * 0.3 + 0.28, join ? { join: join[i] } : {}));
  const text = (ws) => segmentTranscript(ws, { maxWords: 9, maxChars: 99 }).map((b) => b.text).join(' ');
  const a = ['dammi', "'sto", 'beat', "'na"];
  assert.equal(text(mk(a, [false, false, false, false])), "dammi 'sto beat 'na");
  assert.equal(text(mk(a)), "dammi 'sto beat 'na");
  assert.equal(text(mk(['c', "'è"], [false, true])), "c'è");
  assert.equal(text(mk(['c', "'è"])), "c'è");
  assert.equal(text(mk(['c', "’è"], [false, true])), 'c’è');
  // con join la pausa non conta
  assert.equal(text([w('c', 0, 0.1, { join: false }), w("'è", 0.45, 0.6, { join: true })]), "c'è");
});

test('accenti scomposti (NFD) ricomposti', () => {
  const nfd = 'perché città'.normalize('NFD');
  assert.deepEqual(parseManualText(nfd), ['perché città']);
  assert.equal(segmentTranscript([w('perché'.normalize('NFD'), 0, 1)])[0].text, 'perché');
});
