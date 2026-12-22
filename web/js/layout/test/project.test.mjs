// Numero di frame dell'export e salvataggio automatico dei progetti (localStorage finto).
import test from 'node:test';
import assert from 'node:assert/strict';
import { exportFps, frameCount } from '../frames.js';

test('i frame dell\'export coprono tutta la durata, a ogni frequenza', () => {
  for (const fps of [23.976024, 24, 25, 29.97003, 30, 50, 59.94006, 60]) for (const d of [0.5, 15, 29.97, 30, 30.033]) {
    const n = frameCount(d, fps);
    assert.ok(n / fps >= d - 0.01 / fps - 1e-9 && (n - 1) / fps < d, `${fps} fps, ${d} s: ${n} frame`);
  }
  assert.equal(frameCount(15, 30), 450);
  assert.equal(frameCount(0.001, 30), 1);
});

test('frequenza di export: assurda o mancante diventa normale', () => {
  assert.equal(exportFps(29.97003), 29.97003);
  for (const x of [null, undefined, NaN, 0, 0.5]) assert.equal(exportFps(x), 30);
  assert.equal(exportFps(1000), 60);   // registrazioni a frequenza variabile
});

// localStorage con un limite di caratteri, come quello del browser
let limit = Infinity;
const store = {};
Object.defineProperties(store, {
  getItem: { value: (k) => (Object.hasOwn(store, k) ? store[k] : null) },
  removeItem: { value: (k) => { delete store[k]; } },
  setItem: { value: (k, v) => {
    const used = Object.keys(store).reduce((s, x) => s + (x === k ? 0 : x.length + store[x].length), 0);
    if (used + k.length + v.length > limit) throw new Error('QuotaExceededError');
    store[k] = v;
  } },
});
globalThis.localStorage = store;
const { state } = await import('../../ui/state.js');
const { saveNow, loadProject } = await import('../../ui/project.js');
const file = (name, size) => ({ name, size });
function save(f, duration, text) {
  state.video = { name: f.name, file: f, duration };
  state.blocks = [{ id: 'b', text, start: 0, end: 1 }];
  saveNow();
}
const wipe = () => { limit = Infinity; for (const k of Object.keys(store)) delete store[k]; };

test('due video con lo stesso nome hanno progetti separati', () => {
  wipe();
  save(file('IMG_0001.MOV', 100), 15, 'primo'); save(file('IMG_0001.MOV', 200), 30, 'secondo');
  assert.equal(loadProject(file('IMG_0001.MOV', 100), 15).blocks[0].text, 'primo');
  assert.equal(loadProject(file('IMG_0001.MOV', 200), 30).blocks[0].text, 'secondo');
  assert.equal(loadProject(file('IMG_0001.MOV', 300), 60), null);
  assert.equal(loadProject(file('altro.MOV', 100), 15), null);
});

test('un video riesportato riparte da una copia; i salvataggi della versione precedente si ritrovano', () => {
  wipe();
  save(file('clip.mp4', 100), 15, 'originale');
  const p = loadProject(file('clip.mp4', 111), 15.02);
  assert.equal(p.blocks[0].text, 'originale'); assert.equal(p.copied, true);
  wipe();
  store['reelfx:project:clip.mp4'] = JSON.stringify({ duration: 15, blocks: [{ text: 'vecchio' }] });
  assert.equal(loadProject(file('clip.mp4', 5), 15).blocks[0].text, 'vecchio');
  assert.equal(loadProject(file('clip.mp4', 5), 15).copied, false);
  assert.equal(loadProject(file('clip.mp4', 5), 25), null, 'altro video con lo stesso nome');
  store['reelfx:project:rotto.mp4|1'] = '{"blocks":';
  assert.equal(loadProject(file('rotto.mp4', 1), 15), null);
});

test('memoria piena: si elimina il progetto più vecchio, mai quello attuale né le altre impostazioni', () => {
  wipe();
  store['reelfx:vocab'] = 'nomi e correzioni';
  const now = Date.now;
  try {
    for (let i = 0; i < 4; i++) { Date.now = () => 1000 + i; save(file(`v${i}.mp4`, i), 10, 'x'.repeat(1000)); }
    limit = Object.keys(store).reduce((s, k) => s + k.length + store[k].length, 0) + 50;
    Date.now = () => 2000; save(file('nuovo.mp4', 9), 10, 'y'.repeat(1000));
  } finally { Date.now = now; }
  assert.deepEqual(Object.keys(store).sort(), ['reelfx:project:nuovo.mp4|9', 'reelfx:project:v1.mp4|1', 'reelfx:project:v2.mp4|2', 'reelfx:project:v3.mp4|3', 'reelfx:vocab']);
});
