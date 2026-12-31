import * as THREE from 'three';
import { MOBILE, budgetOf, type Picture } from '../game/device.ts';
import { FULL } from '../game/pace.ts';
import { ATMO_GLSL, ATMO_SAMPLE_GLSL, Atmosphere, SKY_LOOKUP_GLSL } from './atmosphere.ts';
import { CANOPY_GLSL } from './canopy.ts';
import { CLOUD_MAP_GLSL } from './noise.ts';
import { GLOW_LAYER, passMaterial, passesOf, pick, runPass, shared } from './shared.ts';
import { TOWN_GLSL } from './townLight.ts';

const HEAD = `precision highp float; precision highp sampler2D; precision highp int; precision highp sampler3D; in vec2 vUv;\n`;
/** Rebuilds the view ray and the distance to whatever was drawn there, from the depth buffer. */
const DEPTH_GLSL = /* glsl */ `
uniform sampler2D uDepth; uniform vec3 uRight,uTop,uFwd; uniform vec2 uTan,uNF; uniform float uReversed;
vec3 ray(vec2 uv){ vec2 n=uv*2.-1.; return uFwd+uRight*(n.x*uTan.x)+uTop*(n.y*uTan.y); }
float viewZ(vec2 uv){
  float d=texture(uDepth,uv).r, n=uNF.x, f=uNF.y;
  if(uReversed>.5) return d<=0.?1e12:n*f/(d*(f-n)+n);
  return d>=1.?1e12:n*f/(f-d*(f-n));
}`;

/** Haze between the eye and the scene changes slowly, so it is worked out on a coarse grid at a row of distances and read back by every pixel. */
const AIR = MOBILE ? { w: 32, h: 18, n: 24 } : { w: 48, h: 27, n: 32 }, AIR_SIZE_GLSL = `const vec3 AG=vec3(${AIR.w}.,${AIR.h}.,${AIR.n}.);\n`;
const AIR_FS = HEAD + /* glsl */ `
layout(location=0) out vec4 oL; layout(location=1) out vec4 oT; uniform sampler2D uTransmittance,uMulti; uniform vec3 uUp,uSun; uniform float uCamAlt,uHaze;
${ATMO_GLSL}${ATMO_SAMPLE_GLSL}${DEPTH_GLSL}${AIR_SIZE_GLSL}
void main(){
  vec2 p=gl_FragCoord.xy-.5; float k=floor(p.x/AG.x), f=(k+1.)/AG.z; vec3 d=normalize(ray(vec2(p.x-k*AG.x,p.y)/(AG.xy-1.))), L,T;
  scatter(Rg+max(.001,uCamAlt),dot(d,uUp),dot(uSun,uUp),dot(d,uSun),1200.*f*f,10,uHaze,L,T); oL=vec4(L,1.); oT=vec4(T,1.);
}`;
const AIR_GLSL = AIR_SIZE_GLSL + /* glsl */ `uniform sampler2D uAirL,uAirT;
void air(vec2 uv,float t,out vec3 L,out vec3 T){
  t=min(t,1200.); float k=min(floor(sqrt(t/1200.)*AG.z),AG.z-1.), a=k/AG.z, b=(k+1.)/AG.z, f=clamp((t/1200.-a*a)/(b*b-a*a),0.,1.);
  vec2 s=vec2(1./(AG.x*AG.z),1./AG.y), q=(vec2(k*AG.x,0.)+.5+clamp(uv,0.,1.)*(AG.xy-1.))*s, e=vec2(AG.x*s.x,0.);
  L=texture(uAirL,q).rgb; T=texture(uAirT,q).rgb; if(k>.5){ L=mix(texture(uAirL,q-e).rgb,L,f); T=mix(texture(uAirT,q-e).rgb,T,f); } else { L*=f; T=mix(vec3(1.),T,f); }
}
`;

