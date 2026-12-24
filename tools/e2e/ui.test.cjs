// Test dell'app intera nel browser: server vero, Demucs e Whisper finti (server/tests/fake_ai.py), video generati con ffmpeg.
//   PYTHON=<python con requirements-lock> node --test tools/e2e/ui.test.cjs
// Servono Playwright e ffmpeg. Il Chromium di Playwright non legge H.264: i video di prova sono WebM.
// Ogni test apre un profilo nuovo e pretende zero errori in console (comprese le violazioni della CSP).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const PYTHON = process.env.PYTHON || path.join(ROOT, '.venv/bin/python');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'reelfx-ui-'));
const WORK = path.join(TMP, 'work'), HOME = path.join(TMP, 'home'), SLOW = path.join(TMP, 'lento'), OUT = path.join(HOME, 'Movies/ReelFX');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const file = (n) => path.join(TMP, n);
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-v', 'error', ...a.map(String)], { stdio: ['ignore', 'pipe', 'inherit'] });

function clip(name, { d = 4, size = '320x568', src = 'testsrc2', extra = [] } = {}) {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  ff('-f', 'lavfi', '-i', `${src}=s=${size}:r=24:d=${d}`, '-f', 'lavfi', '-i', `sine=f=440:d=${d}`,
    '-c:v', 'libvpx', '-b:v', '300k', '-deadline', 'realtime', '-cpu-used', 8, '-c:a', 'libopus', ...extra, file(name));
  return file(name);
}

let port, server, browser;
async function startServer() {
  server = spawn(PYTHON, [path.join(ROOT, 'server/app.py')], {
    env: { ...process.env, REELFX_PORT: port, REELFX_WORK: WORK, REELFX_PY: file('ai.sh'), HOME, FAKE_AI_SLOW: SLOW },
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
  fs.writeFileSync(file('ai.sh'), `#!/bin/sh\nexec "${PYTHON}" "${path.join(ROOT, 'server/tests/fake_ai.py')}" "$@"\n`, { mode: 0o755 });
  port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
  await startServer();
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); await stopServer(); fs.rmSync(TMP, { recursive: true, force: true }); });

/** Apre l'app in un profilo nuovo. s(fn, arg) = valuta fn nella pagina. */
async function open(t, { hash = '#config', allow = [] } = {}) {
  allow.push(/willReadFrequently/);   // consiglio di Chrome sulle prestazioni, non un errore
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  // senza scheda video le sfocature "vetro" da sole occupano tutta la CPU: qui non si guarda l'aspetto
  await ctx.route('**/css/app.css', async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, body: await res.text() + '\n*,*::before,*::after{backdrop-filter:none!important;filter:none!important;animation:none!important;transition:none!important}' });
  });
  const p = await ctx.newPage(), errors = [];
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
  await p.evaluate(() => { document.querySelector('#btnExport').click(); });
  await p.until('s.exporting');
  const id = (await p.blocks())[0].id;
  await p.click('.tlblock'); await p.keyboard.press('Delete');
  await p.click('#bDelete');
  assert.match(await p.msg(), /Export in corso/);
  assert.equal((await p.blocks())[0]?.id, id);
  await p.until('!s.exporting', 90000);
  assert.match(await p.textContent('#expStatus'), /Export completato \(\d+ frame\)\. Salvato in ~\/Movies\/ReelFX come export_reel_320x568\.mp4/);
  const out = path.join(OUT, 'export_reel_320x568.mp4');
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,nb_frames', '-of', 'json', out]));
  assert.deepEqual(probe.streams.map((s) => s.codec_name).sort(), ['aac', 'h264']);
  assert.equal(probe.streams.find((s) => s.width).nb_frames, '48');
  // annullato
  await p.click('#btnExport');
  await p.waitForSelector('#btnCancel:not([hidden])');
  await p.click('#btnCancel');
  await p.until('!s.exporting');
  assert.equal(await p.textContent('#expStatus'), 'Export annullato.');
  await sleep(500);
  assert.deepEqual(fs.readdirSync(OUT), ['export_reel_320x568.mp4']);
  assert.deepEqual(fs.readdirSync(path.join(WORK, 'export')), [], 'frame rimasti sul server');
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
  await p.click('#btnExport');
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

test('server riavviato: il video si ricarica da solo e l\'export riesce', async (t) => {
  const p = await open(t, { allow: [/ERR_CONNECTION_REFUSED|Failed to load resource/] });
  await p.click('[data-aspect=custom]');
  await p.make(clip('riavvio.webm', { d: 1 }), 'ancora qui');
  await stopServer(); await startServer();
  await p.click('#btnExport');
  await p.until('!s.exporting', 60000);
  assert.match(await p.textContent('#expStatus'), /Export completato/);
  p.clean();
});
