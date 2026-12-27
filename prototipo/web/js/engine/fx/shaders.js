// Shader dei preset fx. Coordinate p = pixel comp con origine al centro, y verso il basso. Uscita premoltiplicata.
// uA = testo: rgb = tinta scelta dall'utente (bianco = colori del preset), a = copertura.
export const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in vec2 uv; out vec4 o;
uniform sampler2D uA,uB,uC,uD; uniform vec4 uAb,uBb,uCb,uDb;
uniform vec2 uPx; uniform vec4 uBox; uniform float uDen;
uniform float uT,uU,uK,uM,uN,uSeed;
uniform vec3 c1,c2,c3,c4; uniform vec4 uP;
#define PP (uBox.xy+uv*uBox.zw)
vec4 smp(sampler2D s, vec4 b, vec2 p){ vec2 q=(p-b.xy)/b.zw; if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) return vec4(0); return textureLod(s,q,0.); }
#define A(p) smp(uA,uAb,p)
#define B(p) smp(uB,uBb,p)
#define C(p) smp(uC,uCb,p)
#define D(p) smp(uD,uDb,p)
float sat(float x){ return clamp(x,0.,1.); }
float h1(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h2(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 h22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; mat2 m=mat2(1.6,1.2,-1.2,1.6); for(int i=0;i<5;i++){ s+=a*vn(p); p=m*p; a*=.5; } return s; }
float fbm3(vec2 p){ float s=0.,a=.5; mat2 m=mat2(1.6,1.2,-1.2,1.6); for(int i=0;i<3;i++){ s+=a*vn(p); p=m*p; a*=.5; } return s/.875; }
vec3 tintOf(vec4 t){ return t.a>.002 ? t.rgb/t.a : vec3(1); }
// se la lettera ha un colore scelto dall'utente (tinta non bianca) la sfumatura diventa nero -> colore -> bianco
vec3 recol(vec3 c, vec3 t){ float w=min(t.r,min(t.g,t.b)); if(w>.985) return c; float l=dot(c,vec3(.3,.59,.11));
  return l<.55 ? t*l/.55 : mix(t,vec3(1),(l-.55)/.45); }
`;
export const FRAG = {
  gauss: `uniform vec2 uDir; uniform float uSig;
void main(){ vec2 p=PP; vec4 s=vec4(0); float w=0.; for(int i=-12;i<=12;i++){ float x=float(i); float g=exp(-.5*x*x/(uSig*uSig)); s+=g*A(p+uDir*x); w+=g; } o=s/w; }`,
  // gotico: bianco con luce che attraversa e base piu' calda
  gothic: `void main(){ vec2 p=PP; vec4 t=A(p); vec3 c=tintOf(t);
  float d=p.x+p.y*.55-mix(-900.,1000.,uU); float s=exp(-d*d/5200.)*(uU>0.&&uU<1.?1.:0.);
  vec3 k=mix(vec3(1.),vec3(1.,.80,.78),sat(p.y/260.+.35)); c*=mix(k,vec3(1),step(.99,1.-min(c.r,min(c.g,c.b))));
  c+=s*.9; c=min(c,1.); o=vec4(c*t.a,t.a); }`,
  chrome: `vec3 env(vec3 n){ float a=n.y*1.02+n.x*.30; a+=.10*sin(n.x*4.5+uT*1.5)+.05*sin(n.y*9.-uT*1.1);
  float s=sat(a*.5+.5); float v=mix(1.,.66,smoothstep(.0,.20,s)); v=mix(v,.10,smoothstep(.22,.43,s)); v=mix(v,.02,smoothstep(.43,.485,s));
  v=mix(v,1.,smoothstep(.49,.535,s)); v=mix(v,.60,smoothstep(.56,.78,s)); v=mix(v,1.,smoothstep(.80,.93,s));
  vec3 c=mix(vec3(.02,.03,.07),vec3(1.),v); c=mix(c,c*vec3(.72,.84,1.08),smoothstep(.05,.5,1.-v)*.9); return c; }
float H(vec2 p){ return B(p).a*.34+C(p).a*.36+D(p).a*.30; }
void main(){ vec2 p=PP; vec4 t=A(p); if(t.a<.003){ o=vec4(0); return; }
  float e=uK*.012; float kx=(H(p-vec2(e,0))-H(p+vec2(e,0)))/(2.*e), ky=(H(p-vec2(0,e))-H(p+vec2(0,e)))/(2.*e);
  vec2 g=vec2(kx,ky)*uK*.22; vec3 n=normalize(vec3(g,.42));
  vec3 c=env(vec3(n.xy*1.12,n.z));
  float rim=smoothstep(.55,.98,length(n.xy)); c=mix(c,c*.75,rim*.5);
  float gl=pow(sat(n.y*-.72+n.x*-.42+n.z*.52),26.); c+=gl*.55;
  c=recol(sat(1.)*min(c,1.),tintOf(t)); o=vec4(min(c,1.)*t.a,t.a); }`,
  fire: `vec3 pal(float h){ vec3 c=mix(vec3(.10,.0,.0),vec3(.66,.03,.0),smoothstep(.0,.24,h)); c=mix(c,vec3(1.,.26,.0),smoothstep(.20,.48,h));
  c=mix(c,vec3(1.,.66,.05),smoothstep(.44,.72,h)); c=mix(c,vec3(1.,.96,.66),smoothstep(.74,.98,h)); return c; }
void main(){ vec2 p=PP; vec4 tt=A(p); float t=uT, g=smoothstep(0.,.8,uU);
  vec2 w=vec2(fbm3(vec2(p.x*.0082,p.y*.0062+t*1.5)),fbm3(vec2(p.x*.0082+31.,p.y*.0062+t*1.5+9.)))-.5; float w2=fbm3(vec2(p.x*.027,p.y*.016+t*3.1))-.5;
  float j=h2(gl_FragCoord.xy), f=0.; vec3 tint=tintOf(tt);
  for(int i=0;i<24;i++){ float k=(float(i)+j)/24.; vec2 q=p+vec2((w.x*230.+w2*84.)*k*(.35+k),k*250.); vec4 a=B(q); float z=a.a*(1.-k); if(z>f){ f=z; if(a.a>.08) tint=min(a.rgb/a.a,vec3(1)); } }
  float n=fbm(vec2(p.x*.0135+w.x*2.4,p.y*.0082+t*2.6)); float h=sat((f*1.62*g-n*.98)*1.75+.10*f*g);
  float tx=fbm(vec2(p.x*.021+w.x*3.,p.y*.011+t*3.4)); vec3 fc=pal(sat(h*(.16+.92*tx)*mix(1.,.80,smoothstep(.5,1.,f)))); float fa=smoothstep(.02,.30,h)*smoothstep(.10,.36,h*(.35+tx));
  float ed=smoothstep(.42,.98,B(p).a), nb=fbm(vec2(p.x*.0095+4.,p.y*.0125+t*1.2)); float hb=mix(.40,.90,ed)+(nb-.5)*.62; float ig=smoothstep(.0,.16,uU*1.35-nb*.95);
  float fl=(1.-smoothstep(.10,.42,uU*1.35-nb*.95))*ig; vec3 bc=pal(sat(hb))+fl*vec3(.6,.5,.35); float ba=tt.a*ig;
  vec3 c=recol(mix(fc,min(bc,1.),ba/max(ba+fa*(1.-ba),.001)),tint); float a=ba+fa*(1.-ba); o=vec4(c*a,a); }`,  gold: `vec3 env(vec3 n){ float a=n.y*1.02+n.x*.34; a+=.10*sin(n.x*4.2+uT*1.8)+.05*sin(n.y*8.-uT*1.3); float s=sat(a*.5+.575);
  float v=mix(.98,.62,smoothstep(.0,.22,s)); v=mix(v,.16,smoothstep(.24,.43,s)); v=mix(v,.06,smoothstep(.43,.485,s)); v=mix(v,1.,smoothstep(.49,.54,s)); v=mix(v,.56,smoothstep(.57,.78,s)); v=mix(v,.96,smoothstep(.80,.93,s));
  vec3 c=mix(vec3(.16,.06,.0),vec3(.72,.38,.03),smoothstep(.0,.38,v)); c=mix(c,vec3(1.,.74,.20),smoothstep(.36,.68,v)); c=mix(c,vec3(1.,.96,.74),smoothstep(.70,1.,v)); return c; }
float H(vec2 p){ return B(p).a*.40+C(p).a*.36+D(p).a*.24; }
void main(){ vec2 p=PP; vec4 t=A(p); if(t.a<.003){ o=vec4(0); return; }
  float e=uK*.012; float kx=(H(p-vec2(e,0))-H(p+vec2(e,0)))/(2.*e), ky=(H(p-vec2(0,e))-H(p+vec2(0,e)))/(2.*e);
  vec3 n=normalize(vec3(vec2(kx,ky)*uK*.20,.42)); vec3 c=env(vec3(n.xy*1.12,n.z));
  c+=pow(sat(n.y*-.72+n.x*-.42+n.z*.52),24.)*vec3(.6,.5,.3); c=recol(min(c,1.),tintOf(t)); o=vec4(c*t.a,t.a); }`,
  // adesivo olografico
  holo: `void main(){ vec2 p=PP; vec4 t=A(p); if(t.a<.003){ o=vec4(0); return; } float e=3.;
  vec2 g=vec2(B(p-vec2(e,0)).a-B(p+vec2(e,0)).a, B(p-vec2(0,e)).a-B(p+vec2(0,e)).a);
  float d=p.x*.0021+p.y*.0034+uT*.42+.17*sin(p.x*.0085+uT)+.13*sin(p.y*.0125-uT*1.3)+g.x*1.0+g.y*1.2;
  vec3 c=.5+.5*cos(6.2832*(d+vec3(.0,.33,.67))); c=mix(c,vec3(.95,.55,1.),.18); c=pow(c,vec3(.72)); c=mix(vec3(dot(c,vec3(.33))),c,1.12);
  float s=p.x+p.y*.7+620.-mod(uT*900.,2600.); c+=.55*exp(-s*s/5200.); c+=.9*pow(sat(-g.x*1.1-g.y*1.7),1.3)*.8; c-=.35*sat(g.x*.9+g.y*1.5);
  float f=step(.985,h2(floor(p/4.)+floor(uT*7.)*.0))*step(.5,sin(uT*7.+h2(floor(p/4.))*40.)); c+=f*.8;
  c=recol(clamp(c,0.,1.),tintOf(t)); o=vec4(c*t.a,t.a); }`,
  // monitor di sorveglianza: righe, grana, alone verde
  crt: `void main(){ vec2 p=PP; float l=floor(p.y/3.); float j=(h2(vec2(l,floor(uT*24.)))-.5); float band=exp(-pow((p.y-uBox.y-mod(uT*310.,uBox.w+240.)+120.)/46.,2.));
  vec2 q=p+vec2(j*(1.2+band*26.),0.); vec4 t=A(q); vec4 r=A(q+vec2(2.2,0)), b=A(q-vec2(2.2,0)); vec3 c=vec3(r.r,t.g,b.b); float a=max(t.a,max(r.a,b.a));
  float sl=.80+.20*sin(p.y*2.0944); float n=h2(p+floor(uT*24.)*17.3); c*=sl*(.88+.24*n); vec4 g=B(p); c=c*vec3(.90,1.,.92)+g.rgb*vec3(.10,.42,.18)*.9; a=max(a*(.88+.12*n),g.a*.42);
  o=vec4(min(c,vec3(a)),a); }`,
  // vista annebbiata
  drunk: `void main(){ vec2 p=PP; vec2 q=p+uK*vec2(sin(p.y*.0105+uT*1.9)+.5*sin(p.y*.027-uT*1.3),.55*sin(p.x*.008+uT*1.6)); o=A(q); }`,
  // cristalli: celle sfaccettate che crescono dal centro
  ice: `vec4 vor(vec2 x){ vec2 n=floor(x),f=fract(x),mg,mr; float md=8.; vec2 id=vec2(0); for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ vec2 g=vec2(i,j),q=g+h22(n+g)-f; float d=dot(q,q); if(d<md){md=d;mr=q;mg=g;id=n+g;} }
  md=8.; for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){ vec2 g=mg+vec2(i,j),q=g+h22(n+g)-f; if(dot(mr-q,mr-q)>.00001) md=min(md,dot(.5*(mr+q),normalize(q-mr))); } return vec4(md,id,0.); }
  float H(vec2 p){ return B(p).a*.5+C(p).a*.5; }
  void main(){ vec2 p=PP; vec4 t=A(p); vec4 v=vor(p/(uK*.185)); float h=h2(v.yz+3.1); vec2 rn=h22(v.yz+9.7)*2.-1.;
  float th=h*.55+length((v.yz*uK*.185)/vec2(uM*.62,uM*.30))*.42; float rv=smoothstep(th-.02,th+.05,uU*1.12); if(t.a<.003||rv<.003){ o=vec4(0); return; }
  float e=uK*.012; vec2 g=vec2(H(p-vec2(e,0))-H(p+vec2(e,0)),H(p-vec2(0,e))-H(p+vec2(0,e)))/(2.*e)*uK*.20;
  vec3 n=normalize(vec3(g+rn*.62,.62)); float a=n.x*1.5+n.y*2.3; float w=.5+.5*sin(a*3.6+h*3.+uT*1.7); w=pow(w,1.35);
  vec3 c=mix(vec3(.02,.16,.42),vec3(.20,.62,.98),smoothstep(.0,.45,w)); c=mix(c,vec3(.74,.95,1.),smoothstep(.40,.72,w)); c=mix(c,vec3(1.),smoothstep(.74,.96,w));
  c+=(1.-smoothstep(.0,.055,v.x))*.30; c+=pow(max(0.,sin(uT*2.6+h*60.)),22.)*.95; float rim=smoothstep(.40,.80,length(g)); c=mix(c,vec3(.93,.985,1.),rim*.80*smoothstep(.55,-.1,g.y)); c=mix(c,vec3(.05,.22,.50),rim*.45*smoothstep(.1,.7,g.y)); c+=(1.-smoothstep(0.,.35,uU*1.12-th))*.7;
  c=recol(clamp(c,0.,1.),tintOf(t)); float al=t.a*rv; o=vec4(c*al,al); }`,
  // fumo che si addensa in lettere, con volute che salgono
  smoke: `void main(){ vec2 p=PP; float x=(p.x+uK*.5)/uK; float lt=sat(uU*1.55-sat(x)*.55);
  vec2 f=vec2(fbm(p*.0040+vec2(0.,uT*.50)),fbm(p*.0040+vec2(37.,uT*.50+11.)))-.5; vec2 f2=vec2(fbm(p*.0125+vec2(5.,uT*1.0)),fbm(p*.0125+vec2(9.,uT*1.0)))-.5;
  float am=pow(1.-lt,1.35)*330.; vec2 q=p+(f*1.7+f2*.55)*am+vec2(0.,am*.32); vec4 t=A(q); float s1=B(q).a,s2=C(q).a; float k=smoothstep(.35,.95,lt);
  float m=mix(s2*.95+s1*.35,t.a,k); m*=smoothstep(.0,.22,lt); m*=mix(.45+1.1*fbm(p*.010+vec2(uT*.2,uT*.7)),1.,k);
  vec2 w=p+vec2((fbm(p*.0060+vec2(3.,uT*.62))-.5)*190.,(60.+150.*fbm(p*.004+vec2(1.,uT*.4)))); float s=C(w).a*smoothstep(.40,.86,fbm(p*.0085+vec2(uT*.12,uT*.85)))*.62*smoothstep(.0,.4,lt);
  vec4 tt=A(p); vec3 c=mix(vec3(.80,.84,.90),vec3(1.),k)*tintOf(tt.a>.2?tt:C(p)); float a=sat(max(m,s*(1.-tt.a*k))); o=vec4(c*a,a); }`,
  // termocamera
  thermal: `vec3 iron(float x){ vec3 c=mix(vec3(.02,.0,.16),vec3(.20,.0,.55),smoothstep(.0,.18,x)); c=mix(c,vec3(.78,.0,.52),smoothstep(.16,.38,x)); c=mix(c,vec3(1.,.24,.08),smoothstep(.36,.58,x)); c=mix(c,vec3(1.,.72,.0),smoothstep(.56,.78,x)); c=mix(c,vec3(1.,1.,.88),smoothstep(.80,.98,x)); return c; }
  void main(){ vec2 p=PP; vec2 q=(floor(p/3.)+.5)*3.; vec4 t=A(p); float b=B(q).a,cc=C(q).a; float n=fbm(q*.0052+vec2(uT*.32,-uT*.50)); float n2=fbm(q*.013+vec2(-uT*.4,uT*.3)+n*1.6);
  float hot=mix(.30,1.16,smoothstep(.18,.74,n*.62+n2*.42)); float v=t.a*mix(.30,hot,b); v=max(v,cc*.40); float u=uU; v*=smoothstep(.0,1.,u*1.9-n*.9); v+=(h2(q+floor(uT*18.)*3.1)-.5)*.05*step(.02,v);
  vec3 c=iron(sat(v)); c=recol(c,tintOf(t)); float a=max(t.a*smoothstep(.0,.5,u*1.9-n*.9),smoothstep(.03,.30,v)*.92); o=vec4(c*a,a); }`,
  // liquido denso: lettere e gocce si fondono, riflessi lucidi
  goo: `float H(vec2 p){ return B(p).a*.25+C(p).a*.40+D(p).a*.35; }
  void main(){ vec2 p=PP; float w=.5+.10*(1.-uU); float b=B(p).a; float aa=.9/uDen/8.; float al=smoothstep(w-.07,w+.07,b); if(al<.003){ o=vec4(0); return; }
  float e=uK*.012; vec2 g=vec2(H(p-vec2(e,0))-H(p+vec2(e,0)),H(p-vec2(0,e))-H(p+vec2(0,e)))/(2.*e)*uK*.20; vec3 n=normalize(vec3(g,.42));
  float y=sat((p.y-uBox.y)/uBox.w); vec3 c=mix(c1,c2,smoothstep(.10,.80,y+.16*sin(p.x*.006+uT*.8))); c*=.62+.52*n.z; c=mix(c,c*.42,smoothstep(.10,.85,n.y)); 
  float s1=pow(sat(-n.y*.74-n.x*.34+n.z*.55),34.), s2=smoothstep(.60,.72,-n.y*.92+n.x*.10)*smoothstep(.98,.80,-n.y); c+=s1*1.0+s2*.42*vec3(1.,.85,1.); c+=smoothstep(.55,.95,n.y)*vec3(.55,.18,.85)*.55;
  vec4 t=B(p); vec3 ti=min(t.a>.01?t.rgb/t.a:vec3(1),1.); if(min(ti.r,min(ti.g,ti.b))<=.985) c=recol(clamp(c*(.50/max(.08,dot(mix(c1,c2,smoothstep(.10,.80,y)),vec3(.3,.59,.11)))),0.,1.),ti); c=clamp(c,0.,1.); o=vec4(c*al,al); }`,
  // videocassetta
  vhs: `void main(){ vec2 p=PP; float fr=floor(uT*30.); float ln=floor(p.y/4.); float u=uU; float j=(vn(vec2(ln*.21,fr*.37))-.5)*5.; float tr=mod(uT*.42+.12,1.25)*uBox.w+uBox.y-60.; float bd=smoothstep(64.,0.,abs(p.y-tr)); j+=bd*(vn(vec2(ln*.9,fr))-.35)*120.;
  float roll=(1.-smoothstep(.0,.9,u)); j+=roll*roll*(vn(vec2(ln*.05,fr*.8))-.5)*620.; j+=sin(p.y*.045+uT*5.)*1.4; float hs=(p.y>uBox.y+uBox.w-70.)?1.:0.;
  vec2 q=p+vec2(j,roll*roll*140.*sin(fr*2.1)); float cx=5.5+8.*bd+26.*roll; vec4 L=A(q); vec4 r=vec4(0),b=vec4(0); for(int i=0;i<7;i++){ float k=float(i)/6.; r+=A(q+vec2(cx+k*16.,1.5)); b+=A(q-vec2(cx+k*13.,-1.5)); } r/=7.; b/=7.;
  vec3 c=vec3(L.r*.80+r.r*.36,L.g*.93,L.b*.80+b.b*.42); c.r=max(c.r,r.r*.88); c.b=max(c.b,b.b*.98); c.g=max(c.g,b.g*.28); float a=max(L.a,max(r.a*.86,b.a*.86));
  float n=h2(vec2(floor(p.x/3.),ln)+fr*13.7); float st=step(.985-.12*bd,h2(vec2(floor(p.x/46.+fr*7.),ln*1.7+fr)))*(.25+bd); c*=.86+.14*sin(p.y*1.57); c+=(n-.5)*.16*a; float g=st*step(.4,n)*(.65*bd+.18); c+=g; a=max(a,g); vec4 h=B(q); c+=h.rgb*.14; a=max(a,h.a*.2);
  a*=smoothstep(.0,.08,u); c*=smoothstep(.0,.08,u); o=vec4(min(max(c,0.),vec3(max(a,0.))),sat(a)); }`,
  // segnale disturbato: blocchi spostati e canali separati
  glitch: `void main(){ vec2 p=PP; float f=floor(uT*22.); float k=uK; float off=0.; for(int i=0;i<3;i++){ float hh=mix(16.,96.,h1(float(i)*3.7+f)); float id=floor((p.y+h1(f+float(i))*90.)/hh); float r=h2(vec2(id,f*1.3+float(i)*17.)); if(r>1.-.46*k) off+=(h2(vec2(id*3.1,f+float(i)*5.))-.5)*300.*k; }
  float bx=step(1.-.10*k,h2(floor(vec2(p.x/86.,p.y/26.))+f*1.7)); vec2 q=p+vec2(off,0.); q=mix(q,(floor(q/20.)+.5)*20.,bx); float s=mix(2.2,20.,k)*(h1(f)*.6+.5);
  vec4 a=A(q),r=A(q+vec2(s,s*.18)),b=A(q-vec2(s,s*.18)); float ga=a.a,ra=r.a,ba=b.a; vec3 t=tintOf(a); float dl=.22+.78*k;
  vec3 c=t*ga; float al=ga; c+=c2*ra*(1.-ga)*sat(dl+.35)+c1*ba*(1.-ga)*(1.-ra*.5)*sat(dl+.35); al=max(al,max(ra,ba)*sat(dl+.35)); 
  float iv=step(1.-.05*k,h2(floor(vec2(p.x/150.,p.y/34.))+f*3.3)); float inb=step(uBox.x+150.,p.x)*step(p.x,uBox.x+uBox.z-150.); c=mix(c,mix(c1,c2,step(.5,h1(f+3.)))*(1.-ga),iv*inb); al=max(al,iv*inb);
  float rv=step(h2(vec2(floor(p.y/22.),7.)),uU*1.05); float ln=.90+.10*step(.5,fract(p.y/6.)); c*=ln*rv; al*=rv; o=vec4(min(c,vec3(al)),al); }`,
  // pixel: celle che si accendono, retino a due toni
  pixel: `float bay(vec2 c){ int x=int(mod(c.x,4.)),y=int(mod(c.y,4.)); int i=y*4+x; float m[16]=float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return (m[i]+.5)/16.; }
  void main(){ vec2 p=PP; vec2 org=uBox.xy; vec2 c=floor((p-org)/uK); vec2 m=org+(c+.5)*uK; vec4 t=A(m); float on=step(.5,t.a); float x=(m.x+uM*.5)/uM; float h=h2(c+7.); float th=sat(x)*.50+h*.45; float lt=(uU*1.24-th)*7.;
  float up=0.; vec4 s=A(m+vec2(0.,uK*4.)); if(on<.5&&lt>0.&&lt<1.2&&s.a>.5&&h>.55) up=1.;
  vec2 sh=m-vec2(uK*.9); float so=step(.5,A(sh).a)*(1.-on); float y=sat((m.y+uN*.5)/uN); vec3 k=mix(c1,c2,step(bay(c),y*1.05-.05+.12*sin(uT*3.+m.x*.01))); vec3 col=mix(vec3(1.),k,sat(lt*.8-.4)); col=recol(col,tintOf(t));
  float al=0.; vec3 o3=vec3(0); if(on>.5&&lt>0.){ al=1.; o3=col; } else if(up>.5){ al=1.; o3=vec3(1.); } else if(so>.5&&lt>1.){ al=1.; o3=vec3(.02,.16,.10); } 
  vec2 g=fract((p-org)/uK); float gr=1.-.16*step(.86,max(g.x,g.y)); o=vec4(o3*gr*al,al); }`,
  // vernice spray: grana sui bordi, polvere attorno
  spray: `void main(){ vec2 p=PP; vec2 z=p*230./uK; float n=h2(floor(p*1.0)+3.), n2=vn(z*.32), n3=fbm(z*.02); vec4 t=A(p); float b=B(p+(vec2(vn(z*.055),vn(z*.055+40.))-.5)*.040*uK).a,c=C(p).a,m=D(p).a;
  float ed=smoothstep(.36,.56,b+(n-.5)*.24+(n2-.5)*.10); float body=ed*mix(.88,1.,smoothstep(.2,.8,n3+.3)); float dust=step(1.-c*.24,n)*(.35+.55*n2); float mm=smoothstep(.10,.75,m+(n-.5)*.35); float md=smoothstep(.02,.5,m);
  vec4 bt=B(p); vec3 ti=bt.a>.02?min(bt.rgb/bt.a,1.):vec3(1); float w=min(ti.r,min(ti.g,ti.b)); vec3 col=w>.985?c1:ti; col*=.90+.16*n2; float a=max(body*mm,dust*md*.8); o=vec4(col*a,a); }`,  // raggi di luce che escono dalle lettere
  rays: `void main(){ vec2 p=PP; vec2 d=(uP.xy-p); float s=0.,w=0.; float j=h2(gl_FragCoord.xy); for(int i=0;i<44;i++){ float k=(float(i)+j)/44.; float g=pow(1.-k,1.6); s+=A(p+d*k*.62).a*g; w+=g; } s/=w; float r=length(d); float f=exp(-r*r/(520.*520.))*.8+.35; float fl=.92+.08*sin(uT*7.)+.05*sin(uT*17.);
  float ang=atan(d.y,d.x); float st=.70+.55*fbm3(vec2(ang*9.,uT*.35)); float u=smoothstep(.0,.35,uU)*(1.-.45*smoothstep(.55,1.,uU)); s=pow(s*1.55,1.15)*st*f*fl*u*1.7; vec3 c=mix(c1,vec3(1.),sat(s*.9))*s; o=vec4(min(c,1.),sat(s)); }`,
  // carta che brucia al contrario
  burn: `void main(){ vec2 p=PP; vec4 t=A(p); float x=(p.x+uK*.5)/uK; float n=fbm(p*.0085)*.62+fbm(p*.030)*.30; float th=n*.80+sat(x)*.42; float u=uU*1.34-.02; float d=u-th; float a=t.a*smoothstep(-.004,.012,d);
  float e=1.-smoothstep(.0,.085,d); float e2=1.-smoothstep(.0,.22,d); vec3 base=mix(vec3(.97,.94,.88),vec3(.78,.71,.62),smoothstep(.45,.75,fbm(p*.02+4.))*.55); vec3 c=mix(base,vec3(.10,.03,.01),e2*.92); vec3 hot=mix(vec3(1.,.22,.0),vec3(1.,.90,.45),smoothstep(.45,1.,e)); c=mix(c,hot,smoothstep(.12,.62,e)); 
  float gl=B(p).a*exp(-abs(d)*26.)*(1.-smoothstep(1.2,1.34,u)); c=recol(c,tintOf(t)); vec3 g=vec3(1.,.36,.04)*gl*.55; float al=max(a,gl*.55); o=vec4(min(c*a+g*(1.-a),vec3(al)),al); }`,
  // retino tipografico
  dots: `void main(){ vec2 p=PP; float an=.42; mat2 r=mat2(cos(an),-sin(an),sin(an),cos(an)); vec2 q=r*p/uK; vec2 c=floor(q)+.5; vec2 m=transpose(r)*(c*uK); float x=(m.x+m.y*.8+uM*.5)/uM; float u=smoothstep(.0,.42,uU*1.5-sat(x)); float wv=.5+.5*sin(m.x*.0075+m.y*.012-uT*3.4);
  float b=smoothstep(.12,.88,B(m).a); float R=.78*b*u*mix(.34,1.04,wv); float d=length(q-c); float aa=1.2/uK/uDen; float dt=smoothstep(R+aa,R-aa,d)*step(.03,R); vec4 t=A(p); vec4 tm=A(m); vec3 ti=tm.a>.3?tintOf(tm):vec3(1);
  float solid=t.a*smoothstep(.62,1.,uU); vec3 ink=min(ti.r,min(ti.g,ti.b))>.985?c1:ti; vec3 col=mix(ink,vec3(1.),dt); float a=max(solid,dt); o=vec4(col*a,a); }`,
  // scansione a fessura: il bordo della lettera si tira fino a fondo schermo
  slit: `void main(){ vec2 p=PP; float x0=uP.x,x1=uP.y; bool rv=uP.z>.5; float e=rv?mix(x1,x0,uU):mix(x0,x1,uU); vec4 c; if(rv? p.x>=e : p.x<=e){ c=A(p); vec3 t=tintOf(c); c.rgb=t*c.a; } else { vec4 s=A(vec2(e,p.y)); float d=abs(p.x-e); float end=rv? e+960. : 960.-e; float f=1.-smoothstep(.15,1.,d/max(end,1.)); f*=.55+.45*vn(vec2(p.y*.35,floor(uT*30.))); vec3 k=mix(vec3(1.),mix(c1,c2,sat(d/900.)),smoothstep(.0,220.,d)); f*=1.-smoothstep(.55,1.,uP.w); c=vec4(k*s.a*f,s.a*f); }
  float ed=exp(-pow((p.x-e)/7.,2.))*step(.01,uU)*step(uU,.995); float s=smoothstep(.0,.3,A(vec2(e,p.y)).a); c+=vec4(vec3(1.),1.)*ed*s*.9; o=min(c,1.); }`,
  // scia sottile che resta dietro (sinistra o destra)
  trail: `void main(){ vec2 p=PP; bool rt=uP.y>0.; float e=rt?uP.z:uP.x; float d=rt?p.x-e:e-p.x; if(d<0.){ o=vec4(0); return; } float s=max(A(vec2(e,p.y)).a,A(vec2(e+(rt?-22.:22.),p.y)).a); float n=vn(vec2(p.y*.22,uT*9.)), n2=vn(vec2(p.y*.9+p.x*.0008,uT*26.)); float L=mix(60.,560.,n*n);
  float f=exp(-d/L)*(.35+.65*n2)*smoothstep(0.,14.,d); vec3 k=mix(c1,c2,sat(d/500.)); o=vec4(k*s*f,s*f)*.9; }`,
  // frequenze: il testo fatto di linee orizzontali spostate da un'onda (uP.x = ampiezza ingresso, uP.y = colpo)
  lines: `float wv(float x,float i){ float a=(vn(vec2(x*.0052+uT*1.7,i*.37))-.5)*2., b=sin(x*.021-uT*7.+i*.5); float en=exp(-pow(x/(uM*.42),2.)); float in1=(vn(vec2(x*.010+i*7.3,i*1.7+uT*3.))-.5)*2.;
    float px=mod(uT/.56,1.)*2.6-1.3, g=exp(-pow((x/(uM*.5)-px)*3.4,2.)); return uK*((a*.62+b*.24)*(.55+1.5*uP.y)*en + (vn(vec2(x*.045,i*.9+uT*8.))-.5)*4.6*g*en) + in1*uP.x*(.4+.6*h1(i*3.1)); }