const CLOUD_FS = HEAD + /* glsl */ `
layout(location=0) out vec4 o; layout(location=1) out vec4 oD;
uniform sampler2D uTransmittance,uMulti; uniform sampler3D uNoise3;
uniform vec3 uUp,uEast,uNorth,uSun,uSkyIrr; uniform float uCamAlt,uSunE,uHaze,uCloudBase,uCloudTop,uCoverage,uFrame; uniform vec2 uCloudPos;
${ATMO_GLSL}${ATMO_SAMPLE_GLSL}${CLOUD_MAP_GLSL}${DEPTH_GLSL}${TOWN_GLSL}
float dens(vec2 p,float h,bool fine){
  float hf=(h-uCloudBase)/(uCloudTop-uCloudBase); if(hf<=0.||hf>=1.) return 0.;
  /* Storms fill the whole layer. Fair clouds keep to the lowest 1.25 km of it. */
  float st=stormIn(p,hf), c=max(fairCover(p),st); if(c<=.01) return 0.;
  float tall=mix(.3,1.,c)*mix(min(1.,1.25/(uCloudTop-uCloudBase)),1.,st), g=smoothstep(0.,.1125,h-uCloudBase)*(1.-smoothstep(tall*mix(.45,.84,st),tall,hf));
  float n=textureLod(uNoise3,vec3(p/8.,h/8.),0.).r; if(st>.01) n=mix(n,textureLod(uNoise3,vec3(p/2.9,h/2.6),0.).r,.55*st); float d=c*g-(1.-n)*.62; if(d<=0.) return 0.;
  if(fine) d-=(1.-textureLod(uNoise3,vec3(p/1.2,h/1.2),0.).g)*.24*(1.-d);
  return clamp(d*2.6,0.,1.);
}
/* Looks towards the sun, each step this much longer than the one before. */
#if LOOKS==2
const float FIRST=.2, MORE=3.67;
#else
const float FIRST=.05, MORE=2.2;
#endif
float shell(float r0,float mu,float R,float s){ float q=r0*r0*mu*mu+(R-r0)*(R+r0); return q<0.?-1.:-r0*mu+s*sqrt(q); }
void main(){
  o=vec4(0.,0.,0.,1.); oD=vec4(6e4); /* No cloud. The small number format ends at 65504, and anything above it spoils the pixels around it. */
  vec3 q=ray(vUv); float il=1./length(q); vec3 d=q*il;
  float mu=dot(d,uUp), r0=Rg+max(.001,uCamAlt), rb=Rg+uCloudBase, top=uStorm<.5?min(uCloudTop,uCloudBase+1.25):uCloudTop, rt=Rg+top, t0,t1; /* Without storms there is nothing above the fair clouds, so no steps are spent there. */
  if(uCamAlt<uCloudBase){ if(mu<-.02) return; t0=shell(r0,mu,rb,1.); t1=shell(r0,mu,rt,1.); }
  else if(uCamAlt<top){ t0=0.; float a=mu<0.?shell(r0,mu,rb,-1.):-1.; t1=a>0.?a:shell(r0,mu,rt,1.); }
  else { if(mu>=0.) return; t0=shell(r0,mu,rt,-1.); if(t0<0.) return; float a=shell(r0,mu,rb,-1.); t1=a>0.?a:shell(r0,mu,rt,1.); }
  /* Your own aircraft does not stop the ray: the cloud behind it has to reach right up to its edges, or they show as specks. */
  float vz=viewZ(vUv), scene=vz<70.?1e9:vz/il*1e-3; t1=min(min(t1,scene),t0+32.); if(t0>90.||t1<=t0) return;
#ifdef FLAT
  /* One sheet in the lower part of the layer, for a chip that cannot walk through the cloud. Inside the layer it is even mist. */
  vec2 dir=vec2(dot(d,uEast),dot(d,uNorth)), sd=vec2(dot(uSun,uEast),dot(uSun,uNorth)); float su=dot(uSun,uUp), nu=dot(d,uSun), hs=uCloudBase+.32, T=1.,w=0.,wd=0.; vec3 L=vec3(0.), sunC=uSunE*sunTrans(rb+.4,su); bool under=uCamAlt<hs;
  float t=under?shell(r0,mu,Rg+hs,1.):shell(r0,mu,Rg+hs,-1.), ph0=mix(phaseM(nu),.0796,.35), ph1=mix(phaseM(nu)*.4,.0796,.6);
  if(t>0.&&t<min(scene,90.)&&(under?mu>-.02:mu<0.)){
    vec2 p=uCloudPos+dir*t; float a=dens(p,hs,true), b=dens(p+sd*.45,hs+.15,false), tau=under?1.6+b*7.:.15+b*1.3; a=1.-exp(-a*5./max(abs(mu),.22));
    vec3 S=sunC*(exp(-tau)*ph0+exp(-tau*.28)*ph1*.75+exp(-tau*.07)*.0796*.55)+uSkyIrr*(under?.075:.17); L=S*a; T=1.-a; w=a; wd=a*t;
  }
  if(uCamAlt>uCloudBase&&uCamAlt<top){ float m=1.-exp(-dens(uCloudPos,uCamAlt,false)*14.*min(scene,.6)); vec3 S=sunC*.05+uSkyIrr*.09; L=mix(L,S,m); T*=1.-m; w=mix(w,1.,m); wd=mix(wd,.15,m); }
#else
  /* Short steps close by, longer ones far away: cloud next to you has a sharp edge, and even steps would skip over it and leave blocks. */
  const int N=STEPS; const float C=1.2; float grow=pow((t1+C)/(t0+C),1./float(N)), dt=max((t0+C)*(grow-1.),.03);
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+uFrame*.618034), a0=t0, t=t0+dt*j;
  vec2 dir=vec2(dot(d,uEast),dot(d,uNorth)), sd=vec2(dot(uSun,uEast),dot(uSun,uNorth)); float su=dot(uSun,uUp), nu=dot(d,uSun);
  vec3 sunC=uSunE*sunTrans(rb+.4,su); float T=1.,w=0.,wd=0.,tau=0.; vec3 L=vec3(0.);
  float ph0=mix(phaseM(nu),.0796,.35), ph1=mix(phaseM(nu)*.4,.0796,.6);
  for(int i=0;i<N;i++){
    if(t>t1||T<.03) break;
    float h=uCamAlt+mu*t+t*t*(1.-mu*mu)/(2.*r0); vec2 p=uCloudPos+dir*t; float a=dens(p,h,true);
    if(a>0.){
      /* Deep inside a cloud hardly any light gets out, so the last answer is good enough there. */
      if(T>.15||w==0.){ float ls=0.,s=FIRST; tau=0.; for(int k=0;k<LOOKS;k++){ ls+=s; tau+=dens(p+sd*(ls-s*.5),h+su*(ls-s*.5),false)*s; s*=MORE; } tau*=42.; }
      float hf=(h-uCloudBase)/(uCloudTop-uCloudBase), sg=a*42.;
      vec3 S=sunC*(exp(-tau)*ph0+exp(-tau*.28)*ph1*.75+exp(-tau*.07)*.0796*.55)+uSkyIrr*(.055+.075*hf);
      float e=exp(-sg*dt); L+=T*S*(1.-e); wd+=T*(1.-e)*t; w+=T*(1.-e); T*=e;
    }
    a0+=dt; dt=max((a0+C)*(grow-1.),.03); t=a0+dt*j;
  }
#endif
  if(w>0.){
    float m=wd/w; vec3 A,Tr; scatter(r0,mu,su,nu,m,5,uHaze,A,Tr);
    float far=1.-smoothstep(55.,90.,t0); T=max(0.,(T-.03)/.97); /* Towns light up the clouds above them. */ if(uTownK.x*uTownK.w>0.) L+=townSoft(d*m*1000.,4.)*uTownK.w*(1.-T)*(uCamAlt<uCloudBase?.2:.08); o=vec4((L*Tr+A*uSunE*(1.-T))*far,mix(1.,T,far)); oD=vec4(m);
  }
}`;

const RESOLVE_FS = HEAD + /* glsl */ `
layout(location=0) out vec4 o; layout(location=1) out vec4 oD;
uniform sampler2D uNow,uNowD,uOld,uOldD; uniform vec3 uRight,uTop,uFwd,uMove; uniform vec2 uTan,uPx; uniform mat4 uPrevVP; uniform float uKeep,uNone;
#ifdef HOLD
/* Between two new pictures of the clouds, the last one is only moved to where it belongs now. */
void main(){ vec2 n=vUv*2.-1.; vec3 dir=normalize(uFwd+uRight*(n.x*uTan.x)+uTop*(n.y*uTan.y)); float a=texelFetch(uOldD,ivec2(gl_FragCoord.xy),0).r; vec4 p=uPrevVP*vec4(dir*(a<.01?200.:min(a,200.))*1e3+uMove,1.); vec2 u=p.w>0.?clamp(p.xy/p.w*.5+.5,0.,1.):vUv; o=texture(uOld,u); oD=texture(uOldD,u); }
#else
void main(){
  vec4 c=texture(uNow,vUv), lo=c, hi=c, av=c; float d=texture(uNowD,vUv).r;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ if(x==0&&y==0) continue; vec2 u=vUv+vec2(x,y)*uPx; vec4 s=texture(uNow,u); lo=min(lo,s); hi=max(hi,s); av+=s; d=min(d,texture(uNowD,u).r); }
  av/=9.; oD=vec4(d>5e4?uNone:d);
  vec2 n=vUv*2.-1.; vec3 dir=normalize(uFwd+uRight*(n.x*uTan.x)+uTop*(n.y*uTan.y));
  vec4 p=uPrevVP*vec4(dir*min(d,200.)*1e3+uMove,1.); vec2 u=p.xy/p.w*.5+.5;
  bool ok=p.w>0.&&all(greaterThan(u,vec2(0.)))&&all(lessThan(u,vec2(1.)));
  vec4 pad=(hi-lo)*.25; o=ok?mix(mix(c,av,.5),clamp(texture(uOld,u),lo-pad,hi+pad),uKeep):av;
}
#endif
`;

