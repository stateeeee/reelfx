#!/usr/bin/env python3
"""Compilatore dei template TXTFX: tools/aedump/*.json -> web/templates/templates.json (SPEC §4).

Uso:  .venv/bin/python tools/compile_templates.py [--check]

Il compilatore FALLISCE (exit 1) se:
  - trova un'espressione non classificata (ogni espressione deve essere flowBezier, timeMul o una
    funzione scritta a mano in web/js/engine/expressions.js, elencata in KNOWN_FN);
  - manca un font usato da un template (mai sostituire i font).
"""
import json
import math
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DUMP_DIR = os.path.join(ROOT, 'tools', 'aedump')
OUT = os.path.join(ROOT, 'web', 'templates', 'templates.json')
WEB = os.path.join(ROOT, 'web')

FONTS = {
    # AE ha usato /System/Library/Fonts/Supplemental/Impact.ttf (macOS, Version 5.00x: fontLocation del dump);
    # fonts/impact.ttf è la v2.35 (glifi/metriche diversi): copia identica del file di sistema.
    'Impact': 'fonts/Impact (macOS 5.00x).ttf',
    'Sloop-ScriptThree': 'fonts/Sloop-ScriptThree.ttf',
    'AkiraExpanded-SuperBold': 'fonts/Akira Expanded Super Bold.ttf',
    'Anton': 'fonts/anton.ttf',
    'Arial-BoldMT': 'fonts/Arial Bold.ttf',
    'Arial-Black': 'fonts/Arial Black.ttf',
    'PlayfairDisplay-Black': 'fonts/playfair-display.black.ttf',
    'Inter-Bold': 'fonts/Inter-Bold.otf',
    # AE ha risolto questo PostScript nel font VARIABILE Inter-Italic[opsz,wght].ttf (fontLocation del dump),
    # istanza nominata "ExtraBold Italic" = opsz 14, wght 800 (tabella fvar): metriche diverse dallo statico.
    'InterItalic-ExtraBoldItalic': {'url': 'fonts/Inter-Italic[opsz,wght].ttf', 'variation': '"opsz" 14, "wght" 800'},
    'Lato-BlackItalic': 'fonts/Lato-BlackItalic.ttf',
    # AE ha usato la faccia UltraBold di /System/Library/Fonts/Supplemental/GillSans.ttc (senza tabella kern/GPOS):
    # estratta con tools/harness/extract_ttc_face.py. Il .otf con kerning (AC, LY) dava PLACE/LYRICS più stretti (TXT14).
    'GillSans-UltraBold': 'fonts/GillSans-UltraBold (GillSans.ttc).ttf',
}

# ---------------------------------------------------------------- enum AE (verificati sui GT)
JUSTIFY = {7413: 'left', 7414: 'right', 7415: 'center'}
# ParagraphJustification: LEFT_JUSTIFY=7413, RIGHT_JUSTIFY=7414, CENTER_JUSTIFY=7415 (tutti i template: 7415,
# sourceRect simmetrico intorno a x=0 -> center)
LINE_JOIN = {11811: 'miter', 11812: 'miter', 11813: 'round', 11814: 'bevel'}
# tutti i template usano 11812 = valore di default del testo AE (miter)
ANCHOR_GROUPING = {1: 'character', 2: 'word', 3: 'line', 4: 'all'}
RENDER_ORDER = {1: 'perCharacter', 2: 'allFillsOverStrokes', 3: 'allStrokesOverFills'}
RANGE_UNITS = {1: 'percent', 2: 'index'}
BASED_ON = {1: 'chars', 2: 'charsExcludingSpaces', 3: 'words', 4: 'lines'}
SELECTOR_MODE = {1: 'add', 2: 'subtract', 3: 'intersect', 4: 'min', 5: 'max', 6: 'difference'}
RANGE_SHAPE = {1: 'square', 2: 'rampUp', 3: 'rampDown', 4: 'triangle', 5: 'round', 6: 'smooth'}
TRACK_TYPE = {1: 'beforeAndAfter', 2: 'before', 3: 'after'}
CHAR_ALIGN = {1: 'left', 2: 'center', 3: 'right', 4: 'adjustKerning'}   # ADBE Text Character Change Type
CHAR_RANGE = {1: 'preserveCase', 2: 'fullUnicode'}                       # ADBE Text Character Range

