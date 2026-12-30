/** GLSL ES 3.00 fragment programs. Ported from SpektrafilmShaders.metal; every pass is a full-screen triangle on RGBA32F. */
import { lensPrograms } from '../render/lensShaders';
export const VERTEX = `#version 300 es
void main(){ vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2); gl_Position = vec4(p*2.0-1.0, 0.0, 1.0); }`;

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D; precision highp usampler2D;
out vec4 o;
#define PX ivec2(gl_FragCoord.xy)
const float LOG2_10 = 3.3219280948873623;
float log10_(float v){ return log2(v)/LOG2_10; }
vec3 log10_(vec3 v){ return log2(v)/LOG2_10; }
vec3 pow10_(vec3 v){ return exp2(v*LOG2_10); }
float spow(float a, float p){ return a==0.0 ? 0.0 : sign(a)*pow(abs(a), p); }
ivec2 clampPx(ivec2 p, ivec2 s){ return clamp(p, ivec2(0), s-1); }
`;

const CCTF = `
float enc1(float v, int t){
  if(t==1) return v<=0.0031308 ? v*12.92 : 1.055*spow(v,1.0/2.4)-0.055;
  if(t==2) return v<0.001953125 ? v*16.0 : spow(v,1.0/1.8);
  if(t==3) return v<0.018 ? v*4.5 : 1.099*spow(v,0.45)-0.099;
  return v; }
float dec1(float v, int t){
  if(t==1) return v<=0.040449936 ? v/12.92 : spow((v+0.055)/1.055,2.4);
  if(t==2) return v<0.03125 ? v/16.0 : spow(v,1.8);
  if(t==3) return v<0.0814364 ? v/4.5 : spow((v+0.099)/1.099,1.0/0.45);
  return v; }
