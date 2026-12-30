import { GROUND_HEAD, GROUND_VS, LIT_VS } from '../render/groundLight.ts';

/** Ground layers sit a hair's breadth apart. Each is drawn slightly nearer to the camera than the one below, so they never flicker through each other. */
export const LAYER_VS = LIT_VS + /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 position; in vec2 uv; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform float uPull; out vec3 vRel; out vec2 vM;
void main(){ vM=uv; vec4 w=modelMatrix*vec4(position,1.); vRel=w.xyz; bring(vRel); vec4 v=viewMatrix*w; float d=length(v.xyz); v.xyz*=1.-min(.02,uPull+d*2e-6); gl_Position=projectionMatrix*v; }`;

/** Where the pavement and the yellow lines are, from the same numbers the tower and the wheels use. `p` is metres along the runway and metres out on the taxiway side. */
const LAYOUT = /* glsl */ `
uniform vec4 uStrip,uTaxi,uApron,uStand; uniform vec2 uSpan; uniform float uExit[8]; uniform int uExits; uniform float uLit,uSeed,uWear,uConcrete;
/* Fine grain from two turned copies of different size, so no pattern repeats. */
#ifdef LITE
float grain(vec2 p){ return texture(uDetail,p/3.1).g; }
#else
float grain(vec2 p){ return .5+(texture(uDetail,mat2(.8,.6,-.6,.8)*p/1.37).r+texture(uDetail,mat2(.33,-.944,.944,.33)*p/.53).g-1.)*.6; }
#endif
/* Large, middling and small patches. On a phone one look gives them all. */
#ifdef LITE
#define patches(p,big) vec3 many=texture(uDetail,(p)).rgb; float n1=many.r, n3=many.b
#else
#define patches(p,big) float n1=texture(uDetail,(p)).r, n3=texture(uDetail,(big)).r
#endif
float sq(vec2 p,vec2 a,vec2 b){ vec2 d=max(a-p,p-b); return length(max(d,0.))+min(max(d.x,d.y),0.); }
/* Joins two shapes with a rounded inside corner, as aircraft need when they turn. */
float join(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }
float nearestExit(float s){ float b=1e5; for(int i=0;i<8;i++){ if(i>=uExits) break; float x=s-uExit[i]; if(abs(x)<abs(b)) b=x; } return b; }
float pave(vec2 p){
  float d=sq(p,vec2(0.,-uStrip.y),uStrip.xy); if(uStrip.z==0.) return d; float x=abs(nearestExit(p.x)), k=uStrip.w, e=sq(vec2(x,p.y),vec2(-1e3,0.),vec2(uTaxi.y,uTaxi.x)); d=join(d,e,k);
  if(uTaxi.w<.5) d=join(d,sq(p,vec2(uSpan.x-uTaxi.y,uTaxi.x-uTaxi.y),vec2(uSpan.y+uTaxi.y,uTaxi.x+uTaxi.y)),k);
  if(uApron.z>0.) d=join(d,sq(p,vec2(uApron.x-uApron.z,uApron.y),vec2(uApron.x+uApron.z,uApron.y+uApron.w)),k*.6); return d;
}
/* Distance to the nearest yellow guide line, including the curves on and off the runway. */
float guide(vec2 p){
  float b=1e4, x=abs(nearestExit(p.x)), Rr=uStrip.y+12., Rt=uTaxi.y*2.4, top=uTaxi.w<.5?uTaxi.x-Rt:uTaxi.w<1.5?uStand.z:uTaxi.x+20.;
  if(p.y<Rr){ if(x<Rr) b=abs(length(vec2(x-Rr,p.y-Rr))-Rr); } else if(p.y<top) b=x;
  if(uTaxi.w<.5){ if(p.x>uSpan.x&&p.x<uSpan.y) b=min(b,abs(p.y-uTaxi.x)); if(p.y>=top&&p.y<uTaxi.x&&x<Rt) b=min(b,abs(length(vec2(x-Rt,p.y-top))-Rt)); }
  if(uApron.z>0.&&abs(p.x-uApron.x)<uApron.z-uStand.y*.3){ if(uTaxi.w>.5) b=min(b,abs(p.y-uStand.z)); if(p.y>uStand.z&&p.y<uStand.w){ float q=mod(p.x-uStand.x+uStand.y*.5,uStand.y)-uStand.y*.5; b=min(b,abs(q)); if(abs(q)<3.) b=min(b,abs(p.y-uStand.w)); } }
  return b;
}
vec3 edgeGlow(float s,float d){ float k=mod(s+30.,60.)-30.; return vec3(1.,.88,.68)*uLit*uDark*uPower*1.3/(1.+.3*(k*k+d*d)); }
`;

/** Marks where pavement hides the ground completely, before the ground is drawn, so that is not worked out for nothing. Far away a pixel holds the edge of the pavement as well, and there the ground has to stay. */
export const COVER_VS = LAYER_VS.replace('uniform float uPull;', 'uniform float uPull;\n#ifndef LITE\nuniform vec3 uUp;\n#endif\n').replace('vRel=w.xyz;', 'w.xyz-=uUp*.02; vRel=w.xyz;');
export const COVER_FS = GROUND_HEAD + LAYOUT + /* glsl */ `
in vec3 vRel; in vec2 vM; out vec4 o; uniform float uRun;
void main(){ vec2 f=fwidth(vM); if(max(f.x,f.y)>1.2||(uRun>.5?abs(vM.y)-uStrip.y:pave(vec2(vM.x,vM.y*uStrip.z)))>-3.) discard; o=vec4(0.); }`;

export const RUNWAY_FS = GROUND_HEAD + LAYOUT + /* glsl */ `
in vec3 vRel; in vec2 vM; out vec4 o; uniform sampler2D uNums; uniform vec4 uAim,uMark,uBlock; uniform vec2 uShift; uniform float uZone[12],uShoulder,uTrack;
void main(){
  float L=uStrip.x,H=uStrip.y,s=vM.x,y=vM.y,ay=abs(y); vec2 f=max(fwidth(vM),vec2(1e-3)); float close=1.-smoothstep(.03,.25,max(f.x,f.y));
  bool far=s>L*.5; float e=far?L-s:s, shift=far?uShift.y:uShift.x, t=e-shift, yy=far?-y:y, aim=far?uAim.z:uAim.x, aimLen=far?uAim.w:uAim.y;
  patches(vM/23.+uSeed,vM/97.+uSeed*.7); float n4=grain(vM);
#ifdef LITE
  float n2=n4, tuft=.5;
#else
  float n2=texture(uDetail,vM/3.1).g, tuft=close>0.?texture(uGround,mat2(.8,.6,-.6,.8)*vM/5.3).r*.55+texture(uGround,vM/2.1).r*.45:.5;
#endif
  float out1=ay-H, edge=uShoulder+(n1+n2-1.)*(uShoulder>2.?.5:1.1)-smoothstep(.45,.85,tuft)*close*.75, a=clamp(.5-(out1-edge)/max(f.y,.07),0.,1.); /* Tufts of grass reach over the edge of the asphalt. */ if(a<=0.) discard;

  /* What it is built of: concrete slabs, or asphalt laid in lanes and resurfaced a stretch at a time. */
  vec3 alb; float sec=floor((s+uSeed*170.)/290.), age=hash(vec2(sec,uSeed)), worn=clamp(uWear*(.55+.9*age),0.,1.);
  if(uConcrete>.5){ vec2 c=floor(vM/7.5), j=abs(fract(vM/7.5)-.5)*7.5; alb=vec3(.27,.262,.245)*(.84+.2*hash(c+uSeed)+.14*n1); vec2 w=max(f*.5,vec2(.035)); alb*=1.-.45*max(smoothstep(3.75-w.x*2.,3.75,j.x)*.07/max(.07,f.x),smoothstep(3.75-w.y*2.,3.75,j.y)*.07/max(.07,f.y)); }
  else { float lane=floor((y+H)/(H/3.)); alb=mix(vec3(.066,.068,.072),vec3(.125,.123,.118),clamp(worn*.75+.25*hash(vec2(lane,sec)),0.,1.))*(.82+.3*n3+.14*n1); float g=abs(fract((y+H)/(H/3.))-.5)*H/1.5; alb*=1.-.3*smoothstep(H/3.-.1-f.y,H/3.,g)*min(1.,.12/f.y);
    alb*=1.-.35*smoothstep(.35+f.x,.0,abs(mod(s+uSeed*170.,290.)))*min(1.,.5/f.x); }
  if(out1>0.) alb=mix(alb,vec3(.098,.096,.09)*(.8+.4*n1),uConcrete>.5?.8:.55);
  /* Repairs: rectangles of newer or older material with a sealed edge. */
  vec2 cell=vec2(floor(s/34.),floor((y+H)/(H*.5))); float ph=hash(cell+uSeed*3.1); if(ph<worn*.34&&out1<0.){ vec2 q=vec2(mod(s,34.),mod(y+H,H*.5)), c0=vec2(3.+9.*hash(cell+.3),.6+H*.1*hash(cell+.5)), c1=vec2(33.-14.*hash(cell+.7),H*.5-.5-H*.12*hash(cell+.9)); float b=box(q,(c0+c1)*.5,(c1-c0)*.5,f), b2=box(q,(c0+c1)*.5,(c1-c0)*.5-.09,f); alb*=mix(1.,hash(cell+1.7)>.45?.7:1.25,b); alb*=1.-.45*(b-b2); }
  /* Cracks across the runway and wandering ones, most of them filled with tar. */
#ifndef LITE
  float wob=(texture(uDetail,vec2(y/11.,floor(s/21.)*.37)).r-.5)*3.2, cr=abs(mod(s+wob,21.)-10.5), hid=step(hash(vec2(floor((s+wob)/21.),7.+uSeed)),worn*.9); float crack=line(cr,.035+.05*n2,f.x)*hid;
  crack=max(crack,(1.-smoothstep(.0,.004+.012*max(f.x,f.y),abs(texture(uDetail,vM/47.+uSeed*1.3).r-.5)))*smoothstep(.35,.8,worn)*close*.8); alb*=1.-.55*crack*(uConcrete>.5?.8:1.);
#endif
  alb*=1.+(n4-.5)*.34*close;

  /* Tyre rubber, thickest just past the aiming point where most wheels touch. */
  float rz=smoothstep(40.,aim+30.,t)*(1.-smoothstep(aim+220.,aim+760.,t)), trk=exp(-pow((ay-uTrack)/(uTrack*.42),2.))+.5*exp(-pow(y/(uTrack*1.5),2.)), rub=clamp(rz*trk*(.5+.75*
#ifdef LITE
  n1
#else
  texture(uDetail,vec2(s/90.,y/.9)).g
#endif
  )*uBlock.w,0.,.93);

  float from=uBlock.z+18.; vec2 nu=vec2(yy/(uMark.w*.95)+.5,(t-from)/uMark.y), gx=dFdx(nu), gy=dFdy(nu);
  float m=0.; if(t>=0.){
    float k=ay-1.8, q=k-3.6*clamp(floor(k/3.6),0.,uMark.x*.5-1.)-.9; m=line(q,.9,f.y)*line(t-6.-uBlock.z*.5,uBlock.z*.5,f.x);
    m=max(m,box(vec2(t,ay),vec2(aim+aimLen*.5,uBlock.x+uBlock.y*.5),vec2(aimLen*.5,uBlock.y*.5),f));
    for(int i=0;i<6;i++){ float z=uZone[far?i+6:i]; if(z<0.) break; if(abs(t-z-11.25)<14.){ float bars=uAim.x>350.||uAim.z>350.?(z<200.?3.:z<650.?2.:1.):0., u=ay-uBlock.x; if(bars<.5) m=max(m,box(vec2(t,u),vec2(z+11.25,1.5),vec2(11.25,1.5),f)); else { float g=u-3.3*clamp(floor(u/3.3),0.,bars-1.)-.9; m=max(m,line(g,.9,f.y)*line(t-z-11.25,11.25,f.x)); } } }
    if(nu.x>0.&&nu.x<1.&&nu.y>0.&&nu.y<1.) m=max(m,textureGrad(uNums,vec2(nu.x*.5+(far?.5:0.),nu.y),gx*vec2(.5,1.),gy*vec2(.5,1.)).r);
    float c0=from+uMark.y+12.; m=max(m,step(c0,t)*line(mod(t-c0,50.)-15.,15.,f.x)*line(y,uBlock.w>.7?.45:.25,f.y));
    if(uMark.z>0.) m=max(m,line(ay-H+uMark.z*.5+.35,uMark.z*.5,f.y));
  } else if(e>=0.){
    /* Before a displaced threshold you may take off or roll out, not land: a bar and arrows pointing to it. */
    float k=mod(-t,30.); m=line(t+.9,.9,f.x)*step(ay,H-.5); if(-t>5.&&e>3.) m=max(m,max(line(y,max(0.,(k-6.)*.17),f.y)*line(k-11.,5.,f.x),line(y,.4,f.y)*line(k-21.5,6.,f.x)));
  }
  float fade=clamp((.95-uWear*.75*smoothstep(.3,.75,n2*.55+n1*.5))*(1.-.62*rub),0.,1.); alb=mix(alb,vec3(.026,.026,.028)*(1.+n4*.5),rub*.86); alb=mix(alb,vec3(.7,.7,.68)*(.88+.12*n4),m*fade);
  float yel=0.; if(e<0.) yel=line(mod(-e+ay,15.)-7.5,.45,(f.x+f.y))*step(ay,H-1.); if(uStrip.z!=0.&&out1<.5&&s>2.&&s<L-2.){ float v=y*uStrip.z; if(v>1.2) yel=max(yel,line(guide(vec2(s,v)),.11,max(f.x,f.y))); } alb=mix(alb,vec3(.62,.4,.045),yel*fade*.9);
  /* Dust and grass creep in from the sides. */
  alb=mix(alb,vec3(.13,.115,.075),smoothstep(-1.6,uShoulder,out1+(n1-.5)*2.)*(.12+.5*uWear)*step(uShoulder,3.));

  /* Rain collects where the ground is low: towards the edges and in the ruts that wheels have pressed. */
  float low=n3*.55+n1*.3+.14*smoothstep(.3,1.,ay/H)+.1*exp(-pow((ay-uTrack)/1.2,2.)), pool=uPool*smoothstep(.78-uPool*.42,.86-uPool*.3,low);
  vec3 c=groundLight(vRel,alb,uWet*(.8+.2*n1),pool,1.,vM)+alb*edgeGlow(s,ay-H-1.8);
  o=vec4(c,a);
}`;

const SHADE = /* glsl */ `
uniform vec4 uHouse[12]; uniform float uTall[12]; uniform int uHouses; uniform vec3 uSunL;
/* Shadows of the buildings: does the line from here to the sun pass through one of them? */
#ifdef LITE
float shade(vec2 p){ return 1.; }
#else
float shade(vec2 p){ if(uHouses==0||uSunL.z<.02||p.y<uTaxi.x-40.) return 1.; vec2 iv=1./(abs(uSunL.xy)+1e-4)*sign(uSunL.xy+1e-6); for(int i=0;i<12;i++){ if(i>=uHouses) break; vec2 q=p-uHouse[i].xy, a=(-uHouse[i].zw-q)*iv, b=(uHouse[i].zw-q)*iv; vec2 lo=min(a,b), hi=max(a,b); float t0=max(max(lo.x,lo.y),0.), t1=min(hi.x,hi.y); if(t1>t0&&t0*uSunL.z<uTall[i]) return 0.; } return 1.; }
#endif
vec3 flood(vec2 p){ if(uApron.z<=0.) return vec3(0.); float d=max(0.,sq(p,vec2(uApron.x-uApron.z,uApron.y),vec2(uApron.x+uApron.z,uApron.y+uApron.w))), k=mod(p.x-uApron.x,70.)-35.; return vec3(1.,.84,.6)*uDark*uLit*.95*exp(-d*.05)*(.55+.45*cos(k*.0897+3.1416)); }
`;

export const PAVE_FS = GROUND_HEAD + LAYOUT + SHADE + /* glsl */ `
in vec3 vRel; in vec2 vM; out vec4 o; uniform vec4 uCross[2]; uniform int uCrosses;
/* Two solid lines on the side where you wait, two dashed ones on the runway side. */
float holding(float u,float along,vec2 f){ float d=line(mod(along,1.8)-.9,.45,f.x); return max(max(line(u-.3,.15,f.y),line(u-.9,.15,f.y)),max(line(u+.3,.15,f.y),line(u+.9,.15,f.y))*d); }
void main(){
  vec2 p=vec2(vM.x,vM.y*uStrip.z); vec2 f=max(fwidth(vM),vec2(1e-3)); float fm=max(f.x,f.y), d=pave(p); patches(vM/23.+uSeed,vM/97.); float n4=grain(vM), close=1.-smoothstep(.03,.25,fm);
#ifdef LITE
  float n2=n4, tar=n3;
#else
  float n2=texture(uDetail,vM/3.1).g, tar=texture(uDetail,vM/41.+.2).r;
#endif
  float a=clamp(.5-(d-.4+(n2-.5)*uWear)/max(fm,.12),0.,1.); if(a<=0.) discard;
  bool ramp=uApron.z>0.&&p.y>uApron.y&&abs(p.x-uApron.x)<uApron.z; vec3 alb; float w=uWear;
  if(ramp){ vec2 c=floor(vM/6.), j=abs(fract(vM/6.)-.5)*6.; alb=vec3(.245,.24,.228)*(.82+.24*hash(c+uSeed)+.15*n1); alb*=1.-.4*max(smoothstep(3.-.08-f.x,3.,j.x)*min(1.,.08/f.x),smoothstep(3.-.08-f.y,3.,j.y)*min(1.,.08/f.y)); float q=abs(mod(p.x-uStand.x+uStand.y*.5,uStand.y)-uStand.y*.5); alb*=1.-.5*smoothstep(.45,.8,n1)*exp(-pow((p.y-uStand.w+4.)/9.,2.)-pow(q/4.,2.)); }
  else { float sec=floor((vM.x+vM.y+uSeed*90.)/140.); alb=mix(vec3(.07,.071,.074),vec3(.128,.125,.118),clamp(w*.7+.4*hash(vec2(sec,uSeed+2.)),0.,1.))*(.82+.3*n3+.14*n1); alb*=1.-.4*smoothstep(.004+.01*fm,0.,abs(tar-.5))*w*close; alb*=1.-.22*exp(-pow((guide(p)-2.4)/1.1,2.)); }
  alb*=1.+(n4-.5)*.3*close;
  float g=guide(p), yel=line(g,.12,fm); if(!ramp&&uWear<.7) yel=max(yel,max(line(d+.7,.08,fm),line(d+1.05,.08,fm)));
  float x=nearestExit(p.x), h=0.; if(abs(x)<uTaxi.y+3.&&p.y<uTaxi.x-uTaxi.y){ h=holding(p.y-uTaxi.z,x,f); if(uTaxi.w>1.5) h=max(h,holding(uTaxi.x-p.y-uTaxi.z,x,f)); }
  if(uTaxi.w<.5&&abs(p.y-uTaxi.x)<uTaxi.y+1.) for(int i=0;i<2;i++){ if(i>=uCrosses) break; vec4 c=uCross[i]; float q=abs((p.x-c.x)*c.z-(p.y-uTaxi.x)*uStrip.z*c.y)-c.w; h=max(h,holding(q,p.y,f.yx)); }
  yel=max(yel*step(h,.5),h); alb=mix(alb,vec3(.012),smoothstep(.3,.0,g-.12)*(ramp?.55:.0)*(1.-yel)*close); alb=mix(alb,vec3(.63,.41,.045)*(.88+.12*n4),yel*(.95-w*.5*smoothstep(.35,.8,n2)));
  float pool=uPool*smoothstep(.8-uPool*.42,.88-uPool*.3,n3*.6+n1*.4); vec3 c=groundLight(vRel,alb,uWet*(.8+.2*n1),pool,shade(p),vM)+alb*flood(p);
  if(uLit>0.&&uDark>0.&&!ramp){ float k=mod(p.x+22.5,45.)-22.5; c+=alb*vec3(.08,.2,1.)*uDark*uPower*.8/(1.+.5*(d+1.5)*(d+1.5)+.02*k*k); }
  o=vec4(c,a);
}`;

export const GRASS_FS = GROUND_HEAD + LAYOUT + SHADE + /* glsl */ `
in vec3 vRel; in vec2 vM; out vec4 o; uniform vec3 uGrass; uniform float uMargin;
void main(){
  vec2 p=vec2(vM.x,uStrip.z==0.?vM.y:vM.y*uStrip.z); float d=pave(p); if(d<-1.2) discard; vec2 f=max(fwidth(vM),vec2(1e-3)); float fm=max(f.x,f.y);
  patches(vM/29.,vM/131.); float n4=grain(vM), near=1.-smoothstep(.04,.22,fm);
#ifdef LITE
  float n2=n4, tuft=.5;
#else
  float n2=texture(uDetail,vM/4.3).g, tuft=near>0.?texture(uGround,mat2(.8,.6,-.6,.8)*vM/13.7).r*.6+texture(uGround,mat2(.33,-.944,.944,.33)*vM/5.1).r*.4:.5;
#endif
  float a=1.-smoothstep(uMargin*.42,uMargin*.97,d+(n1-.5)*uMargin*.5); if(a<=0.) discard;
  vec3 dry=vec3(.2,.17,.095), alb=mix(uGrass,mix(uGrass,dry,.55),smoothstep(.35,.75,n3*.6+n1*.4)); alb*=.72+.32*n1+.3*(n2-.2); alb*=1.+(n4-.5)*.6*(1.-smoothstep(.02,.2,fm)); alb*=mix(vec3(1.),mix(vec3(.5,.56,.44),vec3(1.5,1.42,1.12),tuft),near); alb*=1.+.05*sign(sin(p.y*.42))*(1.-smoothstep(1.,4.,f.y));
  alb=mix(alb,vec3(.15,.128,.088)*(.8+.4*n2),smoothstep(2.6,.2,d+(n2-.5)*2.2)*(.35+.5*uWear));
  float pool=uPool*smoothstep(.9-uPool*.35,.96-uPool*.3,n3*.6+n1*.4)*.8; vec3 c=groundLight(vRel,alb,max(uWet*.35,pool),pool,shade(p),vM)+alb*(flood(p)+edgeGlow(p.x,abs(vM.y)-uStrip.y-1.8));
  o=vec4(c,a);
}`;

/** Lamps shine in two directions with their own colours, so the far end is red to you and green to somebody coming the other way. */
export const LIGHT_VS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 position; in vec3 ahead; in vec3 back; in vec4 how; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform float uPx,uPower,uDark,uTime; uniform vec3 uDir,uTop; out vec3 vC; flat out float vCore;
void main(){ vec4 w=modelMatrix*vec4(position,1.), v=viewMatrix*w; float d=length(v.xyz); vec3 to=-w.xyz/max(d,.1); float along=dot(to,uDir), k=how.x, size=how.z, gain=1.; vC=along<0.?ahead:back;
  if(k>.5&&k<1.5) gain=.12+.88*smoothstep(.55,.92,abs(along));                                   /* aimed along the runway */
  else if(k>1.5&&k<2.5){ float el=asin(clamp(dot(to,uTop),-1.,1.)); vC=mix(vec3(1.,.03,.015),vec3(1.,.95,.86),smoothstep(how.y-.0005,how.y+.0005,el)); gain=smoothstep(.2,.7,along*how.w); }
  else if(k>2.5&&k<3.5) gain=step(.5,fract(uTime*.8+how.y));                                      /* wig-wag */
  else if(k>3.5&&k<4.5) gain=step(fract(uTime*2.-how.y),.09)*smoothstep(.3,.9,along*how.w)*step(.02,uPower)*2.4;
  else if(k>4.5) gain=.55+.45*step(.4,fract(uTime*.7));
  bool slope=k>1.5&&k<2.5; float px=uPx*size/d, show=clamp(px,slope?3.4:2.4,slope?15.:9.), halo=1.5+2.7*uDark; gain*=uPower*min(1.,pow(px/show,.5)); vC*=gain*(slope?7.:5.)*(1.+.9*uDark); vCore=1./halo; v.xyz*=.9955; gl_Position=projectionMatrix*v;
  gl_PointSize=show*halo; /* The lamp itself, with room for its glare. */ if(gain<.004||d>26000.){ gl_Position=vec4(2.,2.,2.,1.); } }`;