EFFECT_TYPES = {
    'ADBE Drop Shadow': 'dropShadow',
    'ADBE Gaussian Blur 2': 'gaussianBlur',
    'ADBE Geometry2': 'transform',
    'ADBE Glo2': 'glow',
    'ADBE Ramp': 'gradientRamp',
    'ADBE Strobe': 'strobe',
    'CC Light Sweep': 'lightSweep',
    'CC Scatterize': 'scatterize',
}

ANIM_PROPS = {
    'ADBE Text Anchor Point 3D': 'anchor',
    'ADBE Text Position 3D': 'position',
    'ADBE Text Scale 3D': 'scale',
    'ADBE Text Skew': 'skew',
    'ADBE Text Skew Axis': 'skewAxis',
    'ADBE Text Rotation': 'rotation',
    'ADBE Text Rotation X': 'rotationX',
    'ADBE Text Rotation Y': 'rotationY',
    'ADBE Text Opacity': 'opacity',
    'ADBE Text Fill Color': 'fillColor',
    'ADBE Text Fill Opacity': 'fillOpacity',
    'ADBE Text Stroke Color': 'strokeColor',
    'ADBE Text Stroke Opacity': 'strokeOpacity',
    'ADBE Text Stroke Width': 'strokeWidth',
    'ADBE Text Tracking Amount': 'tracking',
    'ADBE Text Blur': 'blur',
    'ADBE Text Character Offset': 'charOffset',
    'ADBE Text Line Spacing': 'lineSpacing',
}
UNSUPPORTED_ANIM_PROPS = {
    'ADBE Text Fill Hue', 'ADBE Text Stroke Hue', 'ADBE Text Fill Saturation', 'ADBE Text Stroke Saturation',
    'ADBE Text Fill Brightness', 'ADBE Text Stroke Brightness', 'ADBE Text Character Replace',
}

# ---------------------------------------------------------------- espressioni
FLOW_CALL = re.compile(
    r'customBezier\(time,\s*animationStartTime,\s*animationEndTime,\s*startValue,\s*endValue,\s*'
    r'\[\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\]\s*\)')
FLOW_MARKERS = ['function customBezier(t,tMin,tMax,value1,value2,bezierPoints)',
                'for(var i=0;i<5;i++){var z=d*(x+d*(j+d*k))-f;if(Math.abs(z)<1e-3)break;',
                'var animationStartTime = 1;var animationEndTime = 2;var startValue = value;var endValue = value * 2;',
                'if (nearestKeyIndex === 0 || nearestKeyIndex === numKeys)']
TIME_MUL = re.compile(r'^\s*time\s*\*\s*([-\d.]+)\s*;?\s*$')


def norm_expr(s):
    return re.sub(r'\s+', '', s)


