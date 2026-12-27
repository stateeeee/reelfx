// node make.cjs W H secondi fps out|test
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
(async () => { const [, , W, H, S, F, out] = process.argv; const b = await chromium.launch(), p = await b.newPage(); p.on('pageerror', (e) => console.log(String(e))); await p.goto('file://' + path.join(__dirname, 'scene.html'));
  await p.evaluate(([w, h]) => setup(w, h, true), [+W, +H]);
  const get = async (t) => Buffer.from((await p.evaluate((t) => frame(t), t)).split(',')[1], 'base64');
  if (S === 'test') { fs.writeFileSync(out, await get(+F)); await b.close(); return; }
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', F, '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libvpx', '-b:v', '6M', '-crf', '8', '-pix_fmt', 'yuv420p', '-deadline', 'good', '-cpu-used', '4', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  for (let i = 0; i < S * F; i++) if (!ff.stdin.write(await get(i / F))) await new Promise((r) => ff.stdin.once('drain', r));
  ff.stdin.end(); await new Promise((r) => ff.on('close', r)); await b.close(); console.log('ok', out);
})();
