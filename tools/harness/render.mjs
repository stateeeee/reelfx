#!/usr/bin/env node
// Renderizza frame del motore (web/test/render.html) con Chrome headless di sistema.
//
//   node tools/harness/render.mjs --tpl txt12 --times 0,0.5,1 --out /tmp/out
//   node tools/harness/render.mjs --tpl txt12 --gt --out /tmp/out        (tutti i tempi dei frame GT di quel template)
//   node tools/harness/render.mjs --tpl all --gt --out /tmp/out          (tutti i 22 template)
//   opzioni: --pieces "sto contando,i soldi"   (testi al posto degli originali)
//
// Salva PNG 1920x1080 RGBA trasparenti. Con --gt i nomi coincidono con i GT: TXTN_fKK_tS.png
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const WEB = path.join(ROOT, 'web');
const GT = path.join(ROOT, 'tools', 'gt');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function args() {
  const a = process.argv.slice(2);
  const o = { tpl: null, times: null, out: null, gt: false, pieces: null, opts: null };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--tpl') o.tpl = a[++i];
    else if (a[i] === '--times') o.times = a[++i].split(',').map(Number);
    else if (a[i] === '--out') o.out = a[++i];
    else if (a[i] === '--gt') o.gt = true;
    else if (a[i] === '--pieces') o.pieces = a[++i].split(',');
    else if (a[i] === '--opts') o.opts = JSON.parse(a[++i]);   // es. '{"forceMotionBlur":true}'
  }
  if (!o.tpl || !o.out || (!o.times && !o.gt)) {
    console.error('uso: render.mjs --tpl txtN|all (--times a,b,c | --gt) --out DIR [--pieces "a,b"]');
    process.exit(2);
  }
  return o;
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.css': 'text/css', '.png': 'image/png', '.gif': 'image/gif', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff2': 'font/woff2' };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const f = path.normalize(path.join(WEB, u));
      if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function gtFrames(n) {
  const re = new RegExp(`^TXT${n}_f(\\d+)_t([\\d.]+)\\.png$`);
  return fs.readdirSync(GT).map((f) => f.match(re)).filter(Boolean)
    .map((m) => ({ name: m[0], k: +m[1], t: parseFloat(m[2]) })).sort((a, b) => a.k - b.k);
}

async function main() {
  const o = args();
  fs.mkdirSync(o.out, { recursive: true });
  const srv = await serve();
  const port = srv.address().port;
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new',
    args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', '--force-color-profile=srgb'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080 });
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.error('[page]', m.text()); });
    page.on('pageerror', (e) => console.error('[pageerror]', e.message));
    await page.goto(`http://127.0.0.1:${port}/test/render.html`, { waitUntil: 'load' });
    await page.evaluate(() => window.engineReady);
    const err = await page.evaluate(() => window.engineError);
    if (err) throw new Error(err);
    if (o.opts) await page.evaluate((x) => window.engine.setEngineOptions(x), o.opts);
    const tpls = o.tpl === 'all' ? Array.from({ length: 22 }, (_, i) => `txt${i + 1}`) : o.tpl.split(',');
    for (const id of tpls) {
      const n = +id.replace('txt', '');
      const frames = o.gt ? gtFrames(n) : o.times.map((t, k) => ({ name: `TXT${n}_f${String(k).padStart(2, '0')}_t${t.toFixed(4)}.png`, t }));
      const t0 = Date.now();
      for (const fr of frames) {
        const url = await page.evaluate((id, t, pieces) => window.renderAt(id, t, pieces), id, fr.t, o.pieces);
        fs.writeFileSync(path.join(o.out, fr.name), Buffer.from(url.split(',')[1], 'base64'));
      }
      console.log(`${id}: ${frames.length} frame in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    }
  } finally {
    await browser.close();
    srv.close();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
