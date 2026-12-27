import test from 'node:test';
import assert from 'node:assert/strict';
import { pasteBlocks } from '../paste.js';
import { partOf, parseTime } from '../frames.js';

const B = (id, start, end, x = {}) => ({ id, text: id, start, end, ...x });
let n = 0;
const paste = (blocks, copied, at, D = 30) => { n = 0; return pasteBlocks(blocks, copied, at, D, () => 'n' + ++n); };
const spans = (r) => r.blocks.map((b) => [b.text, +b.start.toFixed(3), +b.end.toFixed(3)]);

test('incolla nel vuoto: stesse durate, distanze e impostazioni, id nuovi', () => {
  const src = [B('a', 1, 3, { templateId: 't4', scale: 70 }), B('b', 4, 5)];
  const r = paste(src, src, 10);
  assert.deepEqual(spans(r), [['a', 1, 3], ['b', 4, 5], ['a', 10, 12], ['b', 13, 14]]);
  assert.deepEqual(r.pasted, ['n1', 'n2']);
  assert.equal(r.blocks[2].templateId, 't4'); assert.equal(r.blocks[2].scale, 70);
  assert.equal(src[0].start, 1);
});
test('incolla sopra: chi c\'era cede il posto, senza sovrapposizioni', () => {
  const r = paste([B('a', 0, 4), B('b', 4, 5), B('c', 5, 9)], [B('x', 20, 23)], 3);
  assert.deepEqual(spans(r), [['a', 0, 3], ['x', 3, 6], ['c', 6, 9]]);
  assert.deepEqual(spans(paste([B('a', 0, 9)], [B('x', 20, 22)], 3)), [['a', 0, 3], ['x', 3, 5]]);
  assert.deepEqual(spans(paste([B('a', 0, 9)], [B('x', 20, 22)], 0.001)), [['x', 0.001, 2.001], ['a', 2.001, 9]]);
});
test('lo spazio tra due blocchi copiati non cancella quello che c\'è sotto', () => {
  const r = paste([B('a', 11.5, 12.5)], [B('x', 0, 1), B('y', 3, 4)], 10);
  assert.deepEqual(spans(r), [['x', 10, 11], ['a', 11.5, 12.5], ['y', 13, 14]]);
});
test('oltre la fine del video si taglia o si salta', () => {
  const r = paste([], [B('x', 0, 2), B('y', 2, 4)], 29);
  assert.deepEqual(spans(r), [['x', 29, 30]]); assert.equal(r.lost, 1);
  assert.equal(paste([B('a', 0, 30)], [B('x', 0, 2)], 29.9).blocks.length, 1);
});
test('parte da esportare: inizio su un fotogramma, mai oltre la fine', () => {
  assert.deepEqual(partOf(null, 45, 25), { start: 0, duration: 45, frames: 1125 });
  assert.deepEqual(partOf({ start: 8, duration: 15 }, 45, 25), { start: 8, duration: 15, frames: 375 });
  const p = partOf({ start: 8.013, duration: 15 }, 45, 24000 / 1001);
  assert.ok(Math.abs(p.start * 24000 / 1001 - 192) < 1e-6 && p.start <= 8.013); assert.equal(p.frames, 360);
  assert.equal(partOf({ start: 40, duration: 15 }, 45, 25).duration, 5);
});
test('tempi scritti a mano', () => {
  assert.deepEqual(['8', '0:08.50', '1:05,5', ' 12,25 ', '', 'x', '1:', '-3'].map(parseTime), [8, 8.5, 65.5, 12.25, null, null, null, null]);
});