/** Picks out what shines: lamps at night, and by day only the sun flashing in water and metal. Every fourth pixel is enough, because it is blurred next. */
const BRIGHT_FS = HEAD + /* glsl */ `
out vec4 o; uniform sampler2D uScene,uGlow; uniform vec2 uPx; uniform float uExposure,uDark;
vec4 at(vec2 u){ vec4 g=texture(uGlow,u); vec3 c=texture(uScene,u).rgb*g.a+g.rgb; float l=max(c.r,max(c.g,c.b))*uExposure; c*=clamp((l-mix(5.,.9,uDark))/max(l,1e-3),0.,1.)*min(1.,9./max(l,1e-3)); return vec4(c,1.)/(1.+min(l,9.)); /* One sparkling pixel may not light up everything around it. */ }
void main(){ vec4 s=at(vUv+uPx)+at(vUv-uPx)+at(vUv+vec2(uPx.x,-uPx.y))+at(vUv+vec2(-uPx.x,uPx.y)); o=vec4(s.rgb/s.a,1.); }`;
const BLUR_FS = HEAD + /* glsl */ `
out vec4 o; uniform sampler2D uImg; uniform vec2 uPx;
void main(){ vec3 c=texture(uImg,vUv).rgb*.227; c+=(texture(uImg,vUv+uPx*1.3846).rgb+texture(uImg,vUv-uPx*1.3846).rgb)*.3162; c+=(texture(uImg,vUv+uPx*3.2308).rgb+texture(uImg,vUv-uPx*3.2308).rgb)*.0703; o=vec4(c,1.); }`;

/** The open sky: its glow, the sun and the stars. */
const DOME_GLSL = /* glsl */ `
vec3 dome(vec3 d){
  float r=Rg+max(.001,uCamAlt), mu=dot(d,uUp), nu=dot(d,uSun); vec3 c=skyLookup(d)*uSunE; float a=acos(clamp(nu,-1.,1.));
  if(uDusk.w>0.){ float up=max(mu,0.), near=.5+.5*dot(normalize(d-uUp*mu+1e-5),uDusk.xyz); c+=uDusk.w*(vec3(.02,.04,.11)+vec3(.07,.075,.1)*exp(-up*5.)+vec3(.62,.24,.07)*exp(-up*8.)*pow(near,5.)); }
  if(!hitsGround(r,mu)){ float disc=1.-smoothstep(.0044,.0050,a); c+=sunTrans(r,mu)*uSunE*(disc*400.+.35*exp(-a*28.));
    /* Stars come out as the sun's glow fades. */
    float dark=uNight; if(dark>0.){ vec3 g=d*170., id=floor(g); float h=fract(sin(dot(id,vec3(127.1,311.7,74.7)))*43758.5453); vec3 s=fract(g)-.5; c+=dark*(vec3(.004,.006,.012)+step(.9955,h)*smoothstep(.34,.05,length(s))*(.12+3.*fract(h*7919.)*fract(h*7919.))*vec3(.9,.95,1.)*smoothstep(0.,.12,mu)); } }
  return mix(c,uOver.rgb*(1.12-.3*max(mu,0.)),uOver.w*.94);
}`;
/** On a phone the sky is drawn together with the world, behind everything, so that see-through things need no picture of their own. A little noise hides the coarse steps of the small number format. */
const DOME_VS = `precision highp float; precision highp sampler2D; in vec3 position; out vec2 vUv; uniform float uReversed; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,uReversed>.5?0.:1.,1.); }`;
const DOME_FS = HEAD + `out vec4 o; uniform sampler2D uTransmittance,uMulti,uSkyView; uniform vec3 uUp,uSun,uRight,uTop,uFwd; uniform vec4 uDusk,uOver; uniform vec2 uTan; uniform float uCamAlt,uSunE,uHaze,uNight;
${ATMO_GLSL}${ATMO_SAMPLE_GLSL}${SKY_LOOKUP_GLSL}${DOME_GLSL}
void main(){ vec2 n=vUv*2.-1.; float g=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); o=vec4(dome(normalize(uFwd+uRight*(n.x*uTan.x)+uTop*(n.y*uTan.y)))*(1.+(g-.5)*.03),1.); }`;

