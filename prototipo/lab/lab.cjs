// uso: node lab.cjs sheet out.png id1,id2 "testo" nCol cellW durata [t0] | one out.png id "testo" t D w h [bg]
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.otf': 'font/otf', '.json': 'application/json', '.png': 'image/png', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webm': 'video/webm' };
function serve() { return new Promise((r) => { const s = http.createServer((q, a) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { a.writeHead(404); return a.end(); } a.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(a); }).listen(0, '127.0.0.1', () => r(s)); }); }
async function open(w = 1280, h = 720) {
  const s = await serve(); const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[' + m.type() + ']', m.text().slice(0, 600)); }); p.on('pageerror', (e) => console.log('[pageerror]', String(e.stack || e).slice(0, 900)));
  await p.goto(`http://127.0.0.1:${s.address().port}/proto/web/fxlab.html`); await p.waitForFunction('window.ready', null, { timeout: 15000 });
  const fonts = fs.readdirSync(path.join(ROOT, 'fontsrc/ttf')).filter((f) => f.endsWith('.ttf')).map((f) => f.slice(0, -4));
  await p.evaluate((f) => FXL.fonts(f), fonts);
  return { p, close: async () => { await b.close(); s.close(); } };
}
module.exports = { open, serve, ROOT };
if (require.main === module) (async () => {
  const [, , cmd, out, ...a] = process.argv; const { p, close } = await open();
  const save = (d) => fs.writeFileSync(out, Buffer.from(d.split(',')[1], 'base64'));
  const t0 = Date.now();
  try {
    if (cmd === 'sheet') {
      const ids = a[0] === 'all' ? await p.evaluate(() => FXL.ids()) : a[0].split(','); const n = +a[2] || 8, cw = +a[3] || 320, D = +a[4] || 2.4, from = +a[5] || 0, to = a[6] ? +a[6] : D - 0.02;
      const times = Array.from({ length: n }, (_, i) => from + ((to - from) * i) / Math.max(1, n - 1));
      save(await p.evaluate(([ids, text, times, cw, D]) => FXL.sheet(ids.map((id) => ({ id, text })), times, cw, Math.round(cw * 9 / 16), D), [ids, a[1], times, cw, D]));
    } else save(await p.evaluate(([id, text, t, D, w, h, bg]) => FXL.one(id, text, t, D, w, h, bg), [a[0], a[1], +a[2], +a[3], +a[4] || 1280, +a[5] || 720, a[6]]));
    console.log('ok', out, Date.now() - t0, 'ms');
  } catch (e) { console.log(String(e).slice(0, 1500)); }
  await close();
})();
