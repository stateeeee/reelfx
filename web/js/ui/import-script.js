// Estrazione del testo da file script: .txt/.md, .docx (ZIP+XML in JS puro), .pdf (pdf.js caricato al bisogno).
const ext = (f) => ((f.name || '').match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();

const MAX_FILE = 20e6, MAX_XML = 30e6;   // byte
const userError = (msg) => Object.assign(new Error(msg), { userMessage: msg });

export async function extractScriptText(file) {
  const e = ext(file);
  if (file.size > MAX_FILE) throw new Error('Il file è troppo grande per essere un testo (max 20 MB).');
  try {
    if (e === 'docx') return await docxText(file);
    if (e === 'pdf') return await pdfText(file);
    if (['txt', 'md', 'markdown', 'text'].includes(e) || /^text\//.test(file.type)) return (await file.text()).replace(/^﻿/, '');
  } catch (err) {
    if (err && err.userMessage) throw new Error(err.userMessage);
    throw new Error(`Impossibile leggere il file ${e.toUpperCase()}: potrebbe essere danneggiato o protetto.`);
  }
  throw new Error('Formato non supportato. Usa .txt, .md, .pdf o .docx.');
}

// ---- DOCX ----
async function inflateRaw(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = [];
  let size = 0;
  for (let r; !(r = await reader.read()).done;) {
    parts.push(r.value); size += r.value.length;
    if (size > MAX_XML) { reader.cancel().catch(() => {}); throw userError('Il documento è troppo grande.'); }   // anche un file piccolo può gonfiarsi a dismisura
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

async function zipEntry(buf, wanted) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('zip');
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nl));
    if (name === wanted) {
      if (dv.getUint32(lho, true) !== 0x04034b50) throw new Error('zip');
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const data = buf.subarray(start, start + csize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new Error('zip');
    }
    p += 46 + nl + el + cl;
  }
  return null;
}

async function docxText(file) {
  const xml = await zipEntry(new Uint8Array(await file.arrayBuffer()), 'word/document.xml');
  if (!xml) throw new Error('Il file non è un documento Word valido.');
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(xml), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('xml');
  const lines = [];
  for (const par of doc.getElementsByTagNameNS('*', 'p')) {
    let s = '';
    const walk = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType !== 1) continue;
        const t = c.localName;
        if (t === 't') s += c.textContent;
        else if (t === 'tab') s += ' ';
        else if (t === 'br' || t === 'cr') s += '\n';
        else if (t !== 'p') walk(c);
      }
    };
    walk(par);
    lines.push(s);
  }
  return lines.join('\n');
}

// ---- PDF ----
async function pdfText(file) {
  const pdfjs = await import('../vendor/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: false, disableFontFace: true, isEvalSupported: false });
  let pdf;
  try { pdf = await task.promise; }
  catch (e) {
    if (e && e.name === 'PasswordException') throw userError('Il PDF è protetto da password.');
    throw e;
  }
  const lines = [];
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const tc = await page.getTextContent();
      let cur = '', lastY = null;
      for (const it of tc.items) {
        if (typeof it.str !== 'string') continue;
        const y = it.transform ? it.transform[5] : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && cur) { lines.push(cur); cur = ''; }
        cur += it.str;
        if (y !== null) lastY = y;
        if (it.hasEOL) { lines.push(cur); cur = ''; lastY = null; }
      }
      if (cur) lines.push(cur);
      if (lines.length > 5000) break;   // basta e avanza per un testo
    }
  } finally { task.destroy(); }
  return lines.join('\n');
}
