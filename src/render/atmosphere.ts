import * as THREE from 'three';
import { passMaterial, pick, runPass, shared } from './shared.ts';

/** Physically based sky: light tables for air clarity, bounced light and the sky dome. Distances in km. */
export const ATMO_GLSL = /* glsl */ `
#define PI 3.14159265
const float Rg=6360., Rt=6460.;
const vec3 BR=vec3(5.802e-3,13.558e-3,33.1e-3);
const vec3 BO=vec3(.650e-3,1.881e-3,.085e-3);
void medium(float h, float haze, out vec3 sR, out float sM, out vec3 ext){
  float dR=exp(-h/8.), dM=exp(-h/1.2)*haze, dO=max(0.,1.-abs(h-25.)/15.);
  sR=BR*dR; sM=3.996e-3*dM; ext=sR+4.44e-3*dM+BO*dO;
}
float topDist(float r,float mu){ return max(0.,-r*mu+sqrt(max(0.,r*r*(mu*mu-1.)+Rt*Rt))); }
bool hitsGround(float r,float mu){ return mu<0. && r*r*(mu*mu-1.)+Rg*Rg>=0.; }
float groundDist(float r,float mu){ return max(0.,-r*mu-sqrt(max(0.,r*r*(mu*mu-1.)+Rg*Rg))); }
vec2 transUv(float r,float mu){
  float H=sqrt(Rt*Rt-Rg*Rg), rho=sqrt(max(0.,r*r-Rg*Rg)), d=topDist(r,mu), a=Rt-r, b=rho+H;
  return vec2((d-a)/(b-a), rho/H);
}
float phaseR(float c){ return .0596831*(1.+c*c); }
float phaseM(float c){ const float g=.8; return .1193662*(1.-g*g)*(1.+c*c)/((2.+g*g)*pow(max(1e-4,1.+g*g-2.*g*c),1.5)); }
`;
export const ATMO_SAMPLE_GLSL = /* glsl */ `
vec3 sunTrans(float r,float mu){
  float hz=-sqrt(max(0.,1.-(Rg/r)*(Rg/r)));
  return texture(uTransmittance,transUv(r,mu)).rgb*smoothstep(hz-.006,hz+.006,mu);
}
vec3 multiScat(float r,float mu){ return texture(uMulti,vec2(mu*.5+.5,(r-Rg)/(Rt-Rg))).rgb; }
/* In-scattered light and transmittance along a ray of length t. */
void scatter(float r0,float mu,float muS,float nu,float t,int n,float haze,out vec3 L,out vec3 T){
  L=vec3(0.);T=vec3(1.); float pR=phaseR(nu),pM=phaseM(nu),prev=0.;
  for(int i=0;i<n;i++){
    float f=(float(i)+1.)/float(n), e=t*f*f, dt=e-prev, s=prev+dt*.5; prev=e;
    float r=sqrt(r0*r0+s*s+2.*r0*s*mu), ms=(r0*muS+s*nu)/r;
    vec3 sR,ext; float sM; medium(max(0.,r-Rg),haze,sR,sM,ext);
    vec3 S=sunTrans(r,ms)*(sR*pR+sM*pM)+multiScat(r,ms)*(sR+sM);
    vec3 st=exp(-ext*dt); L+=T*(S-S*st)/max(ext,1e-7); T*=st;
  }
}
`;
const HEAD = `precision highp float; precision highp sampler2D; precision highp int; in vec2 vUv; out vec4 o;\n`;

const TRANS_FS = HEAD + ATMO_GLSL + /* glsl */ `
uniform float uHaze;
void main(){
  float H=sqrt(Rt*Rt-Rg*Rg), rho=H*vUv.y, r=sqrt(rho*rho+Rg*Rg), a=Rt-r, b=rho+H, d=a+vUv.x*(b-a);
  float mu=d==0.?1.:clamp((H*H-rho*rho-d*d)/(2.*r*d),-1.,1.);
  vec3 od=vec3(0.); const int N=40; float dt=d/float(N);
  for(int i=0;i<N;i++){ float s=(float(i)+.5)*dt; vec3 sR,e; float sM; medium(max(0.,sqrt(r*r+s*s+2.*r*s*mu)-Rg),uHaze,sR,sM,e); od+=e*dt; }
  o=vec4(exp(-od),1.);
}`;

const MULTI_FS = HEAD + `uniform sampler2D uTransmittance; uniform float uHaze;\n` + ATMO_GLSL + /* glsl */ `
vec3 sunTrans(float r,float mu){ return hitsGround(r,mu)?vec3(0.):texture(uTransmittance,transUv(r,mu)).rgb; }
void main(){
  float muS=vUv.x*2.-1., r0=Rg+max(.01,vUv.y*(Rt-Rg)); vec3 sun=vec3(sqrt(max(0.,1.-muS*muS)),0.,muS);
  vec3 L2=vec3(0.),F=vec3(0.); const int SQ=8;
  for(int a=0;a<SQ;a++)for(int b=0;b<SQ;b++){
    float th=2.*PI*(float(a)+.5)/float(SQ), mu=1.-2.*(float(b)+.5)/float(SQ), st=sqrt(1.-mu*mu);
    vec3 d=vec3(cos(th)*st,sin(th)*st,mu); float nu=dot(d,sun); bool g=hitsGround(r0,mu);
    float t=g?groundDist(r0,mu):topDist(r0,mu), dt=t/20.; vec3 T=vec3(1.);
    for(int i=0;i<20;i++){
      float s=(float(i)+.3)*dt, r=sqrt(r0*r0+s*s+2.*r0*s*mu), ms=(r0*muS+s*nu)/r;
      vec3 sR,e; float sM; medium(max(0.,r-Rg),uHaze,sR,sM,e); vec3 q=exp(-e*dt), sc=sR+sM;
      F+=T*(sc-sc*q)/e; vec3 S=sunTrans(r,ms)*sc/(4.*PI); L2+=T*(S-S*q)/e; T*=q;
    }
    if(g){ float ms=(r0*muS+t*nu)/Rg; L2+=T*sunTrans(Rg+.001,ms)*max(0.,ms)*.25/PI; }
  }
  L2/=64.; F/=64.; o=vec4(L2/(1.-F),1.);
}`;

