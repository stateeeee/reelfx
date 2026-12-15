#!/usr/bin/env node
// Esegue un'espressione JS nella pagina harness (debug):  node tools/harness/evaljs.mjs "await window.engine...."
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { fileURLToPath } from 'node:url'; import puppeteer from 'puppeteer-core';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'); const WEB = path.join(ROOT, 'web');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.otf': 'font/otf' };
// EXTRA_DIR=/percorso -> servito sotto /extra/ (debug: font o immagini esterni a web/)
const srv = http.createServer((req, res) => { const up = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const f = process.env.EXTRA_DIR && up.startsWith('/extra/') ? path.join(process.env.EXTRA_DIR, up.slice(7)) : path.join(WEB, up);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new' });
try { const p = await b.newPage(); p.on('pageerror', (e) => console.error('[pageerror]', e.message));
  await p.goto(`http://127.0.0.1:${srv.address().port}/test/render.html`); await p.evaluate(() => window.engineReady);
  const r = await p.evaluate(`(async () => { ${process.argv[2]} })()`); console.log(typeof r === 'string' ? r : JSON.stringify(r, null, 1));
} finally { await b.close(); srv.close(); }