void main(){ vec2 p=PP; float S=uK, aa=.75/uDen, A0=0.; vec3 col=vec3(0); float fr=floor(p.y/S);
  for(int j=-6;j<=6;j++){ float i=fr+float(j), y=(i+.5)*S, w=wv(p.x,i); float d=abs(p.y-y-w); if(d>S) continue; vec4 t=A(vec2(p.x,y)); float m=smoothstep(.25,.75,t.a);
    float ex=smoothstep(uM*.5+uP.z,uM*.5-20.,abs(p.x)), ev=smoothstep(uN*.5+S*2.6,uN*.5-S*.4,abs(y)); float th=mix(.085*ex*ev,.44,m)*S; if(th<.02*S) continue; float a=smoothstep(th+aa,th-aa,d)*mix(.80*ex*ev,1.,m);
    float hot=sat(abs(w)/(S*.85)); vec3 k=mix(c1,c2,sat(.5+p.x/uM)); vec3 lc=mix(k*.95,mix(vec3(1),k,hot*.9),m); lc=mix(lc,tintOf(t)*mix(1.,.8,hot),m*step(.02,1.-min(tintOf(t).r,min(tintOf(t).g,tintOf(t).b)))); col=mix(col,lc,a); A0=max(A0,a); }
  float u=smoothstep(0.,.12,uU*1.3-(p.x/uM+.5)*.25); o=vec4(col*u*step(.001,A0),A0*u); o.rgb=min(o.rgb,vec3(o.a)); }`,
};
const PH = `#version 300 es
precision highp float;
uniform sampler2D uA; uniform vec4 uAb,uBox,uP; uniform float uT,uU,uDen,uM,uN,uK; uniform vec3 c1,c2; out vec4 vc;
float h1(float n){ return fract(sin(n*127.1)*43758.5453); }
uint hu(uint x){ x^=x>>16; x*=0x7feb352dU; x^=x>>15; x*=0x846ca68bU; x^=x>>16; return x; }
float r1(uint i,uint s){ return float(hu(i*7U+s)>>8)/16777216.; }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); float a=fract(sin(dot(i,vec2(127.1,311.7)))*43758.5),b=fract(sin(dot(i+vec2(1,0),vec2(127.1,311.7)))*43758.5),c=fract(sin(dot(i+vec2(0,1),vec2(127.1,311.7)))*43758.5),d=fract(sin(dot(i+vec2(1,1),vec2(127.1,311.7)))*43758.5); return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
vec2 curl(vec2 p){ float e=.12; float a=vn(p+vec2(0,e))-vn(p-vec2(0,e)),b=vn(p+vec2(e,0))-vn(p-vec2(e,0)); return vec2(a,-b)/(2.*e); }
void put(vec2 q,float s,vec4 c){ gl_Position=vec4((q.x-uBox.x)/uBox.z*2.-1.,1.-(q.y-uBox.y)/uBox.w*2.,0.,1.); gl_PointSize=max(1.,s*uDen); vc=c; }
`;
export const PTS = {
  // polvere: granelli che arrivano col vento, compongono la scritta e continuano a staccarsene
  dust: {
    vs: PH + `void main(){ uint id=uint(gl_VertexID); vec2 r=vec2(r1(id,1U),r1(id,2U)); vec2 p=uP.xy+r*(uP.zw-uP.xy); vec4 t=texture(uA,(p-uAb.xy)/uAb.zw);
  if(t.a<.5){ gl_Position=vec4(3.,3.,0.,1.); gl_PointSize=1.; vc=vec4(0); return; }
  float a=r1(id,3U), b=r1(id,4U), x=(p.x-uP.x)/(uP.z-uP.x); float t0=x*.42+a*.30; float u=clamp((uU-t0)/.55,0.,1.); float e=1.-pow(1.-u,3.);
  vec2 wind=vec2(-1.,-.10)*(420.+620.*b); vec2 c=curl(p*.0042+vec2(uT*.35,a*.6)); vec2 q=p+(wind+c*330.)*(1.-e)*(1.-e)+c*46.*(1.-e);
  float al=smoothstep(0.,.25,u), sz=mix(3.4,2.3,e)*(.65+.8*b);
  // granelli che si staccano dal bordo destro, portati via
  float w=step(.86,a)*step(uU,99.)*smoothstep(1.1,1.5,uU); float per=1.1+b*1.2, ph=fract(uT/per+a*13.); vec2 fly=vec2(1.,-.22)*ph*ph*(260.+520.*b)+curl(p*.006+uT*.5)*150.*ph; q=mix(q,p+fly,w); al*=mix(1.,(1.-ph)*.95,w);
  q+=(vec2(vn(p*.05+uT*1.4),vn(p*.05+uT*1.4+50.))-.5)*3.2; float sp=pow(r1(id+uint(floor(uT*14.))*101U,5U),22.); vec3 ti=t.rgb/max(t.a,.001); float wh=min(ti.r,min(ti.g,ti.b)); vec3 k=wh>.985?mix(c1,c2,smoothstep(.15,.95,b)):ti*(.75+.4*b); k=mix(k,vec3(1.),clamp(sp*1.6+(1.-e)*.25,0.,1.)); put(q,sz*(1.+sp*1.8),vec4(k*al,al)); }`,
    fs: `#version 300 es
precision mediump float; in vec4 vc; out vec4 o; void main(){ vec2 d=gl_PointCoord-.5; float a=smoothstep(.5,.28,length(d)); o=vc*a; }`,
  },
};
