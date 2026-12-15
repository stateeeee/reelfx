import puppeteer from 'puppeteer-core';
import path from 'node:path';
import fs from 'node:fs';
export const E2E = decodeURIComponent(path.dirname(new URL(import.meta.url).pathname));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function open(aspect, { w = 1500, h = 900 } = {}) {
  const errors = [];
  const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', defaultViewport: { width: w, height: h }, args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage();
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.type() + ': ' + m.text() + ' ' + (m.location().url || '')); });
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('requestfailed', (r) => { if (r.url().startsWith('blob:') && /ABORTED/.test(r.failure()?.errorText || '')) return; errors.push('reqfailed: ' + r.url() + ' ' + (r.failure()?.errorText || '')); });
  p.on('response', (r) => { if (r.status() >= 400) errors.push('http ' + r.status() + ' ' + r.url()); });
  await p.goto('http://127.0.0.1:8765/?aspect=' + aspect);
  await p.waitForFunction('window.__ready', { timeout: 60000 });
  await sleep(500);
  return { b, p, errors, ev: (s) => p.evaluate(s), shot: (n, o = {}) => p.screenshot({ path: path.join(E2E, n), ...o }) };
}
export async function loadVideo(S, file) {
  const [fc] = await Promise.all([S.p.waitForFileChooser(), S.p.click('#emptyHint')]);
  await fc.accept([path.join(E2E, file)]);
  await S.p.waitForFunction('window.__reelfx.state.uploadState==="ok"', { timeout: 60000 });
}
export async function waitIdle(S, ms = 600000) {
  await S.p.waitForFunction('!window.__reelfx.state.busy', { timeout: ms, polling: 1000 });
}
import fsx from 'node:fs';
/** Carica h30 + blocchi da cache Auto (copia della trascrizione già fatta) */
export async function quickAuto(S, file = 'h30.mp4', cacheId = '1953e98c1d40') {
  await loadVideo(S, file);
  const id = await S.ev('__reelfx.state.serverId');
  fsx.copyFileSync(E2E + `/../cache/${cacheId}_it.json`, E2E + `/../cache/${id}_it.json`);
  await S.p.click('#btnAuto');
  await S.p.waitForFunction('!__reelfx.state.busy && __reelfx.state.blocks.length', { timeout: 30000, polling: 300 });
}
