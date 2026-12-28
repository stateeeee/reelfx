// Test dell'app intera nel browser: server vero, Demucs e Whisper finti (server/tests/fake_ai.py), video generati con ffmpeg.
//   PYTHON=<python con requirements-lock> node --test tools/e2e/ui.test.cjs
// Servono Playwright e ffmpeg. Il Chromium di Playwright non legge H.264: i video di prova sono WebM.
// Con playwright-core e il Chrome del computer (anche su Windows): CHANNEL=chrome NODE_PATH=<cartella node_modules>
// Ogni test apre un profilo nuovo e pretende zero errori in console (comprese le violazioni della CSP).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { chromium } = (() => { try { return require('playwright'); } catch (_) { return require('playwright-core'); } })();

const ROOT = path.resolve(__dirname, '../..');
const WIN = process.platform === 'win32';
const PYTHON = process.env.PYTHON || path.join(ROOT, WIN ? '.venv/Scripts/python.exe' : '.venv/bin/python');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'reelfx-ui-'));
const WORK = path.join(TMP, 'work'), HOME = path.join(TMP, 'home'), SLOW = path.join(TMP, 'lento'), OUT = path.join(HOME, WIN ? 'Videos/ReelFX' : 'Movies/ReelFX');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const file = (n) => path.join(TMP, n);
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a.map(String)], { stdio: ['ignore', 'pipe', 'inherit'] });

function clip(name, { d = 4, size = '320x568', src = 'testsrc2', extra = [] } = {}) {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  ff('-f', 'lavfi', '-i', `${src}=s=${size}:r=24:d=${d}`, '-f', 'lavfi', '-i', `sine=f=440:d=${d}`,
    '-c:v', 'libvpx', '-b:v', '300k', '-deadline', 'realtime', '-cpu-used', 8, '-c:a', 'libopus', ...extra, file(name));
  return file(name);
}

let port, server, browser, ai;
async function startServer() {
  server = spawn(PYTHON, [path.join(ROOT, 'server/app.py')], {
    env: { ...process.env, REELFX_PORT: port, REELFX_WORK: WORK, REELFX_PY: ai, HOME, USERPROFILE: HOME, FAKE_AI_SLOW: SLOW },
    stdio: ['ignore', fs.openSync(file('server.log'), 'a'), fs.openSync(file('server.log'), 'a')],
  });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return; } catch (_) { /* non ancora */ }
    await sleep(100);
  }
  throw new Error('il server non parte:\n' + fs.readFileSync(file('server.log'), 'utf8'));
}
const stopServer = () => new Promise((r) => { if (!server || server.exitCode !== null) return r(); server.once('exit', r); server.kill(); });