/** Puts the picture together. DOMED: the sky is already in it. GLUED: smooths the edges as well and goes straight to the screen. APART: see-through things come as a picture of their own. */
const COMPOSITE_FS = HEAD + /* glsl */ `
out vec4 o; uniform float uBloomK,uFrame; uniform vec2 uPx; uniform sampler2D uBloom,uScene,uGlow,uCloud,uCloudD,uTransmittance,uMulti,uSkyView;
uniform vec3 uUp,uEast,uNorth,uSun,uHotDir,uFog; uniform vec4 uHot,uDusk,uOver,uFlash,uCells[6]; uniform float uCamAlt,uSunE,uHaze,uExposure,uNight,uTime,uStorm,uCloudBase,uDark;
${ATMO_GLSL}${ATMO_SAMPLE_GLSL}${SKY_LOOKUP_GLSL}${DEPTH_GLSL}${AIR_GLSL}${CANOPY_GLSL}${DOME_GLSL}
/* Filmic curve with gentle highlight desaturation. */
vec3 tone(vec3 x){
  const mat3 A=mat3(.59719,.07600,.02840,.35458,.90834,.13383,.04823,.01566,.83777), B=mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602);
  x=A*x; x=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.4329510)+.238081); return clamp(B*x,0.,1.);
}
#ifdef WILD
/* Hot air behind a jet bends the view. Finds where this pixel's ray passes closest to the exhaust, then nudges the picture there. */
vec2 shimmer(vec2 uv,vec3 d,float ql){
  float b=dot(d,uHotDir), e=dot(uHot.xyz,uHotDir), f=dot(d,uHot.xyz), k=max(1.-b*b,1e-3), s=clamp((b*f-e)/k,.6,15.), t=max(0.,s*b+f);
  float away=length(uHot.xyz+uHotDir*s-d*t), w=.3+s*.085, a=uHot.w*exp(-away*away/(w*w))*(1.-s/15.); if(a<.01||t<.5) return uv;
  /* Slow swells with a finer flutter on top. Kept gentle, or neighbouring pixels would swap places and look torn. */
  vec2 n=vec2(sin(s*1.9-uTime*17.+away*5.)+.45*sin(s*4.3-uTime*37.+away*11.),sin(s*2.3-uTime*21.+2.+away*4.)+.45*sin(s*5.1-uTime*43.+away*13.)); vec2 to=uv+n*a*.028/(t*uTan);
  return viewZ(to)*ql<t+s*.0?uv:to;
}
float hash1(float n){ return fract(sin(n*91.345)*47453.5453); }
float zig(float y){ float i=floor(y); return mix(hash1(i),hash1(i+1.),fract(y))-.5; }
/* Grey curtains of rain below each storm, thick in the middle and ragged at the sides. s is the distance to what is behind them, in km. */
float shafts(vec3 d,float s,float mu){
  vec2 u=vec2(dot(d,uEast),dot(d,uNorth)); float a=max(dot(u,u),1e-6), sum=0.; if(mu>1e-4) s=min(s,(uCloudBase+.05-uCamAlt)/mu); if(s<=0.) return 0.; float n=sqrt(a);
  for(int i=0;i<6;i++){ vec4 c=uCells[i]; if(c.w<=0.) continue; float at=dot(u,c.xy)/a, off=(u.x*c.y-u.y*c.x)/n, r=c.z*.5, x=off/r, e=exp(-x*x); if(e<.004) continue; float l=.886*r/n*(tanh(1.2*(s-at)*n/r)+tanh(1.2*at*n/r)); sum+=max(l,0.)*c.w*e*(1.+(zig(off*5.+uTime*.03)*.7+zig(off*13.)*.4)*smoothstep(0.,2.5,length(c.xy)-r)); } return sum;
}
vec3 bolt(vec3 d,float s,float mu,float cloud){
  float D=length(uFlash.xy); vec2 v=uFlash.xy/D, u=vec2(dot(d,uEast),dot(d,uNorth)); float f=dot(u,v), n=max(length(u),1e-3); vec3 c=vec3(.72,.8,1.)*uFlash.z*(.05+.8*cloud*pow(max(f/n,0.),9.)*smoothstep(26.,3.,D));
  if(f>.02){ float k=D/f, h=uCamAlt+mu*k; if(k<s&&h<uCloudBase+.25){ float y=h*3.+uFlash.w, x=(u.x*v.y-u.y*v.x)*k-zig(y)*.5-zig(y*3.7)*.16, w=max(.007,k*.0011); c+=vec3(.82,.88,1.)*uFlash.z*(9.*smoothstep(w,0.,abs(x))+.5*exp(-abs(x)/(w*9.))); } } return c;
}
/* Fog lies on the ground and thins with height, so you can climb out of it and look down on it. */
float fogged(float s,float mu){ float a=max(uCamAlt-uFog.y,0.), e=max(uCamAlt-uFog.y+mu*s+s*s/12742.,0.), A=exp(-a/uFog.z), B=exp(-e/uFog.z), g=abs(e-a)<1e-3?A:uFog.z*abs(A-B)/abs(e-a); return 1.-exp(-uFog.x*s*g); }
#endif
vec3 made(vec2 uv,out float seen){
  vec3 q=ray(uv); float ql=length(q); vec3 d=q/ql; vec2 at=uv, over=uv; seen=1.;
#ifdef WILD
  if(uHot.w>.01) at=shimmer(uv,d,ql);
#endif
#ifdef GLASS
  /* Anything this close is the cockpit itself, behind the glass. */ float wet=0.; bool glass=uGlass.x>0.&&viewZ(uv)*ql>1.7; if(glass&&uGlass.y>.01){ vec3 w=wetGlass(d); vec2 to=at+w.xy; if(viewZ(to)*ql>1.7){ at=to; over=to; } wet=w.z; }
#endif
  vec4 scn=texture(uScene,at); float z=viewZ(at), t=z*ql*1e-3, r=Rg+max(.001,uCamAlt), mu=dot(d,uUp), nu=dot(d,uSun); vec3 c;
  if(z>1e11){
#ifdef DOMED
    c=scn.rgb;
#else
    c=dome(d); c=c*scn.a+scn.rgb;
#endif
  } else { vec3 L,T; air(at,t,L,T); L*=uSunE; seen=T.g;
#if !defined(DOMED)||defined(APART)
    scn.rgb*=scn.a; /* On solid ground this holds the shade of the buildings. */
#endif
    if(uOver.w>0.) L=mix(L,uOver.rgb*1.12*(1.-T),uOver.w); c=scn.rgb*T+L; if(uOver.w>0.) c=mix(uOver.rgb*1.1,c,exp(-t*.3*uOver.w*uOver.w)); }
  vec4 k=texture(uCloud,over); float cd=texture(uCloudD,over).r, show=smoothstep(-.02,.02,t-cd*.92)*smoothstep(.07,.14,t); /* Anything this close stays clear, so you never lose sight of your aircraft. */
  if(uOver.w>0.) k.rgb=mix(k.rgb,(uOver.rgb*.6+vec3(dot(k.rgb,vec3(.3,.5,.2)))*.4),uOver.w*(1.-k.a)); c=c*mix(1.,k.a,show)+k.rgb*show;
#ifdef WILD
  float far=z>1e11?60.:min(t,60.); if(uStorm>.5&&uCamAlt<uCloudBase) c=mix(uOver.rgb*vec3(.5,.55,.62),c,exp(-shafts(d,far,mu)*.9)); if(uFlash.z>.001) c+=bolt(d,far,mu,1.-k.a); if(uFog.x>.01) c=mix(c,uOver.rgb*1.9,fogged(far,mu));
#endif
  /* Glass, flames, smoke and vapour come last, or a cloud in the distance would cover them. */
#if !defined(DOMED)||defined(APART)
  vec4 g=texture(uGlow,uv); c=c*g.a+g.rgb;
#endif
#ifdef GLASS
  if(glass) c=onGlass(c,d,wet,nu);
#endif
#if !defined(DOMED)||defined(BLOOM)
  c+=texture(uBloom,uv).rgb*uBloomK;
#endif
  c*=mix(vec3(1.),vec3(.8,.93,1.22),uNight); c=tone(c*uExposure); c=mix(c*12.92,1.055*pow(max(c,1e-5),vec3(1./2.4))-.055,step(.0031308,c)); return c;
}
#ifdef GLUED
/* About how light this place will be. Good enough to find edges, long before the haze and the clouds are worked out. */
float hint(vec2 uv){ float l=dot(texture(uScene,uv).rgb,vec3(.3,.59,.11))*uExposure; return sqrt(l/(1.+l)); }
void main(){
  float seen,s2; vec3 c=made(vUv,seen); float m=hint(vUv), nw=hint(vUv+vec2(-1,-1)*uPx), ne=hint(vUv+vec2(1,-1)*uPx), sw=hint(vUv+vec2(-1,1)*uPx), se=hint(vUv+vec2(1,1)*uPx), lo=min(m,min(min(nw,ne),min(sw,se))), hi=max(m,max(max(nw,ne),max(sw,se)));
  /* Haze takes the contrast out of far edges, so those are left alone. Only the few pixels on a real edge are made twice. */
  if((hi-lo)*seen>max(.06,hi*.14)){ vec2 g=vec2(-((nw+ne)-(sw+se)),(nw+sw)-(ne+se)); float k=1./(min(abs(g.x),abs(g.y))+max((nw+ne+sw+se)*.03,.008)); g=clamp(g*k,-6.,6.)*uPx; vec3 s=(c+made(vUv+g*.3,s2)+made(vUv-g*.3,s2))/3.; float l=dot(c,vec3(.3,.59,.11)); /* A lamp in the dark is a dot, not an edge. */ c=mix(s,c,step(.3,uDark)*smoothstep(.1,.3,1.-dot(s,vec3(.3,.59,.11))/max(l,.02))); }
  float n=fract(52.9829189*fract(dot(gl_FragCoord.xy+uFrame*5.588,vec2(.06711056,.00583715)))); o=vec4(c+(n-.5)/255.,1.);
}
#else
void main(){ float seen; vec3 c=made(vUv,seen); o=vec4(c,dot(c,vec3(.299,.587,.114))); }
#endif
`;

