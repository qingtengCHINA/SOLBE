/**
 * Lens blur passes. The method follows OpticalBokehKit in the SOLBE iOS app: the signed circle of confusion (CoC) is cut
 * into layers, each layer is spread with the traced lens spot, and layers are composited from far to near.
 * Negative CoC lies in front of the focus plane. CoC values here are in output pixels.
 */
type Build = (decl: string, body: string, ...libs: string[]) => string;

const COC = `
uniform vec3 uCoC; // gain (px per unit disparity), focus disparity, dead zone (px)
uniform float uMaxCoC;
float coc(float d){ float c=(uCoC.y-d)*uCoC.x, a=abs(c), z=uCoC.z; if(a<=z) return 0.0;
  float e=a-z; return sign(c)*min(e+z*smoothstep(0.0,4.0*z,e),uMaxCoC); }
`;
const DESC = `
const vec3 LUMA=vec3(0.2880402,0.7118741,0.0000857);
vec4 desc(vec3 c){ c=max(c,0.0); float l=dot(c,LUMA), k=1.0/(c.r+c.g+c.b+1e-3);
  return vec4(log2(l+1e-4),pow(min(l,4.0),0.45)*3.5+max(l-0.5,0.0)*2.0,(c.r-c.g)*k*6.0,(c.b-0.5*(c.r+c.g))*k*6.0); }
`;
const RAMP = `float ramp(vec2 e, float x){ return clamp((x-e.x)/max(e.y-e.x,1e-9),0.0,1.0); }`;