before(async () => {
  fs.mkdirSync(HOME);
  ai = execFileSync(PYTHON, [path.join(ROOT, 'server/tests/fake_ai.py'), '--launcher', file('ai')], { encoding: 'utf8' }).trim();
  port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  await startServer();
  browser = await chromium.launch({ channel: process.env.CHANNEL, args: ['--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); await stopServer(); fs.rmSync(TMP, { recursive: true, force: true }); });

/** Apre l'app in un profilo nuovo. s(fn, arg) = valuta fn nella pagina. */
async function open(t, { hash = '#config', allow = [], picker = true } = {}) {
  allow.push(/willReadFrequently/, /GPU stall due to ReadPixels/);   // consigli di Chrome sulle prestazioni, non errori
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  // senza scheda video le sfocature "vetro" da sole occupano tutta la CPU: qui non si guarda l'aspetto
  await ctx.route('**/css/app.css', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: await res.text() + '\n*,*::before,*::after{backdrop-filter:none!important;filter:none!important;animation:none!important;transition:none!important}' });
  });
  // la finestra "Salva con nome" è del sistema e qui non si può usare: il file scelto sta nella memoria privata del browser
  await ctx.addInitScript((on) => {
    window.__picks = [];
    if (!on) { delete window.showSaveFilePicker; return; }
    window.showSaveFilePicker = async (o) => {
      window.__picks.push(o);
      if (window.__pickCancel) throw new DOMException('chiusa', 'AbortError');
      const h = await (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true });
      if (window.__pickBroken) h.createWritable = async () => { throw new DOMException('disco scollegato', 'NotFoundError'); };
      return h;
    };
  }, picker);
  const p = await ctx.newPage(), errors = [];
  /** File salvati con "Salva con nome": {nome: contenuto}. */
  p.saved = async () => Object.fromEntries((await p.evaluate(async () => {
    const out = [];
    for await (const [n, h] of (await navigator.storage.getDirectory()).entries()) {
      const u = new FileReader(); u.readAsDataURL(await h.getFile()); await new Promise((r) => { u.onload = r; });
      out.push([n, u.result.split(',')[1] || '']);
    }
    return out;
  })).map(([n, b]) => [n, Buffer.from(b, 'base64')]));
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  t.after(async () => { await ctx.close(); });
  p.st = (fn) => p.evaluate(`(${fn})(window.__reelfx.state)`);
  /** Aspetta che cond (s = stato dell'app) sia vera. Niente waitForFunction: usa eval nella pagina, che la CSP vieta. */
  p.until = async (cond, timeout = 20000) => {
    for (const end = Date.now() + timeout; ; await sleep(40)) {
      if (await p.evaluate(`(() => { const s = window.__reelfx?.state; return !!(window.__ready && (${cond})); })()`)) return;
      if (Date.now() > end) throw new Error(`attesa scaduta: ${cond}\nmessaggio: ${await p.msg()}\nerrori: ${errors.join(' | ')}`);
    }
  };
  p.load = async (f) => { await p.setInputFiles('#fileInput', f); await p.until(`s.video && !s.busy && s.video.name === ${JSON.stringify(path.basename(f))}`); };
  p.blocks = () => p.st((s) => s.blocks.map((b) => ({ id: b.id, text: b.text, start: b.start, end: b.end, t: b.templateId })));
  /** Export .mp4 › tutta la sequenza. */
  p.exp = async () => { await p.click('#btnExport'); await p.click('#expGo'); };
  p.msg = () => p.st((s) => s.msg?.text || '');
  await p.goto(`http://127.0.0.1:${port}/${hash}`);
  await p.until('s.serverOk');
  p.clean = () => assert.deepEqual(errors.filter((e) => !allow.some((r) => r.test(e))), [], 'errori in console');
  /** Video + testo + Start: arriva nell'editor con i sottotitoli. */
  p.make = async (f, text = 'sto contando i soldi, non mi fermo più, questa notte è nostra') => {
    await p.load(f); await p.fill('#cfgTxt', text); await p.click('#cfgStart');
    await p.until('!s.busy && s.blocks.length > 0');
    await p.waitForSelector('#app:not([hidden])');
  };
  return p;
}

test('testo manuale: sottotitoli allineati alla voce, editor senza errori', async (t) => {
  const p = await open(t);
  await p.make(clip('uno.webm'));
  const b = await p.blocks();
  assert.deepEqual(b.map((x) => x.text), ['sto contando i soldi', 'non mi fermo più', 'questa notte è nostra']);
  assert.ok(b.every((x, i) => x.t && x.end > x.start && (!i || x.start >= b[i - 1].end - 1e-6)), JSON.stringify(b));
  assert.match(await p.msg(), /3 sottotitoli generati e sincronizzati/);
  await p.click('.tlblock >> nth=1');
  await sleep(500);
  assert.ok(await p.st(() => window.__reelfx.perf.draws > 0));
  p.clean();
});

test('testo della canzone intera: restano solo le frasi cantate nel video, a tempo', async (t) => {
  const p = await open(t);
  const altre = (n) => Array.from({ length: 12 }, (_, i) => `riga ${n} mai cantata qui numero ${i}`).join('\n');
  let sent = null;
  p.on('request', (r) => { if (r.url().endsWith('/api/transcribe')) sent = r.postDataJSON(); });
  await p.make(clip('intera.webm'), `${altre('prima')}\nsto contando i soldi\nnon mi fermo più\nquesta notte è nostra\n${altre('dopo')}`);
  const b = await p.blocks();
  assert.deepEqual(b.map((x) => x.text), ['sto contando i soldi', 'non mi fermo più', 'questa notte è nostra']);
  const passo = await p.st((s) => s.video.duration / 13);   // voce finta: 13 parole equidistanti
  [0, 4, 8].forEach((k, i) => assert.ok(Math.abs(b[i].start - k * passo) < 0.25, JSON.stringify(b)));
  assert.match(await p.msg(), /3 frasi cantate in questo video, le altre 24 .* saltate/);
  assert.ok(sent && !sent.lyrics, 'il testo non va suggerito a Whisper');
  p.clean();
});

test('Ai Analysis: trascrizione, blocchi e testo', async (t) => {
  const p = await open(t);
  await p.load(clip('auto.webm'));
  await p.click('#cfgMode [data-mode=auto]');
  await p.click('#cfgRunAuto');
  await p.until('!s.busy && s.blocks.length > 0');
  assert.match(await p.st((s) => s.text), /^sto contando/);
  p.clean();
});

test('il testo scritto per un sottotitolo non finisce in quello cliccato dopo', async (t) => {
  const p = await open(t);
  await p.make(clip('campo.webm'));
  await p.click('.tlblock >> nth=0');
  await p.fill('#bText', 'riscritto io');
  await p.click('.tlblock >> nth=1');
  assert.deepEqual((await p.blocks()).map((x) => x.text), ['riscritto io', 'non mi fermo più', 'questa notte è nostra']);
  assert.equal(await p.inputValue('#bText'), 'non mi fermo più');
  // Inizio/Fine non scavalcano i vicini
  await p.fill('#bEnd', '99'); await p.press('#bEnd', 'Enter');
  const b = await p.blocks();
  assert.ok(b[1].end <= b[2].start + 1e-6, JSON.stringify(b));
  p.clean();
});

test('due video diversi con lo stesso nome non si sovrascrivono; il video riesportato riprende i sottotitoli', async (t) => {
  const p = await open(t);
  await p.make(clip('a/IMG_0001.webm', { d: 4 }), 'primo video');
  await p.load(clip('b/IMG_0001.webm', { d: 7, src: 'smptebars' }));
  assert.equal((await p.blocks()).length, 0, 'il secondo video parte vuoto');
  await p.click('[data-go=config]'); await p.fill('#cfgTxt', 'secondo video'); await p.click('#cfgStart');
  await p.until('!s.busy && s.blocks.length > 0');
  await p.load(file('a/IMG_0001.webm'));
  assert.deepEqual((await p.blocks()).map((x) => x.text), ['primo video']);
  await p.load(file('b/IMG_0001.webm'));
  assert.deepEqual((await p.blocks()).map((x) => x.text), ['secondo video']);
  await p.load(clip('c/IMG_0001.webm', { d: 4, src: 'yuvtestsrc' }));
  assert.deepEqual((await p.blocks()).map((x) => x.text), ['primo video']);
  assert.match(await p.msg(), /stesso nome e la stessa durata/);
  p.clean();
});

test('Rimuovi e poi un altro video: ognuno ritrova il suo testo; quello scritto prima di caricare resta', async (t) => {
  const p = await open(t);
  await p.make(clip('uno.webm'), 'testo di uno');
  await p.load(clip('due.webm', { d: 6 })); await p.click('[data-go=config]');
  await p.fill('#cfgTxt', 'testo di due'); await p.click('#cfgStart'); await p.until("!s.busy && s.blocks[0]?.text === 'testo di due'");
  await p.load(file('uno.webm'));
  await p.click('[data-go=config]');
  await p.click('#cfgRemove');
  await p.load(file('due.webm'));
  assert.equal(await p.inputValue('#cfgTxt'), 'testo di due');
  await p.click('#cfgRemove');
  await p.fill('#cfgTxt', 'scritto senza video');
  await p.load(file('uno.webm'));
  assert.equal(await p.inputValue('#cfgTxt'), 'scritto senza video');
  p.clean();
});

test('Elimina e Importa script si annullano con Ctrl+Z', async (t) => {
  const p = await open(t);
  await p.click('#cfgTxt'); await p.keyboard.type('una strofa scritta a mano');
  await p.click('#cfgClearText');
  assert.equal(await p.inputValue('#cfgTxt'), '');
  await p.keyboard.press('Control+z');
  assert.equal(await p.inputValue('#cfgTxt'), 'una strofa scritta a mano');
  fs.writeFileSync(file('testo.txt'), 'prima riga\nseconda riga\n');
  await p.setInputFiles('#txtFileInput', file('testo.txt'));
  await p.until("s.text === 'prima riga,\\nseconda riga'");
  await p.keyboard.press('Control+z');
  assert.equal(await p.st((s) => s.text), 'una strofa scritta a mano');
  p.clean();
});

test('Importa script: DOCX, PDF e file senza testo', async (t) => {
  const p = await open(t, { allow: [/standardFontDataUrl/] });   // pdf.js: servono solo per disegnare, non per il testo
  execFileSync(PYTHON, ['-c', `
import sys, zipfile
d = sys.argv[1]
def docx(name, body):
    with zipfile.ZipFile(f'{d}/{name}', 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '</w:body></w:document>')
docx('testo.docx', ''.join(f'<w:p><w:r><w:t>{r}</w:t></w:r></w:p>' for r in ('notte fonda', 'città accesa')))
docx('bomba.docx', '<w:p>' + ' ' * 60_000_000 + '</w:p>')
def pdf(name, stream):
    objs = [b'<</Type/Catalog/Pages 2 0 R>>', b'<</Type/Pages/Kids[3 0 R]/Count 1>>',
            b'<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
            b'<</Length %d>>stream\\n%s\\nendstream' % (len(stream), stream), b'<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
    out, pos = b'%PDF-1.4\\n', []
    for i, o in enumerate(objs, 1):
        pos.append(len(out)); out += b'%d 0 obj' % i + o + b'endobj\\n'
    x = len(out)
    out += b'xref\\n0 6\\n0000000000 65535 f \\n' + b''.join(b'%010d 00000 n \\n' % q for q in pos) + b'trailer<</Size 6/Root 1 0 R>>\\nstartxref\\n%d\\n%%%%EOF' % x
    open(f'{d}/{name}', 'wb').write(out)
pdf('testo.pdf', b'BT /F1 20 Tf 20 200 Td (riga uno) Tj 0 -40 Td (riga due) Tj ET')
pdf('vuoto.pdf', b'')
`, TMP]);
  await p.setInputFiles('#txtFileInput', file('testo.docx'));
  await p.until("s.text === 'notte fonda,\\ncittà accesa'");
  await p.setInputFiles('#txtFileInput', file('testo.pdf'));
  await p.until("s.text === 'riga uno,\\nriga due'");
  await p.setInputFiles('#txtFileInput', file('vuoto.pdf'));
  await p.until("/non c'è testo da importare/.test(s.msg?.text)");
  await p.setInputFiles('#txtFileInput', file('bomba.docx'));
  await p.until("/troppo grande/.test(s.msg?.text)");
  assert.equal(await p.st((s) => s.text), 'riga uno,\nriga due');
  p.clean();
});

test('Annulla durante l\'analisi: i sottotitoli restano com\'erano e il processo si ferma', async (t) => {
  const p = await open(t);
  await p.make(clip('annulla.webm', { d: 5 }), 'prima versione');
  const prima = await p.blocks();
  await p.click('[data-go=config]');
  await p.setInputFiles('#audioFileInput', (ff('-f', 'lavfi', '-i', 'sine=f=300:d=5', file('brano.wav')), file('brano.wav')));   // nuovo audio: niente cache
  await p.until("s.audioUpload === 'ok'");
  fs.writeFileSync(SLOW, '');
  t.after(() => fs.rmSync(SLOW, { force: true }));
  await p.click('#cfgOpenEditor');   // Rigenera da capo
  await p.waitForSelector('#cfgCancel:not([hidden])');
  while (!fs.existsSync(SLOW + '.pid')) await sleep(50);
  const pid = Number(fs.readFileSync(SLOW + '.pid', 'utf8'));
  await p.click('#cfgCancel');
  await p.until('!s.busy');
  assert.match(await p.msg(), /Analisi annullata/);
  assert.deepEqual(await p.blocks(), prima);
  await sleep(300);
  assert.throws(() => process.kill(pid, 0), 'processo ancora vivo');
  p.clean();
});

test('traccia audio separata: vince l\'ultima scelta; rimossa, torna l\'audio del video', async (t) => {
  const p = await open(t);
  await p.load(clip('audio.webm', { d: 3 }));
  for (const [n, f] of [['prima.wav', 300], ['seconda.wav', 600]]) ff('-f', 'lavfi', '-i', `sine=f=${f}:d=6`, file(n));
  await p.setInputFiles('#audioFileInput', file('prima.wav'));
  await p.setInputFiles('#audioFileInput', file('seconda.wav'));
  await p.until("s.audio?.name === 'seconda.wav' && s.audioUpload === 'ok'");
  const id = await p.st((s) => s.serverId), dir = path.join(WORK, 'uploads', id);
  const tracks = () => fs.readdirSync(dir).filter((n) => n.startsWith('extaudio'));
  assert.equal(tracks().length, 1);
  assert.deepEqual(fs.readFileSync(path.join(dir, tracks()[0])), fs.readFileSync(file('seconda.wav')));
  await p.click('#cfgAudioRemove');
  await p.until("!s.audio && s.audioUpload === 'none'");
  await sleep(500);
  assert.equal(tracks().length, 0);
  p.clean();
});

test('export: file salvato, modifiche bloccate durante, Annulla pulisce il server', async (t) => {
  const p = await open(t, { allow: [/404/] });   // i frame già in viaggio quando si annulla vengono rifiutati
  await p.click('[data-aspect=custom]');   // dimensioni del video di prova: più veloce del Full HD
  await p.make(clip('export.webm', { d: 2 }), 'esporta questo');
  await p.exp();
  await p.until('s.exporting');
  const id = (await p.blocks())[0].id;
  await p.click('.tlblock'); await p.keyboard.press('Delete');
  await p.click('#bDelete');
  assert.match(await p.msg(), /Export in corso/);
  assert.equal((await p.blocks())[0]?.id, id);
  await p.until('!s.exporting', 90000);
  assert.match(await p.textContent('#expStatus'), /Export completato \(\d+ frame\)\. Salvato come export_reel_320x568\.mp4 nella cartella che hai scelto/);
  const saved = await p.saved(), out = file('salvato.mp4');
  assert.deepEqual(Object.keys(saved), ['export_reel_320x568.mp4']);
  fs.writeFileSync(out, saved['export_reel_320x568.mp4']);
  await sleep(300);
  assert.deepEqual(fs.readdirSync(path.join(WORK, 'export')), [], 'copia rimasta sul server');
  assert.ok(await p.isHidden('#expLink'));
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,nb_frames', '-of', 'json', out]));
  assert.deepEqual(probe.streams.map((s) => s.codec_name).sort(), ['aac', 'h264']);
  assert.equal(probe.streams.find((s) => s.width).nb_frames, '48');
  // finestra "Salva con nome" chiusa: non succede niente
  await p.evaluate(() => { window.__pickCancel = true; });
  await p.exp();
  await p.until('!s.exporting');
  assert.match(await p.textContent('#expStatus'), /Export completato/);
  assert.equal((await p.evaluate(() => window.__picks)).length, 2);
  // annullato: niente file vuoto nella cartella scelta
  await p.evaluate(() => { window.__pickCancel = false; document.querySelector('#expStatus').textContent = ''; });
  await p.evaluate(async () => { await (await navigator.storage.getDirectory()).removeEntry('export_reel_320x568.mp4'); });
  await p.exp();
  await p.waitForSelector('#btnCancel:not([hidden])');
  await p.click('#btnCancel');
  await p.until('!s.exporting');
  assert.equal(await p.textContent('#expStatus'), 'Export annullato.');
  await sleep(500);
  assert.deepEqual(await p.saved(), {});
  assert.deepEqual(fs.readdirSync(path.join(WORK, 'export')), [], 'frame rimasti sul server');
  p.clean();
});

test('export: cartella scelta non scrivibile, il video resta scaricabile', async (t) => {
  const p = await open(t);
  await p.click('[data-aspect=custom]');
  await p.make(clip('disco.webm', { d: 1 }), 'salvami lo stesso');
  await p.evaluate(() => { window.__pickBroken = true; });
  await p.exp();
  await p.until('!s.exporting', 60000);
  assert.match(await p.textContent('#expStatus'), /Non riesco a salvare disco_reel_320x568\.mp4 dove hai scelto .*: scarica il video/);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#expLink')]);
  assert.equal(dl.suggestedFilename(), 'disco_reel_320x568.mp4');
  assert.ok(fs.statSync(await dl.path()).size > 1000);
  assert.deepEqual(await p.saved(), {});
  p.clean();
});

test('export senza "Salva con nome" (Safari, Firefox): va in Movies/ReelFX', async (t) => {
  const p = await open(t, { picker: false });
  await p.click('[data-aspect=custom]');
  await p.make(clip('altrove.webm', { d: 1 }), 'cartella di sempre');
  await p.exp();
  await p.until('!s.exporting', 60000);
  assert.match(await p.textContent('#expStatus'), /Salvato in (~\/Movies\/|Video\\)ReelFX come altrove_reel_320x568\.mp4/);
  assert.ok(fs.statSync(path.join(OUT, 'altrove_reel_320x568.mp4')).size > 1000);
  p.clean();
});

test('il server perde il video e poi si cambia traccia audio: l\'export ricarica tutto da solo', async (t) => {
  const p = await open(t, { allow: [/404/] });
  await p.click('[data-aspect=custom]');
  await p.make(clip('perso.webm', { d: 1 }), 'ci sono ancora');
  for (const n of fs.readdirSync(path.join(WORK, 'uploads'))) fs.rmSync(path.join(WORK, 'uploads', n), { recursive: true });
  await p.click('[data-go=config]');
  ff('-f', 'lavfi', '-i', 'sine=f=500:d=1', file('altra.wav'));
  await p.setInputFiles('#audioFileInput', file('altra.wav'));
  await p.until("s.audioUpload === 'error'");
  await p.click('#cfgStart');   // Apri l'editor
  await p.exp();
  await p.until('!s.exporting', 60000);
  assert.match(await p.textContent('#expStatus'), /Export completato/);
  assert.equal(await p.st((s) => s.audioUpload), 'ok');
  p.clean();
});

test('WebM senza durata, video senza immagini, file rotto', async (t) => {
  const p = await open(t);
  fs.writeFileSync(file('registrato.webm'), execFileSync('ffmpeg', ['-v', 'error', '-i', clip('intero.webm', { d: 3 }), '-c', 'copy', '-f', 'webm', '-live', '1', 'pipe:1'], { maxBuffer: 1 << 28 }));
  await p.load(file('registrato.webm'));
  assert.ok(Math.abs(await p.st((s) => s.video.duration) - 3) < 0.2, 'durata');
  ff('-f', 'lavfi', '-i', 'sine=f=440:d=2', '-c:a', 'libopus', file('solo-audio.webm'));
  fs.writeFileSync(file('rotto.mp4'), 'non sono un video');
  for (const n of ['solo-audio.webm', 'rotto.mp4']) {
    await p.setInputFiles('#fileInput', file(n));
    await p.until("/codec non supportato/.test(s.msg?.text) && !s.busy");
    assert.equal(await p.st((s) => s.video.name), 'registrato.webm', 'resta il video di prima');
    await p.click('#cfgMode [data-mode=manual]');
  }
  p.clean();
});

test('timeline: riquadro, Shift+clic, copia e incolla, annulla', async (t) => {
  const p = await open(t);
  await p.make(clip('copia.webm', { d: 12 }));
  await p.evaluate(async () => {
    const A = await import('/js/ui/actions.js'), b = window.__reelfx.state.blocks;
    A.setBlocks(b.map((x, i) => ({ ...x, start: 1 + i * 1.5, end: 2 + i * 1.5, scale: 60 + i })));   // 1–2, 2.5–3.5, 4–5
  });
  const box = await p.locator('#tlTrack').boundingBox(), x = (sec) => box.x + sec / 12 * box.width, y = box.y + box.height - 8;
  const sel = () => p.st((s) => s.blocks.map((b, i) => (s.selected.includes(b.id) ? i : -1)).filter((i) => i >= 0));
  const band = async (a, b) => { await p.mouse.move(x(a), y); await p.mouse.down(); await p.mouse.move(x((a + b) / 2), y - 20); await p.mouse.move(x(b), y - 30); await p.mouse.up(); };
  await band(3, 6);
  assert.deepEqual(await sel(), [1, 2]);
  assert.equal(await p.locator('.tlblock.sel').count(), 2);
  assert.ok(await p.isHidden('#tlBand')); assert.ok(await p.isHidden('#blockEd'));
  assert.match(await p.textContent('#scopeHint'), /2 blocchi selezionati/);
  await p.keyboard.down('Shift'); await p.click('.tlblock >> nth=0'); await p.click('.tlblock >> nth=1'); await p.keyboard.up('Shift');
  assert.deepEqual(await sel(), [0, 2]);
  await band(3, 6);
  await p.keyboard.press('Control+c');
  assert.match(await p.textContent('#tlToast'), /2 sottotitoli copiati/);
  await p.mouse.click(x(7), y);   // clic nel vuoto: testina, e via la selezione multipla
  assert.deepEqual(await sel(), []);
  await p.keyboard.press('Control+v');
  let b = await p.blocks();
  assert.deepEqual(b.map((q) => q.text), ['sto contando i soldi', 'non mi fermo più', 'questa notte è nostra', 'non mi fermo più', 'questa notte è nostra']);
  near(b[3].start, 7, 0.05, 'incollato alla testina'); near(b[4].start - b[3].start, 1.5, 1e-6, 'stessa distanza'); near(b[4].end - b[4].start, 1, 1e-6, 'stessa durata');
  assert.equal(b[3].t, b[1].t); assert.notEqual(b[3].id, b[1].id);
  assert.deepEqual(await p.st((s) => s.blocks.map((q) => q.scale)), [60, 61, 62, 61, 62]);
  assert.deepEqual(await sel(), [3, 4]);
  // i comandi valgono per tutti i selezionati, con un solo passo di annulla
  await p.click('#grid .card >> nth=6');
  b = await p.blocks(); assert.ok(b[3].t === b[4].t && b[3].t !== b[0].t);
  await p.click('#segPos [data-v=top]');
  assert.deepEqual(await p.st((s) => s.blocks.map((q) => q.position || null)), [null, null, null, 'top', 'top']);
  await p.keyboard.press('Control+z'); await p.keyboard.press('Control+z');
  assert.equal((await p.blocks())[4].t, b[2].t);
  // sopra un altro: gli cede il posto; Canc toglie i selezionati
  await p.click('.tlblock >> nth=0'); await p.keyboard.press('Control+c');
  await p.mouse.click(x(4.5), y); await p.keyboard.press('Control+v');
  b = await p.blocks();
  assert.ok(b.every((q, i) => !i || q.start >= b[i - 1].end - 1e-6), JSON.stringify(b)); near(b[2].end, 4.5, 0.05, 'blocco coperto');
  await band(6, 11); await p.keyboard.press('Delete');
  assert.equal((await p.blocks()).length, 4);
  await p.keyboard.press('Control+z');
  assert.equal((await p.blocks()).length, 6);
  // dai secondi in alto si trascina la testina; nei campi di testo ⌘C/⌘V restano quelli del testo
  await p.mouse.move(x(2), box.y - 8); await p.mouse.down(); await p.mouse.move(x(5), box.y - 8); await p.mouse.up();
  near(await p.evaluate(() => document.querySelector('body > video').currentTime), 5, 0.1, 'testina');
  await p.click('.tlblock >> nth=0'); await p.click('#bText'); await p.keyboard.press('Control+v');
  assert.equal((await p.blocks()).length, 6);
  p.clean();
});

test('export di una parte: finestra, riquadro, campi e file della durata giusta', async (t) => {
  const p = await open(t);
  let sent = null;
  p.on('request', (r) => { if (r.url().endsWith('/api/export/start')) sent = r.postDataJSON(); });
  await p.click('[data-aspect=custom]');
  await p.make(clip('parte.webm', { d: 20, size: '160x284' }));
  const pos = () => p.evaluate(() => document.querySelector('body > video').currentTime), val = (s) => p.inputValue(s);
  await p.evaluate(async () => { (await import('/js/ui/stage.js')).seek(3); });
  await sleep(200);
  await p.click('#btnExport');
  assert.ok(await p.isHidden('#expPart'));
  await p.click('#expMode [data-v=part]');
  assert.deepEqual([await val('#expFrom'), await val('#expTo')], ['0:03.00', '0:18.00'], '15 s dalla testina');
  assert.ok(await p.isDisabled('#expLen [data-v="30"]'));
  // riquadro trascinato: non esce dal video; il bordo cambia la durata
  const s = await p.locator('#expStrip').boundingBox(), drag = async (a, b) => { await p.mouse.move(a, s.y + 30); await p.mouse.down(); await p.mouse.move((a + b) / 2, s.y + 30); await p.mouse.move(b, s.y + 30); await p.mouse.up(); };
  await drag(s.x + s.width / 2, s.x + s.width);
  assert.match(`${await val('#expFrom')} ${await val('#expTo')}`, /^0:05\.0\d 0:20\.0\d$/);
  await drag(s.x + s.width - 4, s.x + s.width / 2);
  assert.equal(await p.getAttribute('#expLen .on', 'data-v'), 'free');
  near(await p.evaluate(() => parseFloat(document.querySelector('#expWin').style.width)), 25, 1.5, 'larghezza %');
  // annulla: niente export, testina dov'era
  await p.keyboard.press('Escape'); await sleep(200);
  assert.equal(await p.st((q) => q.exporting), false); near(await pos(), 3, 0.05, 'testina');
  // campi
  await p.click('#btnExport');
  await p.fill('#expFrom', '7'); await p.press('#expFrom', 'Enter');
  await p.fill('#expTo', '0:08,5'); await p.press('#expTo', 'Enter');
  assert.equal(await p.textContent('#expDur'), 'Durata · 1.5 s');
  await p.click('#expGo');
  await p.until('s.exporting'); await p.until('!s.exporting', 60000);
  assert.match(await p.textContent('#expStatus'), /Export completato \(36 frame\).*parte_reel_160x284_7-9s\.mp4/);
  assert.equal(sent.start, 7); assert.equal(sent.duration, 1.5);
  fs.writeFileSync(file('parte.mp4'), Object.values(await p.saved())[0]);
  const out = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,nb_frames:format=duration', '-of', 'json', file('parte.mp4')]));
  assert.equal(out.streams.find((q) => q.codec_name === 'h264').nb_frames, '36'); near(Number(out.format.duration), 1.5, 0.05, 'durata');
  p.clean();
});

test('server riavviato: il video si ricarica da solo e l\'export riesce', async (t) => {
  const p = await open(t, { allow: [/ERR_CONNECTION_REFUSED|Failed to load resource/] });
  await p.click('[data-aspect=custom]');
  await p.make(clip('riavvio.webm', { d: 1 }), 'ancora qui');
  await stopServer(); await startServer();
  await p.exp();
  await p.until('!s.exporting', 60000);
  assert.match(await p.textContent('#expStatus'), /Export completato/);
  p.clean();
});

/** Video di 6 s con 2 s di sigla e poi il brano; il brano da solo è in <name>.wav (rumori: si riconoscono tra loro). */
function withIntro(name) {
  const noise = (seed, d) => ['-f', 'lavfi', '-i', `anoisesrc=d=${d}:seed=${seed}:r=48000:a=0.5`];
  ff(...noise(2, 4), file(`${name}.wav`));
  ff('-f', 'lavfi', '-i', 'testsrc2=s=320x568:r=24:d=6', ...noise(1, 2), '-i', file(`${name}.wav`), '-filter_complex', '[1:a][2:a]concat=n=2:v=0:a=1[a]',
    '-map', '0:v', '-map', '[a]', '-c:v', 'libvpx', '-b:v', '300k', '-deadline', 'realtime', '-cpu-used', 8, '-c:a', 'libopus', file(`${name}.webm`));
  return [file(`${name}.webm`), file(`${name}.wav`)];
}
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} invece di ${b}`);

test('video con la sigla e canzone separata: audio, anteprima, sottotitoli ed export partono con la canzone', async (t) => {
  const p = await open(t), [video, song] = withIntro('sigla');
  const sent = [];
  p.on('request', (r) => { if (/\/api\/(transcribe|export\/start)$/.test(r.url())) sent.push(r.postDataJSON()); });
  await p.click('[data-aspect=custom]');
  await p.load(video);
  await p.setInputFiles('#audioFileInput', song);
  await p.until("s.audioUpload === 'ok'");
  near(await p.st((s) => s.audio.offset), 2, 0.02, 'inizio della canzone');
  near(Number(await p.inputValue('#cfgAudioOffset')), 2, 0.02, 'casella');
  await p.fill('#cfgTxt', 'sto contando i soldi, non mi fermo più, questa notte è nostra');
  await p.click('#cfgStart');
  await p.until('!s.busy && s.blocks.length === 3');
  near((await p.blocks())[0].start, 2, 0.15, 'primo sottotitolo');
  // anteprima: sulla sigla si sente il video, poi la canzone al punto giusto
  const at = (sec) => p.evaluate(async (sec) => {
    const v = document.querySelector('body > video'), a = document.querySelector('body > audio:not([id])');
    v.pause(); v.currentTime = sec;
    await new Promise((r) => setTimeout(r, 400));
    return { muted: v.muted, song: a.currentTime };
  }, sec);
  assert.equal((await at(1)).muted, false);
  const dopo = await at(3.5);
  assert.equal(dopo.muted, true);
  near(dopo.song, 1.5, 0.15, 'canzone in anteprima');
  await p.exp();
  await p.until('s.exporting'); await p.until('!s.exporting', 90000);
  near(sent.at(-1).audioOffset, 2, 0.02, 'canzone nell\'export');
  assert.equal(sent.at(-1).videoAudio, true);
  p.clean();
});

test('secondo della canzone scritto a mano: i sottotitoli lo seguono, resta salvato, vuoto torna automatico', async (t) => {
  const p = await open(t), [video, song] = withIntro('mano');
  const audio = async () => { await p.setInputFiles('#audioFileInput', song); await p.until("s.audioUpload === 'ok'"); };
  const write = async (v) => { await p.fill('#cfgAudioOffset', v); await p.press('#cfgAudioOffset', 'Tab'); };
  await p.load(video); await audio();
  await p.fill('#cfgTxt', 'sto contando i soldi, non mi fermo più');
  await p.click('#cfgStart'); await p.until('!s.busy && s.blocks.length === 2');
  await p.click('[data-go=config]');
  await write('3');
  assert.match(await p.msg(), /Rigenera da capo/);
  await p.click('#cfgOpenEditor'); await p.until('!s.busy && s.blocks[0]?.start > 2.7');
  near((await p.blocks())[0].start, 3, 0.15, 'primo sottotitolo');
  await p.click('[data-go=config]');
  await p.click('#cfgAudioRemove'); await p.until('!s.audio');
  await audio();
  near(await p.st((s) => s.audio.offset), 3, 0.001, 'valore salvato');
  await write('');
  near(await p.st((s) => s.audio.offset), 2, 0.02, 'di nuovo automatico');
  p.clean();
});

test('Whisper non funziona: il testo incollato va dove c\'è voce, con un avviso; Ai Analysis dà un errore', async (t) => {
  const p = await open(t), [video, song] = withIntro('rotto');
  fs.writeFileSync(SLOW + '.rotto', '');
  t.after(() => fs.rmSync(SLOW + '.rotto', { force: true }));
  await p.load(video);
  await p.setInputFiles('#audioFileInput', song); await p.until("s.audioUpload === 'ok'");
  await p.fill('#cfgTxt', 'sto contando i soldi, non mi fermo più');
  await p.click('#cfgStart'); await p.until('!s.busy && s.blocks.length === 2');
  assert.match(await p.msg(), /non si sono potute riconoscere/);
  assert.equal(await p.st((s) => s.msg.kind), 'warn');
  assert.ok((await p.blocks())[0].start >= 1.9, 'mai sulla sigla');
  await p.click('[data-go=config]'); await p.click('#cfgMode [data-mode=auto]');
  await p.click('#cfgOpenEditor');
  await p.until("!s.busy && /non riuscita/.test(s.msg?.text)");
  assert.equal((await p.blocks()).length, 2, 'i sottotitoli di prima restano');
  p.clean();
});

test('59 preset: Helvetica prima, i nuovi grandi come i 22 del plugin, tutti si disegnano', async (t) => {
  const p = await open(t);
  await p.make(clip('preset.webm'), 'non dormo mai più');
  const cards = await p.$$eval('#grid .card', (l) => l.map((c) => [c.dataset.id, c.querySelector('b').textContent, c.querySelector('img').getAttribute('src')]));
  assert.equal(cards.length, 59);
  assert.deepEqual([cards[0][1], cards[1][0], cards[1][1], cards[22][0], cards[22][1], cards[23][1], cards[49][1], cards[58][1]], ['1 · Helvetica', 'txt1', '2', 'txt22', '23', '24 · Slam', '50 · Parola', '59 · Cerchiato']);
  for (const [, , src] of cards) assert.ok(fs.existsSync(path.join(ROOT, 'web', src)), src);
  const r = await p.evaluate(async () => {
    const E = window.__reelfx.deps.engine, { splitPieces } = await import('/js/layout/index.js');
    const TXT = ['SOLDI', 'NON DORMO', 'BRUCIO LA NOTTE', 'OCCHI ROSSI STANOTTE', 'STO CONTANDO TUTTI QUESTI SOLDI'], out = {}, empty = [], big = [];
    const c = new OffscreenCanvas(270, 480), x = c.getContext('2d', { willReadFrequently: true });
    for (const T of E.getTemplates()) {
      out[T.id] = TXT.map((s) => {
        const i = E.createInstance(T.id, splitPieces(s, T.slotCount), { seed: 7, text: s }), pl = E.computePlacement(i, 1080, 1920), m = new Map();
        if (pl.bbox.w > 0.901 * 1080) big.push(T.id);
        // area delle lettere (larghezza × altezza), una volta sola anche se il preset le ripete
        for (const q of E.letters(i, E.restTime(i, 3, 0.4) + 0.02, 3, pl)) { const d = (a, b) => Math.hypot(q.pts[a][0] - q.pts[b][0], q.pts[a][1] - q.pts[b][1]); m.set(q.si, Math.max(m.get(q.si) || 0, d(0, 1) * d(1, 2))); }
        return Math.sqrt([...m.values()].reduce((a, b) => a + b, 0));
      });
      const i = E.createInstance(T.id, splitPieces('non dormo mai più', T.slotCount), { seed: 7, text: 'non dormo mai più' }), pl = E.computePlacement(i, 270, 480);
      for (const D of [0.6, 3]) { x.clearRect(0, 0, 270, 480); x.save(); E.drawInstance(x, i, E.restTime(i, D, 0.3) + 0.1, D, pl, { quality: 'preview' }); x.restore(); if (!x.getImageData(0, 0, 270, 480).data.some((v, k) => k % 4 === 3 && v > 200)) empty.push(T.id + ' ' + D); }
    }
    return { out, empty, big };
  });
  assert.deepEqual(r.empty, [], 'preset vuoti'); assert.deepEqual(r.big, [], 'oltre il 90% del fotogramma');
  const med = (l) => { const s = [...l].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
  const ids = Object.keys(r.out), old = ids.filter((k) => /^txt/.test(k)), fresh = ids.filter((k) => !/^txt/.test(k) && k !== 'parola');   // parola: una alla volta
  for (let i = 0; i < 5; i++) {
    const o = med(old.map((k) => r.out[k][i]));
    near(med(fresh.map((k) => r.out[k][i])) / o, 1, 0.08, `grandezza mediana, testo ${i}`);
    for (const k of fresh) near(r.out[k][i] / o, 1, 0.2, `grandezza di ${k}, testo ${i}`);
  }
  p.clean();
});

test('Font e colori: tutto il video, una clip, la parte colorata, un\'area di lettere; resta salvato e si annulla', async (t) => {
  const p = await open(t), f = clip('look.webm', { d: 6 });
  await p.make(f, 'sto contando i soldi, non mi fermo più');
  assert.ok((await p.blocks()).every((b) => b.t !== 'helvetica'), 'Helvetica non esce a caso');
  const order = await p.$$eval('#app section h3', (l) => l.map((h) => h.textContent.trim()));
  const at = (re) => order.findIndex((x) => re.test(x));
  assert.ok(at(/^Opacit/) < at(/^Font e colori/) && at(/^Font e colori/) < at(/^(Blocco|Sottotitoli)/), order.join(' | '));
  const S = () => p.st((s) => ({ g: [s.color, s.font, s.acc], b: s.blocks.map((b) => ({ c: b.color ?? null, a: b.acc ?? null, m: b.marks ?? null, t: b.templateId })), l: s.letters }));
  const sw = (hex) => p.click(`#swatches [data-v="${hex}"]`);
  // Helvetica senza selezione = tutti
  await p.keyboard.press('Escape');
  await p.click('#grid [data-id=helvetica]');
  assert.ok((await S()).b.every((b) => b.t === 'helvetica')); assert.match(await p.msg(), /Tutti i sottotitoli sono in Helvetica/);
  await p.keyboard.press('Control+z');
  assert.ok((await S()).b.every((b) => b.t !== 'helvetica'));
  // tutto il video, poi una clip sola
  await sw('#00c8ff'); await p.click('#fontList [data-id=Montserrat800]');
  assert.deepEqual((await S()).g, ['#00c8ff', 'Montserrat800', null]);
  await p.click('.tlblock >> nth=0'); await p.click('#grid [data-id=txt1]'); await sw('#ff1a1a');
  let s = await S(); assert.deepEqual([s.g[0], s.b[0].c, s.b[1].c], ['#00c8ff', '#ff1a1a', null]);
  // area sulla seconda parola della clip
  const area = async (from, to) => {
    const r = await p.evaluate(async ([a, z]) => {
      const { lettersOf } = await import('/js/ui/render.js'), { seek } = await import('/js/ui/stage.js'), st = window.__reelfx.state, b = st.blocks[0], c = document.querySelector('#stage');
      seek(b.start + 0.05); await new Promise((q) => setTimeout(q, 300));
      st.posing = b.id; const L = lettersOf(b, c.width, c.height, b.start + 0.05).filter((q) => q.si >= a && q.si <= z).flatMap((q) => q.pts); st.posing = null;
      const R = c.getBoundingClientRect(), k = R.width / c.width, X = L.map((q) => q[0] * k + R.left), Y = L.map((q) => q[1] * k + R.top);
      return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)];
    }, [from, to]);
    await p.mouse.move(r[0] + 1, r[1] + 1); await p.mouse.down(); await p.mouse.move((r[0] + r[2]) / 2, r[3] - 3); await p.mouse.move(r[2] - 1, r[3] - 1); await p.mouse.up();
  };
  await area(4, 11);
  s = await S(); assert.deepEqual(s.l?.si, [4, 5, 6, 7, 8, 9, 10, 11], 'lettere di "contando"');
  assert.equal(await p.textContent('#lookWho'), '8 lettere'); assert.equal(await p.textContent('#lookWhat'), 'contando');
  await sw('#ffe600'); await p.click('#fontList [data-id=Anton]'); await p.fill('#valScale', '70'); await p.press('#valScale', 'Enter');
  s = await S(); assert.equal(Object.keys(s.b[0].m).length, 8); assert.equal(s.b[0].m[4].color, '#ffe600'); assert.equal(s.b[0].m[4].font, 'Anton'); near(s.b[0].m[4].scale, 1.55, 0.02, 'scala delle lettere');
  assert.equal(s.b[0].c, '#ff1a1a'); assert.equal(await p.st((q) => q.blocks[0].scale ?? null), null, 'la scala della clip non cambia');
  // parte colorata: le lettere scelte a mano tengono il loro colore
  await p.keyboard.press('Escape'); assert.equal((await S()).l, null);
  await p.click('#segLook [data-v=acc]'); await sw('#22ff5e');
  s = await S(); assert.deepEqual([s.b[0].c, s.b[0].a, s.b[0].m[4].color], ['#ff1a1a', '#22ff5e', '#ffe600']);
  // i tre colori si vedono davvero insieme sul fotogramma
  const px = await p.evaluate(async () => {
    const { drawOverlay } = await import('/js/ui/render.js'), b = window.__reelfx.state.blocks[0], c = new OffscreenCanvas(540, 960), x = c.getContext('2d', { willReadFrequently: true });
    drawOverlay(x, 540, 960, (b.start + b.end) / 2, 'final');
    const d = x.getImageData(0, 0, 540, 960).data, n = {}; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 250) { const k = [d[i], d[i + 1], d[i + 2]].join(); n[k] = (n[k] || 0) + 1; }
    return ['255,26,26', '34,255,94', '255,230,0'].map((k) => n[k] || 0);
  });
  assert.ok(px.every((n) => n > 40), 'rosso, verde e giallo: ' + px);
  // riaprendo lo stesso video torna tutto
  const before = await S();
  await sleep(600); await p.reload(); await p.until('s.serverOk'); await p.load(f);
  const again = await S(); assert.deepEqual([again.g, again.b], [before.g, before.b]);
  p.clean();
});

