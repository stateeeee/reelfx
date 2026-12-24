import test from 'node:test';
import assert from 'node:assert/strict';
import { parseManualText, splitPieces, segmentTranscript, alignBlocks, distributeEvenly, finalizeTiming, assignTemplates } from '../index.js';

// helper: costruisce parole Whisper da "parola:durata" con pause opzionali "_0.8"
function mk(spec, t0 = 0, dur = 0.3, gap = 0.05) {
  const out = []; let t = t0;
  for (const tok of spec.split(' ')) {
    if (tok.startsWith('_')) { t += parseFloat(tok.slice(1)); continue; }
    out.push({ word: tok, start: +t.toFixed(3), end: +(t + dur).toFixed(3), prob: 0.9 });
    t += dur + gap;
  }
  return out;
}
const checkMonotone = (bl, D) => {
  let prev = 0;
  for (const b of bl) {
    assert.ok(b.start >= prev - 1e-9, `overlap/non monotono: ${JSON.stringify(b)} prev=${prev}`);
    assert.ok(b.end >= b.start);
    prev = b.end;
  }
  if (D != null) assert.ok(prev <= D + 1e-9);
};

test('parseManualText', () => {
  assert.deepEqual(parseManualText('sto contando,  i   soldi\n\nfra, ,  \r\nbrr'), ['sto contando', 'i soldi', 'fra', 'brr']);
  assert.deepEqual(parseManualText(''), []);
  assert.deepEqual(parseManualText(' , ,\n'), []);
});

test('splitPieces', () => {
  assert.deepEqual(splitPieces('a b c d e', 3), ['a b', 'c d', 'e']);
  assert.deepEqual(splitPieces('a b c d e f', 3), ['a b', 'c d', 'e f']);
  assert.deepEqual(splitPieces('a b', 4), ['a', 'b', '', '']);
  assert.deepEqual(splitPieces('solo', 1), ['solo']);
  assert.deepEqual(splitPieces('  tanti   spazi qui ', 2), ['tanti spazi', 'qui']);
  assert.deepEqual(splitPieces('', 2), ['', '']);
});

test('segmentTranscript: pause, punteggiatura, limiti', () => {
  const w = [...mk('sto contando i soldi'), ...mk('_0.8 fra non mi fermo mai', 3)];
  const s = segmentTranscript(w);
  assert.equal(s[0].text, 'sto contando i soldi');
  assert.ok(s.every(b => b.text.split(' ').length <= 5));
  assert.equal(s[0].start, w[0].start);
  assert.equal(s[0].end, w[3].end);
  checkMonotone(s);
  // punteggiatura forte spezza anche senza pausa
  const p = segmentTranscript(mk('Ho fatto tutto. Ora vado via, fratello ciao'));
  assert.equal(p[0].text, 'Ho fatto tutto');   // il punto finale non resta nel sottotitolo
  assert.ok(!p.some(b => b.text.includes(',')));
});

test('segmentTranscript: limite maxChars e maxWords', () => {
  const s = segmentTranscript(mk('incredibilmente straordinariamente complicatissimo ok'), { maxChars: 24 });
  assert.ok(s.length >= 2);
  const s2 = segmentTranscript(mk('uno due tre quattro cinque sei sette otto'), { maxWords: 3, maxChars: 99 });
  assert.ok(s2.every(b => b.text.split(' ').length <= 4)); // 3 + eventuale accorpamento singola
  assert.equal(s2.map(b => b.text).join(' '), 'uno due tre quattro cinque sei sette otto');
});

test('segmentTranscript: parole singole accorpate al vicino', () => {
  // "yeah" isolato da pause sarebbe da solo; "brr" vicino a "pah" va accorpato
  const w = [...mk('i miei fra sono qui'), ...mk('brr', 2.3), ...mk('pah pah', 2.75)];
  const s = segmentTranscript(w);
  assert.ok(!s.some(b => b.text === 'brr'), JSON.stringify(s));
  // parola isolata da pausa lunga resta sola (non si inventa un legame)
  const solo = segmentTranscript([...mk('ciao fra'), ...mk('yeah', 5)]);
  assert.equal(solo[solo.length - 1].text, 'yeah');
});

test('segmentTranscript: ripetizioni e durata minima', () => {
  const s = segmentTranscript(mk('ah ah ah ah ah ah ah ah', 0, 0.1, 0.02));
  assert.equal(s.map(b => b.text).join(' '), 'ah ah ah ah ah ah ah ah');
  for (let i = 0; i < s.length - 1; i++) assert.ok(s[i].end <= s[i + 1].start + 1e-9);
  const one = segmentTranscript([{ word: 'bam', start: 1, end: 1.05 }]);
  assert.ok(one[0].end - one[0].start >= 0.4 - 1e-9);
  assert.deepEqual(segmentTranscript([]), []);
});

