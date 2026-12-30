import * as THREE from 'three';
import { FULL } from '../game/pace.ts';
import { clamp, smoothstep, type Lla, type V3 } from '../sim/geo.ts';
import { GROUND_VS, groundUniforms } from '../render/groundLight.ts';
import { leaner, light } from '../render/shared.ts';
import { GROVE_Z, type Grove, type GroveAsk, type GroveReply } from './grove.ts';
import { EARTH_AROUND, mercX, mercY } from './tiles.ts';

/* A crown is a few rings around a trunk. The kind of tree decides how wide each ring is, so all trees share one shape and are drawn in one go. */
const PLACE = /* glsl */ `
in vec3 at; in vec4 form,tint,lean; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform vec3 uTree; uniform float uRings;
/* Fewer trees further away, and the ones that stay are a little larger. They grow out of the ground as you come closer, so none pops up. */
float grown(vec3 base){ float d=length(base), keep=uTree.y*mix(1.,.16,smoothstep(.18,.85,d/uTree.x)); return uTree.z*smoothstep(0.,.12,keep-tint.a)*(1.-smoothstep(.8,1.,d/uTree.x))*mix(1.,1.3,smoothstep(.25,.8,d/uTree.x)); }`;
const VS = GROUND_VS + PLACE + /* glsl */ `
in vec3 position; out vec3 vRel,vN,vC,vSky,vSun; out vec3 vM;
void main(){
  vec3 base=(modelMatrix*vec4(at.x*uEast+at.y*uNorth+at.z*uUp,1.)).xyz; float g=grown(base); if(g<=.01){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float H=form.x*25.5*g, kind=form.y*2.55, seed=form.z*6.2832, t=position.y, a=position.x+seed, trunk=position.z; bool pine=kind>.5&&kind<1.5, scrub=kind>1.5;
  float low=pine?.1:scrub?-.05:.2, R, y=mix(low,1.,t); vec3 n;
  if(pine){ /* Every other ring is drawn in, which makes layers of branches. */ float odd=mod(floor(position.y*uRings+.5),2.); R=H*.2*(1.04-t)*mix(1.14,.74,odd)*(1.+.12*sin(a*3.+seed*7.+t*9.)); n=normalize(vec3(cos(a),sin(a),mix(.9,-.1,odd))); }
  else { float q=sin(3.1416*pow(clamp(t,0.,1.),.78)); R=H*(scrub?.62:.36)*(.75+.5*form.w)*sqrt(max(q,0.))*(1.+.2*sin(a*2.+seed*5.+t*4.)+.13*sin(a*5.-seed*3.+t*9.)); n=normalize(vec3(cos(a),sin(a),(t-.42)*2.2)); }
  if(trunk>.5){ R=H*.022+.05; y=t*(pine?.2:.42)-.06; n=vec3(cos(a),sin(a),0.); }
  vec3 bend=vec3(sin(seed*3.+t*2.),cos(seed*4.),0.)*H*.035*t*t; /* The wind moves the tops a little. */ bend.x+=sin(uTime*1.7+seed*9.+at.x*.1)*H*.006*t;
  vec3 p=vec3(vec2(cos(a),sin(a))*R,y*H)+bend; vRel=base+uEast*p.x+uNorth*p.y+uUp*(p.z-.25); vN=uEast*n.x+uNorth*n.y+uUp*n.z; vM=vec3(position.x*(scrub?.32:.16)*2.+seed,p.z*.075+seed,trunk>.5?-1.:H);
  vec3 c=tint.rgb*tint.rgb; float lum=dot(c,vec3(.3,.55,.15)); /* The photo gives the colour, kept within what leaves can be. */ c=mix(c*clamp(.062/max(lum,.012),.6,2.6),pine?vec3(.034,.058,.024):vec3(.046,.072,.026),scrub?.3:.6)*(.75+.5*fract(seed*7.3)); if(scrub) c=mix(c,vec3(.085,.08,.042),.4); if(trunk>.5) c=vec3(.075,.058,.042); vC=c;
  float cs; vSun=sunOn(base+uUp*H*.5,cs); vSky=uSkyIrr*(.84+.16*cs)*(trunk>.5?.4:.42+.62*t)*(pine?1.15-.5*mod(floor(position.y*uRings+.5),2.):1.); gl_Position=projectionMatrix*viewMatrix*vec4(vRel,1.);
}`;
const FS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 vRel,vN,vC,vSky,vSun; in vec3 vM; out vec4 o; uniform sampler2D uGround; uniform vec3 uSun;
void main(){
  float d=length(vRel); vec3 n=normalize(vN), V=-vRel/d; float h=.5, rim=abs(dot(n,V)), up=max(0.,dot(n,uSun));
#ifdef LITE
  if(vM.z>0.){ h=texture(uGround,vM.xy*.7).r;
#else
  if(vM.z>0.){ h=texture(uGround,vM.xy).r*.6+texture(uGround,vM.xy*.31+.37).r*.4;
#endif
  float ragged=1.-smoothstep(500.,1000.,d); if(h+rim*1.7<.66*ragged) discard; }
  /* Light comes through the leaves too, and gaps between them are dark. */
  float leaf=mix(1.,.3+1.4*h,1.-smoothstep(250.,900.,d)), lit=up*.72+.2*smoothstep(-.6,.6,dot(n,uSun)); o=vec4(vC*leaf/3.1416*(vSun*lit+vSky*(.8+.3*h)),1.);
}`;
/* The shade under each tree, laid over the ground. */
const SHADE_VS = GROUND_VS + PLACE + /* glsl */ `
in vec3 position; out vec2 vP; out float vK;
void main(){
  vec3 base=(modelMatrix*vec4(at.x*uEast+at.y*uNorth+at.z*uUp,1.)).xyz; float g=grown(base), d=length(base), el=dot(uSun,uUp), k=1.-smoothstep(uTree.x*.35,uTree.x*.6,d); if(g<=.01||k<=0.||el<.03){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float H=form.x*25.5*g, kind=form.y*2.55, R=H*(kind<.5?.38:kind<1.5?.2:.62), cs; vec3 n=normalize(uEast*lean.x+uNorth*lean.y+uUp*lean.z), sd=uSun-uUp*el, dir=-normalize(sd+1e-4), side=cross(uUp,dir); float len=min(H*.62*length(sd)/el,H*2.4);
  vec3 flat3=dir*(len*.5+position.x*(len*.5+R))+side*position.y*R; flat3-=uUp*dot(flat3,n)/max(dot(n,uUp),.3); vec3 L=sunOn(base,cs); vK=k*.62*min(1.,g*2.)*cs*(1.-uOver.w); vP=position.xy;
  vec4 v=viewMatrix*vec4(base+flat3+uUp*.12,1.); v.xyz*=1.-min(.05,1.6/max(d,1.)+.002); gl_Position=projectionMatrix*v;
}`;
const SHADE_FS = /* glsl */ `precision highp float; precision highp sampler2D; in vec2 vP; in float vK; out vec4 o; void main(){ float r=length(vP); if(r>1.) discard; o=vec4(vec3(1.-vK*(1.-smoothstep(.35,1.,r))),1.); }`;
export const TREE_SHADERS: [string, string][] = [[VS, FS], [SHADE_VS, SHADE_FS]];

/** Rings of points: angle, height from 0 to 1, and 1 for the trunk. */
function shape(rings: number, sides: number, trunk: boolean): THREE.BufferGeometry {
  const p: number[] = [], ix: number[] = [], tube = (n: number, m: number, k: number) => { const s = p.length / 3; for (let j = 0; j < n; j++) for (let i = 0; i <= m; i++) p.push((i / m) * Math.PI * 2, j / (n - 1), k); for (let j = 0; j < n - 1; j++) for (let i = 0; i < m; i++) { const a = s + j * (m + 1) + i, b = a + m + 1; ix.push(a, a + 1, b, b, a + 1, b + 1); } }; tube(rings, sides, 0); if (trunk) tube(2, 4, 1);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); return g;
}
const card = (() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]); return g; })();

type Helper = Pick<Worker, 'postMessage' | 'terminate'> & { onmessage: ((e: MessageEvent<GroveReply>) => void) | null; onerror: ((e: ErrorEvent) => void) | null };
interface Patch { at: V3; trees: Grove | null; group: THREE.Group | null; near: THREE.InstancedBufferGeometry | null; far: THREE.InstancedBufferGeometry | null; crown: THREE.Mesh | null; shade: THREE.Mesh | null; used: number }
const BUSY = 2;
/** Trees and scrub around a low aircraft. They come in squares of about 400 m, made by a helper, and the flight never waits for them. */
export class Trees {
  readonly group = new THREE.Group(); on = true; /** How far trees are drawn, in metres, and how many of them. */ reach = 1150; full = 1; /** Comes down by itself when the computer falls behind. */ share = 1; readonly stats = { patches: 0, trees: 0, waiting: 0 };
  private helper: Helper | null = null; private spawn: () => Helper; private patches = new Map<string, Patch>(); private busy = new Set<string>(); private ready: { key: string; r: GroveReply }[] = []; private later = new Map<string, number>(); private tick = 0; private easy = 0; private look = new THREE.Vector3(1150, 1, 0); private fine = shape(9, 9, true); private rough = shape(5, 6, false);
  private leaf = leaner(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide, uniforms: { ...groundUniforms(), uTree: { value: this.look }, uRings: { value: 8 } } })); private dark = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: SHADE_VS, fragmentShader: SHADE_FS, uniforms: { ...groundUniforms(), uTree: { value: this.look } }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  private leafFar = (() => { const m = this.leaf.clone(); m.uniforms = { ...this.leaf.uniforms, uRings: { value: 4 } }; return leaner(m); })();
  constructor(spawn: () => Helper = () => new Worker(new URL('./scenery.worker.ts', import.meta.url), { type: 'module' })) { this.spawn = spawn; }
  update(cam: V3, at: Lla, agl: number, now = performance.now()): void {
    this.tick++; const low = this.on ? 1 - smoothstep(320, 620, agl) : 0, R = this.reach * (0.55 + 0.45 * this.share); this.look.set(R, this.full * this.share, low); this.group.visible = low > 0;
    if (this.tick % 10 === 1) this.plan(at, R, this.on && agl < 800, now); if (this.ready.length && this.tick % 2 === 0) { const { key, r } = this.ready.shift()!; this.put(key, r.trees, now); } let n = 0;
    if (low > 0) for (const p of this.patches.values()) {
      if (!p.group || !p.trees) continue; const x = p.at[0] - cam[0], y = p.at[1] - cam[1], z = p.at[2] - cam[2], d = Math.max(0, Math.hypot(x, y, z) - p.trees.radius); p.group.visible = d < R; if (!p.group.visible) continue; p.group.position.set(x, y, z); p.group.updateMatrixWorld(true);
      // The list is in random order, so drawing only its first part leaves out what the shader would shrink to nothing.
      const keep = clamp(this.look.y * (1 - 0.84 * smoothstep(0.18, 0.85, d / R)), 0, 1), use = Math.min(p.trees.count, Math.ceil(p.trees.count * keep) + 1), close = d < (light.on ? 45 : 170); p.crown!.geometry = close ? p.near! : p.far!; p.crown!.material = close ? this.leaf : this.leafFar; p.near!.instanceCount = p.far!.instanceCount = use; (p.shade!.geometry as THREE.InstancedBufferGeometry).instanceCount = use; p.shade!.visible = d < R * 0.6; p.crown!.renderOrder = 0.4 + d * 1e-6; n += use;
    }
    this.stats.patches = this.patches.size; this.stats.trees = n; this.stats.waiting = this.busy.size + this.ready.length;
  }
  private plan(at: Lla, R: number, low: boolean, now: number): void {
    if (low) {
      const n = 2 ** GROVE_Z, wide = (EARTH_AROUND * Math.cos(at.lat)) / n, fx = mercX(at.lon) * n, fy = mercY(at.lat) * n, k = Math.ceil(R / wide), list: { key: string; x: number; y: number; d: number }[] = [];
      for (let y = Math.floor(fy) - k; y <= Math.floor(fy) + k; y++) for (let x = Math.floor(fx) - k; x <= Math.floor(fx) + k; x++) { const d = Math.hypot(Math.max(x - fx, fx - x - 1, 0), Math.max(y - fy, fy - y - 1, 0)) * wide; if (d < R && y >= 0 && y < n) { const X = ((x % n) + n) % n; list.push({ key: `${X}/${y}`, x: X, y, d }); } } list.sort((a, b) => a.d - b.d);
      for (const c of list) { const p = this.patches.get(c.key); if (p) { p.used = now; continue; } if (this.busy.size >= BUSY || this.busy.has(c.key) || this.ready.some((r) => r.key === c.key) || (this.later.get(c.key) ?? 0) > now) continue; this.busy.add(c.key); this.hire().postMessage({ key: c.key, x: c.x, y: c.y } satisfies GroveAsk); }
    }
    for (const [k, p] of this.patches) if (now - p.used > 15000) { this.drop(p); this.patches.delete(k); }
  }
  private hire(): Helper {
    if (this.helper) return this.helper; const h = this.helper = this.spawn(); h.onmessage = ({ data }) => { this.busy.delete(data.grove); if (data.ok) this.ready.push({ key: data.grove, r: data }); else this.later.set(data.grove, performance.now() + 15000); };
    h.onerror = () => { h.terminate(); this.helper = null; for (const k of this.busy) this.later.set(k, performance.now() + 60000); this.busy.clear(); }; return h;
  }
  private put(key: string, t: Grove | null, now: number): void {
    const old = this.patches.get(key); if (old) this.drop(old); const p: Patch = { at: t?.center ?? [0, 0, 0], trees: t, group: null, near: null, far: null, crown: null, shade: null, used: now }; this.patches.set(key, p); if (!t) return;
    const at = new THREE.InstancedBufferAttribute(t.at, 3), form = new THREE.InstancedBufferAttribute(t.form, 4, true), tint = new THREE.InstancedBufferAttribute(t.tint, 4, true), lean = new THREE.InstancedBufferAttribute(t.lean, 4, true), ball = new THREE.Sphere(new THREE.Vector3(), t.radius);
    const make = (g: THREE.BufferGeometry) => { const i = new THREE.InstancedBufferGeometry(); i.index = g.index; i.setAttribute('position', g.getAttribute('position')); i.setAttribute('at', at); i.setAttribute('form', form); i.setAttribute('tint', tint); i.setAttribute('lean', lean); i.instanceCount = t.count; i.boundingSphere = ball; return i; };
    p.near = make(this.fine); p.far = make(this.rough); p.crown = new THREE.Mesh(p.far, this.leaf); p.shade = new THREE.Mesh(make(card), this.dark); p.group = new THREE.Group(); p.group.add(p.crown, p.shade); this.group.add(p.group);
  }
  private drop(p: Patch): void { if (!p.group) return; this.group.remove(p.group); for (const g of [p.near, p.far, p.shade!.geometry as THREE.InstancedBufferGeometry]) if (g) { g.deleteAttribute('position'); g.index = null; g.dispose(); } /* The shape itself is shared, so it stays. */ p.group = null; }
  /** Fewer trees when pictures take too long, and slowly more again. */
  ease(gap: number, gpu = 0, every = FULL): void { const k = every / FULL; if (!this.group.visible || !this.stats.trees) return; if (gap > 21 * k && (!gpu || gpu > 10 * k)) { this.share = Math.max(0.25, this.share * 0.8); this.easy = 0; } else if ((gap < 17.5 * k || (gpu && gpu < 8 * k)) && this.share < 1 && ++this.easy > 6) { this.share = Math.min(1, this.share + 0.08); this.easy = 0; } }
}
