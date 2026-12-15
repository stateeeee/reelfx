import { open, loadVideo, sleep, E2E } from './lib.mjs';
import fs from 'node:fs';
const S = await open('16:9');
const { p, ev } = S;
await loadVideo(S, 'h30.mp4');
const id = await ev('__reelfx.state.serverId');
fs.copyFileSync(E2E + '/../cache/1953e98c1d40_it.json', E2E + `/../cache/${id}_it.json`);
await p.click('#btnAuto');
await p.waitForFunction('!__reelfx.state.busy && __reelfx.state.blocks.length', { timeout: 30000, polling: 300 });
const canvas = await p.$('#stage');
async function seek(t) { await ev(`new Promise(r=>{const v=document.querySelector('video'); v.onseeked=()=>setTimeout(r,250); v.currentTime=${t};})`); await sleep(250); }
const blk = (i) => ev(`JSON.stringify(__reelfx.state.blocks[${i}])`).then(JSON.parse);
const sel = () => ev('__reelfx.state.selectedId');
async function canvasPoint(b) { // centro bbox del blocco in coordinate pagina
  return JSON.parse(await ev(`(()=>{const c=document.querySelector('#stage'),r=c.getBoundingClientRect();const b=__reelfx.state.blocks.find(x=>x.id==='${b.id}');const bb=__reelfx.bboxOf(b,c.width,c.height);return JSON.stringify(bb?{x:r.left+(bb.x+bb.w/2)*r.width/c.width,y:r.top+(bb.y+bb.h/2)*r.height/c.height,bb}:null)})()`));
}
const results = {};
// --- selezione con clic sul canvas
const all = JSON.parse(await ev('JSON.stringify(__reelfx.state.blocks)'));
const IDX = all.findIndex((x, i) => i >= 2 && x.end - x.start >= 1.3);
const at = (b) => b.start + Math.min(1.0, (b.end - b.start) * 0.75);
console.log('IDX', IDX, all[IDX].text, all[IDX].start, all[IDX].end);
let b = await blk(IDX); await seek(at(b)); // "con il mucaggio" a riposo
let pt = await canvasPoint(b); console.log('bbox', JSON.stringify(pt.bb));
await p.mouse.click(pt.x, pt.y); await sleep(300);
results.selectClick = (await sel()) === b.id; console.log('select by click on block:', results.selectClick);
await canvas.screenshot({ path: E2E + '/p3-01-selected.png' });
await p.screenshot({ path: E2E + '/p3-01-selected-full.png' });
// click su zona vuota deseleziona
const r = await ev('(()=>{const r=document.querySelector("#stage").getBoundingClientRect();return {l:r.left,t:r.top,w:r.width,h:r.height}})()');
await p.mouse.click(r.l + 15, r.t + 15); await sleep(200);
results.deselect = (await sel()) === null; console.log('deselect on empty click:', results.deselect);
// --- riseleziona, Change
await p.mouse.click(pt.x, pt.y); await sleep(200);
const before = (await blk(IDX)).templateId;
await p.click('#grid .card[data-id="txt5"]'); await sleep(150);
const chDisabled = await ev('document.querySelector("#btnChange").disabled');
await p.click('#btnChange'); await sleep(300);
const after = (await blk(IDX)).templateId;
results.change = before !== 'txt5' && after === 'txt5' && !chDisabled; console.log('change', before, '->', after);
await seek(at(b));
await canvas.screenshot({ path: E2E + '/p3-02-change-txt5.png' });
// --- doppio clic + modifica + Invio
pt = await canvasPoint(b);
await p.mouse.move(pt.x, pt.y); await p.mouse.down({ clickCount: 1 }); await p.mouse.up({ clickCount: 1 }); await p.mouse.down({ clickCount: 2 }); await p.mouse.up({ clickCount: 2 }); await sleep(300);
const inlineVisible = await ev('!document.querySelector("#inlineEdit").hidden');
await p.screenshot({ path: E2E + '/p3-03-inline.png' });
await p.keyboard.down('Meta'); await p.keyboard.press('a'); await p.keyboard.up('Meta');
await p.keyboard.type('questo testo cambiato'); await p.keyboard.press('Enter'); await sleep(400);
const nt = (await blk(IDX)).text;
results.inlineEdit = inlineVisible && nt === 'questo testo cambiato'; console.log('inline visible', inlineVisible, 'text now:', nt, '| textarea has it:', (await ev('document.querySelector("#txt").value')).includes('questo testo cambiato'));
await seek(at(b));
await canvas.screenshot({ path: E2E + '/p3-04-after-edit.png' });
// --- posizione / allineamento su selezione
async function seg(group, v) { await p.click(`#${group} button[data-v="${v}"]`); await sleep(250); }
const shots = [];
for (const [pos, al] of [['top', 'left'], ['center', 'center'], ['bottom', 'right']]) {
  await seg('segPos', pos); await seg('segAlign', al);
  await seek(at(b));
  const bb = (await canvasPoint(b)).bb; const bi = await blk(IDX);
  console.log('selected block', pos, al, 'bbox', JSON.stringify(bb), 'block.position', bi.position, 'align', bi.align);
  const f = `p3-05-sel-${pos}-${al}.png`; await canvas.screenshot({ path: E2E + '/' + f }); shots.push(f);
}
// l'altro blocco non deve essere cambiato
const other = await blk(IDX+1); results.selOnly = other.position === null && other.align === null; console.log('other block unaffected:', results.selOnly);
// --- globali: deseleziona e imposta
await p.keyboard.press('Escape'); await sleep(150);
results.escDeselect = (await sel()) === null;
await seg('segPos', 'top'); await seg('segAlign', 'left');
let b4 = await blk(IDX+2); await seek(at(b4)); await canvas.screenshot({ path: E2E + '/p3-06-global-top-left.png' });
const gl = await ev('JSON.stringify({pos:__reelfx.state.position, al:__reelfx.state.align, allNull:__reelfx.state.blocks.every(x=>x.position===null&&x.align===null)})'); console.log('global', gl);
await seg('segPos', 'center'); await seg('segAlign', 'right');
await seek(at(b4)); await canvas.screenshot({ path: E2E + '/p3-07-global-center-right.png' });
console.log('global2', await ev('JSON.stringify({pos:__reelfx.state.position, al:__reelfx.state.align, allNull:__reelfx.state.blocks.every(x=>x.position===null&&x.align===null)})'));
await seg('segPos', 'bottom'); await seg('segAlign', 'center');
// --- drag timeline
const tlr = await ev('(()=>{const r=document.querySelector("#tlTrack").getBoundingClientRect();return {l:r.left,w:r.width,t:r.top,h:r.height}})()');
const D = 30, X = (t) => tlr.l + t / D * tlr.w, Y = tlr.t + tlr.h / 2;
const b8 = await blk(IDX+6); const mid = (b8.start + b8.end) / 2;
console.log('block8 before', b8.start.toFixed(2), b8.end.toFixed(2));
await p.mouse.move(X(mid), Y); await p.mouse.down(); await p.mouse.move(X(mid) + 8, Y, { steps: 3 }); await p.mouse.move(X(mid) + 14, Y, { steps: 3 }); await p.mouse.up(); await sleep(250);
const b8b = await blk(IDX+6); console.log('block8 after move', b8b.start.toFixed(2), b8b.end.toFixed(2), 'dur kept', (b8b.end - b8b.start).toFixed(3), (b8.end - b8.start).toFixed(3));
results.dragMove = Math.abs(b8b.start - b8.start) > 0.1 && Math.abs((b8b.end - b8b.start) - (b8.end - b8.start)) < 1e-6;
// drag handle destro (estende fine)
const hx = X(b8b.end) - 2; await p.mouse.move(hx, Y); await p.mouse.down(); await p.mouse.move(hx + 6, Y, { steps: 3 }); await p.mouse.up(); await sleep(250);
const b8c = await blk(IDX+6); console.log('block8 after right-handle', b8c.start.toFixed(2), b8c.end.toFixed(2));
results.dragRight = b8c.end > b8b.end - 1e-9 && b8c.start === b8b.start;
const hx2 = X(b8c.start) + 2; await p.mouse.move(hx2, Y); await p.mouse.down(); await p.mouse.move(hx2 + 6, Y, { steps: 3 }); await p.mouse.up(); await sleep(250);
const b8d = await blk(IDX+6); console.log('block8 after left-handle', b8d.start.toFixed(2), b8d.end.toFixed(2));
results.dragLeft = b8d.start > b8c.start && b8d.end === b8c.end;
await p.screenshot({ path: E2E + '/p3-08-timeline.png' });
// scrub
await p.mouse.click(X(20), tlr.t + 3); await sleep(500);
console.log('scrub t=', await ev('document.querySelector("video").currentTime'));
// --- splitter
const w0 = await ev('document.querySelector("#panel").offsetWidth'); const cw0 = await ev('document.querySelector("#canvasBox").offsetWidth');
const spr = await ev('(()=>{const r=document.querySelector("#splitter").getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
await p.mouse.move(spr.x, spr.y); await p.mouse.down(); await p.mouse.move(spr.x + 200, spr.y, { steps: 6 }); await p.mouse.up(); await sleep(400);
const w1 = await ev('document.querySelector("#panel").offsetWidth'); const cw1 = await ev('document.querySelector("#canvasBox").offsetWidth');
console.log('splitter panel', w0, '->', w1, 'canvasBox', cw0, '->', cw1, 'ratio', (cw1 / (await ev('document.querySelector("#canvasBox").offsetHeight'))).toFixed(3));
results.splitter = w1 < w0 - 100 && cw1 !== cw0;
await p.screenshot({ path: E2E + '/p3-09-splitter.png' });
// ripristina e play/pausa
await p.mouse.move(spr.x + 200, spr.y); await p.mouse.down(); await p.mouse.move(spr.x, spr.y, { steps: 6 }); await p.mouse.up(); await sleep(300);
await seek(2);
await p.click('#btnPlay'); await sleep(1500);
const t1 = await ev('document.querySelector("video").currentTime'); const playing = await ev('__reelfx.state.playing');
await p.keyboard.press('Space'); await sleep(400);
const t2 = await ev('document.querySelector("video").currentTime'); await sleep(600); const t3 = await ev('document.querySelector("video").currentTime');
console.log('play: t=', t1.toFixed(2), 'playing', playing, 'after pause (space)', t2.toFixed(2), t3.toFixed(2));
results.playPause = playing && t1 > 2.8 && Math.abs(t3 - t2) < 0.01;
await p.keyboard.press('Space'); await sleep(500); const t4 = await ev('document.querySelector("video").currentTime'); results.spacePlay = t4 > t3 + 0.2; await p.keyboard.press('Space');
console.log('RESULTS', JSON.stringify(results));
console.log('ERR', JSON.stringify(S.errors));
await S.b.close();
