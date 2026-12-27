// Fotografie della copia di prova -> consegna/raw. uso: node shots.cjs a|b|c|d
const { open } = require('./app.cjs'), path = require('path'), R = path.resolve(__dirname, '../consegna/raw') + '/';
const V9 = path.resolve(__dirname, '../bgv/v916.webm');
const SONG = [
  { text: 'sto contando i soldi', start: 0.3, end: 2.5, templateId: 'slam' }, { text: 'figli della notte', start: 2.6, end: 4.8, templateId: 'gotico' },
  { text: 'non dormo mai', start: 4.9, end: 6.6, templateId: 'txt12' }, { text: 'occhi rossi', start: 6.7, end: 8.6, templateId: 'fuoco' }, { text: 'tutto oro', start: 8.7, end: 10.7, templateId: 'catena' }, { text: 'quando la notte è lunga', start: 10.8, end: 13.6, templateId: 'tunnel' },
];
const box = (L, si) => { const w = L.filter((l) => si(l)); return [Math.min(...w.map((l) => l.x0)), Math.min(...w.map((l) => l.y0)), Math.max(...w.map((l) => l.x1)), Math.max(...w.map((l) => l.y1))]; };
const cursor = (p, on = true) => p.evaluate((on) => { let c = document.querySelector('#fakeCur'); if (!c) { c = document.createElement('div'); c.id = 'fakeCur'; c.style.cssText = 'position:fixed;left:-50px;top:-50px;width:22px;height:30px;z-index:99999;pointer-events:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.7))'; c.innerHTML = '<svg width="22" height="30" viewBox="0 0 22 30"><path d="M2 1 L2 23 L7.4 18 L11 26.6 L14.8 25 L11.2 16.6 L18.6 16.6 Z" fill="#fff" stroke="#000" stroke-width="1.6" stroke-linejoin="round"/></svg>'; document.body.appendChild(c); window.addEventListener('pointermove', (e) => { c.style.left = e.clientX - 2 + 'px'; c.style.top = e.clientY - 1 + 'px'; }, true); } c.hidden = !on; }, on);
const look = (p) => p.evaluate(() => document.querySelector('#lookSec').scrollIntoView({ block: 'end' }));
const J = {
  // editor intero, preset nuovo sul video, griglia ferma sulle scritte
  async a() { const a = await open({ aspect: '9:16', video: V9, blocks: SONG, w: 1440, h: 900, dsf: 2 }); await a.stills(); await a.p.evaluate(() => { document.querySelector('#grid').scrollTop = 98 * 8 - 40; }); await a.seek(8.3); await a.shot(R + 'editor.png');
    await a.p.click('.tlblock >> nth=1'); await a.seek(4.4); await look(a.p); await a.p.click('#swatches .sw[data-v="#00c8ff"]'); await a.p.click('#segLook button[data-v="acc"]'); await a.p.click('#swatches .sw[data-v="#a020ff"]'); await a.shot(R + 'editor-clip.png'); console.log('a', a.errors.length); await a.close(); },
  // sezione nei tre casi
  async b() { const a = await open({ aspect: '9:16', video: V9, blocks: SONG, w: 1440, h: 1250, dsf: 2 }), sec = async (f) => { await look(a.p); await a.p.waitForTimeout(250); const s = await a.p.locator('#lookSec').boundingBox(); await a.p.screenshot({ path: R + f, clip: { x: s.x - 10, y: s.y + 6, width: s.width + 20, height: s.height - 12 } }); };
    await a.seek(1.9); await sec('sez-tutto.png'); await a.p.click('.tlblock >> nth=2'); await a.seek(6.2); await a.p.click('#swatches .sw[data-v="#22ff5e"]'); await a.p.click('.font-row[data-id="Montserrat800"]'); await sec('sez-clip.png');
    await a.p.click('.tlblock >> nth=0'); await a.seek(2.2); const L = await a.letters(0, 1.9), q = box(L, (l) => l.si >= 15); await a.drag(q[0] - 0.02, q[1] - 0.012, q[2] + 0.02, q[3] + 0.012); await a.p.click('#swatches .sw[data-v="#ffe600"]'); await sec('sez-lettere.png'); console.log('b', a.errors.length); await a.close();
    // pannello intero: posizione della sezione tra Opacità e Sottotitoli
  },
  // passi della selezione ad area, Helvetica in verticale
  async c() { const a = await open({ aspect: '9:16', video: V9, blocks: [{ text: 'sto contando i soldi', start: 0.3, end: 4, templateId: 'helvetica' }], w: 1100, h: 1000, dsf: 2 }), snap = (f) => a.p.waitForTimeout(150).then(() => a.p.locator('#stage').screenshot({ path: R + f }));
    await cursor(a.p); await a.seek(2.4); await snap('area1.png'); const L = await a.letters(0, 2.1), q = box(L, (l) => l.si >= 15);
    await a.drag(q[0] - 0.008, q[1] - 0.02, q[2] + 0.035, q[3] + 0.018, { hold: true }); await snap('area2.png'); await a.p.mouse.up(); await a.p.click('#swatches .sw[data-v="#ff1a1a"]'); await a.p.mouse.move(5, 5); await snap('area3.png');
    await a.p.click('.font-row[data-id="PlayfairI800"]'); await a.p.keyboard.press('Escape'); await a.p.keyboard.press('Escape'); await a.p.mouse.move(5, 5); await snap('area4.png'); console.log('c', a.errors.length); await a.close(); },
  // lo stesso su un preset vecchio, orizzontale
  async d() { const a = await open({ aspect: '16:9', blocks: [{ text: 'NON DORMO MAI', start: 0.3, end: 4, templateId: 'txt13', scale: 62 }], w: 1500, h: 1000, dsf: 2 }), snap = (f) => a.p.waitForTimeout(150).then(() => a.p.locator('#stage').screenshot({ path: R + f }));
    await cursor(a.p); await a.seek(3); await snap('old1.png'); const L = await a.letters(0, 2.7), q = box(L, (l) => l.si >= 4 && l.si < 9);
    await a.drag(q[0] - 0.02, q[1] + 0.03, q[2] + 0.025, q[3] - 0.03, { hold: true }); await snap('old2.png'); await a.p.mouse.up(); await a.p.click('#swatches .sw[data-v="#ff1a1a"]'); await a.p.mouse.move(5, 5); await snap('old3.png');
    await a.p.click('.font-row[data-id="PlayfairI800"]'); await a.p.keyboard.press('Escape'); await a.p.keyboard.press('Escape'); await a.p.mouse.move(5, 5); await snap('old4.png'); console.log('d', a.errors.length); await a.close(); },
};
J[process.argv[2]]().catch((e) => { console.log(String(e.stack || e).slice(0, 900)); process.exit(1); });
