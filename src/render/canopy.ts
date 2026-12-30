/** What sits on the glass in front of you: a faint sky, rain and ice. Drawn in the last pass, only in cockpit view. `uGlass` holds on or off, rain, ice and how fast the air runs over it, all 0 to 1. */
export const CANOPY_GLSL = /* glsl */ `
uniform vec4 uGlass; uniform vec3 uGlassF,uGlassR,uGlassU,uSkyIrr; uniform sampler2D uGround;
float ghash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
/* Drops that sit on the glass for a while. Gives how the picture bends inside them, and in z how light or dark the drop is: a drop shows the world upside down, so it is dark at the top and light at the bottom. */
vec3 beads(vec2 p,float size,float full){
  vec2 q=p/size, id=floor(q), f=fract(q)-.5; float life=uTime*.11*(1.+uGlass.w)+ghash(id+3.1)*7., n=floor(life), age=fract(life), r=(.1+.24*ghash(id+n*1.7))*smoothstep(0.,.08,age)*smoothstep(1.,.75,age)*step(ghash(id+n*2.3+9.),full);
  vec2 c=(vec2(ghash(id+n*.7),ghash(id+n*1.3+5.))-.5)*.46, d=f-c; float l=length(d), k=smoothstep(r,r*.55,l); return r<.02?vec3(0.):vec3(-d/max(r,.01)*k,k*clamp(-d.y/r,-1.,1.)*.9);
}
/* Water that runs: back over the canopy when you fly fast, down when you are slow. x goes across the lanes and y along them. */
vec3 runs(vec2 p,float full,float pace){
  float lane=floor(p.x), x=fract(p.x)-.5, h=ghash(vec2(lane,1.)), s=p.y*(1.2+h)-uTime*pace*(.6+h)+h*17., n=floor(s), y=fract(s), on=step(ghash(vec2(lane,n)),full*.7), wob=(ghash(vec2(lane,floor(p.y*5.)))-.5)*.16, w=.05+.09*y*y, d=(x-(h-.5)*.4-wob)/w, k=exp(-d*d)*on*smoothstep(.05,.8,y)*smoothstep(1.,.96,y); return vec3(-d*k,0.,k*(.25-.8*d));
}
vec3 wetGlass(vec3 d){
  vec3 b=vec3(dot(d,uGlassF),dot(d,uGlassR),dot(d,uGlassU)); vec2 a=vec2(atan(b.y,b.x),asin(clamp(b.z,-1.,1.))); float full=uGlass.y, off=acos(clamp(b.x,-1.,1.)), ph=atan(b.y,b.z+.35);
  vec3 s=beads(a,.034,full*.75)+beads(a+7.3,.017,full*.6)*.7, r=mix(runs(vec2(a.x*26.,-a.y*3.),full,.5),runs(vec2(ph*21.,off*2.6),full,2.6),smoothstep(.12,.35,uGlass.w)); return vec3(s.xy*.03+r.xy*.014,clamp(s.z+r.z*.7,-1.,1.));
}
/* Frost creeps in from the frames. What lies straight ahead stays readable, so ice is a problem and not the end of the flight. */
float frost(vec3 d){
  vec3 b=vec3(dot(d,uGlassF),dot(d,uGlassR),dot(d,uGlassU)); vec2 a=vec2(atan(b.y,b.x),asin(clamp(b.z,-1.,1.))), e=vec2(a.x/.95,(a.y-.06)/.62); float edge=smoothstep(.2,1.15,length(e));
  /* Veins of crystal, finer and finer. */ float n1=texture(uGround,a*.8).a, n2=1.-abs(texture(uGround,a*1.9+.3).a-.5)*2., n3=1.-abs(texture(uGround,a*mat2(.8,.6,-.6,.8)*5.3).a-.5)*2., n=n1*.4+n2*n2*.35+n3*n3*.25, k=uGlass.z; return clamp(smoothstep(1.3-k*.72,1.72-k*.72,n*.7+edge)*(.4+.6*edge)+.14*k*n3*n3*edge,0.,.9);
}
vec3 onGlass(vec3 c,vec3 d,float wet,float nu){
  vec3 b=vec3(dot(d,uGlassF),dot(d,uGlassR),dot(d,uGlassU)), light=uSkyIrr*.4+uSunE*.07*max(0.,dot(uSun,uUp)); if(uOver.w>0.) light=mix(light,uOver.rgb*2.,uOver.w);
  /* The canopy bows around you, so it mirrors the sky above and behind, strongest where you look along the glass. */
  vec3 n=normalize(vec3(.42,b.y*1.15,.62+b.z*.5)), r=reflect(b,n), R=normalize(uGlassF*r.x+uGlassR*r.y+uGlassU*abs(r.z)); R=normalize(R+uUp*max(0.,.04-dot(R,uUp))); float side=1.-abs(dot(b,n)), F=.035+.24*pow(side,3.); /* Two soft glints where the glass bends most. */ float arc=abs(b.y)*.92+b.z*.55; F+=.13*exp(-pow((arc-.6)/.035,2.))*smoothstep(-.1,.25,b.z)+.07*exp(-pow((arc-.72)/.018,2.))*smoothstep(-.1,.25,b.z);
  vec3 S=mix(skyLookup(R)*uSunE,uOver.rgb*1.4,uOver.w); float band=.75+.5*texture(uGround,vec2(b.y*.6,b.z*.35)).a; c=c*(1.-F*.6)+S*F*band; c+=uSunE*vec3(1.,.95,.86)*.006*exp(-acos(clamp(nu,-1.,1.))*3.2)*(1.-uOver.w);
  c*=1.+wet*.3; c+=light*max(wet,0.)*.1; if(uGlass.z>.01) c=mix(c,light*vec3(.86,.94,1.)*(.8+.45*texture(uGround,vec2(b.y,b.z)*5.).r),frost(d)); return c;
}`;
