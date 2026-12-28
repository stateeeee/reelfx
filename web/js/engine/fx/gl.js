// Un solo contesto WebGL2 condiviso: esegue gli shader di shaders.js. Il risultato è nel canvas G.c (angolo in basso
// a sinistra, w x h pixel); chi chiama lo copia subito su un canvas 2D.
import { HEAD, FRAG, PTS } from './shaders.js';

let G = null;
const forget = () => { G = null; PROG.clear(); TEX.clear(); FBO = []; };
// contesto perso (scheda grafica riavviata, Mac in stop): si riparte con uno nuovo
function ready() { if (G && G.gl.isContextLost()) forget(); if (!G) init(); }
// un effetto mancante non deve finire nell'export senza che nessuno se ne accorga
function done(gl) { if (gl.isContextLost()) { forget(); throw new Error('la scheda grafica si è riavviata, riprova'); } }
const PROG = new Map();
const TEX = new Map();     // nome uniform -> texture per i livelli 2D
let FBO = [], fused = 0;   // texture 16F per le sfocature di precisione

function init() {
  const c = new OffscreenCanvas(1024, 512);
  const gl = c.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 non disponibile');
  if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('texture a virgola mobile non disponibili');
  c.addEventListener('webglcontextlost', () => { if (G && G.c === c) forget(); });
  const b = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.SCISSOR_TEST);
  G = { c, gl };
}
const VS = `#version 300 es
layout(location=0) in vec2 p; out vec2 uv; uniform float uFlip;
void main(){ uv = vec2(p.x*.5+.5, .5+p.y*.5*uFlip); gl_Position = vec4(p,0.,1.); }`;

function program(name) {
  let p = PROG.get(name);
  if (p) return p;
  const { gl } = G;
  const sh = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader ' + name + ': ' + gl.getShaderInfoLog(s));
    return s;
  };
  if (!FRAG[name]) throw new Error('shader sconosciuto: ' + name);
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, HEAD + FRAG[name]));
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('shader ' + name + ': ' + gl.getProgramInfoLog(pr));
  p = { pr, u: new Map() };
  PROG.set(name, p);
  return p;
}
const loc = (p, n) => { let l = p.u.get(n); if (l === undefined) { l = G.gl.getUniformLocation(p.pr, n); p.u.set(n, l); } return l; };

function setParams(gl) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}
function bind(p, tex) {
  const { gl } = G;
  let i = 0;
  for (const [n, L] of Object.entries(tex)) {
    if (!L) continue;
    gl.activeTexture(gl.TEXTURE0 + i);
    if (L.tex) gl.bindTexture(gl.TEXTURE_2D, L.tex);
    else {
      let t = TEX.get(n);
      if (!t) { t = gl.createTexture(); TEX.set(n, t); gl.bindTexture(gl.TEXTURE_2D, t); setParams(gl); } else gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, L.c);
    }
    gl.uniform1i(loc(p, n), i);
    gl.uniform4f(loc(p, n + 'b'), L.x0, L.y0, L.w, L.h);
    i++;
  }
}
function setUni(p, uni) {
  const { gl } = G;
  for (const [n, v] of Object.entries(uni)) {
    const l = loc(p, n); if (l == null || v == null) continue;
    if (typeof v === 'number') gl.uniform1f(l, v);
    else if (v.length === 2) gl.uniform2fv(l, v);
    else if (v.length === 3) gl.uniform3fv(l, v);
    else if (v.length === 4) gl.uniform4fv(l, v);
    else gl.uniform1fv(l, v);
  }
}
export function glFrame() { fused = 0; }

// n particelle: il vertex shader sceglie il punto, legge la maschera del testo e lo sposta. Somma di luce (additivo)
export function runPoints(name, w, h, n, tex, uni) {
  ready();
  const { c, gl } = G;
  if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
  let p = PROG.get('pts:' + name);
  if (!p) {
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('particelle ' + name + ': ' + gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, PTS[name].vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, PTS[name].fs)); gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('particelle ' + name + ': ' + gl.getProgramInfoLog(pr));
    p = { pr, u: new Map() }; PROG.set('pts:' + name, p);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(p.pr);
  gl.viewport(0, 0, w, h); gl.scissor(0, 0, w, h);
  bind(p, tex); setUni(p, uni);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.drawArrays(gl.POINTS, 0, n);
  gl.disable(gl.BLEND);
  done(gl);
  return c;
}

export function runShader(name, w, h, tex, uni) {
  ready();
  const { c, gl } = G;
  if (c.width < w || c.height < h) { c.width = Math.max(c.width, w); c.height = Math.max(c.height, h); }
  const p = program(name);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.useProgram(p.pr);
  gl.viewport(0, 0, w, h); gl.scissor(0, 0, w, h);
  gl.uniform1f(loc(p, 'uFlip'), -1);
  bind(p, tex);
  gl.uniform2f(loc(p, 'uPx'), w, h);
  setUni(p, uni);
  gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  done(gl);
  return c;
}

function fbo(w, h) {
  const { gl } = G;
  let f = null;
  for (let i = fused; i < FBO.length; i++) if (FBO[i].w === w && FBO[i].h === h) { f = FBO[i]; FBO[i] = FBO[fused]; FBO[fused] = f; break; }
  if (!f) {
    if (FBO.length > 16) for (const x of FBO.splice(fused + 6)) { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fb); }
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_2D, tex); setParams(gl);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    f = { tex, fb, w, h };
    FBO.push(f); const i = FBO.length - 1; FBO[i] = FBO[fused]; FBO[fused] = f;
  }
  fused++;
  return f;
}
// sfocatura gaussiana di precisione (16 bit) di un livello: r = sigma in px comp. Restituisce una texture usabile negli shader
export function glBlur(L, r, den) {
  ready();
  const { gl } = G;
  const sg = r * den, k = Math.min(1, 4 / Math.max(0.01, sg)), d = den * k;
  const p = r * 2.8, x0 = L.x0 - p, y0 = L.y0 - p, wc = L.w + 2 * p, hc = L.h + 2 * p;
  const w = Math.max(2, Math.ceil(wc * d)), h = Math.max(2, Math.ceil(hc * d));
  const pr = program('gauss');
  gl.useProgram(pr.pr);
  gl.uniform1f(loc(pr, 'uFlip'), 1);
  const a = fbo(w, h), b = fbo(w, h);
  const pass = (src, dst, dx, dy) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
    gl.viewport(0, 0, w, h); gl.scissor(0, 0, w, h);
    bind(pr, { uA: src });
    gl.uniform2f(loc(pr, 'uDir'), dx, dy);
    gl.uniform1f(loc(pr, 'uSig'), Math.max(0.3, sg * k));
    gl.uniform4f(loc(pr, 'uBox'), x0, y0, w / d, h / d);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const box = { x0, y0, w: w / d, h: h / d };
  pass(L, a, 1 / d, 0);
  pass({ tex: a.tex, ...box }, b, 0, 1 / d);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { tex: b.tex, ...box };
}
