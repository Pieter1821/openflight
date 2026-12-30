import { ATMO_GLSL, ATMO_SAMPLE_GLSL, SKY_LOOKUP_GLSL } from './atmosphere.ts';
import { CLOUD_SHADOW_GLSL } from './noise.ts';
import { pick } from './shared.ts';
import { RIDGE_GLSL } from '../world/ridge.ts';

const BASE = /* glsl */ `
precision highp float; precision highp sampler2D; precision highp int; precision highp sampler3D;
uniform sampler2D uTransmittance,uMulti,uDetail,uGround,uShadowTex,uSkyView; uniform sampler3D uNoise3; uniform mat4 uShadowMat;
uniform vec3 uUp,uEast,uNorth,uSun,uSkyIrr,uLampDir; uniform vec4 uLamp,uOver; uniform vec2 uLampCone; uniform float uCamAlt,uSunE,uHaze,uShadowFade,uCloudBase,uCloudTop,uCoverage,uTime,uWet,uPool,uRain,uPower,uDark; uniform vec2 uCloudPos;
${ATMO_GLSL}${ATMO_SAMPLE_GLSL}${SKY_LOOKUP_GLSL}${CLOUD_SHADOW_GLSL}${RIDGE_GLSL}
/* How much of a pixel, f metres wide, a line of half width h covers. Stays right when the line is thinner than the pixel. */
float line(float x,float h,float f){ return clamp((min(x+.5*f,h)-max(x-.5*f,-h))/f,0.,1.); }
float box(vec2 p,vec2 c,vec2 h,vec2 f){ return line(p.x-c.x,h.x,f.x)*line(p.y-c.y,h.y,f.y); }
float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
vec3 lampOn(vec3 p,vec3 n){ if(uLamp.w<=0.) return vec3(0.); vec3 d=p-uLamp.xyz; float l=length(d); d/=max(l,.01); return (uLampCone.x<-1.?vec3(1.,.4,.1):vec3(1.,.93,.82))*uLamp.w*smoothstep(uLampCone.x,uLampCone.y,dot(d,uLampDir))*(.25+.75*max(0.,-dot(n,d)))/(1.+l*l*.0007); }
/* The sun as it reaches this place through air, clouds and hills. And the shadow of your own aircraft. */
vec3 sunFar(vec3 rel,out float cs){ float r=Rg+max(.001,uCamAlt+dot(rel,uUp)*1e-3); cs=cloudShadow(rel)*ridge(rel); return uSunE*sunTrans(r,dot(uSun,uUp))*cs; }
float own(vec3 rel){ vec4 sp=uShadowMat*vec4(rel,1.); float ac=1.; if(uShadowFade>0.&&all(greaterThan(sp.xy,vec2(0.)))&&all(lessThan(sp.xy,vec2(1.)))) ac=1.-planeShadow(sp.xy)*uShadowFade; return ac; }
`;
/** For vertex shaders, and for anything that works out its own sunlight. */
export const GROUND_VS = BASE + 'vec3 sunOn(vec3 rel,out float cs){ return sunFar(rel,cs)*own(rel); }\n';
/** Lets every material on an airfield share the same sun, sky, wet shine and landing light. On a phone the corners bring the sunlight along in `vLight`: clouds and hills are far larger than what lies between two corners. */
export const GROUND_HEAD = BASE + /* glsl */ `
#ifdef LITE
in vec4 vLight; vec3 sunOn(vec3 rel,out float cs){ cs=vLight.a; return vLight.rgb*own(rel); }
#else
vec3 sunOn(vec3 rel,out float cs){ return sunFar(rel,cs)*own(rel); }
#endif
/* wet: darker and shinier. pool: standing water, close to a mirror. */
vec3 groundLight(vec3 rel,vec3 alb,float wet,float pool,float shade,vec2 at){
  float cs; vec3 L=sunOn(rel,cs)*shade, sky=uSkyIrr*(.84+.16*cs)*(.7+.3*shade); alb*=1.-.45*wet;
  vec3 c=alb/PI*(L*max(0.,dot(uSun,uUp))+sky)+alb*lampOn(rel,uUp);
  if(wet>.01){
    float d=length(rel); vec3 V=-rel/d; float near=1./(1.+d*.02); 
#ifdef LITE
    vec2 w=(texture(uDetail,at/2.3+uTime*.11).rg-.5)*(.012+uRain*.2+.08*(1.-pool))*near;
#else
    vec2 w=(vec2(texture(uDetail,at/2.3+uTime*.11).r,texture(uDetail,at/2.3-uTime*.13+.4).g)-.5)*(.012+uRain*.2*near)+(vec2(texture(uDetail,at/5.).g,texture(uDetail,at/5.+.31).r)-.5)*.1*(1.-pool)*near;
#endif
    vec3 n=normalize(uUp+uEast*w.x+uNorth*w.y); float F=.02+.98*pow(1.-max(.02,dot(n,V)),5.); F=min(F,mix(.42,.85,pool))*wet;
    vec3 R=reflect(-V,n); R=normalize(R+uUp*max(0.,.02-dot(R,uUp))); vec3 S=skyLookup(R)*uSunE; S=mix(mix(S,vec3(dot(S,vec3(.3333)))*.85,uCoverage),uOver.rgb,uOver.w);
    vec3 H=normalize(V+uSun); float a=mix(.22,.07,pool), nh=max(0.,dot(n,H)), D=a*a/(PI*pow(nh*nh*(a*a-1.)+1.,2.)); c=mix(c,S,F)+L*min(D,40.)*F*.2*step(0.,dot(uSun,uUp));
  }
  return c;
}`;
/** What a vertex shader needs to bring the sunlight along. `LIT_VS` goes before its main and the call in it, with the place seen from the camera. */
export const LIT_VS = `
#ifdef LITE
${GROUND_VS}
out vec4 vLight; void bring(vec3 rel){ float cs; vec3 l=sunFar(rel,cs); vLight=vec4(l,cs); }
#else
#define bring(rel)
#endif
`;
export const groundUniforms = () => pick('uTransmittance', 'uMulti', 'uDetail', 'uGround', 'uNoise3', 'uSkyView', 'uShadowMat', 'uShadowTex', 'uShadowFade', 'uRidge', 'uRidgeAt', 'uRidgeOn', 'uUp', 'uEast', 'uNorth', 'uSun', 'uSkyIrr', 'uCamAlt', 'uSunE', 'uHaze', 'uCloudBase', 'uCloudTop', 'uCoverage', 'uCells', 'uStorm', 'uCloudPos', 'uTime', 'uWet', 'uPool', 'uRain', 'uPower', 'uDark', 'uLamp', 'uLampDir', 'uLampCone', 'uOver');
