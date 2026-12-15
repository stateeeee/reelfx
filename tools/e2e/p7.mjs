import { open, quickAuto, loadVideo, sleep } from './lib.mjs';
const S = await open('16:9'); const { p, ev } = S;
await quickAuto(S);
await ev(`new Promise(r=>{const v=document.querySelector('video'); v.onseeked=()=>setTimeout(r,250); v.currentTime=9.0;})`);
await p.click('#btnAspect'); await sleep(800);
console.log('aspect', await ev('__reelfx.state.aspect'), 'canvas', await ev('(()=>{const c=document.querySelector("#stage");return c.width+"x"+c.height})()'), 'box', await ev('(()=>{const c=document.querySelector("#canvasBox");return c.offsetWidth+"x"+c.offsetHeight})()'));
await S.shot('p7-toggle-916.png');
// delete con Canc su blocco selezionato
const n0 = await ev('__reelfx.state.blocks.length');
await p.click('#tlTrack .tlblock:nth-child(5)'); await sleep(200);
await p.keyboard.press('Delete'); await sleep(300);
console.log('delete', n0, '->', await ev('__reelfx.state.blocks.length'), 'textarea blocks', (await ev('document.querySelector("#txt").value')).split(',').length);
// salvataggio / ripristino
await sleep(600);
await p.reload(); await p.waitForFunction('window.__ready'); await sleep(300);
await loadVideo(S, 'h30.mp4'); await sleep(500);
console.log('restored blocks', await ev('__reelfx.state.blocks.length'), '|', await ev('document.querySelector("#msgBar").textContent'));
console.log('ERR', JSON.stringify(S.errors));
await S.b.close();