const FXAA_FS = HEAD + /* glsl */ `
out vec4 o; uniform sampler2D uImg; uniform vec2 uPx; uniform float uFrame,uBlur,uBlurFrom,uDark; uniform mat4 uBlurVP; uniform vec3 uMove;
${DEPTH_GLSL}
/* Smears the ground along the way it moved since the last frame. The aircraft itself, closer than uBlurFrom, stays sharp. */
vec3 smear(vec3 c){
  float z=viewZ(vUv); if(z<uBlurFrom) return c; vec4 p=uBlurVP*vec4(ray(vUv)*min(z,5e4)+uMove,1.); if(p.w<=0.) return c;
  vec2 v=(vUv-(p.xy/p.w*.5+.5))*uBlur; float l=length(v); if(l<uPx.x*1.5) return c; v*=min(1.,.015/l); float w=1., j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  for(int i=1;i<=5;i++){ vec2 u=vUv-v*((float(i)+j)/5.-.5); if(viewZ(u)<uBlurFrom) continue; c+=texture(uImg,u).rgb; w+=1.; } return c/w;
}
void main(){
  vec4 m=texture(uImg,vUv); float a=texture(uImg,vUv+vec2(-1,-1)*uPx).a,b=texture(uImg,vUv+vec2(1,-1)*uPx).a,c=texture(uImg,vUv+vec2(-1,1)*uPx).a,d=texture(uImg,vUv+vec2(1,1)*uPx).a;
  float lo=min(m.a,min(min(a,b),min(c,d))), hi=max(m.a,max(max(a,b),max(c,d))); vec3 r=m.rgb;
  if(hi-lo>max(.035,hi*.1)){
    vec2 g=vec2(-((a+b)-(c+d)),(a+c)-(b+d)); float k=1./(min(abs(g.x),abs(g.y))+max((a+b+c+d)*.03,.008)); g=clamp(g*k,-8.,8.)*uPx;
    vec3 p=.5*(texture(uImg,vUv+g*(-1./6.)).rgb+texture(uImg,vUv+g*(1./6.)).rgb), q=p*.5+.25*(texture(uImg,vUv-g*.5).rgb+texture(uImg,vUv+g*.5).rgb);
    float l=dot(q,vec3(.299,.587,.114)); r=(l<lo||l>hi)?p:q;
    /* A lamp in the dark is a dot, not an edge. Smoothed like one it turns into a cross. */
    if(uDark>.3) r=mix(r,m.rgb,smoothstep(.08,.25,(m.a-dot(r,vec3(.299,.587,.114)))/(hi-lo)));
  }
  /* Brings back the crispness that the smoothing and a lower resolution take away, but never brighter or darker than there is room for. */
  r=max(r+clamp((m.a-(a+b+c+d)*.25)*.75,-.05,.05)*clamp(min(lo,1.-hi)*5.,0.,1.),0.);
  if(uBlur>0.) r=smear(r);
  float n=fract(52.9829189*fract(dot(gl_FragCoord.xy+uFrame*5.588,vec2(.06711056,.00583715))));
  o=vec4(r+(n-.5)/255.,1.);
}`;

/** Whether this chip can draw into the small number format. Asking the browser is not enough on every phone, so it is tried once. */
function tiny(r: THREE.WebGLRenderer): boolean {
  const g = r.getContext() as WebGL2RenderingContext; if (!g.getExtension('EXT_color_buffer_float')) return false; const t = g.createTexture(), f = g.createFramebuffer(); g.bindTexture(g.TEXTURE_2D, t); g.texStorage2D(g.TEXTURE_2D, 1, g.R11F_G11F_B10F, 4, 4);
  g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); const ok = g.checkFramebufferStatus(g.FRAMEBUFFER) === g.FRAMEBUFFER_COMPLETE; g.bindFramebuffer(g.FRAMEBUFFER, null); g.bindTexture(g.TEXTURE_2D, null); g.deleteFramebuffer(f); g.deleteTexture(t); r.resetState(); return ok;
}

export type Quality = Picture;
const LEVELS: Record<Quality, { scale: number; samples: number; steps: number; cloud: number; /** Everything in as few passes as possible, with light shaders. */ lite?: boolean }> = {
  mobile: { scale: 1, samples: 0, steps: 11, cloud: 0.42, lite: true },
  low: { scale: 0.7, samples: 0, steps: 22, cloud: 0.33 },
  medium: { scale: 1, samples: 0, steps: 26, cloud: 0.45 },
  high: { scale: 1, samples: 4, steps: 44, cloud: 0.5 },
};