# espressioni scritte a mano in web/js/engine/expressions.js (testo normalizzato senza spazi -> id)
KNOWN_FN = {
    norm_expr('startScale = 100;\r\nspeed = 2; // lower = slower\r\n\r\n[startScale - time * speed, startScale - time * speed];\r\n'):
        'scaleDrift_100_2',
    norm_expr('startScale = 206;\r\nspeed = 4; // lower = slower\r\n\r\n[startScale - time * speed, startScale - time * speed];\r\n'):
        'scaleDrift_206_4',
    norm_expr('delay = .04;\r\nmyDelay = delay*textIndex;\r\nt = (time - inPoint) - myDelay;\r\nif (t >= 0){\r\n  freq =3;\r\n  amplitude = 20;\r\n  decay = 8.0;\r\n  s = amplitude*Math.cos(freq*t*2*Math.PI)/Math.exp(decay*t);\r\n  [s,s]\r\n}else{\r\n  value\r\n}'):
        'cosBounce_d04_f3_a20_k8',
    norm_expr('delay = .05;myDelay = delay*textIndex;t = (time - inPoint) - myDelay;if (t >= 0){  freq =2;  amplitude = 80;  decay = 9.0;  s = amplitude*Math.cos(freq*t*2*Math.PI)/Math.exp(decay*t);  [s,s]}else{  value}'):
        'cosBounce_d05_f2_a80_k9',
    norm_expr('freq = 3;\r\ndecay = 7;\r\nduration = 0.10;\r\nretard = textIndex*thisComp.frameDuration*0.2;\r\nt = time - (inPoint + retard);\r\nstartVal = [100,100,100];endVal = [0,0,0];\r\nif (t < duration){\r\nlinear(t,0,duration,startVal,endVal);\r\n}else{\r\namp = (endVal - startVal)/duration;\r\nw = freq*Math.PI*2;\r\nendVal + amp*(Math.sin((t-duration)*w)/Math.exp(decay*(t-duration))/w);}'):
        'springIn_f3_k7_d010_r02',
    norm_expr('freq = 1.5;\r\ndecay = 5;\r\nduration = 0.25;\r\nretard = textIndex*thisComp.frameDuration*1;\r\nt = time - (inPoint + retard);\r\nstartVal = [100,100,100];\r\nendVal = [0,0,0];\r\nif (t < duration){\r\nlinear(t,0,duration,startVal,endVal);\r\n}else{\r\namp = (endVal - startVal)/duration;\r\nw = freq*Math.PI*2;\r\nendVal + amp*(Math.sin((t-duration)*w)/Math.exp(decay*(t-duration))/w);\r\n}'):
        'springIn_f15_k5_d025_r1',
}


class CompileError(Exception):
    pass


def classify_expr(expr, where):
    m = TIME_MUL.match(expr)
    if m:
        return {'kind': 'timeMul', 'k': float(m.group(1))}
    if 'customBezier' in expr:
        ne = norm_expr(expr)
        for mk in FLOW_MARKERS:
            if norm_expr(mk) not in ne:
                raise CompileError(f'Espressione Flow non standard in {where}: manca {mk!r}')
        calls = FLOW_CALL.findall(expr)
        if len(calls) != 1:
            raise CompileError(f'Espressione Flow con {len(calls)} chiamate customBezier in {where}')
        return {'kind': 'flowBezier', 'pts': [float(x) for x in calls[0]]}
    fid = KNOWN_FN.get(norm_expr(expr))
    if fid:
        return {'kind': 'fn', 'id': fid}
    raise CompileError(f'Espressione NON classificata in {where}:\n{expr}')


# ---------------------------------------------------------------- utilità albero
def child(group, mn):
    for c in group.get('c', []):
        if c['mn'] == mn:
            return c
    return None


def find(props, mn):
    for q in props:
        if q['mn'] == mn:
            return q
    return None


def leaves(group):
    for c in group.get('c', []):
        if c.get('g'):
            yield from leaves(c)
        else:
            yield c


def r6(x):
    if isinstance(x, float):
        return round(x, 6)
    if isinstance(x, list):
        return [r6(v) for v in x]
    return x


def prop(leaf, where, value_map=None):
    """Foglia AE -> P (SPEC §4)."""
    out = {}
    ks = leaf.get('k')
    if ks:
        kk = []
        for k in ks:
            e = {'t': r6(k['t']), 'v': r6(k['v']), 'ii': k['ii'], 'oi': k['oi'],
                 'ie': [[r6(x['speed']), r6(x['influence'])] for x in k['ie']],
                 'oe': [[r6(x['speed']), r6(x['influence'])] for x in k['oe']]}
            if 'ist' in k:
                e['ist'] = r6(k['ist'])
                e['ost'] = r6(k['ost'])
            kk.append(e)
        out['k'] = kk
        if 'ist' in ks[0]:
            out['sp'] = True
    else:
        v = leaf.get('v')
        if value_map:
            v = value_map(v)
        out['v'] = r6(v)
    if leaf.get('expr'):
        out['x'] = classify_expr(leaf['expr'], where)
    return out


def is_set(leaf):
    return bool(leaf.get('mod') or leaf.get('k') or leaf.get('expr'))


