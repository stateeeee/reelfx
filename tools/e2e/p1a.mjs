import { open, loadVideo, sleep, E2E } from './lib.mjs';
import fs from 'node:fs';
const S = await open('16:9');
await S.shot('p1-00-start-ok.png');
await loadVideo(S, 'h30.mp4');
console.log('video', await S.ev('JSON.stringify({d:__reelfx.state.video.duration,fps:__reelfx.state.video.fps,id:__reelfx.state.serverId})'));
await S.shot('p1-01-loaded.png');
const t0 = Date.now();
await S.p.click('#btnAuto');
const seen = [];
for (;;) {
  const s = await S.ev("JSON.stringify({busy:__reelfx.state.busy, msg:document.querySelector('#msgBar').textContent})");
  const o = JSON.parse(s);
  const k = o.busy ? o.busy.label + ' ' + Math.round((o.busy.progress ?? 0) * 100) : 'idle';
  if (seen[seen.length - 1] !== k && (seen.length === 0 || Math.abs(Date.now()) % 1 === 0)) { if (!seen.length || seen[seen.length-1].split(' ').slice(0,-1).join(' ') !== k.split(' ').slice(0,-1).join(' ')) console.log(((Date.now() - t0) / 1000).toFixed(0) + 's', k); }
  seen.push(k);
  if (!o.busy && (Date.now() - t0) > 3000) break;
  await sleep(1000);
}
console.log('auto duration s', (Date.now() - t0) / 1000);
console.log('msg', await S.ev("document.querySelector('#msgBar').textContent"));
const st = JSON.parse(await S.ev('JSON.stringify({text:__reelfx.state.text, blocks:__reelfx.state.blocks.map(b=>({t:b.text,s:+b.start.toFixed(2),e:+b.end.toFixed(2),tpl:b.templateId}))})'));
fs.writeFileSync(E2E + '/p1-blocks.json', JSON.stringify(st, null, 1));
console.log('nblocks', st.blocks.length);
console.log('textarea', await S.ev("document.querySelector('#txt').value"));
await S.shot('p1-02-after-auto.png');
console.log('ERR', JSON.stringify(S.errors));
await S.b.close();
