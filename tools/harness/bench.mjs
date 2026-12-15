#!/usr/bin/env node
// Benchmark del motore (web/test/bench.html) con Chrome di sistema: ms per frame di drawInstance.
//
//   node tools/harness/bench.mjs [--tpl all|txt1,txt2] [--sizes 1280x720,720x1280] [--quality preview,final]
//                                [--pieces "sto contando,i soldi"] [--fps 30] [--headless]
//
// Default: finestra visibile (GPU reale, come l'app). Con --headless usa Chrome headless (può non avere GPU).
// Stampa per template: media, p95 e massimo (frame più pesante) in ms.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..', '..', 'web');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.otf': 'font/otf' };

const a = process.argv.slice(2);
const opt = { tpl: 'all', sizes: '1280x720,720x1280', quality: 'preview', pieces: null, fps: 30, headless: false };
for (let i = 0; i < a.length; i++) {
  if (a[i] === '--tpl') opt.tpl = a[++i];
  else if (a[i] === '--sizes') opt.sizes = a[++i];
  else if (a[i] === '--quality') opt.quality = a[++i];
  else if (a[i] === '--pieces') opt.pieces = a[++i].split(',');
  else if (a[i] === '--fps') opt.fps = +a[++i];
  else if (a[i] === '--headless') opt.headless = true;
  else if (a[i] === '--profile') opt.profile = true;
  else if (a[i] === '--opts') opt.opts = JSON.parse(a[++i]);   // opzioni motore (debug), es. '{"noEffects":true}'   // ms CPU per voce (layout, raster, fx:<tipo>, mb, composite)
}

const srv = http.createServer((req, res) => {
  const f = path.normalize(path.join(WEB, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: opt.headless ? 'new' : false,
  args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1400,900',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  await page.goto(`http://127.0.0.1:${srv.address().port}/test/bench.html`, { waitUntil: 'load' });
  await page.evaluate(() => window.engineReady);
  if (opt.opts) await page.evaluate((o) => { window.benchOpts = o; }, opt.opts);
  if (process.env.NOFLUSH) await page.evaluate(() => { window.noFlush = true; });
  const tpls = opt.tpl === 'all' ? Array.from({ length: 22 }, (_, i) => `txt${i + 1}`) : opt.tpl.split(',');
  const sizes = opt.sizes.split(',').map((s) => s.split('x').map(Number));
  for (const q of opt.quality.split(',')) {
    console.log(`\nqualità ${q}${opt.pieces ? '  testo: ' + opt.pieces.join(' | ') : ''}`);
    console.log('template  ' + sizes.map(([w, h]) => `${w}x${h}: media   p95   max (t)`.padEnd(34)).join(''));
    const worst = sizes.map(() => 0);
    for (const id of tpls) {
      let line = id.padEnd(10);
      for (let k = 0; k < sizes.length; k++) {
        const [w, h] = sizes[k];
        const r = await page.evaluate((id, w, h, q, p, fps) => window.bench(id, w, h, q, p, fps), id, w, h, q, opt.pieces, opt.fps);
        worst[k] = Math.max(worst[k], r.max);
        if (process.env.SERIES) console.log(id, w + 'x' + h, r.series.join(' '));
        if (opt.profile) {
          const pr = await page.evaluate((id, w, h, q, p, fps) => window.profile(id, w, h, q, p, fps), id, w, h, q, opt.pieces, opt.fps);
          console.log(`  ${id} ${w}x${h} profilo:`, JSON.stringify(pr.parts));
        }
        line += `${' '.repeat(11)}${r.mean.toFixed(1).padStart(5)} ${r.p95.toFixed(1).padStart(5)} ${r.max.toFixed(1).padStart(5)} (${r.worstT.toFixed(2)})`.padEnd(34);
      }
      console.log(line);
    }
    console.log('MAX       ' + worst.map((v) => `${' '.repeat(23)}${v.toFixed(1).padStart(5)}`.padEnd(34)).join(''));
  }
} finally {
  await browser.close();
  srv.close();
}
