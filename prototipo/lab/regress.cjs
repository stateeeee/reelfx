// node regress.cjs i n : ridisegna alcuni fotogrammi di ogni preset per confrontarli con quelli già esportati (out/frames)
const { open } = require('./lab.cjs'), fs = require('fs'), path = require('path');
(async () => { const [, , i, n, only] = process.argv, F = JSON.parse(fs.readFileSync(__dirname + '/final.json')), all = [F.helvetica, ...F.scelti, ...F.riserve].filter((x) => !only || only.split(',').includes(x.id)).filter((_, j) => j % +n === +i), { p, close } = await open(); fs.mkdirSync(path.join(__dirname, '../look/reg'), { recursive: true });
  for (const x of all) { const m = await p.evaluate((id) => FXL.meta(id), x.id), D = x.id === 'helvetica' ? 2 : Math.min(2.8, Math.max(2.4, m.dur + 0.2)), N = Math.round(D * 25);
    for (const f of [6, 16, 34, N - 1]) { const d = await p.evaluate(([id, text, t, D]) => FXL.one(id, text, t, D, 1280, 720), [x.id, x.testo.replace(/'/g, '’'), f / 25, D]); fs.writeFileSync(path.join(__dirname, '../look/reg', `${x.id}_${String(f + 1).padStart(4, '0')}.png`), Buffer.from(d.split(',')[1], 'base64')); } }
  await close(); })().catch((e) => { console.log('ERRORE', String(e.stack || e).slice(0, 800)); process.exit(1); });