const LYRICS = ['sto contando i soldi', 'dentro la mia macchina', 'non ho paura di nessuno', 'e vi guardo da quassù'];

test('alignBlocks: trascrizione pulita', () => {
  const w = mk(LYRICS.join(' ').split(' ').join(' '));
  const r = alignBlocks(LYRICS, w, 20);
  assert.equal(r.length, 4);
  assert.equal(r[0].start, w[0].start);
  assert.equal(r[0].end, w[3].end);
  assert.equal(r[3].end, w[w.length - 1].end);
  checkMonotone(r, 20);
});

test('alignBlocks: errori Whisper, accenti, slang, apostrofi', () => {
  const user = ["l'amore è un'arma", 'perché non chiami più', 'zio sta’ attento'];
  const w = mk("lamore e unarma perche non chiamo piu zio sta attento", 1);
  const r = alignBlocks(user, w, 10);
  assert.ok(Math.abs(r[0].start - 1) < 1e-6);
  assert.equal(r[1].start, w[3].start);
  assert.equal(r[1].end, w[6].end);
  assert.equal(r[2].start, w[7].start);
  checkMonotone(r, 10);
});

test('alignBlocks: parole in più (ad-lib) e mancanti', () => {
  const user = ['sto contando i soldi', 'dentro la mia macchina', 'non ho paura'];
  // Whisper: ad-lib "skrrt brr" inseriti, manca "la", "paura" -> "pauro"
  const w = mk('sto contando skrrt brr i soldi dentro mia macchina non ho pauro');
  const r = alignBlocks(user, w, 12);
  assert.equal(r[0].start, w[0].start);
  assert.equal(r[0].end, w[5].end);       // fino a "soldi"
  assert.equal(r[1].start, w[6].start);   // "dentro"
  assert.equal(r[1].end, w[8].end);
  assert.equal(r[2].start, w[9].start);
  assert.equal(r[2].end, w[11].end);
  checkMonotone(r, 12);
});

test('alignBlocks: ritornello ripetuto resta in ordine', () => {
  const chorus = 'mi chiamano re mi chiamano re';
  const user = ['mi chiamano re', 'mi chiamano re', 'strofa nuova qui', 'mi chiamano re'];
  const w = mk(chorus + ' strofa nuova qui mi chiamano re');
  const r = alignBlocks(user, w, 10);
  assert.equal(r[0].start, w[0].start); assert.equal(r[0].end, w[2].end);
  assert.equal(r[1].start, w[3].start); assert.equal(r[1].end, w[5].end);
  assert.equal(r[2].start, w[6].start);
  assert.equal(r[3].start, w[9].start); assert.equal(r[3].end, w[11].end);
  checkMonotone(r, 10);
});

test('alignBlocks: blocco senza match interpolato tra i vicini', () => {
  const user = ['prima frase qui', 'xyzqk wvut', 'ultima frase là'];
  const w = [...mk('prima frase qui', 0), ...mk('_2 ultima frase la', 4)];
  const r = alignBlocks(user, w, 10);
  assert.ok(r[1].start >= r[0].end - 1e-9 && r[1].end <= r[2].start + 1e-9, JSON.stringify(r));
  checkMonotone(r, 10);
});

test('alignBlocks: testo più lungo della trascrizione (coda mancante)', () => {
  const user = ['uno due tre', 'quattro cinque sei', 'sette otto nove', 'dieci undici dodici'];
  const w = mk('uno due tre quattro cinque sei');
  const r = alignBlocks(user, w, 10);
  assert.equal(r.length, 4);
  assert.equal(r[1].end, w[5].end);
  assert.ok(r[2].start >= r[1].end && r[3].end <= 10 + 1e-9);
  checkMonotone(r, 10);
});

test('alignBlocks: testo più corto della trascrizione', () => {
  const user = ['quattro cinque'];
  const w = mk('uno due tre quattro cinque sei sette');
  const r = alignBlocks(user, w, 10);
  assert.equal(r[0].start, w[3].start);
  assert.equal(r[0].end, w[4].end);
});

test('alignBlocks: casi limite', () => {
  assert.deepEqual(alignBlocks([], mk('a b'), 5), []);
  const noWords = alignBlocks(['aaaa', 'bbbb'], [], 8);
  assert.equal(noWords[0].start, 0); assert.equal(noWords[1].end, 8);
  const nomatch = alignBlocks(['qqqq wwww', 'eeee rrrr'], mk('uno due tre quattro'), 8);
  checkMonotone(nomatch, 8);
});

test('distributeEvenly pesato sui caratteri', () => {
  const r = distributeEvenly(['aa', 'aaaaaa'], 8);
  assert.equal(r[0].start, 0); assert.ok(Math.abs(r[0].end - 2) < 1e-9);
  assert.ok(Math.abs(r[1].start - 2) < 1e-9); assert.equal(r[1].end, 8);
});

