// ms per fotogramma di ogni preset (qui senza scheda grafica: gli shader girano sulla CPU, sul Mac molto meno)
const { open } = require('./lab.cjs');
(async () => { const [, , ids0] = process.argv; const { p, close } = await open();
  const r = await p.evaluate(async (ids0) => { const ids = ids0 ? ids0.split(',') : FXL.ids(), out = []; const cv = new OffscreenCanvas(1280, 720), x = cv.getContext('2d');
    for (const id of ids) { const m = FXL.meta(id); const T = []; for (let i = 0; i < 14; i++) { const t = (i / 14) * 2.4, a = performance.now(); FXL.paint(x, id, m.demo, t, 2.4, 0, 0, 1280, 720, 'preview'); x.getImageData(0, 0, 1, 1); T.push(performance.now() - a); } T.shift(); T.sort((a, b) => a - b); out.push([id, +T[6].toFixed(1), +T[12].toFixed(1)]); } return out; }, ids0);
  console.log(r.map((v) => v.join(' ')).join('\n')); await close(); })();