test('export con i preset nuovi e Font e colori: i sottotitoli sono nel file', async (t) => {
  const p = await open(t);
  await p.click('[data-aspect=custom]');
  await p.make(clip('nuovi.webm', { d: 3, src: 'color' }), 'occhi rossi, soldi facili, sottotitolo normale');
  await p.evaluate(async () => { const { state } = window.__reelfx, A = await import('/js/ui/actions.js'); ['fuoco', 'ghiaccio', 'helvetica'].forEach((id, i) => A.updateBlock(state.blocks[i].id, { templateId: id, start: i, end: i + 1 })); A.updateBlock(state.blocks[2].id, { color: '#00c8ff' }); });
  await p.exp(); await p.until('s.exporting'); await p.until('!s.exporting', 90000);
  assert.match(await p.textContent('#expStatus'), /Export completato \(7\d frame\)/);
  fs.writeFileSync(file('nuovi.mp4'), Object.values(await p.saved())[0]);
  const lit = [0.8, 1.8, 2.8].map((s) => {
    const d = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(s), '-i', file('nuovi.mp4'), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e8 });
    let n = 0, r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 3) if (Math.max(d[i], d[i + 1], d[i + 2]) > 120) { n++; r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    return { n, r: r / n, g: g / n, b: b / n };
  });
  assert.ok(lit.every((x) => x.n > 150), JSON.stringify(lit));
  assert.ok(lit[0].r > lit[0].b + 60, 'fuoco caldo ' + JSON.stringify(lit[0])); assert.ok(lit[2].b > lit[2].r + 100, 'Helvetica azzurra ' + JSON.stringify(lit[2]));
  p.clean();
});
