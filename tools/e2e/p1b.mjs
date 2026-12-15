import { open, loadVideo, sleep, E2E } from './lib.mjs';
import fs from 'node:fs';
const S = await open('16:9');
await loadVideo(S, 'h30.mp4');
const id = await S.ev('__reelfx.state.serverId');
fs.copyFileSync(E2E + '/../cache/1953e98c1d40_it.json', E2E + `/../cache/${id}_it.json`);
await S.p.click('#btnAuto');
await S.p.waitForFunction('!__reelfx.state.busy && __reelfx.state.blocks.length', { timeout: 30000, polling: 300 });
const blocks = JSON.parse(await S.ev('JSON.stringify(__reelfx.state.blocks.map(b=>({t:b.text,s:b.start,e:b.end,tpl:b.templateId})))'));
console.log('n', blocks.length, 'tpl seq:', blocks.map(b => b.tpl.replace('txt', '')).join(','));
let dup = 0; for (let i = 1; i < blocks.length; i++) if (blocks[i].tpl === blocks[i - 1].tpl) dup++;
console.log('consecutive duplicates:', dup, 'distinct:', new Set(blocks.map(b => b.tpl)).size);
const canvas = await S.p.$('#stage');
async function seek(t) { await S.ev(`new Promise(r=>{const v=document.querySelector('video'); v.onseeked=()=>setTimeout(r,250); v.currentTime=${t};})`); await sleep(200); }
const times = [];
for (const i of [0, 3, 6, 9, 12, 17, 22]) { const b = blocks[i]; for (const off of [0.15, 0.45]) times.push([i, b.s + off, b]); }
let k = 0;
for (const [i, t, b] of times) {
  await seek(t);
  const lab = await S.ev("document.querySelector('#timeLabel').textContent");
  await canvas.screenshot({ path: `${E2E}/p1-t${String(k).padStart(2, '0')}-b${i}-${b.tpl}.png` });
  console.log(k, 'block', i, b.tpl, JSON.stringify(b.t), 'at', t.toFixed(2), lab); k++;
}
console.log('ERR', JSON.stringify(S.errors));
await S.b.close();
