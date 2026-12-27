// Apre il prototipo (proto/web) con un finto motore AI: open({aspect, video, blocks, w, h, dsf}) -> {p, close, shot, seek, reel, drag}
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../proto/web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf', '.otf': 'font/otf', '.json': 'application/json', '.png': 'image/png', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webm': 'video/webm' };
function serve() {
  return new Promise((r) => { const s = http.createServer((q, a) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    if (u.startsWith('/api/')) {
      const j = (o) => { a.writeHead(200, { 'content-type': 'application/json' }); a.end(JSON.stringify(o)); };
      if (u === '/api/health') return j({ ok: true, demucs: true, whisper: true, ffmpeg: true, outDir: '~/Movies/ReelFX' });
      if (u === '/api/upload') { q.resume(); return q.on('end', () => j({ id: 'x1', fps: 24 })); }
      return j({ ok: true });
    }
    const f = u.startsWith('/still/') ? path.join(__dirname, u) : path.join(ROOT, u === '/' ? 'index.html' : u);
    if (!(f.startsWith(ROOT) || f.startsWith(path.join(__dirname, 'still'))) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { a.writeHead(404); return a.end(); }
    a.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:" });
    fs.createReadStream(f).pipe(a);
  }).listen(0, '127.0.0.1', () => r(s)); });
}
async function open({ aspect = '16:9', video = path.resolve(__dirname, '../bgv/v169.webm'), blocks = [], w = 1500, h = 900, dsf = 1, text = '', name = 'videoclip.webm', quiet = false } = {}) {
  const s = await serve(), b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf, locale: 'it-IT' }), p = await ctx.newPage(), errors = [];
  p.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !/ReadPixels|willReadFrequently|Multiple readback/.test(m.text())) { errors.push(m.text().slice(0, 500)); if (!quiet) console.log('[' + m.type() + ']', m.text().slice(0, 500)); } });
  p.on('pageerror', (e) => { errors.push(String(e)); console.log('[pageerror]', String(e.stack || e).slice(0, 900)); });
  await p.goto(`http://127.0.0.1:${s.address().port}/?aspect=${aspect}`); await p.waitForFunction(() => window.__ready, null, { timeout: 30000 });
  if (video) { await p.setInputFiles('#fileInput', { name, mimeType: 'video/webm', buffer: fs.readFileSync(video) }); await p.waitForFunction(() => window.__reelfx.state.video && !window.__reelfx.state.busy, null, { timeout: 20000 }); }
  await p.evaluate(async ([blocks, text]) => { const S = await import('/js/ui/state.js'); S.state.blocks = blocks.map((x, i) => ({ id: 'b' + i, seed: 1000 + i, position: null, align: null, ...x })); S.state.text = text; S.emit('blocks'); S.emit('settings'); }, [blocks, text]);
  const seek = async (t) => { await p.evaluate(async (t) => { const S = await import('/js/ui/state.js'); await new Promise((r) => { const v = [...document.querySelectorAll('video')].find((x) => x.src && x.duration > 1); const f = () => { v.removeEventListener('seeked', f); r(); }; v.addEventListener('seeked', f); S.emit('seek', t); setTimeout(r, 1500); }); }, t); await p.waitForTimeout(120); };
  /** Schede ferme sulla scritta completa (nell'app si muovono): solo per le foto. */
  const stills = () => p.evaluate(async () => { const L = [...document.querySelectorAll('#grid .card')]; await Promise.all(L.map((c) => { const i = c.querySelector('img'); i.loading = 'eager'; i.src = '/still/' + c.dataset.id + '.png'; return i.decode().catch(() => {}); })); });
  // posizione sullo schermo di un punto del fotogramma (0..1)
  const at = async (x, y) => { const r = await p.locator('#stage').boundingBox(); return [r.x + x * r.width, r.y + y * r.height]; };
  /** Trascina un'area sul canvas, coordinate 0..1 del fotogramma; hold = non rilascia (per fotografarla). */
  const drag = async (x0, y0, x1, y1, { hold = false, shift = false } = {}) => { const [a, b2] = await at(x0, y0), [c, d] = await at(x1, y1); if (shift) await p.keyboard.down('Shift'); await p.mouse.move(a, b2); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(a + (c - a) * i / 8, b2 + (d - b2) * i / 8); if (!hold) await p.mouse.up(); if (shift) await p.keyboard.up('Shift'); await p.waitForTimeout(80); };
  /** Lettere del blocco i al secondo t, riquadri 0..1: [{si, x0, y0, x1, y1}] */
  const letters = (i, t) => p.evaluate(async ([i, t]) => { const R = await import('/js/ui/render.js'), { state } = await import('/js/ui/state.js'), c = document.querySelector('#stage'); const b = state.blocks[i]; state.posing = b.id; const L = R.lettersOf(b, c.width, c.height, t); state.posing = null; return L.map((q) => { const xs = q.pts.map((p) => p[0] / c.width), ys = q.pts.map((p) => p[1] / c.height); return { si: q.si, ch: b.text[q.si], x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; }); }, [i, t]);
  return { p, errors, stills, seek, at, drag, letters, shot: async (f, o = {}) => { await p.waitForTimeout(150); await p.screenshot({ path: f, ...o }); }, close: async () => { await b.close(); s.close(); } };
}
module.exports = { open, serve, ROOT };
