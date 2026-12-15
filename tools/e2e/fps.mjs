import { open, quickAuto, sleep, loadVideo, E2E } from './lib.mjs';
const aspect = process.argv[2] || '16:9', file = process.argv[3] || 'h30.mp4';
const S = await open(aspect); const { p, ev } = S;
await quickAuto(S, file, process.argv[4] || undefined);
await sleep(Number(process.env.IDLE||0));
await ev(`new Promise(r=>{const v=document.querySelector('video'); v.onseeked=()=>setTimeout(r,250); v.currentTime=1;})`);
await ev('__reelfx.perf.reset()');
await p.click('#btnPlay');
const res = await ev(`new Promise(res=>{
  const v=document.querySelector('video'); let n=0, last=performance.now(), ds=[], vf=0;
  const t0=performance.now(), tv0=v.currentTime;
  const cbv=()=>{vf++; v.requestVideoFrameCallback(cbv)}; v.requestVideoFrameCallback(cbv);
  const loop=(now)=>{ n++; ds.push(now-last); last=now; if(now-t0<8000) requestAnimationFrame(loop); else { ds.sort((a,b)=>a-b); res({rafFps:n/((now-t0)/1000), p50:ds[Math.floor(ds.length/2)], p95:ds[Math.floor(ds.length*0.95)], max:ds[ds.length-1], videoFrames:vf/((now-t0)/1000), mediaAdvance:(v.currentTime-tv0)/((now-t0)/1000)}); } };
  requestAnimationFrame(loop);
})`);
res.drawAvgMs=await ev('__reelfx.perf.ms/__reelfx.perf.draws'); res.drawMaxMs=await ev('__reelfx.perf.max'); res.draws=await ev('__reelfx.perf.draws');
console.log(aspect, file, JSON.stringify(res), 'load:', (await import('node:os')).loadavg().map(x=>x.toFixed(1)).join(' '));
await p.keyboard.press('Space');
await S.b.close();