# ---------------------------------------------------------------- valutazione (solo per slot / timing)
def key_value_at(P, t):
    if 'k' not in P:
        return P['v']
    ks = P['k']
    if t <= ks[0]['t']:
        return ks[0]['v']
    for a, b in zip(ks, ks[1:]):
        if a['t'] <= t < b['t']:
            if a['oi'] == 'hold':
                return a['v']
            u = (t - a['t']) / (b['t'] - a['t'])
            if isinstance(a['v'], list):
                return [x + (y - x) * u for x, y in zip(a['v'], b['v'])]
            return a['v'] + (b['v'] - a['v']) * u
    return ks[-1]['v']


def segment_changes(a, b):
    """True se il segmento di keyframe a->b produce una variazione visibile."""
    va, vb = a['v'], b['v']
    if not isinstance(va, list):
        va, vb = [va], [vb]
    if any(abs(x - y) > 1e-3 for x, y in zip(va, vb)):
        return True
    if a['oi'] == 'hold':
        return False
    # segmento a valore costante: conta solo se le tangenti producono una deviazione visibile
    T = b['t'] - a['t']
    dev = max([abs(s) * i / 100 * T for s, i in a['oe'] + b['ie']] or [0]) * 0.75
    return dev > 1.0


# ---------------------------------------------------------------- layer
def compile_layer(L, tname, frame_dur):
    where = f'{tname}/L{L["index"]} {L["name"]}'
    props = L['props']
    tp = find(props, 'ADBE Text Properties')
    doc = child(tp, 'ADBE Text Document')['v']
    font = doc['font']
    if font not in FONTS:
        raise CompileError(f'Font {font!r} senza file in web/fonts ({where}) — NON sostituire, aggiungere il file')
    just = JUSTIFY.get(doc['justification'])
    if just is None:
        raise CompileError(f'justification sconosciuta {doc["justification"]} in {where}')
    if doc['lineJoinType'] not in LINE_JOIN:
        raise CompileError(f'lineJoinType sconosciuto {doc["lineJoinType"]} in {where}')
    text = {
        'text': doc['text'], 'font': font, 'size': doc['fontSize'],
        'fill': r6(doc['fillColor'][:3]) if doc.get('applyFill') else None,
        'stroke': r6(doc['strokeColor'][:3]) if doc.get('applyStroke') and doc.get('strokeColor') else None,
        'strokeWidth': doc.get('strokeWidth', 0), 'strokeOverFill': bool(doc.get('strokeOverFill', True)),
        'lineJoin': LINE_JOIN[doc['lineJoinType']], 'tracking': doc.get('tracking', 0),
        'leading': doc.get('leading', doc['fontSize'] * 1.2), 'autoLeading': bool(doc.get('autoLeading')),
        'just': just, 'allCaps': bool(doc.get('allCaps')), 'smallCaps': bool(doc.get('smallCaps')),
        'fauxBold': bool(doc.get('fauxBold')), 'fauxItalic': bool(doc.get('fauxItalic')),
        'baselineShift': doc.get('baselineShift', 0), 'hScale': doc.get('horizontalScale', 1),
        'vScale': doc.get('verticalScale', 1),
    }
    # charRuns: stile per carattere. sig = font|size|fill|stroke|strokeWidth|tracking|applyFill|applyStroke|
    # fauxBold|fauxItalic|allCaps|baselineShift|hScale|vScale. Nei template variano solo fill e allCaps.
    runs = doc.get('charRuns') or []
    if len(runs) > 1:
        out = []
        base = None
        for r in runs:
            f = r['sig'].split('|')
            if base is None:
                base = f
            for j, (a, b) in enumerate(zip(base, f)):
                if a != b and j not in (2, 10):
                    raise CompileError(f'charRuns: varia il campo {j} ({a!r} -> {b!r}) non supportato in {where}')
            out.append({'start': r['start'], 'fill': r6(json.loads(f[2])[:3]) if f[6] == 'true' and f[2] != 'null' else None,
                        'allCaps': f[10] == 'true'})
        text['runs'] = out
    if doc.get('boxText'):
        raise CompileError(f'testo a paragrafo (box) non supportato in {where}')

    mo = child(tp, 'ADBE Text More Options')
    more = {
        'anchorGrouping': ANCHOR_GROUPING[child(mo, 'ADBE Text Anchor Point Option')['v']],
        'groupAlign': prop(child(mo, 'ADBE Text Anchor Point Align'), where),
        'fillStroke': RENDER_ORDER[child(mo, 'ADBE Text Render Order')['v']],
    }

    tg = find(props, 'ADBE Transform Group')
    T = {c['mn']: c for c in tg['c']}
    transform = {
        'anchor': prop(T['ADBE Anchor Point'], where),
        'position': prop(T['ADBE Position'], where),
        'scale': prop(T['ADBE Scale'], where),
        'rotation': prop(T['ADBE Rotate Z'], where),
        'opacity': prop(T['ADBE Opacity'], where),
    }
    for mn in ('ADBE Rotate X', 'ADBE Rotate Y', 'ADBE Orientation'):
        if mn in T and is_set(T[mn]):
            raise CompileError(f'{mn} non supportato ({where})')
    if is_set(T.get('ADBE Position_0', {})) and T['ADBE Position_0'].get('k'):
        raise CompileError(f'dimensioni separate non supportate ({where})')

    animators = []
    ag = child(tp, 'ADBE Text Animators')
    for an in (ag.get('c', []) if ag else []):
        aw = f'{where}/{an["n"]}'
        ap = child(an, 'ADBE Text Animator Properties')
        P = {}
        for lf in ap['c']:
            if lf.get('g'):
                continue
            mn = lf['mn']
            if not is_set(lf):
                continue
            if mn in ANIM_PROPS:
                P[ANIM_PROPS[mn]] = prop(lf, f'{aw}/{mn}')
            elif mn == 'ADBE Text Track Type':
                P['trackingType'] = TRACK_TYPE[lf['v']]
            elif mn == 'ADBE Text Line Anchor':
                P['lineAnchor'] = prop(lf, f'{aw}/{mn}')
            elif mn == 'ADBE Text Character Change Type':
                P['charChangeType'] = CHAR_ALIGN[lf['v']]
            elif mn == 'ADBE Text Character Range':
                P['charRange'] = CHAR_RANGE[lf['v']]
            elif mn in UNSUPPORTED_ANIM_PROPS or mn.startswith('ADBE 3DText') or mn.startswith('ADBE Text VF'):
                raise CompileError(f'proprietà animatore non supportata {mn} in {aw}')
            else:
                raise CompileError(f'proprietà animatore sconosciuta {mn} in {aw}')
        if 'tracking' in P:
            P.setdefault('trackingType', TRACK_TYPE[child(ap, 'ADBE Text Track Type')['v']])
            P.setdefault('lineAnchor', prop(child(ap, 'ADBE Text Line Anchor'), aw))
        if 'charOffset' in P:
            P.setdefault('charChangeType', CHAR_ALIGN[child(ap, 'ADBE Text Character Change Type')['v']])
            P.setdefault('charRange', CHAR_RANGE[child(ap, 'ADBE Text Character Range')['v']])
        sels = []
        for s in child(an, 'ADBE Text Selectors').get('c', []):
            sw = f'{aw}/{s["n"]}'
            if s['mn'] == 'ADBE Text Selector':
                adv = child(s, 'ADBE Text Range Advanced')
                A = {c['mn']: c for c in adv['c']}
                S = {c['mn']: c for c in s['c'] if not c.get('g')}
                units = RANGE_UNITS[A['ADBE Text Range Units']['v']]
                pre = 'ADBE Text Percent ' if units == 'percent' else 'ADBE Text Index '
                sel = {
                    'type': 'range', 'enabled': s.get('enabled', True) is not False, 'units': units,
                    'basedOn': BASED_ON[A['ADBE Text Range Type2']['v']],
                    'mode': SELECTOR_MODE[A['ADBE Text Selector Mode']['v']],
                    'start': prop(S[pre + 'Start'], f'{sw}/start'),
                    'end': prop(S[pre + 'End'], f'{sw}/end'),
                    'offset': prop(S[pre + 'Offset'], f'{sw}/offset'),
                    'amount': prop(A['ADBE Text Selector Max Amount'], f'{sw}/amount'),
                    'shape': RANGE_SHAPE[A['ADBE Text Range Shape']['v']],
                    'smoothness': prop(A['ADBE Text Selector Smoothness'], f'{sw}/smoothness'),
                    'easeHigh': prop(A['ADBE Text Levels Max Ease'], f'{sw}/easeHigh'),
                    'easeLow': prop(A['ADBE Text Levels Min Ease'], f'{sw}/easeLow'),
                    'randomize': bool(A['ADBE Text Randomize Order']['v']),
                    'seed': prop(A['ADBE Text Random Seed'], f'{sw}/seed'),
                }
                if A['ADBE Text Range Shape'].get('k') or A['ADBE Text Range Units'].get('k'):
                    raise CompileError(f'enum animata in {sw}')
            elif s['mn'] == 'ADBE Text Expressible Selector':
                S = {c['mn']: c for c in s['c'] if not c.get('g')}
                sel = {
                    'type': 'expression', 'enabled': s.get('enabled', True) is not False,
                    'basedOn': BASED_ON[S['ADBE Text Range Type2']['v']],
                    # l'Expression Selector di AE non ha proprietà Modalità: si combina sempre in Intersect
                    'mode': SELECTOR_MODE[S['ADBE Text Selector Mode']['v']] if 'ADBE Text Selector Mode' in S else 'intersect',
                    'amount': prop(S['ADBE Text Expressible Amount'], f'{sw}/amount'),
                }
            elif s['mn'] == 'ADBE Text Wiggly Selector':
                raise CompileError(f'Wiggly selector non supportato in {sw}')
            else:
                raise CompileError(f'selettore sconosciuto {s["mn"]} in {sw}')
            sels.append(sel)
        animators.append({'name': an['n'], 'enabled': an.get('enabled', True) is not False, 'props': P, 'selectors': sels})

    effects = []
    ep = find(props, 'ADBE Effect Parade')
    for e in (ep.get('c', []) if ep else []):
        etype = EFFECT_TYPES.get(e['mn'])
        if etype is None:
            raise CompileError(f'effetto sconosciuto {e["mn"]} in {where}')
        params, names = {}, {}
        for lf in leaves(e):
            if lf['mn'].startswith(e['mn'] + '-'):
                params[lf['mn']] = prop(lf, f'{where}/{e["n"]}/{lf["mn"]}')
                names[lf['mn']] = lf['n']
        effects.append({'type': etype, 'mn': e['mn'], 'name': e['n'], 'enabled': e.get('enabled', True) is not False,
                         'params': params, 'paramNames': names})

    for mn in ('ADBE Mask Parade',):
        mp = find(props, mn)
        if mp and mp.get('c'):
            raise CompileError(f'maschere non supportate in {where}')

    return {
        'index': L['index'], 'name': L['name'], 'in': r6(L['inPoint']), 'out': r6(L['outPoint']),
        'start': r6(L['startTime']), 'stretch': L['stretch'], 'enabled': L['enabled'], 'parent': L['parent'],
        'sourceRect': r6(L['sourceRect']),
        'text': text, 'moreOptions': more, 'transform': transform, 'animators': animators, 'effects': effects,
    }


