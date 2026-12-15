// Read-only dump of TXTFX template comps to JSON (no project modification).
(function () {
  var OUT = "/private/tmp/claude-501/s/794183242668/scratchpad/aedump_full/";
  Folder(OUT).create();

  function esc(s) {
    s = String(s);
    var r = "";
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i), code = s.charCodeAt(i);
      if (c === '"') r += '\\"';
      else if (c === "\\") r += "\\\\";
      else if (c === "\n") r += "\\n";
      else if (c === "\r") r += "\\r";
      else if (c === "\t") r += "\\t";
      else if (code < 32 || code > 126) { var h = code.toString(16); while (h.length < 4) h = "0" + h; r += "\\u" + h; }
      else r += c;
    }
    return '"' + r + '"';
  }
  function J(v) {
    if (v === null || v === undefined) return "null";
    var t = typeof v;
    if (t === "number") return isFinite(v) ? String(Math.round(v * 100000) / 100000) : "null";
    if (t === "boolean") return v ? "true" : "false";
    if (t === "string") return esc(v);
    if (v instanceof Array) { var a = []; for (var i = 0; i < v.length; i++) a.push(J(v[i])); return "[" + a.join(",") + "]"; }
    var parts = [];
    for (var k in v) { if (v.hasOwnProperty(k)) parts.push(esc(k) + ":" + J(v[k])); }
    return "{" + parts.join(",") + "}";
  }
  function tryGet(o, k) { try { var v = o[k]; return (typeof v === "function") ? undefined : v; } catch (e) { return undefined; } }

  var TD_KEYS = ["text","font","fontFamily","fontStyle","fontSize","fillColor","applyFill","strokeColor","applyStroke","strokeWidth","strokeOverFill","lineJoinType","tracking","leading","autoLeading","justification","allCaps","smallCaps","fauxBold","fauxItalic","baselineShift","horizontalScale","verticalScale","tsume","superscript","subscript","boxText","boxTextSize","boxTextPos","pointText","baselineLocs","fontLocation","fontBaselineOption","fontCapsOption","lineOrientation","direction","composerEngine","digitSet","firstLineIndent","startIndent","endIndent","spaceBefore","spaceAfter","everyLineComposer","hangingRoman","kerning","autoKernType","ligature","noBreak","leadingType"];
  function serTextDoc(td) {
    var o = {};
    for (var i = 0; i < TD_KEYS.length; i++) {
      var v = tryGet(td, TD_KEYS[i]);
      if (v !== undefined) o[TD_KEYS[i]] = v;
    }
    try { if (td.fontObject) o.fontObject = { postScriptName: tryGet(td.fontObject, "postScriptName"), familyName: tryGet(td.fontObject, "familyName"), styleName: tryGet(td.fontObject, "styleName"), location: tryGet(td.fontObject, "location") }; } catch (e) {}
    try {
      if (td.characterRange && o.text) {
        var runs = [], txt = String(o.text);
        var prev = null;
        for (var c = 0; c < txt.length; c++) {
          var cr = td.characterRange(c, c + 1);
          var sig = [tryGet(cr, "font"), tryGet(cr, "fontSize"), J(tryGet(cr, "fillColor")), J(tryGet(cr, "strokeColor")), tryGet(cr, "strokeWidth"), tryGet(cr, "tracking"), tryGet(cr, "applyFill"), tryGet(cr, "applyStroke"), tryGet(cr, "fauxBold"), tryGet(cr, "fauxItalic"), tryGet(cr, "allCaps"), tryGet(cr, "baselineShift"), tryGet(cr, "horizontalScale"), tryGet(cr, "verticalScale")].join("|");
          if (sig !== prev) { runs.push({ start: c, sig: sig }); prev = sig; }
        }
        if (runs.length > 1) o.charRuns = runs;
      }
    } catch (e) {}
    return o;
  }
  function serShape(s) {
    return { closed: s.closed, vertices: s.vertices, inTangents: s.inTangents, outTangents: s.outTangents };
  }
  function serMarker(m) { return { comment: m.comment, duration: m.duration, chapter: m.chapter, url: m.url, label: tryGet(m, "label") }; }
  function serVal(p, v) {
    try {
      switch (p.propertyValueType) {
        case PropertyValueType.TEXT_DOCUMENT: return serTextDoc(v);
        case PropertyValueType.SHAPE: return serShape(v);
        case PropertyValueType.MARKER: return serMarker(v);
        case PropertyValueType.NO_VALUE: return undefined;
        case PropertyValueType.CUSTOM_VALUE: return "CUSTOM";
        default: return v;
      }
    } catch (e) { return "ERR:" + e.toString(); }
  }
  function ivt(t) {
    if (t === KeyframeInterpolationType.LINEAR) return "linear";
    if (t === KeyframeInterpolationType.BEZIER) return "bezier";
    if (t === KeyframeInterpolationType.HOLD) return "hold";
    return String(t);
  }
  function serEase(arr) { var r = []; for (var i = 0; i < arr.length; i++) r.push({ speed: arr[i].speed, influence: arr[i].influence }); return r; }

  function serProp(p, full) {
    var o = { mn: p.matchName, n: p.name, i: p.propertyIndex };
    var isGroup = (p.propertyType === PropertyType.INDEXED_GROUP || p.propertyType === PropertyType.NAMED_GROUP);
    if (isGroup) {
      o.g = 1;
      try { if (p.enabled === false) o.enabled = false; } catch (e) {}
      var kids = [];
      for (var i = 1; i <= p.numProperties; i++) {
        var c = p.property(i);
        if (!c) continue;
        var sc = serProp(c, full);
        if (sc) kids.push(sc);
      }
      if (kids.length === 0 && !full) {
        var keep = false;
        try { keep = (p.parentProperty && p.parentProperty.propertyType === PropertyType.INDEXED_GROUP); } catch (e) {}
        if (!keep) return null;
      }
      o.c = kids;
      return o;
    }
    var modified = false, nk = 0, hasExpr = false;
    try { modified = p.isModified; } catch (e) { modified = true; }
    try { nk = p.numKeys; } catch (e) {}
    try { hasExpr = p.expressionEnabled && p.expression !== ""; } catch (e) {}
    try { if (p.propertyValueType === PropertyValueType.TEXT_DOCUMENT) modified = true; } catch (e) {}
    if (!full && !modified && nk === 0 && !hasExpr) return null; if (modified) o.mod = 1;
    try { if (p.propertyValueType === PropertyValueType.NO_VALUE) return null; } catch (e) {}
    try { if (p.unitsText) o.units = p.unitsText; } catch (e) {}
    if (nk === 0) {
      try { o.v = serVal(p, p.value); } catch (e) { o.v = "ERR"; }
    } else {
      var ks = [];
      for (var k = 1; k <= nk; k++) {
        var kf = { t: p.keyTime(k) };
        try { kf.v = serVal(p, p.keyValue(k)); } catch (e) {}
        try { kf.ii = ivt(p.keyInInterpolationType(k)); kf.oi = ivt(p.keyOutInterpolationType(k)); } catch (e) {}
        try { kf.ie = serEase(p.keyInTemporalEase(k)); kf.oe = serEase(p.keyOutTemporalEase(k)); } catch (e) {}
        try { if (p.isSpatial) { kf.ist = p.keyInSpatialTangent(k); kf.ost = p.keyOutSpatialTangent(k); kf.rov = p.keyRoving(k); } } catch (e) {}
        ks.push(kf);
      }
      o.k = ks;
    }
    if (hasExpr) { o.expr = p.expression; try { if (p.expressionError) o.exprErr = p.expressionError; } catch (e) {} }
    try { if (p.dimensionsSeparated) o.sep = true; } catch (e) {}
    return o;
  }

  function layerType(l) {
    if (l instanceof TextLayer) return "text";
    if (l instanceof ShapeLayer) return "shape";
    if (l instanceof CameraLayer) return "camera";
    if (l instanceof LightLayer) return "light";
    if (l instanceof AVLayer) {
      if (l.nullLayer) return "null";
      if (l.source instanceof CompItem) return "precomp";
      try { if (l.source.mainSource instanceof SolidSource) return "solid"; } catch (e) {}
      return "footage";
    }
    return "other";
  }
  function enumName(E, v) { for (var k in E) { if (E[k] === v) return k; } return String(v); }

  var compQueue = [], seen = {};
  function enqueue(c) { if (!seen[c.id]) { seen[c.id] = true; compQueue.push(c); } }

  function dumpComp(comp) {
    var o = { name: comp.name, id: comp.id, width: comp.width, height: comp.height, pixelAspect: comp.pixelAspect, duration: comp.duration, frameRate: comp.frameRate, frameDuration: comp.frameDuration, workAreaStart: comp.workAreaStart, workAreaDuration: comp.workAreaDuration, bgColor: comp.bgColor, motionBlur: comp.motionBlur, shutterAngle: comp.shutterAngle, shutterPhase: comp.shutterPhase, displayStartTime: comp.displayStartTime, parentFolder: comp.parentFolder ? comp.parentFolder.name : null, comment: comp.comment, layers: [] };
    try { o.renderer = comp.renderer; } catch (e) {}
    for (var i = 1; i <= comp.numLayers; i++) {
      var l = comp.layer(i);
      var L = { index: l.index, name: l.name, type: layerType(l), enabled: l.enabled, inPoint: l.inPoint, outPoint: l.outPoint, startTime: l.startTime, stretch: l.stretch, comment: l.comment };
      try { L.parent = l.parent ? l.parent.index : null; } catch (e) {}
      if (l instanceof AVLayer) {
        try { L.blendingMode = enumName(BlendingMode, l.blendingMode); L.trackMatteType = enumName(TrackMatteType, l.trackMatteType); L.isTrackMatte = l.isTrackMatte; L.hasTrackMatte = l.hasTrackMatte; } catch (e) {}
        try { L.trackMatteLayer = l.trackMatteLayer ? l.trackMatteLayer.index : null; } catch (e) {}
        try { L.threeD = l.threeDLayer; L.adjustment = l.adjustmentLayer; L.motionBlur = l.motionBlur; L.collapse = l.collapseTransformation; L.preserveTransparency = l.preserveTransparency; L.guide = l.guideLayer; L.effectsActive = l.effectsActive; L.timeRemapEnabled = l.timeRemapEnabled; } catch (e) {}
        try { L.width = l.width; L.height = l.height; } catch (e) {}
        try {
          if (l.source) {
            L.source = { name: l.source.name, id: l.source.id, width: l.source.width, height: l.source.height, duration: l.source.duration };
            if (l.source instanceof CompItem) enqueue(l.source);
            else if (l.source.mainSource instanceof SolidSource) L.source.solidColor = l.source.mainSource.color;
            else if (l.source.mainSource instanceof FileSource) L.source.file = l.source.mainSource.file ? l.source.mainSource.file.fsName : null;
          }
        } catch (e) {}
      }
      L.props = [];
      for (var p = 1; p <= l.numProperties; p++) {
        var pp = l.property(p);
        if (!pp) continue;
        var s = serProp(pp, (pp.matchName !== "ADBE Material Options Group" && pp.matchName !== "ADBE Audio Group" && pp.matchName !== "ADBE Layer Styles" && pp.matchName !== "ADBE Extrsn Options Group" && pp.matchName !== "ADBE Plane Options Group" && pp.matchName !== "ADBE Layer Sets"));
        if (s) L.props.push(s);
      }
      try {
        var tr = l.property("ADBE Transform Group"), T = {};
        for (var t = 1; t <= tr.numProperties; t++) { var tp = tr.property(t); try { T[tp.matchName] = tp.valueAtTime(l.inPoint, true); } catch (e) {} }
        L.transformAtIn = T;
      } catch (e) {}
      if (l instanceof TextLayer || l instanceof ShapeLayer) {
        try { var r = l.sourceRectAtTime(l.inPoint + 0.5, false); L.sourceRect = [r.left, r.top, r.width, r.height]; } catch (e) {}
      }
      o.layers.push(L);
    }
    return o;
  }

  var root = null;
  for (var i = 1; i <= app.project.numItems; i++) {
    var it = app.project.item(i);
    if (it instanceof FolderItem && it.name === "TXTFX.aep") { root = it; break; }
  }
  var log = [];
  if (!root) { log.push("NO ROOT"); }
  var footage = [];
  function walk(folder, path) {
    for (var j = 1; j <= folder.numItems; j++) {
      var it2 = folder.item(j);
      if (it2 instanceof FolderItem) walk(it2, path + "/" + it2.name);
      else if (it2 instanceof CompItem) { log.push("comp " + path + "/" + it2.name + " id=" + it2.id); if (/^TXT \d+$/.test(it2.name)) enqueue(it2); }
      else if (it2 instanceof FootageItem) {
        var f = { name: it2.name, path: path, width: it2.width, height: it2.height, duration: it2.duration };
        try { f.file = it2.mainSource.file ? it2.mainSource.file.fsName : null; } catch (e) {}
        try { if (it2.mainSource instanceof SolidSource) f.solid = it2.mainSource.color; } catch (e) {}
        footage.push(f);
      }
    }
  }
  if (root) walk(root, "TXTFX.aep");

  var q = 0;
  while (q < compQueue.length) {
    var c = compQueue[q++];
    var data;
    try { data = J(dumpComp(c)); } catch (e) { data = J({ name: c.name, error: e.toString(), line: e.line }); }
    var fn = c.name.replace(/[^A-Za-z0-9 _()-]/g, "_") + "__" + c.id + ".json";
    var f = new File(OUT + fn); f.encoding = "UTF-8"; f.open("w"); f.write(data); f.close();
    log.push("wrote " + fn + " " + data.length);
  }
  var lf = new File(OUT + "_index.json"); lf.encoding = "UTF-8"; lf.open("w"); lf.write(J({ log: log, footage: footage })); lf.close();
})();