vec3 encode3(vec3 v,int t){ return t==0?v:vec3(enc1(v.x,t),enc1(v.y,t),enc1(v.z,t)); }
vec3 decode3(vec3 v,int t){ return t==0?v:vec3(dec1(v.x,t),dec1(v.y,t),dec1(v.z,t)); }
`;

const RNG = `
uint pcg(uint v){ uint s=v*747796405u+2891336453u; uint w=((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }
uint rngInit(uint x,uint y,uint ch,uint sub,uint salt){
  uint h=pcg(x^0x9E3779B9u); h=pcg(h^(y*0x85EBCA6Bu)); h=pcg(h^((ch+1u)*0xC2B2AE35u)); h=pcg(h^((sub+1u)*0x27D4EB2Fu)); h=pcg(h^salt); return h|1u; }
float rngU(inout uint s){ s=pcg(s); return (float(s>>8u)+0.5)/16777216.0; }
float rngN(inout uint s){ float a=max(rngU(s),1e-7); float b=rngU(s); return sqrt(-2.0*log(a))*cos(6.28318530718*b); }
`;

const LUT3 = `
uniform sampler3D uLut; uniform vec3 uMin, uInvSpan;
vec3 pick(bvec3 c, vec3 a, vec3 b){ return mix(b, a, vec3(c)); }
vec3 pchip(vec3 p0,vec3 p1,vec3 p2,vec3 p3,float t,bool s,bool e){
  vec3 d1=p2-p1, d0=s?d1:(p1-p0), d2=e?d1:(p3-p2);
  vec3 m1, m2;
  if(s){ m1=0.5*(3.0*d1-d2); m1=pick(lessThanEqual(m1*d1,vec3(0.0)),vec3(0.0),m1); m1=pick(greaterThan(abs(m1),3.0*abs(d1)),3.0*d1,m1); }
  else { bvec3 k=greaterThan(d0*d1,vec3(0.0)); vec3 q=pick(k,d0+d1,vec3(1.0)); m1=pick(k,2.0*d0*d1/q,vec3(0.0)); }
  if(e){ m2=0.5*(3.0*d1-d0); m2=pick(lessThanEqual(m2*d1,vec3(0.0)),vec3(0.0),m2); m2=pick(greaterThan(abs(m2),3.0*abs(d1)),3.0*d1,m2); }
  else { bvec3 k=greaterThan(d1*d2,vec3(0.0)); vec3 q=pick(k,d1+d2,vec3(1.0)); m2=pick(k,2.0*d1*d2/q,vec3(0.0)); }
  float t2=t*t, t3=t2*t;
  return (2.0*t3-3.0*t2+1.0)*p1+(t3-2.0*t2+t)*m1+(-2.0*t3+3.0*t2)*p2+(t3-t2)*m2; }
vec3 lut3(vec3 cmy){
  int n=textureSize(uLut,0).x; vec3 c=clamp((cmy-uMin)*uInvSpan,0.0,1.0)*float(n-1);
  ivec3 b=min(ivec3(floor(c)),ivec3(n-2)); vec3 f=c-vec3(b); vec3 vz[4];
  for(int k=0;k<4;k++){ int z=clamp(b.z-1+k,0,n-1); vec3 vy[4];
    for(int j=0;j<4;j++){ int y=clamp(b.y-1+j,0,n-1);
      vy[j]=pchip(texelFetch(uLut,ivec3(max(b.x-1,0),y,z),0).xyz,texelFetch(uLut,ivec3(b.x,y,z),0).xyz,texelFetch(uLut,ivec3(b.x+1,y,z),0).xyz,texelFetch(uLut,ivec3(min(b.x+2,n-1),y,z),0).xyz,f.x,b.x==0,b.x==n-2); }
    vz[k]=pchip(vy[0],vy[1],vy[2],vy[3],f.y,b.y==0,b.y==n-2); }
  return pchip(vz[0],vz[1],vz[2],vz[3],f.z,b.z==0,b.z==n-2); }
`;

const CURVE = `
uniform sampler2D uCurve; uniform vec2 uCurveX; uniform float uGamma;
vec3 curve(vec3 x){
  int n=textureSize(uCurve,0).x; vec3 c=clamp((x*uGamma-uCurveX.x)*uCurveX.y,0.0,1.0)*float(n-1);
  ivec3 b=min(ivec3(floor(c)),ivec3(n-2)); vec3 f=c-vec3(b);
  return vec3(
    mix(texelFetch(uCurve,ivec2(b.x,0),0).x,texelFetch(uCurve,ivec2(b.x+1,0),0).x,f.x),
    mix(texelFetch(uCurve,ivec2(b.y,0),0).y,texelFetch(uCurve,ivec2(b.y+1,0),0).y,f.y),
    mix(texelFetch(uCurve,ivec2(b.z,0),0).z,texelFetch(uCurve,ivec2(b.z+1,0),0).z,f.z)); }
`;

const GAMUT = `
uniform int uAlgo; uniform mat3 uToXYZ, uFromXYZ; uniform vec3 uKnee, uLKnee, uCamD; uniform bool uLOn;
uniform float uWhite, uCamFL, uCamNBB, uCamZ, uCamAW, uCamScale, uCamFL025; uniform vec2 uLRange; uniform sampler2D uCMax;
float knee(float d, vec3 k){ if(k.y<=k.x+1e-6) return min(d,k.y); if(d<=k.x) return d;
  float s=k.y-k.x, x=(d-k.x)/s, p=max(k.z,1e-4); return k.x+s*x/pow(1.0+pow(x,p),1.0/p); }
float cmax(float L,float h){ ivec2 z=textureSize(uCMax,0); float y=(clamp(L,uLRange.x,uLRange.y)-uLRange.x)/(uLRange.y-uLRange.x)*float(z.y-1);
  int l=clamp(int(floor(y)),0,z.y-2); float fl=y-float(l); float x=(h+3.14159265359)/(6.28318530718/float(z.x)); int i=int(floor(x)); float fh=x-floor(x);
  int a=((i%z.x)+z.x)%z.x, b=(a+1)%z.x;
  return mix(mix(texelFetch(uCMax,ivec2(a,l),0).x,texelFetch(uCMax,ivec2(b,l),0).x,fh),mix(texelFetch(uCMax,ivec2(a,l+1),0).x,texelFetch(uCMax,ivec2(b,l+1),0).x,fh),fl); }
vec3 cbrt3(vec3 v){ return vec3(spow(v.x,1.0/3.0),spow(v.y,1.0/3.0),spow(v.z,1.0/3.0)); }
vec3 toOk(vec3 v){ vec3 l=cbrt3(vec3(dot(vec3(0.8189330101,0.3618667424,-0.1288597137),v),dot(vec3(0.0329845436,0.9293118715,0.0361456387),v),dot(vec3(0.0482003018,0.2643662691,0.6338517070),v)));
  return vec3(dot(vec3(0.2104542553,0.7936177850,-0.0040720468),l),dot(vec3(1.9779984951,-2.4285922050,0.4505937099),l),dot(vec3(0.0259040371,0.7827717662,-0.8086757660),l)); }
vec3 fromOk(vec3 b){ vec3 l=vec3(b.x+0.3963377774*b.y+0.2158037573*b.z,b.x-0.1055613458*b.y-0.0638541728*b.z,b.x-0.0894841775*b.y-1.2914855480*b.z); l=l*l*l;
  return vec3(dot(vec3(1.2270138511,-0.5577999807,0.2812561490),l),dot(vec3(-0.0405801784,1.1122568696,-0.0716766787),l),dot(vec3(-0.0763812845,-0.4214819784,1.5861632204),l)); }
float toLr(float L){ float k3=1.206/1.03, t=k3*L-0.206; return 0.5*(t+sqrt(max(t*t+0.12*k3*L,0.0))); }
float pqE(float c){ float y=spow(c/10000.0,0.1593017578125); return spow((0.8359375+18.8515625*y)/(1.0+18.6875*y),134.034375); }
float pqD(float n){ float v=spow(n,1.0/134.034375); return 10000.0*spow(max(0.0,v-0.8359375)/max(18.8515625-18.6875*v,1e-12),1.0/0.1593017578125); }
vec3 toJz(vec3 v){ float x=1.15*v.x-0.15*v.z, y=0.66*v.y+0.34*v.x;
  float l=pqE(0.41478972*x+0.579999*y+0.014648*v.z), m=pqE(-0.20151*x+1.120649*y+0.0531008*v.z), s=pqE(-0.0166008*x+0.2648*y+0.6684799*v.z);
  float iz=0.5*(l+m); return vec3(0.44*iz/max(1.0-0.56*iz,1e-9), 3.524*l-4.066708*m+0.542708*s, 0.199076*l+1.096799*m-1.295875*s); }
vec3 fromJz(vec3 j){ float iz=j.x/max(0.44+0.56*j.x,1e-9);
  float l=pqD(iz+0.1386050433*j.y+0.0580473162*j.z), m=pqD(iz-0.1386050433*j.y-0.0580473162*j.z), s=pqD(iz-0.0960192420*j.y-0.8118918961*j.z);
  float xp=1.9242264358*l-1.0047923126*m+0.0376514040*s, yp=0.3503167621*l+0.7264811939*m-0.0653844229*s, z=-0.0909828110*l-0.3127282905*m+1.5227665613*s;
  float x=(xp+0.15*z)/1.15; return vec3(x,(yp-0.34*x)/0.66,z); }
float camF(float v){ float f=spow(uCamFL*abs(v)/100.0,0.42); return 400.0*sign(v)*f/(27.13+f)+0.1; }
float camI(float v){ float m=v-0.1, a=min(abs(m),399.999); return sign(m)*(100.0/uCamFL)*spow(27.13*a/(400.0-a),1.0/0.42); }
vec3 toCam(vec3 u){ vec3 x=u*100.0; vec3 c=uCamD*vec3(dot(vec3(0.401288,0.650173,-0.051461),x),dot(vec3(-0.250268,1.204414,0.045854),x),dot(vec3(-0.002079,0.048952,0.953127),x));
  vec3 r=vec3(camF(c.x),camF(c.y),camF(c.z)); float a=r.x-12.0/11.0*r.y+r.z/11.0, b=(r.x+r.y-2.0*r.z)/9.0; float h=atan(b,a); if(h<0.0) h+=6.28318530718;
  float e=0.25*(cos(2.0+h)+3.8), J=100.0*spow((2.0*r.x+r.y+0.05*r.z-0.305)*uCamNBB/uCamAW,0.69*uCamZ), dn=r.x+r.y+1.05*r.z, ab=sqrt(a*a+b*b);
  float t=abs(dn)>1e-12?(50000.0/13.0*uCamNBB)*e*ab/dn:0.0, M=spow(t,0.9)*spow(J/100.0,0.5)*uCamScale*uCamFL025, m=log(1.0+0.0228*M)/0.0228, k=ab>1e-12?m/ab:0.0;
  return vec3(1.7*J/(1.0+0.007*J),a*k,b*k); }
vec3 fromCam(vec3 j){ float J=j.x/max(1.0+0.007*(100.0-j.x),1e-9), mp=length(j.yz), M=(exp(0.0228*mp)-1.0)/0.0228, h=atan(j.z,j.y); if(h<0.0) h+=6.28318530718;
  float t=spow(M/uCamFL025/(sqrt(max(J,1e-7)/100.0)*uCamScale),1.0/0.9), e=0.25*(cos(2.0+h)+3.8), p2=uCamAW*spow(J/100.0,1.0/(0.69*uCamZ))/uCamNBB+0.305;
  float c=mp>1e-12?j.y/mp:1.0, s=mp>1e-12?j.z/mp:0.0, nv=p2*3.05*(460.0/1403.0), a=0.0, b=0.0;
  if(abs(t)>1e-7){ float p1=50000.0/13.0*uCamNBB*e/t;
    if(abs(s)>=abs(c)){ float q=c/s; b=nv/(p1/s+3.05*(220.0/1403.0)*q-27.0/1403.0+1.05*(6300.0/1403.0)); a=b*q; }
    else { float q=s/c; a=nv/(p1/c+3.05*(220.0/1403.0)-(27.0/1403.0-1.05*(6300.0/1403.0))*q); b=a*q; } }
  vec3 r=vec3(460.0*p2+451.0*a+288.0*b,460.0*p2-891.0*a-261.0*b,460.0*p2-220.0*a-6300.0*b)/1403.0; vec3 v=vec3(camI(r.x),camI(r.y),camI(r.z))/uCamD;
  return vec3(dot(vec3(1.8620678551,-1.0112546305,0.1491867754),v),dot(vec3(0.3875265432,0.6214474419,-0.0089739852),v),dot(vec3(-0.0158414988,-0.0341229380,1.0499644369),v))/100.0; }
vec3 gamut(vec3 rgb){
  if(uAlgo==0) return rgb;
  if(uAlgo==1){ float a=max(rgb.x,max(rgb.y,rgb.z)); if(a<=1e-12) return rgb; vec3 d=(a-rgb)/a; return a*(1.0-vec3(knee(d.x,uKnee),knee(d.y,uKnee),knee(d.z,uKnee))); }
  vec3 x=uToXYZ*rgb, l=uAlgo==4?toJz(x*100.0):uAlgo==5?toCam(x):toOk(x);
  if(uLOn) l.x=knee(l.x/uWhite,uLKnee)*uWhite;
  float C=length(l.yz), h=atan(l.z,l.y), m=max(cmax(uAlgo==3?toLr(l.x):l.x,h),1e-9);
  l.yz*=C>1e-12?knee(C/m,uKnee)*m/C:0.0;
  return uFromXYZ*(uAlgo==4?fromJz(l)/100.0:uAlgo==5?fromCam(l):fromOk(l)); }
`;

const TONE = `
uniform vec3 uTone;
vec3 tone(vec3 c){ if(uTone.x<=0.0||uTone.z<=0.0) return c; const float dm=0.7351821769904635; float D=max(uTone.y,dm+0.25), k=uTone.x/(dm*(1.0-dm/D));
  vec3 v=max(c,0.0), u=log10_(max(v,1e-6)/0.184), d=D/(1.0+(D/dm-1.0)*exp(clamp(k*u,-30.0,30.0))); return mix(v,pow10_(-d),clamp(uTone.z,0.0,1.0)); }
`;

const P = (decl: string, body: string, ...libs: string[]) => `${HEAD}${libs.join('')}${decl}\nvoid main(){ ${body} }`;
const one = 'uniform sampler2D uA;';
const two = 'uniform sampler2D uA, uB;';

export const FRAGMENTS = {
  ...lensPrograms(P),
  /** Source samples → linear ProPhoto RGB in frame orientation. */
  ingest: P(`uniform usampler2D uInt; uniform sampler2D uFlt, uTRC; uniform bool uIsInt, uHasTRC; uniform ivec4 uRot; uniform ivec2 uOff; uniform mat3 uM;`, `
    ivec2 p=ivec2(uRot.x*PX.x+uRot.y*PX.y,uRot.z*PX.x+uRot.w*PX.y)+uOff; vec3 v;
    if(uIsInt){ uvec3 u=texelFetch(uInt,p,0).rgb; for(int c=0;c<3;c++){ int i=int(u[c]); v[c]=texelFetch(uTRC,ivec2(i&255,i>>8),0)[c]; } }
    else { v=texelFetch(uFlt,p,0).rgb;
      if(uHasTRC) for(int c=0;c<3;c++){ float x=clamp(v[c],0.0,1.0)*65535.0; int i=min(int(floor(x)),65534), j=i+1; v[c]=mix(texelFetch(uTRC,ivec2(i&255,i>>8),0)[c],texelFetch(uTRC,ivec2(j&255,j>>8),0)[c],x-float(i)); } }
    o=vec4(uM*v,1.0);`),
  /** White balance, exposure, saturation and vibrance on linear ProPhoto RGB. */
  adjust: P(`${one} uniform mat3 uM; uniform vec2 uColor;`, `
    vec3 c = uM * texelFetch(uA,PX,0).rgb;
    if(uColor.x!=1.0||uColor.y!=0.0){ float hi=max(c.r,max(c.g,c.b)), lo=min(c.r,min(c.g,c.b)); float ch=clamp((hi-lo)/max(hi,1e-4),0.0,1.0);
      float g=uColor.x*max(0.0,1.0+uColor.y*(1.0-ch)), y=dot(c,vec3(0.2880402,0.7118741,0.0000857)); c=y+(c-y)*g; }
    o=vec4(clamp(c,-65504.0,65504.0),1.0);`),
  expose: P(`${one} uniform sampler2D uTC; uniform mat3 uM; uniform float uGain; uniform bool uTable;
    float mw(float t){ float x=abs(t); if(x<1.0) return (7.0*x*x*x-12.0*x*x+16.0/3.0)/6.0; if(x<2.0) return (-7.0/3.0*x*x*x+12.0*x*x-20.0*x+32.0/3.0)/6.0; return 0.0; }
    int si(int i,int n){ return i<0?-i:(i>=n?2*(n-1)-i:i); }
    vec3 tc(vec2 uv){ int n=textureSize(uTC,0).x; vec2 c=clamp(uv,0.0,1.0)*float(n-1); ivec2 b=min(ivec2(floor(c)),ivec2(n-2)); vec2 f=c-vec2(b); vec3 a=vec3(0.0); float s=0.0;
      for(int i=0;i<4;i++){ float wx=mw(f.x+1.0-float(i)); int x=si(b.x-1+i,n); for(int j=0;j<4;j++){ float w=wx*mw(f.y+1.0-float(j)); s+=w; a+=w*texelFetch(uTC,ivec2(si(b.y-1+j,n),x),0).rgb; } } return a/s; }`, `
    vec3 v = uM * texelFetch(uA,PX,0).rgb;
    if(uTable){ float b=v.x+v.y+v.z, d=max(b,1e-10); float x=v.x/d, y=v.y/d; v=tc(vec2(clamp((1.0-x)*(1.0-x),0.0,1.0),clamp(y/max(1.0-x,1e-10),0.0,1.0)))*b; }
    o=vec4(clamp(v*uGain,-65000.0,65000.0),1.0);`),
  /** Separable Gaussian, per-channel sigma, reflected border. uNoise normalizes by energy instead of sum. */
  blur: P(`${one} uniform ivec2 uDir; uniform vec3 uSigma; uniform int uRadius; uniform bool uNoise;
    int rf(int i,int n){ int p=2*n; i=((i%p)+p)%p; return i>=n?p-1-i:i; }`, `
    ivec2 s=textureSize(uA,0), p=PX; int n=uDir.x==1?s.x:s.y, c=uDir.x==1?p.x:p.y; vec3 a=texelFetch(uA,p,0).rgb, w0=vec3(1.0), t=w0;
    vec3 k=-0.5/max(uSigma*uSigma,vec3(1e-12)); vec3 lim=floor(3.0*uSigma+0.5);
    for(int i=1;i<=uRadius;i++){ float f=float(i); vec3 w=exp(k*f*f)*step(vec3(f),lim); ivec2 l=p,r=p; if(uDir.x==1){l.x=rf(c-i,n);r.x=rf(c+i,n);}else{l.y=rf(c-i,n);r.y=rf(c+i,n);}
      a+=w*(texelFetch(uA,l,0).rgb+texelFetch(uA,r,0).rgb); t+=2.0*(uNoise?w*w:w); }
    o=vec4(uNoise?a/sqrt(t):a/t,1.0);`),
  half: P(one, `ivec2 s=textureSize(uA,0), p=PX*2; o=0.25*(texelFetch(uA,clampPx(p,s),0)+texelFetch(uA,clampPx(p+ivec2(1,0),s),0)+texelFetch(uA,clampPx(p+ivec2(0,1),s),0)+texelFetch(uA,clampPx(p+1,s),0));`),
  /** o = A·uWA + bilinear(B at PX·uMap.xy+uMap.zw)·uWB + uBias, with per-channel selection of untouched values. */
  mixb: P(`${two} uniform vec3 uWA,uWB; uniform vec4 uMap;`, `
    vec2 c=(vec2(PX)+0.5)*uMap.xy+uMap.zw-0.5; ivec2 s=textureSize(uB,0), b=ivec2(floor(c)); vec2 f=c-vec2(b);
    vec3 v=mix(mix(texelFetch(uB,clampPx(b,s),0).rgb,texelFetch(uB,clampPx(b+ivec2(1,0),s),0).rgb,f.x),mix(texelFetch(uB,clampPx(b+ivec2(0,1),s),0).rgb,texelFetch(uB,clampPx(b+1,s),0).rgb,f.x),f.y);
    o=vec4((uWA==vec3(0.0)?vec3(0.0):texelFetch(uA,PX,0).rgb*uWA)+v*uWB,1.0);`),
  boost: P(`${one} uniform vec4 uP;`, `vec3 x=texelFetch(uA,PX,0).rgb, d=max(x-uP.z,0.0)*uP.x; o=vec4(min(x+uP.w*(exp(uP.y*d)-uP.y*d-1.0),65000.0),1.0);`),
  log: P(`${one} uniform float uScale;`, `o=vec4(log10_(max(texelFetch(uA,PX,0).rgb*uScale,0.0)+1e-10),1.0);`),
  develop: P(one, `o=vec4(curve(texelFetch(uA,PX,0).rgb),1.0);`, CURVE),
  inhibit: P(`${one} uniform mat3 uM; uniform vec3 uMax; uniform bool uPositive;`, `vec3 d=texelFetch(uA,PX,0).rgb; o=vec4(uM*(uPositive?uMax-d:d),1.0);`),
  redevelop: P(two, `o=vec4(curve(texelFetch(uA,PX,0).rgb-texelFetch(uB,PX,0).rgb),1.0);`, CURVE),
  noise: P('uniform ivec2 uOrigin; uniform uint uSalt, uSub; uniform vec2 uLogN;', `
    uvec2 p=uvec2(PX+uOrigin); vec3 v; for(int c=0;c<3;c++){ uint s=rngInit(p.x,p.y,uint(c),uSub,uSalt); v[c]=rngN(s); }
    o=vec4(uLogN.y>0.0?exp(uLogN.x+uLogN.y*v.xxx):v,1.0);`, RNG),
  grain: P(`${two} uniform vec3 uLo[5],uW[5],uVar[5],uC1[5],uC2[5]; uniform int uLayers; uniform float uDirGamma,uResidual;`, `
    vec3 d=texelFetch(uA,PX,0).rgb, z=texelFetch(uB,PX,0).rgb, g=uDirGamma*max(d,0.0), a=g/(1.0+g), t=vec3(0.0);
    for(int i=0;i<uLayers;i++){ vec3 p=clamp((d-uLo[i])/max(uW[i],1e-6),0.0,1.0); t+=uVar[i]*(p*(1.0-p)+uResidual*p*p)*max(vec3(0.0),1.0-2.0*uC1[i]*a+uC2[i]*a*a); }
    o=vec4(d+1.151292546497023*t+sqrt(max(t,0.0))*z,1.0);`),
  /** Density → linear response through a log10 3D table. uCurveOn develops the paper in the same pass. */
  lut: P(`${one} uniform float uScale; uniform bool uCurveOn;`, `
    vec3 v=min(pow10_(lut3(texelFetch(uA,PX,0).rgb))*uScale,65000.0); o=vec4(uCurveOn?curve(log10_(max(v,0.0)+1e-10)):v,1.0);`, LUT3, CURVE),
  /** Developed paper → linear output RGB. */
  view: P(`${two} uniform vec2 uBW; uniform bool uBWOn, uGlareOn; uniform vec3 uIllu; uniform mat3 uM; uniform int uCCTF;`, `
    vec3 v=pow10_(lut3(texelFetch(uA,PX,0).rgb));
    if(uBWOn) v*=clamp(uBW.x*v.y+uBW.y,0.0,1.0)/(v.y+1e-10);
    if(uGlareOn) v+=texelFetch(uB,PX,0).r/100.0*uIllu;
    o=vec4(encode3(gamut(uM*v),uCCTF),1.0);`, CCTF, LUT3, GAMUT),
  /** One axis of the scanner sampling grid; taps are (source index, weight) pairs. */
  sample: P(`${one} uniform usampler2D uOff; uniform sampler2D uTaps; uniform int uAxis, uOrg;`, `
    int i=(uAxis==0?PX.x:PX.y)+uOrg, n=(uAxis==0?textureSize(uA,0).x:textureSize(uA,0).y)-1; int a=int(texelFetch(uOff,ivec2(i&2047,i>>11),0).r), b=int(texelFetch(uOff,ivec2((i+1)&2047,(i+1)>>11),0).r); vec3 v=vec3(0.0); ivec2 p=PX;
    for(int k=a;k<b;k++){ vec2 t=texelFetch(uTaps,ivec2(k&2047,k>>11),0).rg; int q=clamp(int(t.x)-uOrg,0,n); if(uAxis==0) p.x=q; else p.y=q; v+=t.y*texelFetch(uA,p,0).rgb; } o=vec4(v,1.0);`),
  invert: P(`${one} uniform vec3 uBase,uGain,uColorGain; uniform mat3 uUnmix; uniform float uInvGamma; uniform vec2 uLevel; uniform bool uPositive;`, `
    vec3 t=max(texelFetch(uA,PX,0).rgb,1e-5), l;
    if(uPositive) l=t*0.184/max(pow10_(-uBase),1e-5); else l=0.184*pow10_(clamp(uUnmix*(-log10_(t)-uBase)*uInvGamma,-6.0,6.0));
    l=tone(max(l*uGain,0.0)*uColorGain); o=vec4(clamp(l*uLevel.x+uLevel.y,0.0,16.0),1.0);`, TONE),
  chroma: P(`${two} uniform float uAmount;`, `const vec3 w=vec3(0.2126,0.7152,0.0722); vec3 a=texelFetch(uA,PX,0).rgb,b=texelFetch(uB,PX,0).rgb; float ya=dot(a,w); o=vec4(ya+mix(a-ya,b-dot(b,w),uAmount),1.0);`),
  usmLuma: P(`${two} uniform float uAmount;`, `vec3 a=texelFetch(uA,PX,0).rgb; o=vec4(a+dot(a-texelFetch(uB,PX,0).rgb,vec3(0.2126,0.7152,0.0722))*uAmount,1.0);`),
  usm: P(`${two} uniform float uAmount;`, `vec3 a=texelFetch(uA,PX,0).rgb; o=vec4(a+(a-texelFetch(uB,PX,0).rgb)*uAmount,1.0);`),
  finish: P(`${one} uniform mat3 uM; uniform int uCCTF;`, `o=vec4(encode3(gamut(uM*texelFetch(uA,PX,0).rgb),uCCTF),1.0);`, CCTF, GAMUT),
  /** Encoded output → display canvas (flipped, gamut-clipped). */
  present: P(`${one} uniform mat3 uM; uniform int uIn; uniform bool uPass;`, `
    ivec2 s=textureSize(uA,0); vec3 c=texelFetch(uA,ivec2(PX.x,s.y-1-PX.y),0).rgb; if(!uPass) c=encode3(max(uM*decode3(c,uIn),0.0),1); o=vec4(clamp(c,0.0,1.0),1.0);`, CCTF),
  /** Area average onto a small target, used for statistics. */
  shrink: P(`${one} uniform ivec2 uDst;`, `
    ivec2 s=textureSize(uA,0), a=PX*s/uDst, b=max(a+1,(PX+1)*s/uDst); vec3 v=vec3(0.0); float n=0.0;
    for(int y=a.y;y<min(b.y,s.y);y++) for(int x=a.x;x<min(b.x,s.x);x++){ v+=texelFetch(uA,ivec2(x,y),0).rgb; n+=1.0; } o=vec4(v/n,1.0);`),
  maxr: P(one, `ivec2 s=textureSize(uA,0), a=PX*8; vec3 m=vec3(0.0); for(int y=0;y<8;y++) for(int x=0;x<8;x++){ ivec2 q=a+ivec2(x,y); if(q.x<s.x&&q.y<s.y) m=max(m,texelFetch(uA,q,0).rgb); } o=vec4(m,1.0);`),
} as const;
export type ProgramName = keyof typeof FRAGMENTS;
