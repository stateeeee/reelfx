// utilità di debug per l'harness (non usata dall'app)
import { getTemplateData } from './index.js';
import { computeTextFrame } from './text.js';
export function glyphsAt(tplId, layerIndex, t, str = null) {
  const tpl = getTemplateData(tplId);
  const L = tpl.layers.find((l) => l.index === layerIndex);
  const f = computeTextFrame(L, str ?? L.text.text, { kt: t, et: t, inPoint: L.in, frameDuration: tpl.frameDuration }, new Map());
  return f.glyphs.map((g) => ({ ch: g.ch, M: g.M.map((x) => +x.toFixed(3)), op: +g.opacity.toFixed(3), blur: g.blur }));
}
