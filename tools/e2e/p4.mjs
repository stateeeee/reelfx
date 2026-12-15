import { open, quickAuto, sleep, E2E } from './lib.mjs';
import fs from 'node:fs';
const [aspect, file, cacheId, tag] = process.argv.slice(2);
const S = await open(aspect); const { p, ev } = S;
await quickAuto(S, file, cacheId);
console.log('blocks', await ev('__reelfx.state.blocks.length'), 'fps', await ev('__reelfx.state.video.fps'), 'W', await ev('__reelfx.state.W'), await ev('__reelfx.state.H'));
// un paio di blocchi con impostazioni diverse per provare anche posizione/allineamento nell'export
await p.click(`#segPos button[data-v="center"]`); await p.click(`#segAlign button[data-v="left"]`);
const t0 = Date.now();
await p.click('#btnExport');
let last = '';
for (;;) {
  const st = await ev('document.querySelector("#expStatus").textContent');
  if (st !== last && (Date.now() - t0) % 1 === 0) { last = st; if (/Codifico|Fatto|completato|fallito/.test(st) || Math.random() < 0.05) console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', st); }
  if (/completato|fallito/.test(st)) break;
  if (Date.now() - t0 > 900000) { console.log('TIMEOUT'); break; }
  await sleep(1000);
}
console.log('export total s', (Date.now() - t0) / 1000);
console.log('status', await ev('document.querySelector("#expStatus").textContent'));
console.log('link', await ev('JSON.stringify({href:document.querySelector("#expLink").href,dl:document.querySelector("#expLink").download,text:document.querySelector("#expLink").textContent})'));
await S.shot(tag + '-export.png');
console.log('ERR', JSON.stringify(S.errors));
await S.b.close();
