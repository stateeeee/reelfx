// Rifà le anteprime animate dei preset nuovi per la griglia (web/templates/previews/fx/<id>.gif, 320x180, 20 fps):
//   node tools/fx/cards.cjs slam,fuoco            (vuoto = tutti)
// Servono Playwright, ffmpeg e gifsicle. Il testo è il "demo" del preset, più grande che nell'app: come le GIF del plugin.
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const WEB = path.resolve(__dirname, '../../web'), OUT = path.join(WEB, 'templates/previews/fx');
const MIME = { '.js': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.otf': 'font/otf' };
(async () => {
  const s = await new Promise((r) => { const h = http.createServer((q, a) => {
    const u = decodeURIComponent(q.url.split('?')[0]), f = path.join(WEB, u);
    if (u === '/') { a.writeHead(200, { 'content-type': 'text/html' }); return a.end('<!doctype html>'); }
    if (!f.startsWith(WEB) || !fs.existsSync(f)) { a.writeHead(404); return a.end(); }
    a.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(a);
  }).listen(0, '127.0.0.1', () => r(h)); });
  const b = await chromium.launch(), p = await b.newPage(), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cards-'));
  p.on('pageerror', (e) => { console.error(e); process.exitCode = 1; });
  await p.goto(`http://127.0.0.1:${s.address().port}/`);
  const all = await p.evaluate(async () => { const E = await import('/js/engine/all.js'); window.X = await import('/js/engine/fx/index.js'); await E.loadEngine('/'); return E.getTemplates().filter((t) => X.FX.has(t.id)).map((t) => t.id); });
  for (const id of process.argv[2] ? process.argv[2].split(',') : all) {
    const n = await p.evaluate((id) => { const P = X.FX.get(id); window.D = Math.max(2, Math.min(2.8, P.dur + 0.2)); window.I = X.createFx(id, P.demo, { seed: 7 }); window.C = Object.assign(document.createElement('canvas'), { width: 640, height: 360 }); return Math.round(D * 20); }, id);
    for (let i = 0; i < n; i++) {
      const d = await p.evaluate((t) => { const x = C.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#000'; x.fillRect(0, 0, 640, 360); x.setTransform(1 / 3, 0, 0, 1 / 3, 0, 0); X.drawFx(x, I, t, D, 'final'); return C.toDataURL(); }, i / 20);
      fs.writeFileSync(path.join(tmp, String(i).padStart(3, '0') + '.png'), Buffer.from(d.split(',')[1], 'base64'));
    }
    const raw = path.join(tmp, 'a.gif');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '20', '-i', path.join(tmp, '%03d.png'), '-vf', 'scale=320:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0', raw]);
    execFileSync('gifsicle', ['-O3', '--lossy=35', raw, '-o', path.join(OUT, id + '.gif')]);
    for (const f of fs.readdirSync(tmp)) fs.unlinkSync(path.join(tmp, f));
    console.log(id, n, 'fotogrammi');
  }
  fs.rmdirSync(tmp); await b.close(); s.close();
})();
