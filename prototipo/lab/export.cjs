// uso: node export.cjs <i> <n> [solo id,id]   -> fotogrammi 1280x720 a 25 fps + mp4, gif 640, gif scheda 320, webp
const { open } = require('./lab.cjs'); const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
(async () => {
  const [, , i, n, only] = process.argv, F = JSON.parse(fs.readFileSync(__dirname + '/final.json')), all = [F.helvetica, ...F.scelti, ...F.riserve], OUT = path.join(__dirname, '../out');
  const list = (only ? all.filter((x) => only.split(',').includes(x.id)) : all).filter((_, j) => j % +n === +i);
  const { p, close } = await open(); const FPS = 25;
  for (const x of list) {
    const t0 = Date.now(), dir = path.join(OUT, 'frames', x.id); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const m = await p.evaluate((id) => FXL.meta(id), x.id), D = x.id === 'helvetica' ? 2 : Math.min(2.8, Math.max(2.4, m.dur + 0.2)), N = Math.round(D * FPS);
    for (let f = 0; f < N; f++) { const d = await p.evaluate(([id, text, t, D]) => FXL.one(id, text, t, D, 1280, 720), [x.id, x.testo.replace(/'/g, '’'), f / FPS, D]); fs.writeFileSync(path.join(dir, String(f + 1).padStart(4, '0') + '.png'), Buffer.from(d.split(',')[1], 'base64')); }
    const nm = (typeof x.n === 'number' ? String(x.n).padStart(2, '0') : 'riserva-' + x.n) + '-' + x.nome.toLowerCase().replace(/ /g, '-'); const src = ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', path.join(dir, '%04d.png')];
    for (const s of ['mp4', 'gif', 'card', 'webp']) fs.mkdirSync(path.join(OUT, s), { recursive: true });
    execFileSync('ffmpeg', [...src, '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', path.join(OUT, 'mp4', nm + '.mp4')]);
    execFileSync('ffmpeg', [...src, '-vf', 'scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0', path.join(OUT, 'gif', nm + '.gif')]);
    execFileSync('ffmpeg', [...src, '-vf', 'fps=20,scale=320:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0', path.join(OUT, 'card', x.id + '.gif')]);
    execFileSync('ffmpeg', [...src, '-vf', 'scale=800:-1:flags=lanczos', '-c:v', 'libwebp_anim', '-quality', '72', '-compression_level', '4', '-loop', '0', path.join(OUT, 'webp', nm + '.webp')]);
    console.log(nm, N, 'fotogrammi', ((Date.now() - t0) / 1000).toFixed(0) + 's', ['mp4', 'gif', 'webp'].map((s) => s + ' ' + (fs.statSync(path.join(OUT, s, nm + '.' + s)).size / 1024).toFixed(0) + 'K').join(' '), 'card', (fs.statSync(path.join(OUT, 'card', x.id + '.gif')).size / 1024).toFixed(0) + 'K');
  }
  await close(); console.log('FINITO', i);
})().catch((e) => { console.log('ERRORE', String(e.stack || e).slice(0, 800)); process.exit(1); });
