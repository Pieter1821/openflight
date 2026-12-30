import * as THREE from 'three';
import { GLOW_LAYER, overSky } from './shared.ts';

/** Paints and exhaust for military jets. Matte, low contrast and a little worn, never glossy. */
export interface Combat { base: number; accent: number; dark: number; /** Two more colours for camouflage. */ camo?: [number, number] }
export const COMBAT: Combat[] = [
  { base: 0x8b949b, accent: 0x717a82, dark: 0x4f575e }, { base: 0x4b5157, accent: 0x3a3f45, dark: 0x25292d }, { base: 0x5b5f43, accent: 0x484c35, dark: 0x2e3123 },
  { base: 0xa8926f, accent: 0x8d7a5b, dark: 0x5c4f3b }, { base: 0x74785b, accent: 0x5a5d47, dark: 0x33362a, camo: [0x4c4b36, 0x323b2f] },
];
export const COMBAT_NAMES = ['Matte grey', 'Gunmetal', 'Olive drab', 'Desert tan', 'Camouflage'];

/** Replaces the colour of the skin. `vPart` and `b` (metres in body axes) come from the shared paint shader. */
export const COMBAT_SKIN = /* glsl */ `
        vec3 q=vec3(b.x,b.y*1.15,b.z*1.3); vec3 skin=cBase;
        if(uCamo>.5){ vec2 v=vec2(b.x*.62+sin(b.y*1.3+b.z)*.5,b.y*.8+b.z*1.1+sin(b.x*.9)*.45); float n1=soft(vec3(v,1.7)), n2=soft(vec3(v*1.15+9.3,5.2)); float e=fw*.5+.012; skin=mix(skin,cCamoA,smoothstep(.54-e,.54+e,n1)); skin=mix(skin,cCamoB,smoothstep(.6-e,.6+e,n2)); }
        /* Paler belly, so it is harder to see against the sky. */
        if(vPart<.5) skin=mix(skin,mix(cBase,vec3(.42,.45,.48),.45),smoothstep(.12,.34,b.z)*(1.-.7*uCamo));
        /* Panel joints: thin, and gone before they could shimmer. Each is measured across its own direction. */
        float g=0.; vec3 w=fb+.002;
        if(vPart<.5){ g=max(seam(b.x,.92,.13,w.x),max(seamAt(b.z+.17,w.z),seamAt(b.z-.27,w.z))); g*=step(-5.9,b.x)*step(b.x,5.3); if(b.x>5.45) skin=mix(skin,cAcc,.6); g=max(g,seamAt(b.x-5.45,w.x)); }
        else if(vPart<1.5){ float t=abs(b.y); g=max(seam(t,.94,.22,w.y),max(seamAt(b.x+.708*t-2.,w.x+.708*w.y),max(seamAt(b.x+.434*t-.35,w.x+.434*w.y),seamAt(b.x+.185*t+1.15,w.x+.185*w.y)))); }
        else g=max(seam(b.z,.62,.1,w.z),max(seamAt(b.x-b.z*.72+4.2,w.x+.72*w.z),seamAt(b.x-b.z*.36+5.5,w.x+.36*w.z)));
        skin*=1.-.42*g;
        /* Weather: streaks along the airflow, blotches, and soot around the exhaust. */
        float streak=soft(vec3(b.x*.7,b.y*7.,b.z*7.)), blot=soft(q*2.1+3.), fine=soft(q*11.);
        skin*=.9+.13*streak+.1*(blot-.5)+.07*(fine-.5); skin=mix(skin,skin*vec3(.62,.58,.55),.55*smoothstep(-4.1,-6.1,b.x)*step(vPart,.5)*(.55+.45*streak));
        /* Quiet markings in a darker shade of the same paint: a ring with a bar on the wings and nose, a number on the fin. */
        vec2 m=vPart<.5?vec2(b.x-3.35,b.z-.06)/.24:vPart<1.5?vec2(b.x+.92,abs(b.y)-3.)/.42:vec2(9.); float side=vPart<1.5&&vPart>.5?step(0.,b.y*(uUpper)):1.;
        float r=length(m), ring=max(smoothstep(.66,.7,r)*(1.-smoothstep(.96,1.,r)),step(abs(m.x),1.45)*step(abs(m.y),.13)*step(.98,r)); ring=max(ring,(1.-smoothstep(.3,.34,r)));
        skin=mix(skin,skin*.6,ring*side*.8);
        if(vPart>1.5){ vec2 tu=vec2((b.y>0.?b.x+6.7:-5.4-b.x)/1.3,(b.z+1.85)/.28); if(tu.x>0.&&tu.x<1.&&tu.y>0.&&tu.y<1.) skin=mix(skin,skin*.5,texture2D(uTitle,vec2(tu.x,1.-tu.y)).a*.85); }
        pc=skin; if(vPart<.5&&b.x>uCab.x+.06&&b.x<uCab.x+1.24&&b.z<uCab.z+.115) pc=cDark*.55;`;