/** Everything of one size that a frame is drawn into. The last ones are only made once they are needed. */
interface Targets { w: number; h: number; scene: THREE.WebGLRenderTarget; cloud: THREE.WebGLRenderTarget; hist: THREE.WebGLRenderTarget[]; glow: THREE.WebGLRenderTarget | null; ldr: THREE.WebGLRenderTarget | null; shine: THREE.WebGLRenderTarget[] | null }
/** Owns every render target and the order of passes in a frame. */
export class Frame {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.4, 900000);
  readonly atmosphere: Atmosphere;
  exposure = 0.62;
  /** Motion blur: strength, and the distance in metres beyond which it applies. */ readonly blur = { k: { value: 0 }, from: { value: 40 }, vp: { value: new THREE.Matrix4() }, move: { value: new THREE.Vector3() } };
  quality: Quality = 'medium';
  /** Extra resolution scale moved by the frame-time governor. */
  dynamicScale = 1;
  cloudsOn = true; /** One flat sheet of cloud. */ flat = false; /** Soft glow around lamps and flashes of sun. */ bloomOn = true;
  /** Buildings darken the ground through the picture's alpha, and rain falls in front of the clouds: both need see-through things in a picture of their own. */ shade = true; rain = false;
  private set!: Targets; private sets = new Map<string, Targets>(); private kind = ''; private canvas = ''; private shaded = true;
  private get scene(): THREE.WebGLRenderTarget { return this.set.scene; } private get cloud(): THREE.WebGLRenderTarget { return this.set.cloud; } private get hist(): THREE.WebGLRenderTarget[] { return this.set.hist; }
  private get glow(): THREE.WebGLRenderTarget { const s = this.set; return s.glow ??= new THREE.WebGLRenderTarget(s.w, s.h, { type: THREE.HalfFloatType, depthTexture: s.scene.depthTexture! }); }
  private get ldr(): THREE.WebGLRenderTarget { const s = this.set; return s.ldr ??= new THREE.WebGLRenderTarget(s.w, s.h, { depthBuffer: false }); }
  private get shine(): THREE.WebGLRenderTarget[] { const s = this.set, quarter = () => new THREE.WebGLRenderTarget(Math.max(2, s.w >> 2), Math.max(2, s.h >> 2), { type: THREE.HalfFloatType, depthBuffer: false }); return s.shine ??= [quarter(), quarter()]; }
  get lite(): boolean { return !!LEVELS[this.quality].lite; }
  private cam = { uDepth: { value: null as THREE.Texture | null }, uRight: { value: new THREE.Vector3() }, uTop: { value: new THREE.Vector3() }, uFwd: { value: new THREE.Vector3() }, uTan: { value: new THREE.Vector2() }, uNF: { value: new THREE.Vector2() }, uReversed: { value: 1 } };
  private frame = { value: 0 };
  /** Exhaust heat: where it leaves the nozzle, seen from the camera, its strength in w, and which way it blows. */ readonly hot = { at: { value: new THREE.Vector4() }, dir: { value: new THREE.Vector3(1, 0, 0) } };
  private airPass: THREE.RawShaderMaterial; private air = new THREE.WebGLRenderTarget(AIR.w * AIR.n, AIR.h, { type: THREE.HalfFloatType, depthBuffer: false, count: 2 }); private clouds: THREE.RawShaderMaterial; private sheet: THREE.RawShaderMaterial; private resolve: THREE.RawShaderMaterial; private hold: THREE.RawShaderMaterial; private dome: THREE.Mesh; private composite: Record<string, THREE.IUniform>; /** The last step in several versions, by what they can do. The chip pays for what a shader could do, also while it does not, so each leaves out the rest. */ private looks = new Map<string, { m: THREE.RawShaderMaterial; ok: boolean }>(); private look = ''; private none = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); private small = false; private fxaa: THREE.RawShaderMaterial; private bright: THREE.RawShaderMaterial; private soften: THREE.RawShaderMaterial;
  private prevVP = new THREE.Matrix4(); private fresh = true; private w = 0; private h = 0;

  /** The cockpit frame is within arm's reach. Without reversed depth, a close near plane costs precision far away, so it is only used inside. */
  near(inside: boolean): void { this.camera.near = this.cam.uReversed.value ? 0.12 : inside ? 0.3 : 1.5; }

  constructor(canvas: HTMLCanvasElement) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
    r.autoClear = false; r.toneMapping = THREE.NoToneMapping; r.outputColorSpace = THREE.LinearSRGBColorSpace; r.info.autoReset = false;
    r.setClearColor(0, 1); r.debug.checkShaderErrors = import.meta.env.DEV;
    this.atmosphere = new Atmosphere(); this.none.needsUpdate = true; this.small = tiny(r);
    this.cam.uReversed.value = r.state.buffers.depth.getReversed() ? 1 : 0;
    this.near(false); this.camera.layers.enable(GLOW_LAYER);
    this.clouds = passMaterial(CLOUD_FS, { ...pick('uTransmittance', 'uMulti', 'uNoise3', 'uUp', 'uEast', 'uNorth', 'uSun', 'uSkyIrr', 'uCamAlt', 'uSunE', 'uHaze', 'uCloudBase', 'uCloudTop', 'uCoverage', 'uCells', 'uStorm', 'uCloudPos', 'uTownA', 'uTownB', 'uTownE', 'uTownN', 'uTownK', 'uTownFar', 'uTownHue'), ...this.cam, uFrame: this.frame }); this.clouds.defines = { STEPS: 26, LOOKS: 4 }; this.sheet = passMaterial(CLOUD_FS, this.clouds.uniforms); this.sheet.defines = { STEPS: 1, LOOKS: 2, FLAT: 1 };
    this.resolve = passMaterial(RESOLVE_FS, { ...this.cam, uNow: { value: null }, uNowD: { value: null }, uOld: { value: null }, uOldD: { value: null }, uMove: { value: new THREE.Vector3() }, uPx: { value: new THREE.Vector2() }, uPrevVP: { value: this.prevVP }, uKeep: { value: 0.88 }, /** Distance written where there is no cloud. On a phone it is 0, so an edge fades out softly and doesn't jump between a new picture of the clouds and the moved one. */ uNone: { value: 6e4 } }); this.hold = passMaterial(RESOLVE_FS, this.resolve.uniforms); this.hold.defines = { HOLD: 1 };
    this.dome = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)), new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: DOME_VS, fragmentShader: DOME_FS, depthWrite: false, uniforms: { ...pick('uTransmittance', 'uMulti', 'uSkyView', 'uUp', 'uSun', 'uDusk', 'uOver', 'uCamAlt', 'uSunE', 'uHaze', 'uNight'), ...this.cam } })); this.dome.frustumCulled = false; this.dome.renderOrder = 1e9; this.dome.visible = false;
    this.airPass = passMaterial(AIR_FS, { ...pick('uTransmittance', 'uMulti', 'uUp', 'uSun', 'uCamAlt', 'uHaze'), ...this.cam });
    this.composite = { uAirL: { value: this.air.textures[0] }, uAirT: { value: this.air.textures[1] }, ...pick('uTransmittance', 'uMulti', 'uSkyView', 'uUp', 'uEast', 'uNorth', 'uFog', 'uFlash', 'uCells', 'uStorm', 'uCloudBase', 'uSun', 'uCamAlt', 'uSunE', 'uHaze', 'uNight', 'uDark', 'uDusk', 'uOver', 'uTime', 'uSkyIrr', 'uGround'), ...this.cam, uGlass: this.glass.k, uGlassF: this.glass.f, uGlassR: this.glass.r, uGlassU: this.glass.u, uHot: this.hot.at, uHotDir: this.hot.dir, uScene: { value: null }, uGlow: { value: null }, uCloud: { value: null }, uCloudD: { value: null }, uExposure: { value: 1 }, uBloom: { value: null }, uBloomK: { value: 0 }, uFrame: this.frame, uPx: { value: new THREE.Vector2() } };
    this.bright = passMaterial(BRIGHT_FS, { ...pick('uDark'), uScene: this.composite.uScene, uGlow: this.composite.uGlow, uExposure: this.composite.uExposure, uPx: { value: new THREE.Vector2() } }); this.soften = passMaterial(BLUR_FS, { uImg: { value: null }, uPx: { value: new THREE.Vector2() } });
    this.fxaa = passMaterial(FXAA_FS, { ...this.cam, uBlur: this.blur.k, uBlurFrom: this.blur.from, uBlurVP: this.blur.vp, uMove: this.blur.move, uImg: { value: null }, uPx: { value: new THREE.Vector2() }, uFrame: this.frame, ...pick('uDark') });
    this.timer.ext = r.getContext().getExtension('EXT_disjoint_timer_query_webgl2');
    this.resize();
  }

  /** Share of the full width and height that is drawn. */
  scale(k: number): void { if (k !== this.dynamicScale) { this.dynamicScale = k; this.resize(); } }
  setQuality(q: Quality): void { if (q !== this.quality) { this.quality = q; this.resize(); } }
  /** A canvas that changes size is wiped. So that waits until right before it is painted again, or the screen would flash. */
  private sheetOf: [number, number, number] | null = null;
  private cut(): void { if (!this.sheetOf) return; const [w, h, px] = this.sheetOf; this.sheetOf = null; this.renderer.setPixelRatio(px); this.renderer.setSize(w, h, false); }
  resize(): void {
    // A phone's screen is small and very fine, so there the number of pixels is fixed and the browser stretches the picture. The instruments are ordinary text on top and stay sharp.
    const L = LEVELS[this.quality], { pixels } = budgetOf(this.quality, MOBILE), cw = Math.max(innerWidth, 2), ch = Math.max(innerHeight, 2), px = Math.min(devicePixelRatio, pixels ? Math.sqrt(pixels / (cw * ch)) * Math.max(1, this.dynamicScale) : this.quality === 'high' ? 2 : 1.25), scale = (pixels ? 1 : L.scale) * Math.min(1, this.dynamicScale);
    const size = `${cw} ${ch} ${px}`; if (size !== this.canvas) { const first = !this.canvas; this.canvas = size; this.sheetOf = [cw, ch, px]; if (first) this.cut(); }
    const w = Math.max(2, Math.round(cw * px * scale)), h = Math.max(2, Math.round(ch * px * scale));
    this.camera.aspect = cw / ch;
    // Three bytes and a bit for a colour instead of eight, where the chip can draw into that. It has no alpha, which the shade of buildings needs.
    const tiny = this.lite && this.small && !this.shade, kind = `${this.quality} ${tiny} ${this.lite ? `${cw} ${ch}` : ''}`; if (w === this.w && h === this.h && kind === this.kind) return;
    // A phone keeps what it made for each size, so that easing the load costs nothing at the very moment there is no time.
    if (kind !== this.kind || !this.lite) this.clear(); this.kind = kind; this.w = w; this.h = h; this.fresh = true;
    const cwp = Math.max(2, Math.round(w * L.cloud)), chp = Math.max(2, Math.round(h * L.cloud)), mk = () => { const t = new THREE.WebGLRenderTarget(cwp, chp, { type: THREE.HalfFloatType, depthBuffer: false, count: 2 }); if (this.lite) t.textures[1].format = THREE.RedFormat; return t; }, key = `${w}x${h}`; let s = this.sets.get(key);
    if (!s) this.sets.set(key, (s = { w, h, scene: new THREE.WebGLRenderTarget(w, h, { ...(tiny ? { type: THREE.UnsignedInt101111Type, format: THREE.RGBFormat } : { type: THREE.HalfFloatType }), samples: L.samples, depthTexture: new THREE.DepthTexture(w, h, THREE.FloatType), minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }), cloud: mk(), hist: [mk(), mk()], glow: null, ldr: null, shine: null })); this.set = s;
    this.bright.uniforms.uPx.value.set(1 / w, 1 / h); const looks = L.lite ? 2 : 4; if (this.clouds.defines.STEPS !== L.steps || this.clouds.defines.LOOKS !== looks) { this.clouds.defines = { STEPS: L.steps, LOOKS: looks }; this.clouds.needsUpdate = true; }
    this.cam.uDepth.value = this.scene.depthTexture; this.composite.uScene.value = this.scene.texture; (this.composite.uPx.value as THREE.Vector2).set(1 / w, 1 / h);
    this.resolve.uniforms.uPx.value.set(1 / cwp, 1 / chp); this.fxaa.uniforms.uPx.value.set(1 / w, 1 / h);
  }
  private clear(): void { for (const s of this.sets.values()) { s.scene.depthTexture?.dispose(); for (const t of [s.scene, s.glow, s.ldr, s.cloud, ...s.hist, ...(s.shine ?? [])]) t?.dispose(); } this.sets.clear(); }
  /** One version of the last step. */
  private version(key: string): { m: THREE.RawShaderMaterial; ok: boolean } { let v = this.looks.get(key); if (!v) { const m = passMaterial(COMPOSITE_FS, this.composite); m.defines = Object.fromEntries(key.split(' ').filter(Boolean).map((k) => [k, 1])); this.looks.set(key, (v = { m, ok: false })); } return v; }
  /** Which version this frame asks for. One that is not compiled yet is made ready in the background, and until then the picture goes on without it. */
  private choose(): void {
    const wild = this.hot.at.value.w > 0.01 || shared.uStorm.value > 0.5 || shared.uFlash.value.z > 0.001 || shared.uFog.value.x > 0.01, glass = this.glass.k.value.x > 0, lite = this.lite, blur = this.blur.k.value > 0; if (lite && this.shade !== this.shaded) { this.shaded = this.shade; this.resize(); }
    const key = [lite && 'DOMED', lite && !blur && 'GLUED', lite && (blur || this.shade || this.rain) && 'APART', lite && this.bloomOn && 'BLOOM', (glass || (wild && !lite)) && 'GLASS', wild && 'WILD'].filter(Boolean).join(' '); if (key === this.look && this.looks.has(key)) return;
    const v = this.version(key); if (v.ok || !this.looks.has(this.look) || lite !== this.look.includes('DOMED')) { v.ok = true; this.look = key; return; }
    if (!v.m.userData.asked) { v.m.userData.asked = true; void this.renderer.compileAsync(passesOf(blur && lite ? [v.m, this.fxaa] : [v.m]), this.camera).finally(() => { v.ok = true; }); }
  }
  /** The canopy in cockpit view: on, rain, ice and airflow from 0 to 1, and which way the aircraft points. */
  readonly glass = { k: { value: new THREE.Vector4() }, f: { value: new THREE.Vector3(1, 0, 0) }, r: { value: new THREE.Vector3(0, 1, 0) }, u: { value: new THREE.Vector3(0, 0, 1) } };
  /** Smoothed GPU milliseconds per frame, or 0 where the browser hides it. */
  gpuMs = 0; readonly gpuLog: number[] = [];
  private timer: { ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null; open: WebGLQuery[] } = { ext: null, open: [] };
  private timed(draw: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext, x = this.timer;
    if (!x.ext) { draw(); return; }
    while (x.open.length && gl.getQueryParameter(x.open[0], gl.QUERY_RESULT_AVAILABLE)) { const q = x.open.shift()!; if (!gl.getParameter(x.ext.GPU_DISJOINT_EXT)) { const ms = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6; this.gpuMs += (ms - this.gpuMs) * 0.06; if (this.gpuLog.length < 20000) this.gpuLog.push(ms); } gl.deleteQuery(q); }
    if (x.open.length > 6) { draw(); return; }
    const q = gl.createQuery()!; gl.beginQuery(x.ext.TIME_ELAPSED_EXT, q); draw(); gl.endQuery(x.ext.TIME_ELAPSED_EXT); x.open.push(q);
  }
  private ceiling = 1; private calm = 0;
  /** Nudges resolution so the graphics card keeps up with the display. `gap` and `cpu` are the usual milliseconds between frames and spent on the processor, `every` the time wanted between frames. */
  govern(every: number, gap = 0, cpu = 0): void {
    const targetMs = every * 0.69, k = every / FULL;
    if (!this.gpuMs) {
      // Many phones and some browsers hide graphics timing. There, long gaps that the processor does not explain mean the picture is too big.
      if (!gap || targetMs > 1e6) return; const was = this.dynamicScale;
      if (gap > 20 * k && cpu < gap * 0.6) { this.ceiling = Math.max(0.5, was - 0.05); this.calm = 0; this.dynamicScale = Math.max(0.5, Math.round(was * Math.max(0.75, Math.sqrt((17 * k) / gap)) * 20) / 20); }
      else if (gap < 17.5 * k && ++this.calm > 5 && was < this.ceiling) { this.calm = 0; this.dynamicScale = Math.min(this.ceiling, was + 0.05); }
      if (was !== this.dynamicScale) this.resize(); return;
    }
    const want = Math.min(1, Math.max(0.5, this.dynamicScale * Math.sqrt(targetMs / this.gpuMs)));
    if (Math.abs(want - this.dynamicScale) > 0.09 || (want === 1 && this.dynamicScale < 1 && this.gpuMs < targetMs * 0.8)) { this.dynamicScale = Math.round(want * 20) / 20; this.resize(); }
  }

  get size(): [number, number] { return [this.w, this.h]; }

  /** Compiles every shader before the first visible frame, off the main thread, so the start screen answers at once and nothing stalls in flight. */
  async warm(scene: THREE.Scene, more: [string, string][], lite = this.lite): Promise<void> {
    const r = this.renderer, later = more.map(([vertexShader, fragmentShader]) => new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader })), own = lite ? [this.hold, this.sheet, this.dome.material as THREE.Material, ...['DOMED GLUED', 'DOMED GLUED WILD'].map((k) => this.version(k).m)] : [...['', 'GLASS', 'GLASS WILD'].map((k) => { const v = this.version(k); v.ok = true; return v.m; }), this.fxaa, this.bright, this.soften], passes = passesOf([...this.atmosphere.materials, this.airPass, this.clouds, this.resolve, ...own, ...later]);
    if (lite) for (const m of later) if (/#ifdef LITE/.test(m.vertexShader + m.fragmentShader)) m.defines.LITE = 1;
    r.setRenderTarget(this.scene); const jobs = [r.compileAsync(passes, this.camera), r.compileAsync(scene, this.camera)]; r.setRenderTarget(null); await Promise.all(jobs); if (lite) for (const k of ['DOMED GLUED', 'DOMED GLUED WILD']) this.version(k).ok = true;
  }

  /** Gets the paint of something new ready in the background, before it is drawn. */
  ready(o: THREE.Object3D, scene: THREE.Scene): Promise<unknown> { const r = this.renderer, was = r.getRenderTarget(); r.setRenderTarget(this.scene); const job = r.compileAsync(o, this.camera, scene); r.setRenderTarget(was); return job; }

  render(world: THREE.Scene, move: THREE.Vector3): void { this.timed(() => this.draw(world, move)); }
  private draw(world: THREE.Scene, move: THREE.Vector3): void {
    this.cut(); this.choose(); const lite = this.lite, apart = !lite || this.look.includes('APART'), glued = this.look.includes('GLUED'), r = this.renderer, c = this.camera, e = c.matrixWorld.elements, t = Math.tan((c.fov * Math.PI) / 360);
    r.info.reset(); this.frame.value = (this.frame.value + 1) % 1024;
    this.cam.uRight.value.set(e[0], e[1], e[2]); this.cam.uTop.value.set(e[4], e[5], e[6]); this.cam.uFwd.value.set(-e[8], -e[9], -e[10]).addScaledVector(this.cam.uRight.value, c.projectionMatrix.elements[8] * t * c.aspect); // The middle of the picture, also when it is moved over.
    this.cam.uTan.value.set(t * c.aspect, t); this.cam.uNF.value.set(c.near, c.far);
    this.atmosphere.update(r, lite); runPass(r, this.airPass, this.air); if (this.dome.parent !== world) world.add(this.dome); this.dome.visible = lite;
    c.layers.set(0); if (!apart) c.layers.enable(GLOW_LAYER); r.setRenderTarget(this.scene); r.clear(true, true, false); r.render(world, c);
    // Second look at the same world, see-through things only, against the depth already drawn. Positions are still good.
    if (apart) { c.layers.set(GLOW_LAYER); world.matrixWorldAutoUpdate = false; r.setRenderTarget(this.glow); r.clear(true, false, false); r.render(world, c); world.matrixWorldAutoUpdate = true; }
    c.layers.enable(0); c.layers.enable(GLOW_LAYER); this.dome.visible = false; const u = this.composite; u.uGlow.value = apart ? this.glow.texture : this.none;
    if (this.cloudsOn && shared.uNoise3.value) {
      // Clouds hardly change in a thirtieth of a second, so a phone only looks at them every other time, unless the view jumps.
      const v = this.resolve.uniforms, jump = move.lengthSq() > 4e4, rest = lite && !this.fresh && !jump && this.frame.value % 2 === 1; if (!rest) runPass(r, this.flat ? this.sheet : this.clouds, this.cloud);
      v.uNow.value = this.cloud.textures[0]; v.uNowD.value = this.cloud.textures[1]; v.uOld.value = this.hist[0].textures[0]; v.uOldD.value = this.hist[0].textures[1]; v.uMove.value.copy(move); v.uNone.value = lite ? 0 : 6e4; v.uKeep.value = this.fresh || (lite && jump) ? 0 : lite ? 0.82 : 0.88;
      runPass(r, rest ? this.hold : this.resolve, this.hist[1]); this.hist.reverse(); this.fresh = false;
      u.uCloud.value = this.hist[0].textures[0]; u.uCloudD.value = this.hist[0].textures[1];
    } else { r.setRenderTarget(this.hist[0]); r.setClearColor(0, 1); r.clear(true, false, false); u.uCloud.value = this.hist[0].textures[0]; u.uCloudD.value = this.hist[0].textures[1]; }
    this.blur.vp.value.copy(this.prevVP); this.blur.move.value.copy(move); this.prevVP.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    u.uExposure.value = this.exposure; u.uBloomK.value = this.bloomOn ? 0.35 + 0.2 * shared.uDark.value : 0;
    if (this.bloomOn) {
      const [a, b] = this.shine, s = this.soften.uniforms; u.uBloom.value = a.texture; runPass(r, this.bright, a);
      // Twice, the second time wider: a bright middle with a faint, large halo.
      for (const k of [1, 2.6]) { s.uImg.value = a.texture; s.uPx.value.set(k / a.width, 0); runPass(r, this.soften, b); s.uImg.value = b.texture; s.uPx.value.set(0, k / a.height); runPass(r, this.soften, a); }
    }
    const last = this.version(this.look).m; if (glued) { runPass(r, last, null); return; } this.fxaa.uniforms.uImg.value = this.ldr.texture; runPass(r, last, this.ldr); runPass(r, this.fxaa, null);
  }
}