export const lensPrograms = (P: Build) => ({
  /**
   * Picture + model depth → rgb and signed CoC. Joint bilateral upsampling with a tap on each surrounding depth texel;
   * across a depth step the pixel takes the side its colour belongs to, so silhouettes stay crisp.
   */
  lensDepth: P('uniform sampler2D uA, uDepth; uniform vec4 uRotF; uniform vec2 uOffF; uniform bool uShow;', `
    vec3 c=texelFetch(uA,PX,0).rgb; ivec2 s=textureSize(uDepth,0); vec2 p=vec2(PX), u=vec2(dot(uRotF.xy,p),dot(uRotF.zw,p))+uOffF;
    ivec2 b=ivec2(floor(u+0.5)); vec4 d0=desc(c); float v[25], w[25], lo=1e6, hi=-1e6, sw=0.0, sv=0.0;
    for(int i=0;i<25;i++){ ivec2 q=clampPx(b+ivec2(i%5,i/5)-2,s); vec4 t=texelFetch(uDepth,q,0); vec2 e=vec2(q)-u; vec4 f=desc(t.rgb)-d0;
      float k=exp(-0.24*dot(e,e)-dot(f,f)*9.0)+1e-9*exp(-0.5*dot(e,e)); v[i]=t.a; w[i]=k; lo=min(lo,t.a); hi=max(hi,t.a); sw+=k; sv+=k*t.a; }
    float mean=sv/sw, mid=0.5*(lo+hi); vec2 near=vec2(0.0), far=vec2(0.0);
    for(int i=0;i<25;i++){ if(v[i]>mid) near+=vec2(v[i],1.0)*w[i]; else far+=vec2(v[i],1.0)*w[i]; }
    float side=near.y>far.y?near.x/near.y:far.x/far.y, d=mix(mean,side,smoothstep(0.04,0.12,hi-lo)), k=coc(d);
    if(uShow){ float a=clamp(abs(k)/max(uMaxCoC,1.0),0.0,1.0), l=pow(max(dot(c,LUMA),0.0),0.45)*0.5+0.12; vec3 z=k<0.0?vec3(1.0,0.42,0.22):vec3(0.25,0.55,1.0);
      o=vec4(k==0.0?vec3(l*0.55,l*1.35,l*0.75):mix(vec3(l),z*(0.25+l),0.35+0.65*sqrt(a)),1.0); }
    else o=vec4(c,k);`, COC, DESC),
  /** Gives small clipped lights back some of the energy the file lost, so that they open into bright discs. */
  lensLights: P('uniform sampler2D uA, uB; uniform float uScale, uAmount;', `
    vec4 a=texelFetch(uA,PX,0); float l=dot(max(a.rgb,0.0),LUMA), g=smoothstep(0.55,1.0,l)*smoothstep(1.5,5.0,abs(a.a));
    if(g>0.0){ float m=dot(texture(uB,(vec2(PX)+0.5)/(vec2(textureSize(uB,0))*uScale)).rgb,LUMA); g*=1.0-smoothstep(0.25,0.6,m/max(l,1e-3)); }
    o=vec4(a.rgb*(1.0+uAmount*10.0*g),a.a);`, DESC),
  /** Splits off what is at or behind the focus plane, premultiplied for hole filling. uPart 1 carries the CoC instead of the colour. */
  lensHole: P('uniform sampler2D uA; uniform int uPart;', `
    vec4 a=texelFetch(uA,PX,0); ivec2 s=textureSize(uA,0); float w=a.a>=0.0?1.0:0.0;
    for(int i=0;i<8&&w>0.0;i++){ ivec2 d=ivec2(i%3,i/3)-1; if(i==4) d=ivec2(1,1); if(texelFetch(uA,clampPx(PX+d*2,s),0).a<-2.0) w=0.0; }
    o=uPart==0?vec4(a.rgb*w,w):vec4(a.a*w,0.0,0.0,w);`),
  lensPush: P('uniform sampler2D uA, uB;', `
    vec4 a=texelFetch(uA,PX,0); if(a.a>=0.999){ o=a; return; } vec2 c=(vec2(PX)+0.5)*0.5-0.5; ivec2 s=textureSize(uB,0), b=ivec2(floor(c)); vec2 f=c-vec2(b);
    vec4 v=mix(mix(texelFetch(uB,clampPx(b,s),0),texelFetch(uB,clampPx(b+ivec2(1,0),s),0),f.x),mix(texelFetch(uB,clampPx(b+ivec2(0,1),s),0),texelFetch(uB,clampPx(b+1,s),0),f.x),f.y); o=a+(1.0-a.a)*v;`),
  lensClean: P('uniform sampler2D uA, uB, uC;', `vec4 a=texelFetch(uA,PX,0), b=texelFetch(uB,PX,0), c=texelFetch(uC,PX,0); o=b.a>1e-4?vec4(b.rgb/b.a,max(c.r/c.a,0.0)):vec4(a.rgb,0.0);`),
  /** One layer at 1/uStep resolution. uPart 0: colour × membership; 1: CoC × membership and the share that is not hidden by nearer things. */
  lensLayer: P('uniform sampler2D uA; uniform int uStep, uPart; uniform vec2 uThis, uNext;', `
    ivec2 s=textureSize(uA,0), a=PX*uStep, b=min(a+uStep,s); vec4 v=vec4(0.0); float c=0.0;
    for(int y=a.y;y<b.y;y++) for(int x=a.x;x<b.x;x++){ vec4 t=texelFetch(uA,ivec2(x,y),0); float n=ramp(uThis,t.a), m=max(n-ramp(uNext,t.a),0.0); v+=uPart==0?vec4(t.rgb*m,m):vec4(t.a*m,n,0.0,0.0); c+=1.0; }
    o=v/max(c,1.0);`, RAMP),
  /** Spreads every layer texel with the lens spot for its own CoC and place in the frame. Writes premultiplied colour and coverage. */
  lensSpread: P('uniform sampler2D uA, uB, uAny; uniform sampler3D uSpot; uniform int uReach, uCell; uniform ivec2 uOrg; uniform vec2 uCentre; uniform float uUnit, uThisC, uRadius, uField;', `
    ivec2 s=textureSize(uA,0), p=PX+uOrg, cs=textureSize(uAny,0); float any=0.0; for(int i=0;i<9;i++) any+=texelFetch(uAny,clampPx(p/uCell+ivec2(i%3,i/3)-1,cs),0).a; if(any<=0.0){ o=vec4(0.0); return; }
    vec2 e=(vec2(p)+0.5)*uUnit-uCentre; float h=length(e); vec2 r=h>1e-3?e/h:vec2(0.0,1.0); float z=clamp(h*uField,0.0,1.0);
    vec3 C=vec3(0.0), M=vec3(0.0); float N=0.0, K=0.0; float nf=float(textureSize(uSpot,0).z); z=(z*(nf-1.0)+0.5)/nf;
    for(int y=max(-uReach,-p.y);y<=min(uReach,s.y-1-p.y);y++) for(int x=max(-uReach,-p.x);x<=min(uReach,s.x-1-p.x);x++){
      if(x*x+y*y>uReach*uReach) continue; ivec2 q=p+ivec2(x,y); vec4 b=texelFetch(uB,q,0), a=texelFetch(uA,q,0); float c=a.a>1e-6?abs(b.x/a.a):uThisC, R=max(uRadius*c/uThisC,0.5);
      vec2 d=-vec2(x,y)/R, t=vec2(d.y*r.x-d.x*r.y,dot(d,r)); if(max(abs(t.x),abs(t.y))>=1.0) continue;
      vec3 k=texture(uSpot,vec3(t*0.5+0.5,z)).rgb/(R*R); K+=k.g; if(b.y<=0.0) continue; N+=b.y*k.g; M+=a.a*k; C+=a.rgb*k; }
    float f=clamp(M.g/max(max(N,0.04*K),1e-12),0.0,1.0); o=f>1e-5?vec4(C/max(M,vec3(1e-12))*f,f):vec4(0.0);`),
  /** Nearer layer over what is already there. uMode 0: spread layer, 1: the sharp layer taken straight from the picture. */
  lensOver: P('uniform sampler2D uA, uB; uniform bool uFirst, uSharp; uniform float uStep; uniform vec2 uOrg; uniform vec2 uThis, uNext;', `
    vec4 l; if(uSharp){ vec4 t=texelFetch(uB,PX+ivec2(uOrg),0); float m=max(ramp(uThis,t.a)-ramp(uNext,t.a),0.0); l=vec4(t.rgb*m,m); }
    else { vec2 c=(vec2(PX)+uOrg+0.5)/uStep-0.5; ivec2 s=textureSize(uB,0), b=ivec2(floor(c)); vec2 f=c-vec2(b);
      l=uStep==1.0?texelFetch(uB,clampPx(PX+ivec2(uOrg),s),0):mix(mix(texelFetch(uB,clampPx(b,s),0),texelFetch(uB,clampPx(b+ivec2(1,0),s),0),f.x),mix(texelFetch(uB,clampPx(b+ivec2(0,1),s),0),texelFetch(uB,clampPx(b+1,s),0),f.x),f.y); }
    o=uFirst?l:l+(1.0-l.a)*texelFetch(uA,PX,0);`, RAMP),
  /** Normalises coverage and applies the light fall-off of the lens. */
  lensFinish: P('uniform sampler2D uA, uB; uniform ivec2 uOrg; uniform vec2 uCentre, uPos; uniform float uField, uVignette; uniform float uFlux[8], uFluxAt[8];', `
    vec4 a=texelFetch(uA,PX,0); vec3 c=a.a>1e-3?a.rgb/a.a:texelFetch(uB,PX+uOrg,0).rgb;
    if(uVignette>0.0){ float h=clamp(length(vec2(PX)+uPos+0.5-uCentre)*uField,0.0,1.0), f=uFlux[7]; for(int i=6;i>=0;i--) if(h<=uFluxAt[i+1]) f=mix(uFlux[i],uFlux[i+1],clamp((h-uFluxAt[i])/(uFluxAt[i+1]-uFluxAt[i]),0.0,1.0));
      c*=pow(clamp(f,0.12,1.0),uVignette); }
    o=vec4(c,1.0);`),
});
