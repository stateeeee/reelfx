#!/usr/bin/env node
// Verifica visiva dell'adattamento automatico (FIT) dei testi lunghi/corti: per ogni template e frase renderizza
// il frame a riposo (introEnd) con il motore e salva PNG in <out>/raw; poi tools/harness/fitgrid.py compone le griglie.
//
//   node tools/harness/fitgrid.mjs [--tpl all|txt17] [--sizes 1080x1920,1920x1080] [--out .work/fit] [--nofit]
//
// Frasi di prova (divise negli slot come l'app: web/js/layout/basic.js splitPieces).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const WEB = path.join(ROOT, 'web');
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.ttf': 'font/ttf', '.otf': 'font/otf' };
export const PHRASES = ['ORIGINALE', 'sto contando i soldi', 'non mi fermo più fratello', 'ok', 'la mia gente è con me stanotte'];

const a = process.argv.slice(2);
const opt = { tpl: 'all', sizes: '1080x1920,1920x1080', out: path.join(ROOT, '.work', 'fit'), nofit: false };
for (let i = 0; i < a.length; i++) {
  if (a[i] === '--tpl') opt.tpl = a[++i];
  else if (a[i] === '--sizes') opt.sizes = a[++i];
  else if (a[i] === '--out') opt.out = path.resolve(a[++i]);
  else if (a[i] === '--nofit') opt.nofit = true;
}
const RAW = path.join(opt.out, 'raw');
fs.mkdirSync(RAW, { recursive: true });

const srv = http.createServer((req, res) => {
  const f = path.normalize(path.join(WEB, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!f.startsWith(WEB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new' });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('[pageerror]', e.message));
  await page.goto(`http://127.0.0.1:${srv.address().port}/test/bench.html`);
  await page.evaluate(() => window.engineReady);
  const ids = opt.tpl === 'all'
    ? await page.evaluate(() => window.engine.getTemplates().map((t) => t.id))
    : opt.tpl.split(',');
  // identità: con i testi originali passati come pezzi (stesse stringhe) nessun layer viene scalato
  const ident = await page.evaluate((ids) => ids.map((id) => {
    const tpl = window.engine.getTemplateData(id);
    const pieces = tpl.slots.map((s) => tpl.layers.find((l) => l.index === s.layers[0]).text.text);
    const inst = window.engine.createInstance(id, pieces);
    return [id, inst.fit.size];
  }), ids);
  const bad = ident.filter(([, n]) => n);
  console.log(`testo originale come pezzi: FIT nullo in ${ident.length - bad.length}/${ident.length} template` + (bad.length ? ` (NO: ${bad.map((b) => b[0])})` : ''));
  for (const fit of opt.nofit ? [false] : [true, false]) {
    await page.evaluate((f) => window.engine.setEngineOptions({ autoFit: f }), fit);
    for (const sz of opt.sizes.split(',')) {
      const [W, H] = sz.split('x').map(Number);
      for (const id of ids) {
        for (let pi = 0; pi < PHRASES.length; pi++) {
          const url = await page.evaluate(async (id, W, H, phrase) => {
            const { splitPieces } = await import('../js/layout/basic.js');
            const tpl = window.engine.getTemplateData(id);
            const n = window.engine.getTemplates().find((t) => t.id === id).slotCount;
            const pieces = phrase === 'ORIGINALE' ? null : splitPieces(phrase, n);
            return window.frameAt(id, W, H, tpl.timing.introEnd, 'final', pieces);
          }, id, W, H, PHRASES[pi]);
          const f = path.join(RAW, `${id}_${W}x${H}_p${pi}_${fit ? 'fit' : 'nofit'}.png`);
          fs.writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
        }
        process.stdout.write(`${fit ? 'fit' : 'nofit'} ${sz} ${id}\n`);
      }
    }
  }
} finally {
  await browser.close();
  srv.close();
}