export const LIGHT_FS = `precision highp float; precision highp sampler2D; in vec3 vC; flat in float vCore; out vec4 o; void main(){ float r=length(gl_PointCoord-.5)*2.; if(r>1.) discard; float a=exp(-r*r/(vCore*vCore)*1.9), g=1.-r; o=vec4(vC*(a+.035*g*g*g),1.); }`;

/** On a wet runway each lamp draws a streak towards you. The streak lies on the ground in front of the lamp, so it is pulled closer than the lamp itself. */
export const STREAK_VS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 position; in vec3 ahead; in vec3 back; in vec4 how; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform float uPx,uPower,uDark,uWet,uPool; uniform vec3 uDir,uTop; out vec3 vC; flat out float vSize;
void main(){ vec4 w=modelMatrix*vec4(position,1.), v=viewMatrix*w; float d=length(v.xyz), high=max(.6,-dot(w.xyz,uTop)); vec3 to=-w.xyz/max(d,.1); vC=(dot(to,uDir)<0.?ahead:back)*uPower*(.25+.75*uDark)*uWet*(.5+.6*uPool);
  float run=uPx*2.1*high/d; vSize=2.*clamp(run,2.,70.); vC*=clamp(run/3.,0.,1.)*(1.-smoothstep(1200.,2600.,d))*(1.-smoothstep(10.,38.,high)); v.xyz*=.45; gl_Position=projectionMatrix*v; gl_PointSize=vSize; if(dot(vC,vec3(1.))<.004) gl_Position=vec4(2.,2.,2.,1.); }`;
export const STREAK_FS = `precision highp float; precision highp sampler2D; in vec3 vC; flat in float vSize; out vec4 o; void main(){ vec2 p=(gl_PointCoord-.5)*2.; if(p.y<0.) discard; float x=p.x*vSize*.5, w=1.1+p.y*1.6; o=vec4(vC*.55*exp(-x*x/(w*w))*(1.-p.y)*(1.-p.y),1.); }`;

/** Thin poles under the lights beyond the runway. Each is a hand wide, so with distance it fades instead of staying a full pixel. */
export const POST_VS = `precision highp float; precision highp sampler2D; in vec3 position; uniform mat4 modelViewMatrix,projectionMatrix; uniform float uPx; out float vA; void main(){ vec4 v=modelViewMatrix*vec4(position,1.); float d=length(v.xyz); vA=min(1.,.09*uPx/max(d,1.))*(1.-smoothstep(600.,900.,d)); gl_Position=projectionMatrix*v; }`;
export const POST_FS = `precision highp float; precision highp sampler2D; in float vA; out vec4 o; uniform vec3 uSun,uUp,uSkyIrr; uniform float uSunE; void main(){ if(vA<.02) discard; o=vec4(vec3(.34,.33,.31)/3.14159*(uSunE*(.25+.35*max(0.,dot(uSun,uUp)))+uSkyIrr),vA); }`;

/** Buildings, signs, fences and masts of one airfield. */
export const HOUSE_VS = LIT_VS + /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 position,normal,tint; in vec2 uv; in float kind; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; out vec3 vRel,vN,vC; out vec2 vM; flat out float vK;
void main(){ vM=uv; vN=normal; vC=tint; vK=kind; vec4 w=modelMatrix*vec4(position,1.); vRel=w.xyz; bring(vRel); vec4 v=viewMatrix*w; float d=length(v.xyz); v.xyz*=1.-min(.01,d*1.5e-6); gl_Position=projectionMatrix*v; }`;
export const HOUSE_FS = GROUND_HEAD + /* glsl */ `
in vec3 vRel,vN,vC; in vec2 vM; flat in float vK; out vec4 o; uniform sampler2D uSigns;
void main(){
  vec3 n=normalize(vN), alb=vC, glow=vec3(0.); vec2 f=max(fwidth(vM),vec2(1e-3)); float n1=texture(uDetail,vM/7.).r, n2=texture(uDetail,vM/1.3).g, a=1.; float cs; vec3 L=sunOn(vRel,cs); vec3 V=normalize(-vRel);
  if(vK>7.5){ vec2 q=abs(fract(vM*vec2(1.,1.)/.12)-.5)*.12; a=max(max(line(q.x-.06,.004,f.x),line(q.y-.06,.004,f.y)),max(line(mod(vM.x,3.)-1.5,.04,f.x),line(vM.y-2.35,.03,f.y))); a=max(a,.13); alb=vec3(.3,.31,.31); }
  else if(vK>6.5){ vec4 t=texture(uSigns,vM); alb=t.rgb; glow=t.rgb*mix(1.5,.95*uPower,uDark); }
  else if(vK>5.5) glow=vC*uDark*6.;
  else if(vK>4.5){ float r=abs(fract(vM.x/.32)-.5)*2.; alb=mix(alb,vec3(dot(alb,vec3(.33))+.03),.45); alb*=mix(.94,.8+.3*r,1.-smoothstep(.06,.3,f.x))*(.9+.2*n1); }
  else if(vK>3.5){ float r=abs(fract(vM.x/1.4)-.5)*2.; alb*=(.86+.2*smoothstep(.85,.95,r)*min(1.,.2/f.x))*(.92+.16*n1); float j=line(mod(vM.y,1.2)-.6,.03,f.y); alb*=1.-.25*j; }
  else if(vK>2.5) alb*=.84+.24*n1+.1*n2;
  else if(vK>.5){
    /* Rows of windows, or a glass front. Some rooms have the light on at night. */
    bool front=vK>1.5; vec2 g=front?vec2(2.6,3.9):vec2(3.4,3.6), c=floor(vM/g), q=fract(vM/g)*g; float w=front?box(q,g*.5,g*.5-.07,f):box(q,vec2(1.7,1.75),vec2(1.05,.72),f); float r1=hash(c+floor(vC.xy*91.)), lit=front?.4+.6*r1:step(.62,r1);
    vec3 R=reflect(-V,n); R=normalize(R+uUp*max(0.,.03-dot(R,uUp))); vec3 S=skyLookup(R)*uSunE; float F=.06+.94*pow(1.-max(0.,dot(n,V)),5.); vec3 room=mix(vec3(1.,.7,.36),vec3(.9,.86,.76),hash(c+7.)*.7)*lit*uDark*(front?.3*(.55+.75*q.y/g.y):.42)*(.6+.4*hash(c+3.)); alb*=.9+.14*n1;
    vec3 wall=alb/PI*(L*max(0.,dot(n,uSun))+uSkyIrr*(.42+.3*dot(n,uUp)+.2*cs))+alb*lampOn(vRel,n), pane=vec3(.018,.026,.03)/PI*(uSkyIrr+L*.4)+mix(S,vec3(dot(S,vec3(.33))),.3)*clamp(F+.08,0.,1.)+room; o=vec4(mix(wall,pane,w),1.); return;
  } else alb*=.9+.16*n1;
  alb*=1.-.25*uWet*max(0.,dot(n,uUp)); o=vec4(alb/PI*(L*max(0.,dot(n,uSun))+uSkyIrr*(.42+.3*dot(n,uUp)+.2*cs))+alb*lampOn(vRel,n)+alb*vec3(1.,.84,.6)*uDark*.16+glow,a);
}`;