/** Sky dome table: azimuth from the sun across, elevation (squeezed towards the horizon) up. */
export const SKY_LOOKUP_GLSL = /* glsl */ `
vec3 skyLookup(vec3 dir){
  float r=Rg+max(.001,uCamAlt), mu=dot(dir,uUp), hz=-sqrt(max(0.,1.-(Rg/r)*(Rg/r)));
  float el=asin(clamp(mu,-1.,1.))-asin(hz), v=.5+.5*sign(el)*sqrt(abs(el)/(el>0.?PI*.5-asin(hz):PI*.5+asin(hz)));
  vec3 a=dir-uUp*mu, b=uSun-uUp*dot(uSun,uUp);
  float c=dot(a,b)/max(1e-5,length(a)*length(b)), u=acos(clamp(c,-1.,1.))/PI;
  return texture(uSkyView,vec2(sqrt(u)*(191./192.)+.5/192.,clamp(v,.5/128.,1.-.5/128.))).rgb;
}`;
const SKY_FS = HEAD + `uniform sampler2D uTransmittance,uMulti; uniform float uHaze,uCamAlt; uniform vec3 uSun,uUp;\n` + ATMO_GLSL + ATMO_SAMPLE_GLSL + /* glsl */ `
void main(){
  float r=Rg+max(.001,uCamAlt), hz=asin(-sqrt(max(0.,1.-(Rg/r)*(Rg/r))));
  float x=clamp((vUv.x*192.-.5)/191.,0.,1.), az=x*x*PI, w=vUv.y*2.-1., el=hz+sign(w)*w*w*(w>0.?PI*.5-hz:PI*.5+hz);
  float mu=sin(el), st=cos(el), muS=dot(uSun,uUp), ss=sqrt(max(0.,1.-muS*muS)), nu=mu*muS+st*ss*cos(az);
  float t=hitsGround(r,mu)?groundDist(r,mu):topDist(r,mu); vec3 L,T;
  scatter(r,mu,muS,nu,min(t,900.),28,uHaze,L,T); o=vec4(L,1.);
}`;

const lut = (w: number, h: number) => {
  const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
  t.texture.wrapS = t.texture.wrapT = THREE.ClampToEdgeWrapping;
  return t;
};

export class Atmosphere {
  private trans = lut(256, 64);
  private multi = lut(32, 32);
  private sky = lut(192, 128);
  private tm = passMaterial(TRANS_FS, pick('uHaze'));
  private mm = passMaterial(MULTI_FS, pick('uTransmittance', 'uHaze'));
  private sm = passMaterial(SKY_FS, pick('uTransmittance', 'uMulti', 'uHaze', 'uCamAlt', 'uSun', 'uUp'));
  private haze = -1; private drawn = { alt: -1, sun: 9, haze: -1 };
  get materials(): THREE.Material[] { return [this.tm, this.mm, this.sm]; }

  constructor() {
    shared.uTransmittance.value = this.trans.texture;
    shared.uMulti.value = this.multi.texture;
    shared.uSkyView.value = this.sky.texture;
  }

  /** `sparing` draws the sky again only once it would look different: the table turns with the sun, so flying straight on does not count. */
  update(r: THREE.WebGLRenderer, sparing = false): void {
    if (this.haze !== shared.uHaze.value) {
      this.haze = shared.uHaze.value;
      runPass(r, this.tm, this.trans); runPass(r, this.mm, this.multi);
    }
    const d = this.drawn, alt = shared.uCamAlt.value, sun = shared.uSun.value.dot(shared.uUp.value); if (sparing && Math.abs(alt - d.alt) < 0.01 + d.alt * 0.02 && Math.abs(sun - d.sun) < 0.0012 && d.haze === this.haze) return;
    d.alt = alt; d.sun = sun; d.haze = this.haze; runPass(r, this.sm, this.sky);
  }
}

/** Direction to the sun in ECEF for a place, local solar hour and day of the year. */
export function sunDirection(lonRad: number, hour: number, day = 80): THREE.Vector3 {
  const dec = 0.4091 * Math.sin((2 * Math.PI * (day - 80)) / 365), ha = lonRad - ((hour - 12) / 12) * Math.PI;
  return new THREE.Vector3(Math.cos(dec) * Math.cos(ha), Math.cos(dec) * Math.sin(ha), Math.sin(dec));
}