export const COMBAT_FNS = /* glsl */ `
uniform vec3 cCamoA,cCamoB; uniform float uCamo,uBurn; uniform sampler2D uTitle;
#define uUpper 1.
float h3(vec3 p){ p=fract(p*.3183099+.1); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float soft(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
float seamAt(float d,float w){ return (1.-smoothstep(.004,.004+w,abs(d)))*min(1.,.016/w); }
float seam(float v,float gap,float off,float fw){ return seamAt((fract((v+off)/gap)-.5)*gap,fw); }`;

let number: THREE.CanvasTexture | null = null;
export function numberTexture(): THREE.CanvasTexture {
  if (number) return number; const c = document.createElement('canvas'); c.width = 512; c.height = 108; const g = c.getContext('2d')!; g.font = '700 96px B612, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = '#fff'; g.fillText('OF 041', 256, 58, 500);
  number = new THREE.CanvasTexture(c); number.anisotropy = 4; return number;
}

/** The exhaust at its drawn size: how far it reaches back, and the radius inside and at the opening. */
export const NOZZLE = { back: 0.58, throat: 0.25, lip: 0.285 };
const FLAME_LENGTH = 5.2, FLAME_WIDE = 0.62;
const FLAME_VS = 'varying vec3 vP; varying vec3 vC; void main(){ vP=position; vC=(inverse(modelViewMatrix)*vec4(0.,0.,0.,1.)).xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }';
/** The flame is a small glowing volume, so it looks right from the side, from behind and from below. */
const FLAME_FS = /* glsl */ `
precision highp float; precision highp sampler2D; varying vec3 vP; varying vec3 vC; uniform float uT,uK,uSeed,uNight;
float h1(float n){ return fract(sin(n)*43758.5453); } float n1(float x){ float i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(h1(i),h1(i+1.),f); }
void main(){
  vec3 d=normalize(vP-vC), lo=(vec3(-${FLAME_LENGTH.toFixed(1)},-${FLAME_WIDE},-${FLAME_WIDE})-vC)/d, hi=(vec3(0.,${FLAME_WIDE},${FLAME_WIDE})-vC)/d, a=min(lo,hi), z=max(lo,hi);
  float t0=max(max(a.x,max(a.y,a.z)),0.), t1=min(z.x,min(z.y,z.z)); if(t1<=t0) discard;
  float T=uT+uSeed*17.3, len=uK*(4.1+.75*(n1(T*13.)-.5)+.45*(n1(T*31.)-.5)), amp=.86+.28*n1(T*23.), st=(t1-t0)/18.; vec3 c=vec3(0.);
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+T*7.);
  for(int i=0;i<18;i++){
    vec3 p=vC+d*(t0+st*(float(i)+j)); float x=-p.x;
    /* Inside the nozzle, only the part you can see through its opening. */
    if(x<${NOZZLE.back}){ if(d.x<=.001) continue; float k=(${NOZZLE.back}-x)/d.x; vec2 h=p.yz-d.yz*k; if(dot(h,h)>${(NOZZLE.lip ** 2).toFixed(4)}) continue; }
    float u=x/max(len,.01); if(u>1.) continue; float wob=u*u*.16; vec2 q=p.yz+wob*vec2(n1(T*9.+x*1.6)-.5,n1(T*8.+40.+x*1.9)-.5);
    float r=length(q), R=mix(${NOZZLE.throat},.1,smoothstep(.1,1.,u))*(1.+.1*sin(x*7.-T*40.)*u), fade=(1.-u)*(1.-u*.4);
    /* Shock diamonds: brighter knots where the jet squeezes itself. */
    float knot=pow(.5+.5*cos((x-${NOZZLE.back}*.7)*6.4),3.)*exp(-x*.75);
    float core=exp(-r*r/(R*R*(.16+.12*knot)))*fade*(.55+1.9*knot), body=exp(-r*r/(R*R*.62))*fade, rim=exp(-pow((r-R*.98)/(R*.34),2.))*smoothstep(.12,.55,u)*(1.-u);
    c+=(core*vec3(.62,.8,1.)*7.5+body*mix(vec3(.2,.3,1.),vec3(.62,.24,.95),smoothstep(.1,.75,u))*2.6+rim*vec3(1.,.4,.12)*1.15)*st;
  }
  gl_FragColor=vec4(c*amp*uK*mix(1.7,1.05,uNight),0.);
}`;

