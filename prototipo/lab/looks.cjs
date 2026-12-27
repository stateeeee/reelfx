// node looks.cjs out.png ids|a-b [cellW] : ogni riga un preset; colonne: di serie, tutto azzurro, solo parte colorata verde, font Montserrat, lettere scelte (2ª parola gialla in Playfair, 1ª lettera grande)
const { open } = require('./app.cjs'), fs = require('fs');
(async () => {
  const [, , out, sel, cw = 300, txt = ''] = process.argv, t0 = Date.now();
  const a = await open({ video: null, quiet: false });
  const d = await a.p.evaluate(async ([sel, cw, txt]) => {
    const E = window.__reelfx.deps.engine, B = await import('/js/layout/basic.js'), S = await import('/js/ui/state.js');
    const all = E.getTemplates(), FX = (await import('/js/engine/fx/index.js')).FX;
    let list; const m = /^(\d+)-(\d+)$/.exec(sel); if (m) list = all.filter((t) => t.n >= +m[1] && t.n <= +m[2]); else list = sel.split(',').map((x) => all.find((t) => t.id === x || String(t.n) === x) || { id: x, n: x, slotCount: 1, duration: FX.get(x).dur, name: x });
    const ch = Math.round(cw * 9 / 16), c = new OffscreenCanvas(cw * 5, (ch + 2) * list.length), x = c.getContext('2d'); x.fillStyle = '#223'; x.fillRect(0, 0, c.width, c.height);
    const looks = (text) => { const w = [...text.matchAll(/\S+/g)], k = w[Math.min(1, w.length - 1)], marks = {}; for (let i = 0; i < k[0].length; i++) marks[k.index + i] = { color: '#ffd400', font: 'PlayfairI800' }; if (w.length > 1) marks[0] = { scale: 1.6 };
      return [{}, { color: '#00c8ff' }, { acc: '#22ff5e', gfx: '#22ff5e' }, { font: 'Montserrat800' }, { marks }]; };
    const errs = [], ms = [];
    for (const [r, t] of list.entries()) {
      const text = txt || (FX.get(t.id)?.demo ?? 'non dormo mai più'), D = Math.max(2.4, t.duration);
      for (const [i, l] of looks(text).entries()) {
        try {
          const b = { text, ...Object.fromEntries(S.LOOK_KEYS.map((k) => [k, null])), ...l }, look = S.lookOf(b);
          const inst = E.createInstance(t.id, B.splitPieces(text, t.slotCount), { seed: 7, text, look }), pl = E.computePlacement(inst, 960, 540, 'center', 'center');
          const q = new OffscreenCanvas(960, 540), y = q.getContext('2d'); y.fillStyle = '#0a0a0e'; y.fillRect(0, 0, 960, 540);
          const T = E.restTime(inst, D, 1.2) + (E.isPlain(t.id) ? 0.3 : 0.05), t1 = performance.now(); E.drawInstance(y, inst, T, D, pl, { quality: 'preview' }); ms.push(performance.now() - t1);
          // riquadri delle lettere (solo ultima colonna, contorno sottile)
          if (i === 4) { y.lineWidth = 2; y.strokeStyle = 'rgba(90,170,255,.8)'; for (const L of E.letters(inst, T, D, pl)) { y.beginPath(); L.pts.forEach((p, k) => (k ? y.lineTo(...p) : y.moveTo(...p))); y.closePath(); y.stroke(); } }
          x.drawImage(q, i * cw, r * (ch + 2), cw - 2, ch);
        } catch (e) { errs.push(t.id + ' col ' + i + ': ' + (e.stack || e).toString().slice(0, 300)); }
      }
      x.fillStyle = '#fff'; x.font = '13px sans-serif'; x.fillText(`${t.n} ${t.name}`, 6, r * (ch + 2) + 15);
    }
    const u = new FileReader(); u.readAsDataURL(await c.convertToBlob({ type: 'image/png' })); await new Promise((r) => { u.onload = r; });
    return { url: u.result, errs };
  }, [sel, +cw, txt]);
  fs.writeFileSync(out, Buffer.from(d.url.split(',')[1], 'base64')); for (const e of d.errs) console.log(e);
  console.log('ok', out, d.errs.length, 'errori', Date.now() - t0, 'ms'); await a.close();
})();