# ---------------------------------------------------------------- timing
def all_props(obj):
    if isinstance(obj, dict):
        if ('k' in obj and isinstance(obj['k'], list)) or ('v' in obj and len(obj) <= 3 and 'x' in obj):
            yield obj
        for v in obj.values():
            yield from all_props(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from all_props(v)


def compute_timing(tpl, comp_dur):
    dur = tpl['duration']
    intervals = []
    for L in tpl['layers']:
        if L['in'] > 0.01:
            intervals.append((L['in'], L['in']))
        for P in all_props(L):
            x = P.get('x')
            if x and x.get('kind') == 'fn' and x['id'] in FN_SETTLE:
                intervals.append((max(0.0, L['in']), min(dur, L['in'] + FN_SETTLE[x['id']])))
            ks = P.get('k')
            if not ks:
                continue
            for a, b in zip(ks, ks[1:]):
                if a['t'] >= dur or not segment_changes(a, b):
                    continue
                intervals.append((max(0.0, a['t']), min(dur, b['t'])))
    intervals.sort()
    groups = []
    for s, e in intervals:
        if groups and s <= groups[-1][1] + 0.12:
            groups[-1][1] = max(groups[-1][1], e)
        else:
            groups.append([s, e])
    intro_end = groups[0][1] if groups else 0.0
    outro = None
    if len(groups) > 1:
        # un gruppo successivo che arriva fino alla fine = animazione d'uscita
        outro = groups[1][0]
        intro_end = groups[0][1]
    # layer che spariscono prima della fine (oltre la tolleranza) = uscita
    for L in tpl['layers']:
        if L['out'] < dur - 0.25 and L['out'] > intro_end:
            outro = L['out'] if outro is None else min(outro, L['out'])
    return {'introEnd': round(intro_end, 5), 'outroStart': None if outro is None else round(outro, 5)}


# ---------------------------------------------------------------- slot
def rest_box(L, t):
    """Centro approssimato (comp) del testo a riposo, da sourceRect e trasformazione al tempo t."""
    tr = L['transform']
    a = key_value_at(tr['anchor'], t)
    p = key_value_at(tr['position'], t)
    s = key_value_at(tr['scale'], t)
    if tr['scale'].get('x'):
        s = [100, 100]
    if s[0] == 0 or s[1] == 0:
        s = [100, 100]
    r = L['sourceRect']
    cx, cy = r[0] + r[2] / 2, r[1] + r[3] / 2
    x = p[0] + (cx - a[0]) * s[0] / 100
    y = p[1] + (cy - a[1]) * s[1] / 100
    h = r[3] * s[1] / 100
    return x, y, h


def norm_text(s):
    return re.sub(r'\s+', ' ', s.strip().upper())


SLOT_OVERRIDES = {
    # id: [{'layers': [...]}, ...] in ordine di lettura, quando l'automatico non basta (verificato sui GT/GIF)
    'txt8': [{'layers': [2]}, {'layers': [1]}],    # TXTFX compare per primo, "Song lyrics" in sovrimpressione
    'txt14': [{'layers': [1]}, {'layers': [2]}, {'layers': [3]}],  # PLACE / LYRICS, poi il timbro HERE ruotato
    'txt20': [{'layers': [1]}, {'layers': [2]}],   # ADD LYRIC poi "Animations" (script sovrapposto)
}

# Interruttore "sfocatura di movimento" dei layer: non presente nel dump. Le comp hanno motionBlur=true e il
# confronto GT con/senza MB (compare.py --opts) migliora l'IoU su quasi tutti i template -> MB attivo su tutti
# i layer delle comp con motionBlur, tranne le eccezioni qui sotto (id -> indici layer senza MB).
MOTION_BLUR_OFF = {
}

# Layer 2D in comp con layer 3D (lo switch 3D non è nel dump): il motore tratta come 3D i layer con z != 0 e li
# ordina per profondità; questi layer restano invece nella loro posizione di pila (verificato sui GT).
LAYERS_2D = {
    'txt5': (1,),   # LYRICS sopra lo script "Animations" (z=-1) nei GT
}

# tempo di assestamento (s) delle espressioni fn che animano da inPoint (per il calcolo di introEnd)
FN_SETTLE = {
    'cosBounce_d04_f3_a20_k8': 0.75,
    'cosBounce_d05_f2_a80_k9': 0.85,
    'springIn_f3_k7_d010_r02': 0.80,
    'springIn_f15_k5_d025_r1': 1.20,
}


def compute_slots(tpl, rest_t):
    layers = tpl['layers']
    groups = {}
    for L in layers:
        groups.setdefault(norm_text(L['text']['text']), []).append(L)
    items = []
    for key, Ls in groups.items():
        boxes = [rest_box(L, rest_t) for L in Ls]
        x = sum(b[0] for b in boxes) / len(boxes)
        y = sum(b[1] for b in boxes) / len(boxes)
        h = max(b[2] for b in boxes)
        items.append({'layers': sorted(L['index'] for L in Ls), 'x': x, 'y': y, 'h': h})
    # ordine di lettura: righe (alto -> basso), poi sinistra -> destra
    items.sort(key=lambda it: it['y'])
    rows = []
    for it in items:
        if rows and abs(it['y'] - rows[-1][0]['y']) < 0.35 * min(it['h'], rows[-1][0]['h']):
            rows[-1].append(it)
        else:
            rows.append([it])
    ordered = []
    for row in rows:
        ordered.extend(sorted(row, key=lambda it: it['x']))
    return [{'layers': it['layers']} for it in ordered]


# ---------------------------------------------------------------- main
def tpl_number(fn):
    return int(re.match(r'TXT (\d+)__', os.path.basename(fn)).group(1))


def main():
    files = sorted((f for f in os.listdir(DUMP_DIR) if f.endswith('.json')), key=lambda f: tpl_number(f))
    if len(files) != 22:
        print(f'ATTENZIONE: trovati {len(files)} dump (attesi 22)')
    for ps, spec in FONTS.items():
        rel = spec if isinstance(spec, str) else spec['url']
        if not os.path.exists(os.path.join(WEB, rel)):
            raise CompileError(f'File font mancante: web/{rel} ({ps})')
    templates = []
    used_fonts = set()
    for fn in files:
        d = json.load(open(os.path.join(DUMP_DIR, fn)))
        n = tpl_number(fn)
        layers = [compile_layer(L, d['name'], d['frameDuration']) for L in d['layers'] if L['type'] == 'text']
        if len(layers) != len(d['layers']):
            raise CompileError(f'{d["name"]}: layer non di testo presenti')
        for L in layers:
            used_fonts.add(L['text']['font'])
        comp_dur = d['duration']
        eff_dur = min(comp_dur, max(L['out'] for L in layers))
        tpl = {
            'id': f'txt{n}', 'name': d['name'], 'width': d['width'], 'height': d['height'],
            'fps': d['frameRate'], 'frameDuration': d['frameDuration'],
            'shutterAngle': d.get('shutterAngle', 180), 'shutterPhase': d.get('shutterPhase', 0),
            'compMotionBlur': bool(d.get('motionBlur', False)),
            'duration': round(eff_dur, 5), 'compDuration': comp_dur,
            'preview': f'templates/previews/lyrics{n}.gif',
            'layers': layers,
        }
        timing = compute_timing(tpl, comp_dur)
        tpl['timing'] = {'introEnd': timing['introEnd'], 'outroStart': timing['outroStart'],
                         'loopsAfterIntro': False}
        tpl['slots'] = SLOT_OVERRIDES.get(tpl['id']) or compute_slots(tpl, timing['introEnd'])
        # ordine chiavi leggibile
        for L in layers:
            L['motionBlur'] = bool(tpl.get('compMotionBlur')) and L['index'] not in MOTION_BLUR_OFF.get(tpl['id'], ())
            if L['index'] in LAYERS_2D.get(tpl['id'], ()):
                L['flat'] = True
        templates.append({k: tpl[k] for k in ['id', 'name', 'width', 'height', 'fps', 'frameDuration', 'shutterAngle', 'shutterPhase', 'duration',
                                              'compDuration', 'preview', 'slots', 'timing', 'layers']})
    out = {'version': 1, 'fonts': {k: v for k, v in FONTS.items()}, 'templates': templates}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump(out, f, ensure_ascii=False, separators=(',', ':'))
    print(f'OK: {len(templates)} template -> {os.path.relpath(OUT, ROOT)} ({os.path.getsize(OUT)//1024} KB)')
    for t in templates:
        slots = ' | '.join('+'.join(next(L['text']['text'] for L in t['layers'] if L['index'] == i) for i in s['layers'])
                           for s in t['slots'])
        print(f"  {t['id']:6s} dur={t['duration']:.3f} intro={t['timing']['introEnd']:.3f} "
              f"outro={t['timing']['outroStart']}  slots: {slots}")


if __name__ == '__main__':
    try:
        main()
    except CompileError as e:
        print('ERRORE COMPILAZIONE:', e, file=sys.stderr)
        sys.exit(1)