/** The sock hangs when it is calm and stands out straight in a strong wind. */
export const SOCK_VS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 position; in vec3 ring; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform vec3 uTop,uWindTo; uniform float uWindLift,uTime; out vec3 vRel,vN; out float vT;
void main(){ float t=ring.y, sway=sin(uTime*3.1+t*3.)*.1*t*(.3+uWindLift), drop=(1.-uWindLift)*1.45*(.35+.65*t); vec3 side=normalize(cross(uTop,uWindTo)), to=normalize(uWindTo+side*sway), run=normalize(to*cos(drop)-uTop*sin(drop)), lift=normalize(cross(run,side)); vec3 n=side*cos(ring.x)+lift*sin(ring.x);
  vT=t; vN=n; vec4 w=modelMatrix*vec4(position,1.); w.xyz+=run*t*3.6+n*ring.z*(1.+.06*sin(uTime*9.+t*8.)); vRel=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;
export const SOCK_FS = GROUND_VS + /* glsl */ `
in vec3 vRel,vN; in float vT; out vec4 o; void main(){ vec3 alb=mod(floor(vT*5.),2.)<.5?vec3(.85,.19,.02):vec3(.75); float cs; vec3 L=sunOn(vRel,cs); vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n; o=vec4(alb/PI*(L*(.35+.65*max(0.,dot(n,uSun)))+uSkyIrr*.7)+alb*uDark*.5,1.); }`;
