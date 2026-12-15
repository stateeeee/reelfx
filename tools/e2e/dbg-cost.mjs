import { open, quickAuto, sleep } from './lib.mjs';
const S = await open('16:9'); const { p, ev } = S;
await quickAuto(S);
const r = await ev(`(async()=>{
  const {deps,state}=__reelfx; const E=deps.engine, L=deps.layout; const out=[];
  const c=new OffscreenCanvas(1280,720), ctx=c.getContext('2d');
  const tpls=E.getTemplates();
  for (const t of tpls) {
    const b={text:'stai perdendo solo tempo',templateId:t.id,seed:5};
    const t0=performance.now(); const inst=E.createInstance(t.id, L.splitPieces(b.text,t.slotCount),{seed:5});
    const t1=performance.now(); const pl=E.computePlacement(inst,1280,720,'bottom','center');
    const t2=performance.now(); ctx.clearRect(0,0,1280,720); E.drawInstance(ctx,inst,0.3,1.5,pl,{quality:'preview'});
    const t3=performance.now(); ctx.clearRect(0,0,1280,720); E.drawInstance(ctx,inst,0.6,1.5,pl,{quality:'preview'});
    const t4=performance.now();
    out.push([t.id,(t1-t0).toFixed(1),(t2-t1).toFixed(1),(t3-t2).toFixed(1),(t4-t3).toFixed(1)].join(' '));
  }
  return out.join('\\n');
})()`);
console.log('id create place draw1 draw2\n' + r);
await S.b.close();
