/** Water in the ground shader. `bank` is how shallow the photo looks from 0 to 1, `shore` is metres to the land, `sea` 1 for the ocean and 0 for a lake, `p` runs over the ground in pieces of about 250 m. */
export const WATER_GLSL = /* glsl */ `
uniform sampler2D uWaves; uniform vec4 uWake[10]; uniform vec2 uWakeSize; uniform float uClose;
/* One layer of waves, turned and shrunk by m. Whole numbers only, so the pattern fits from one piece of ground to the next. Gives the slopes to the east and to the north. */
vec2 waves(vec2 p,vec2 m,float run){ vec2 s=texture(uWaves,vec2(m.x*p.x+m.y*p.y-run,m.x*p.y-m.y*p.x)).rg*2.-1.; return vec2(-(m.x*s.x-m.y*s.y),m.y*s.x+m.x*s.y)/length(m); }
/* Lights on the shore stand in the water as long streaks towards you: waves that lean a little further or less throw the same lamp at you from many places. So from here it is looked up what shines further along the way you look, near and far. */
vec3 townInWater(vec3 rel,vec3 V,vec3 up,vec3 slope,float F){
  float el=dot(V,up); if(el>.6) return vec3(0.); vec3 to=normalize(up*el-V+slope*.3), c=vec3(0.), k; float s=40.; el+=dot(slope,to)*.35;
#ifdef LITE
  for(int i=0;i<3;i++){ k=townNear(rel+to*s,log2(1.+s*.001)); c+=k*(.25+k.r*2.2)*exp(-pow((el-14./s)*6.5,2.))/(1.+s*.0004)*1.6; s*=5.; }
#else
  for(int i=0;i<6;i++){ k=townNear(rel+to*s,log2(1.+s*.001)); c+=k*(.25+k.r*2.2)*exp(-pow((el-14./s)*6.5,2.))/(1.+s*.0004)*.9; s*=2.3; }
#endif
  return c*F*uTownK.z;
}
#ifdef LITE
/* The small waves a little softer. Low over the sea they fly past so fast that, with fewer pixels, crisp ones only flicker. */
vec2 ripples(vec2 p,vec2 m,float run){ vec2 s=texture(uWaves,vec2(m.x*p.x+m.y*p.y-run,m.x*p.y-m.y*p.x),1.2).rg*2.-1.; return vec2(-(m.x*s.x-m.y*s.y),m.y*s.x+m.x*s.y)/length(m); }
in vec3 vMirror;
/* The same sea with two looks at the waves. The corners already know what still water mirrors, and a wave that leans back shows a higher, bluer part of the sky. */
vec3 waterLight(vec3 rel,float dist,vec3 V,vec3 up,vec3 E,vec3 N,float bank,vec3 sunL,vec3 sky,float muS,float shore,float sea,vec2 p){
  float f=1./(1.+dist*.0012); vec2 q=vec2(0.); if(dist<24000.){ q=waves(p,vec2(3.,1.),uTime*.055)*.26; q+=(dist<4000.?ripples(p,vec2(16.,7.),uTime*.14)*.24*(1.-smoothstep(1500.,4000.,dist)):vec2(0.)); q*=1.-smoothstep(16000.,24000.,dist); }
  vec3 wn=normalize(up+(E*q.x+N*q.y)*1.1*f*mix(.5,1.,sea)), H=normalize(V+uSun); float vu=max(.02,dot(up,V)), c=max(.02,dot(wn,V)), F=.02+.98*pow(1.-c,5.); F=mix(F,min(F,.55),1.-f);
  float lift=max(0.,2.*c*dot(wn,up)-dot(V,up)-vu), a=mix(.16,.045,f), nh=max(0.,dot(wn,H)), k=pow(nh*nh*(a*a-1.)+1.,2.), D=a*a/(PI*k), up1=step(0.,muS), wide=pow(max(0.,dot(normalize(up+(E*q.x+N*q.y)*.35*f),H)),90.);
  float near=exp(-shore/mix(26.,75.,sea)), shallow=clamp(max(near,bank),0.,1.);
  vec3 deep=vec3(.003,.018,.030)*mix(vec3(.9,1.15,1.),vec3(1.),sea), body=mix(deep,mix(vec3(.012,.075,.065),vec3(.018,.165,.17),sea),shallow*.8); body=mix(body,mix(vec3(.07,.10,.075),vec3(.17,.30,.25),sea),exp(-shore/mix(5.,14.,sea))*.75);
  return body/PI*(sunL*max(0.,muS)+sky)+F*mix(vMirror,uSkyIrr*.32,1.-exp(-lift*4.))*.9+sunL*min(D,60.)*F*.22*up1+sunL*wide*.035*up1+(uTownK.x*uTownK.z>0.?townInWater(rel,V,up,E*q.x+N*q.y,F):vec3(0.));
}
#else
/* Churned water behind a low aircraft: a bright middle that calms down, and two lines that run outwards. */
float wake(vec3 rel,float grain){
  float f=0.; for(int i=0;i<9;i++){ vec4 a=uWake[i], b=uWake[i+1]; if(b.w<0.) break; vec3 ab=b.xyz-a.xyz, ap=rel-a.xyz; float t=dot(ap,ab)/max(dot(ab,ab),1.), age; if(t<-.01||t>1.01) continue; age=mix(a.w,b.w,t); float d=length(ap-ab*t), W=uWakeSize.x*(.35+age*.42);
    f=max(f,(exp(-pow((d-W)/(.35+W*.1),2.))*.75+exp(-d*d/(W*W*.25))*exp(-age*.8)*.6)*smoothstep(7.,1.,age)*smoothstep(0.,.5,age)); }
  return f*uWakeSize.y*smoothstep(.35,.95,grain+f*.35);
}
vec3 waterLight(vec3 rel,float dist,vec3 V,vec3 up,vec3 E,vec3 N,float bank,vec3 sunL,vec3 sky,float muS,float shore,float sea,vec2 p){
  float f=1./(1.+dist*.0012), t=uTime*.012, calm=mix(.5,1.,sea);
  /* Ripples too small to see from far away are not worked out there. */
  vec2 q=vec2(0.); if(dist<24000.){
    /* Long waves in two sizes that never line up, and ripples on top where you are close enough to see them. */
    q=waves(p,vec2(3.,1.),uTime*.055)*.2+waves(p,vec2(5.,3.),uTime*.075)*.15; if(dist<4000.) q+=waves(p,vec2(16.,7.),uTime*.14)*.2*(1.-smoothstep(1500.,4000.,dist)); q*=1.-smoothstep(16000.,24000.,dist);
    /* Long swell from another side, and patches of wind that ruffle the water more in one place than in the next. Without them you see the same square of water over and over from the air. */
    q*=mix(1.,.3+1.4*smoothstep(.15,.85,texture(uDetail,p*.25+vec2(t*.05,0.)).r),smoothstep(150.,900.,dist)); }
  float grain=.5; if(dist<2500.) grain=mix(.5,texture(uDetail,p*47.+vec2(-t,t*1.6)).b,1.-smoothstep(900.,2500.,dist));
  float churn=uWake[1].w>=0.&&dist<2500.?wake(rel,grain):0.;
  vec3 wn=normalize(up+(E*q.x+N*q.y)*1.1*f*calm*(1.+churn*2.));
  float c=max(.02,dot(wn,V)), F=.02+.98*pow(1.-c,5.); F=mix(F,min(F,.55),1.-f);
  vec3 R=reflect(-V,wn); R=normalize(R+up*max(0.,.02-dot(R,up)));
  vec3 H=normalize(V+uSun); float a=mix(.16,.045,f), nh=max(0.,dot(wn,H)), k=pow(nh*nh*(a*a-1.)+1.,2.), D=a*a/(PI*k), up1=step(0.,muS);
  /* A second, wider light makes the path towards the sun, and the tops of small waves flash in it. */
  float wide=pow(max(0.,dot(normalize(up+(E*q.x+N*q.y)*.35*f),H)),90.), spark=dist<2500.?smoothstep(.80,.97,grain)*(1.-smoothstep(700.,2500.,dist)):0.;
  /* What you see below the surface: dark where it is deep, turquoise over sand, and where the photo shows banks. */
  float near=exp(-shore/mix(26.,75.,sea)), shallow=clamp(max(near,bank),0.,1.);
  vec3 deep=vec3(.003,.018,.030)*mix(vec3(.9,1.15,1.),vec3(1.),sea), body=mix(deep,mix(vec3(.012,.075,.065),vec3(.018,.165,.17),sea),shallow*.8); body=mix(body,mix(vec3(.07,.10,.075),vec3(.17,.30,.25),sea),exp(-shore/mix(5.,14.,sea))*.75);
  vec3 col=body/PI*(sunL*max(0.,muS)+sky)+F*(skyLookup(R)*uSunE*.9)+sunL*min(D,60.)*F*.22*up1+sunL*wide*(.035+spark*.5)*up1; if(uTownK.x*uTownK.z>0.) col+=townInWater(rel,V,up,E*q.x+N*q.y,F);
  /* Foam: waves roll in and break near the beach, and a ragged edge stays where the water ends. A lake only laps. */
  float foam=churn; if(dist<9000.&&shore<95.){ float wander=(texture(uDetail,p*5.).r-.5)*20., run=shore+wander, w1=fract(run/27.+uTime*.075), roll=smoothstep(0.,.1,w1)*(1.-smoothstep(.1,.6,w1))*smoothstep(78.,16.,run)*sea, edge=smoothstep(mix(5.,15.,sea),1.,shore+wander*.4)*mix(.45,.95,sea);
    foam=max(foam,max(roll*.85,edge)*smoothstep(.22,.7,grain+max(roll,edge)*.42)*(1.-smoothstep(5000.,9000.,dist))); }
  return mix(col,vec3(.72,.76,.78)/PI*(sunL*max(0.,muS)+sky),min(foam,.95)*uClose);
}
#endif
`;