/** One engine's flame. Each has its own seed, so two engines never flicker together. */
export class Flame {
  readonly mesh: THREE.Mesh; private u = { uT: { value: 0 }, uK: { value: 0 }, uSeed: { value: Math.random() * 10 }, uNight: { value: 0 } };
  constructor(x: number, y: number, z: number, size: number, night: { value: number }) {
    this.u.uNight = night; const g = new THREE.BoxGeometry(FLAME_LENGTH, FLAME_WIDE * 2, FLAME_WIDE * 2); g.translate(-FLAME_LENGTH / 2, 0, 0);
    this.mesh = new THREE.Mesh(g, overSky(new THREE.ShaderMaterial({ vertexShader: FLAME_VS, fragmentShader: FLAME_FS, uniforms: this.u }), true)); this.mesh.layers.set(GLOW_LAYER);
    this.mesh.position.set(x, y, z); this.mesh.scale.setScalar(size); this.mesh.renderOrder = 3; this.mesh.visible = false; this.mesh.frustumCulled = false;
  }
  update(on: number, dt: number): void { this.u.uK.value = on; this.u.uT.value = (this.u.uT.value + dt) % 600; this.mesh.visible = on > 0.02; }
}

/** The white collar of cloud that forms around an aircraft just below the speed of sound, in damp air low down. */
export class Collar {
  readonly mesh: THREE.Mesh; private u = { uK: { value: 0 }, uT: { value: 0 }, uLight: { value: 1 } };
  constructor(x: number, r: number) {
    const g = new THREE.LatheGeometry(Array.from({ length: 17 }, (_, i) => { const t = i / 16; return new THREE.Vector2((0.42 + 0.78 * Math.sin(Math.PI * (0.12 + 0.62 * t))) * r, (0.75 - 1.7 * t) * r); }), 64); g.rotateZ(-Math.PI / 2);
    this.mesh = new THREE.Mesh(g, overSky(new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: this.u,
      vertexShader: 'varying vec2 vU; varying vec3 vN,vV; void main(){ vU=uv; vN=normalMatrix*normal; vec4 p=modelViewMatrix*vec4(position,1.); vV=-p.xyz; gl_Position=projectionMatrix*p; }',
      fragmentShader: `varying vec2 vU; varying vec3 vN,vV; uniform float uK,uT,uLight; float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); } float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){ float s=vU.x*6.2832, e=smoothstep(.0,.55,abs(dot(normalize(vN),normalize(vV)))), m=n(vec2(cos(s)*4.+uT*3.,sin(s)*4.+vU.y*3.-uT*9.))*.6+n(vec2(cos(s)*11.-uT*5.,sin(s)*11.+vU.y*7.-uT*17.))*.4; float a=smoothstep(0.,.45,vU.y)*smoothstep(1.,.4,vU.y)*e*smoothstep(.25,.85,m+uK*.25)*uK*.4; gl_FragColor=vec4(vec3(uLight),a); }` })));
    this.mesh.position.x = x; this.mesh.layers.set(GLOW_LAYER); this.mesh.renderOrder = 4; this.mesh.visible = false; this.mesh.frustumCulled = false;
  }
  update(k: number, light: number, dt: number): void { this.mesh.visible = k > 0.02; this.u.uK.value = k; this.u.uLight.value = light; this.u.uT.value = (this.u.uT.value + dt) % 600; }
}