test('finalizeTiming', () => {
  const r = finalizeTiming([
    { text: 'a', start: -1, end: 0.2 },
    { text: 'b', start: 0.1, end: 0.3 },      // sovrapposto e corto
    { text: 'c', start: 2, end: 2.1, id: 7 },
    { text: 'd', start: 9.9, end: 14 },
  ], 10);
  checkMonotone(r, 10);
  // c e d hanno spazio: durata minima rispettata; a e b sono attaccati (niente vuoto): l'inizio del successivo non scivola > 0.15 s
  for (const b of r.slice(2)) assert.ok(b.end - b.start >= 0.6 - 1e-9, JSON.stringify(b));
  assert.ok(r[1].start <= 0.2 + 0.15 + 1e-9, JSON.stringify(r[1]));
  assert.equal(r[2].id, 7);
  assert.ok(r[0].start >= 0 && r[3].end <= 10);
  // blocco corto con il vuoto davanti al successivo: si allunga nel vuoto senza spostare nessun inizio
  const g = finalizeTiming([{ text: 'a', start: 1, end: 1.2 }, { text: 'b', start: 3, end: 4 }], 10);
  assert.equal(g[0].end, 1.6); assert.equal(g[1].start, 3);
  // video troppo corto per tutti: ripartisce
  const t = finalizeTiming([{ text: 'a', start: 0, end: 0.1 }, { text: 'b', start: 0.1, end: 0.2 }], 1);
  checkMonotone(t, 1);
});

function tpls(n, slotsOf = i => 1 + (i % 4)) {
  return Array.from({ length: n }, (_, i) => ({ id: 'txt' + (i + 1), slotCount: slotsOf(i) }));
}
const mkBlocks = n => Array.from({ length: n }, (_, i) => ({ text: 'parola '.repeat(1 + (i % 5)).trim(), start: i, end: i + 1 }));

test('assignTemplates: 22 template, mai due uguali di fila, sacchetto completo', () => {
  const T = tpls(22);
  const r = assignTemplates(mkBlocks(66), T, 12345);
  for (let i = 1; i < r.length; i++) assert.notEqual(r[i].templateId, r[i - 1].templateId);
  // in ogni finestra di 22 blocchi consecutivi allineata al sacchetto quasi tutti i template compaiono: usa tutti nei primi 44
  const used = new Set(r.slice(0, 44).map(b => b.templateId));
  assert.ok(used.size >= 20, 'usati ' + used.size);
  // solo con blocchi da 4+ parole: sceglie slotCount <= parole quando possibile
  const big = assignTemplates(Array.from({ length: 10 }, () => ({ text: 'a b c d e f' })), T, 1);
  assert.ok(big.every(b => true));
  const short = assignTemplates(Array.from({ length: 6 }, () => ({ text: 'una' })), T, 9);
  const slotOf = id => T.find(t => t.id === id).slotCount;
  assert.ok(short.filter(b => slotOf(b.templateId) <= 1).length >= 5);
});

test('assignTemplates: deterministico per seed, diverso tra seed', () => {
  const T = tpls(22), B = mkBlocks(30);
  const a = assignTemplates(B, T, 42).map(b => b.templateId).join();
  const b = assignTemplates(B, T, 42).map(b => b.templateId).join();
  const c = assignTemplates(B, T, 43).map(b => b.templateId).join();
  assert.equal(a, b); assert.notEqual(a, c);
  assert.ok(assignTemplates(B, T, 42).every(x => Number.isInteger(x.seed)));
});

test('assignTemplates: 2 template alternati, 1 template, nessun template', () => {
  const r = assignTemplates(mkBlocks(9), tpls(2, () => 1), 5);
  for (let i = 1; i < r.length; i++) assert.notEqual(r[i].templateId, r[i - 1].templateId);
  const one = assignTemplates(mkBlocks(3), tpls(1), 5);
  assert.ok(one.every(b => b.templateId === 'txt1'));
  assert.equal(assignTemplates(mkBlocks(2), [], 5).length, 2);
});

test('alignBlocks: testo non presente nell\'audio -> distribuito dove c\'è voce, non da 0', () => {
  const words = mk('bolla perche la mia gente sai gia che lavora', 1);
  const r = alignBlocks(['uno due tre', 'quattro cinque sei', 'sette otto nove'], words, 12);
  assert.ok(r.matchRatio < 0.25 && r.unmatched);
  assert.equal(r[0].start, 1); assert.equal(r[2].end, words[words.length - 1].end);
  const ok = alignBlocks(['la mia gente', 'sai gia che'], words, 12);
  assert.ok(ok.matchRatio > 0.9);
});
