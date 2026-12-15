import struct,sys
# Estrae una faccia da una collezione .ttc in un .ttf autonomo (stesse tabelle, nessuna modifica ai glifi).
#   .venv/bin/python tools/harness/extract_ttc_face.py /System/Library/Fonts/Supplemental/GillSans.ttc GillSans-UltraBold "web/fonts/GillSans-UltraBold (GillSans.ttc).ttf"
#   (senza il terzo argomento elenca le facce)
data=open(sys.argv[1],'rb').read()
assert data[:4]==b'ttcf'
n=struct.unpack('>I',data[8:12])[0]
offs=struct.unpack('>%dI'%n,data[12:12+4*n])
def name_of(off):
    numT=struct.unpack('>H',data[off+4:off+6])[0]
    tabs={}
    for i in range(numT):
        tag,cs,o,l=struct.unpack('>4sIII',data[off+12+16*i:off+28+16*i]); tabs[tag]=(cs,o,l)
    o,_=tabs[b'name'][1:]
    fmt,count,so=struct.unpack('>HHH',data[o:o+6]); r={}
    for i in range(count):
        pid,eid,lid,nid,l,oo=struct.unpack('>6H',data[o+6+12*i:o+18+12*i])
        if pid==3 and lid==0x409: r[nid]=data[o+so+oo:o+so+oo+l].decode("utf-16-be")
        elif pid==1 and lid==0 and nid not in r: r[nid]=data[o+so+oo:o+so+oo+l].decode("mac_roman")
    return tabs,r
for k,off in enumerate(offs):
    tabs,r=name_of(off)
    print(k, r.get(6), sorted(t.decode() for t in tabs))
    if len(sys.argv)>3 and r.get(6)==sys.argv[2]:
        # write standalone sfnt
        tags=sorted(tabs)
        numT=len(tags)
        hdr=data[off:off+4]
        es=1
        while (es<<1)<=numT: es<<=1
        sr=es*16; ent=es.bit_length()-1; rs=numT*16-sr
        out=bytearray(hdr+struct.pack('>HHHH',numT,sr,ent,rs))
        dirpos=len(out); out+=b'\0'*(16*numT)
        recs=[]
        for t in tags:
            cs,o,l=tabs[t]
            while len(out)%4: out+=b'\0'
            recs.append((t,cs,len(out),l)); out+=data[o:o+l]
        while len(out)%4: out+=b'\0'
        for i,(t,cs,o,l) in enumerate(recs): out[dirpos+16*i:dirpos+16*i+16]=struct.pack('>4sIII',t,cs,o,l)
        open(sys.argv[3],'wb').write(out); print('scritto',sys.argv[3],len(out))
