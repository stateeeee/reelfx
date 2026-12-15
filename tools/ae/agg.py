import json,glob,re,collections
D='/private/tmp/claude-501/s/794183242668/scratchpad/aedump'
eff=collections.defaultdict(set); exprs=collections.defaultdict(set); fonts=collections.Counter(); animprops=collections.Counter(); sel=collections.Counter(); misc=collections.Counter(); layer_groups=collections.Counter()
def walk(props,tpl,ctx):
    for p in props:
        if p['mn']=='ADBE Effect Parade':
            for e in p.get('c',[]): eff[e['mn']+' ('+e['n']+')'].add(tpl)
        if p['mn'].startswith('ADBE Text') and not p.get('g'): animprops[p['mn']]+=1
        if p['mn'] in ('ADBE Text Selector','ADBE Text Expressible Selector','ADBE Text Wiggly Selector'): sel[p['mn']]+=1
        if p.get('g'): 
            if ctx==0: layer_groups[p['mn']]+=1
            walk(p.get('c',[]),tpl,ctx+1)
        if 'expr' in p: exprs[p['expr'].strip()].add(tpl+':'+p['mn'])
for f in glob.glob(D+'/TXT *.json'):
    if '__412' in f or '__460' in f: continue
    d=json.load(open(f)); tpl=d['name']
    misc['fps=%s %dx%d'%(d['frameRate'],d['width'],d['height'])]+=1
    for L in d['layers']:
        misc['type='+L['type']]+=1
        if L.get('blendingMode') not in (None,'NORMAL'): misc['blend='+L['blendingMode']]+=1
        if L.get('trackMatteType') not in (None,'NO_TRACK_MATTE'): misc['matte='+L['trackMatteType']]+=1
        if L.get('threeD'): misc['3D']+=1
        if L.get('motionBlur'): misc['motionBlur']+=1
        if L.get('parent'): misc['parented']+=1
        walk(L['props'],tpl,0)
        for p in L['props']:
            if p['mn']=='ADBE Text Properties':
                for c in p['c']:
                    if c['mn']=='ADBE Text Document':
                        td=c.get('v') or c['k'][0]['v']; fonts[td.get('font')]+=1
                        if 'k' in c: misc['textdoc keyed']+=1
                        if td.get('charRuns'): misc['charRuns']+=1
print("EFFECTS:"); [print(' ',k,sorted(v)) for k,v in sorted(eff.items())]
print("FONTS:",dict(fonts)); print("ANIM PROPS:",dict(animprops)); print("SELECTORS:",dict(sel)); print("MISC:",dict(misc)); print("LAYER GROUPS:",dict(layer_groups))
print("EXPRESSIONS (%d unique):"%len(exprs))
for e,v in exprs.items(): print('---',sorted(v)[:4],len(v)); print(e[:600])
