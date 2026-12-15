import json,glob,sys,os,re
D=sys.argv[1]
def walk(props,path,out):
    for p in props:
        q=path+"/"+p['n']
        if p.get('g'):
            walk(p.get('c',[]),q,out)
        else:
            tag=''
            if 'k' in p: tag='K%d[%s..%s]'%(len(p['k']),p['k'][0]['t'],p['k'][-1]['t'])
            if 'expr' in p: tag+=' EXPR'
            out.append((q,p['mn'],tag,p.get('v') if 'v' in p and not isinstance(p.get('v'),dict) else ''))
files=sorted(glob.glob(D+'/TXT *.json'),key=lambda f:int(re.search(r'TXT (\d+)__',f).group(1)))
for f in files:
    if '__412' in f or '__460' in f: continue
    d=json.load(open(f))
    print("=== %s %dx%d dur=%.2f fps=%s layers=%d"%(d['name'],d['width'],d['height'],d['duration'],d['frameRate'],len(d['layers'])))
    for L in d['layers']:
        td=None
        for p in L['props']:
            if p['mn']=='ADBE Text Properties':
                for c in p['c']:
                    if c['mn']=='ADBE Text Document': td=c.get('v') or (c.get('k') and c['k'][0]['v'])
        s="  L%d %s [%s] in=%.2f out=%.2f st=%.2f blend=%s matte=%s parent=%s 3d=%s"%(L['index'],L['name'],L['type'],L['inPoint'],L['outPoint'],L['startTime'],L.get('blendingMode'),L.get('trackMatteType'),L.get('parent'),L.get('threeD'))
        print(s)
        if td: print("     TEXT %r font=%s size=%s fill=%s stroke=%s/%s sw=%s track=%s just=%s caps=%s"%(td.get('text'),td.get('font'),td.get('fontSize'),td.get('fillColor') if td.get('applyFill') else None,td.get('strokeColor') if td.get('applyStroke') else None,td.get('strokeOverFill'),td.get('strokeWidth'),td.get('tracking'),td.get('justification'),td.get('allCaps')))
        out=[];walk(L['props'],'',out)
        for q,mn,tag,v in out:
            if 'Text Document' in mn: continue
            print("     %s {%s} %s %s"%(q,mn,tag,json.dumps(v)[:80] if v!='' else ''))
