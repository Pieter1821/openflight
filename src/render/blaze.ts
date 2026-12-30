import * as THREE from 'three';
import { add, clamp, cross, dot, ecefToLla, len, lerp, llaToEcef, norm, scale, smoothstep, sub, type V3 } from '../sim/geo.ts';
import { GROUND_VS, groundUniforms } from './groundLight.ts';
import { GLOW_LAYER, leaner, light, overSky, pick, shared } from './shared.ts';

/** Where and how an aircraft came down. */
export interface Blast { at: V3; up: V3; /** Its speed when it hit. */ vel: V3; /** 1 for a small aircraft with half its fuel. */ size: number; on: 'land' | 'water'; /** A landing on water: only foam and bubbles. */ calm?: boolean; /** Seconds that smoke or foam stays. */ smoke: number; paint: [number, number, number] }
/** How big the fire or splash gets: a heavy, fast aircraft with full tanks makes the most of it. `wish` is the player's own setting, 0 to 1. */
export const blastOf = (size: number, speed: number, fuel: number, wish: number): number => size ** 0.75 * clamp(0.75 + speed / 160, 0.8, 1.35) * (0.8 + 0.3 * clamp(fuel, 0, 1)) * (0.45 + 1.1 * wish);
/** How strongly it still burns, 0 to 1. Rain puts it out sooner. */
export const burning = (age: number, smoke: number, rain: number): number => { const long = Math.max(3, smoke * 0.62 * (1 - 0.45 * rain)); return smoothstep(0, 0.5, age) * (1 - 0.35 * rain) * (1 - smoothstep(long * 0.45, long, age)); };

const MAX = 230, KIND = { blast: 0, smoke: 1, water: 2, flash: 3, flame: 4 } as const;
interface Puff { kind: number; pos: V3; vel: V3; age: number; life: number; size: number; grow: number; spin: number; turn: number; col: [number, number, number]; alpha: number; /** How much the fire below lights it. */ warm: number; /** Climbs at this speed once it has slowed down, and goes along with this share of the wind. */ rise: number; carry: number; fall: number; drag: number; seed: number; far: number }

const VS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 position; in vec4 at,how,col; in vec3 vel; uniform mat4 viewMatrix,projectionMatrix; uniform vec3 uUp,uSun; uniform float uFloor; out vec2 p,r; out vec4 c; flat out vec4 h; flat out vec3 L; out float high;
void main(){ p=position.xy; c=col; h=how; vec4 v=viewMatrix*vec4(at.xyz,1.); float k=floor(how.x), s=sin(how.y), q=cos(how.y); r=mat2(q,s,-s,q)*p; vec2 o=r*at.w;
  if(k==2.){ vec2 d=(viewMatrix*vec4(vel,0.)).xy; float l=length(d); d=l>.5?d/l:vec2(0.,1.); o=(d*p.y*(1.+min(l*.11,1.5))+vec2(d.y,-d.x)*p.x*.66)*at.w; }
  if(k==4.){ vec2 d=normalize((viewMatrix*vec4(uUp,0.)).xy+vec2(0.,1e-3)); o=(d*(p.y*1.5+.7)+vec2(d.y,-d.x)*p.x*.85)*at.w; }
  L=(viewMatrix*vec4(uSun,0.)).xyz; v.xy+=o; high=(dot(at.xyz+vec3(o,0.)*mat3(viewMatrix),uUp)-uFloor)/max(at.w,.01); v.xyz*=1.-min(.2,at.w*.75/max(length(v.xyz),1.)); gl_Position=projectionMatrix*v; }`; // Drawn a little closer, so a slope behind it does not cut it off.
const FS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec2 p,r; in vec4 c; flat in vec4 h; flat in vec3 L; in float high; out vec4 o; uniform sampler2D uGround; uniform vec3 uSun,uUp,uSkyIrr; uniform float uSunE,uDark;
void main(){ float d=length(p), k=floor(h.x), warm=fract(h.x), u=h.z; if(d>1.) discard; if(k==3.){ o=vec4(vec3(1.,.6,.26)*c.a*pow(1.-d,2.6)*mix(15.,4.,uDark)*smoothstep(-.02,.2,high),0.); return; }
  vec2 q=p*.5+.5; float soft=smoothstep(0.,k==4.?.12:.4,high), n;
  if(k==4.){ /* A flame: wide at the foot, licking to a point, with the pattern running up through it. */
    n=texture(uGround,vec2(q.x*.16,q.y*.1-u*.14)+h.w).a; n=clamp((n-.5)*1.9+.5,0.,1.); float w=1.-.7*smoothstep(-.5,1.,p.y), e=length(vec2(p.x/w,p.y)), T=clamp(1.2-e*1.15-u*.5+(n-.5)*1.7,0.,1.); vec3 g=mix(vec3(.8,.06,.004),vec3(1.,.27,.025),smoothstep(.1,.5,T)); g=mix(g,vec3(1.,.58,.16),smoothstep(.6,1.,T)); o=vec4(g*T*T*mix(5.4,1.5,uDark),.55*T)*c.a*soft; return; }
  #ifdef LITE
  n=texture(uGround,q*(k==2.?.4:k==0.?.17:.25)+h.w).a; if(k==0.) n=n*.58+texture(uGround,q*.5+h.w*1.7).a*.42;
#else
  n=texture(uGround,q*(k==2.?.34:.15)+h.w).a; n=n*.6+texture(uGround,q*(k==2.?.9:.42)+h.w*1.7-vec2(0.,u*.1)).a*.4;
#endif
  n=clamp((n-.5)*1.8+.5,0.,1.); float m=smoothstep(0.,k==2.?1.15:.75,(1.-d)*1.55+(n-.5)*(k==2.?2.1:1.9)-.34-u*u*(k==2.?.9:.4))*smoothstep(1.,.72,d);
  if(m*c.a<.004) discard; vec3 N=normalize(vec3(r+(n-.5)*.8,sqrt(max(0.,1.-d*d))+.2)); float sun=clamp(dot(N,L)*.62+.38,0.,1.);
  vec3 lit=.3183*(uSunE*1.05*max(0.,dot(uSun,uUp)+.12)*(.22+.78*sun)+uSkyIrr*(.8+.2*r.y))+vec3(1.,.34,.08)*warm*mix(1.6,2.6,uDark)*(.65-.35*r.y);
  if(k==0.){ /* Burning fuel: white-hot in the middle, then orange, then black smoke with fire in its cracks. */
    float T=clamp(1.02-u*1.4-d*.4+(n-.5)*2.4,0.,1.); vec3 g=mix(vec3(.6,.03,.002),vec3(1.,.21,.015),smoothstep(.08,.5,T)); g=mix(g,vec3(1.,.43,.065),smoothstep(.6,1.,T)); o=vec4(c.rgb*lit*(1.-T*.8)*m*.95+g*(.2+.8*T)*T*mix(3.5,1.15,uDark)*m,m*mix(.95,.8,T))*c.a*soft; return; }
  float a=m*c.a*soft; o=vec4(c.rgb*lit*a,a); }`;

/* What stays on the ground: soot on land, foam on water. */
const PATCH_VS = GROUND_VS + /* glsl */ `
in vec3 position; in vec2 flat2; uniform mat4 viewMatrix,projectionMatrix; uniform vec3 uAt; uniform vec4 uHow; out vec2 vP; out vec3 vLit;
void main(){ vec3 rel=uAt+position*uHow.x; vP=flat2; float cs; vec3 s=sunFar(rel,cs); vLit=(s*max(0.,dot(uSun,uUp))+uSkyIrr*(.84+.16*cs))/PI; vec4 v=viewMatrix*vec4(rel,1.); v.xyz*=1.-min(.03,.6/max(length(rel),1.)); gl_Position=projectionMatrix*v; }`;
const PATCH_FS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec2 vP; in vec3 vLit; out vec4 o; uniform sampler2D uGround; uniform vec4 uHow; uniform float uTime;
void main(){ float n=texture(uGround,vP*.37+uHow.w).a, r=length(vP);
  if(uHow.z<.5){ float a=1.-smoothstep(.3,.95,r+(n-.5)*.55+(texture(uGround,vP*1.3+uHow.w).a-.5)*.3); a*=.75+.25*texture(uGround,vP*2.1+uHow.w).a; if(a<.01) discard; o=vec4(vec3(.012,.011,.01)*vLit,a*uHow.y*.94); return; }
  /* Lace: thin bright walls between dark cells, closed in the middle and torn open further out. */
  vec2 q=vP*sqrt(uHow.x)+uHow.w; float w=texture(uGround,q*1.1+vec2(uTime*.006,-uTime*.004)).a, v=texture(uGround,q*2.7-vec2(uTime*.005,uTime*.007)).a, lace=1.-abs(w-.5)*4.6, f=clamp(lace*.55+(v-.5)*1.3+(n-.5)*.7+1.05-r*1.35-(1.-uHow.y)*1.1,0.,1.), a=f*f*(3.-2.*f)*(1.-smoothstep(.6,1.,r))*min(1.,uHow.y*1.6); if(a<.01) discard; o=vec4(vec3(.6,.66,.68)*vLit,a*.8); }`;

/* The light of the fire on the ground around it, once it is dark. */
const POOL_FS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec2 vP; in vec3 vLit; out vec4 o; uniform sampler2D uGround; uniform vec4 uHow; uniform float uDark;
void main(){ float r=length(vP), k=uHow.y*uDark*pow(max(0.,1.-r),2.)/(1.+r*r*14.); o=vec4(vec3(1.,.33,.07)*k*(.5+.7*texture(uGround,vP*3.7).a),0.); }`;
/* Torn and bent pieces. Each is a box, crumpled in its own way. */
const PIECE_VS = GROUND_VS + /* glsl */ `
in vec3 position,at; in vec4 turn,how; in vec3 tint; uniform mat4 viewMatrix,projectionMatrix; out vec3 vRel,vC,vSun,vSky,vP;
vec3 spin(vec4 q,vec3 v){ return v+2.*cross(q.yzw,cross(q.yzw,v)+q.x*v); }
void main(){ vec3 p=position; float s=how.w; p+=vec3(hash(p.xy+s),hash(p.yz+s*1.3),hash(p.zx+s*2.1))*.36-.18; p.z+=.35*sin(p.x*3.+s*9.)*step(how.z,.5); p.y*=1.-.45*(p.x+.5); vRel=at+spin(turn,p*how.xyz); vP=p+s; vC=tint; float cs; vSun=sunFar(vRel,cs); vSky=uSkyIrr*(.6+.4*cs); gl_Position=projectionMatrix*viewMatrix*vec4(vRel,1.); }`;
const PIECE_FS = GROUND_VS + /* glsl */ `
in vec3 vRel,vC,vSun,vSky,vP; out vec4 o;
void main(){ vec3 n=normalize(cross(dFdx(vRel),dFdy(vRel))); if(dot(n,vRel)>0.) n=-n; float s=smoothstep(.35,.7,texture(uGround,vP.xy*.4).a+.2*vP.z); vec3 a=mix(vec3(.02),vC,s*.75); o=vec4(a/PI*(vSun*max(0.,dot(n,uSun))+vSky*(.75+.3*dot(n,uUp)))+a*lampOn(vRel,n),1.); }`;
export const BLAZE_SHADERS: [string, string][] = [[VS, FS], [PATCH_VS, PATCH_FS], [PATCH_VS, POOL_FS], [PIECE_VS, PIECE_FS]];

interface Piece { pos: V3; turn: [number, number, number, number]; size: V3; seed: number; tint: V3 }
interface Site extends Blast { age: number; flame: number; plume: number; boil: number; spots: V3[]; chunks: { pos: V3; vel: V3; due: number }[]; again: number; pieces: Piece[]; patch: Patch }
interface Patch { mesh: THREE.Mesh; at: THREE.IUniform<THREE.Vector3>; how: THREE.IUniform<THREE.Vector4> }
const RINGS = 6, AROUND = 20, PIECES = 34, rnd = (a: number, b: number) => a + Math.random() * (b - a), ball = (r: number): V3 => [rnd(-r, r), rnd(-r, r), rnd(-r, r)];

/** Fire, smoke, splashes and what is left of an aircraft. All of the fire and smoke is one draw call. It only shows: nothing here touches the flight. */
export class Blaze {
  readonly mesh: THREE.Mesh; readonly group = new THREE.Group(); /** Where the fire lights up its surroundings and how strongly, for the ground around it. */ readonly glow = { at: [0, 0, 0] as V3, k: 0 };
  private puffs: Puff[] = []; private sites: Site[] = []; private patches: Patch[] = []; private pool: Patch; private floor = { value: 0 }; private flicker = 0;
  private g = new THREE.InstancedBufferGeometry(); private at = this.buffer(this.g, 'at', MAX, 4); private how = this.buffer(this.g, 'how', MAX, 4); private col = this.buffer(this.g, 'col', MAX, 4); private vel = this.buffer(this.g, 'vel', MAX, 3);
  private bits: THREE.Mesh; private bg = new THREE.InstancedBufferGeometry(); private bAt = this.buffer(this.bg, 'at', PIECES, 3); private bTurn = this.buffer(this.bg, 'turn', PIECES, 4); private bHow = this.buffer(this.bg, 'how', PIECES, 4); private bTint = this.buffer(this.bg, 'tint', PIECES, 3);
  private buffer(g: THREE.InstancedBufferGeometry, name: string, n: number, size: number): THREE.InstancedBufferAttribute { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; }

  constructor() {
    this.g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); this.g.setIndex([0, 1, 2, 0, 2, 3]);
    this.mesh = new THREE.Mesh(this.g, leaner(overSky(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide, uniforms: { ...pick('uSun', 'uUp', 'uSkyIrr', 'uSunE', 'uDark', 'uGround'), uFloor: this.floor } }), false, true))); this.mesh.layers.set(GLOW_LAYER);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5;
    const box = new THREE.BoxGeometry(1, 1, 1, 3, 2, 1); this.bg.setAttribute('position', box.getAttribute('position')); this.bg.setIndex(box.getIndex()); this.bits = new THREE.Mesh(this.bg, new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PIECE_VS, fragmentShader: PIECE_FS, side: THREE.DoubleSide, uniforms: groundUniforms() })); this.bits.frustumCulled = false; this.bits.visible = false; this.bits.renderOrder = 0.3; this.group.add(this.bits);
    for (let i = 0; i < 2; i++) this.patches.push(this.makePatch()); this.pool = this.makePatch(true);
  }
  private makePatch(glow = false): Patch {
    const g = new THREE.BufferGeometry(), n = 1 + RINGS * AROUND, ix: number[] = [], xy = new Float32Array(n * 2); for (let r = 1; r <= RINGS; r++) for (let i = 0; i < AROUND; i++) { const a = (i * 2 * Math.PI) / AROUND, k = 1 + (r - 1) * AROUND + i, next = 1 + (r - 1) * AROUND + ((i + 1) % AROUND); xy.set([(Math.cos(a) * r) / RINGS, (Math.sin(a) * r) / RINGS], k * 2); if (r === 1) ix.push(0, k, next); else ix.push(k - AROUND, k, next, k - AROUND, next, next - AROUND); }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('flat2', new THREE.BufferAttribute(xy, 2)); g.setIndex(ix); const at = { value: new THREE.Vector3() }, how = { value: new THREE.Vector4(1, 0, 0, 0) };
    const mesh = new THREE.Mesh(g, new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: PATCH_VS, fragmentShader: glow ? POOL_FS : PATCH_FS, uniforms: { ...groundUniforms(), uAt: at, uHow: how }, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: glow ? THREE.OneFactor : THREE.SrcAlphaFactor, blendDst: glow ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor })); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = glow ? 0.37 : 0.36; this.group.add(mesh); return { mesh, at, how };
  }
  get count(): number { return this.puffs.length; }
  /** Whether something burns or boils here right now, and since when. */ get age(): number { return this.sites[0]?.age ?? 0; }
  clear(): void { this.puffs.length = this.sites.length = 0; this.glow.k = 0; for (const p of [...this.patches, this.pool]) p.mesh.visible = false; this.bits.visible = this.mesh.visible = false; }

  private puff(kind: keyof typeof KIND, pos: V3, vel: V3, o: Partial<Puff>): void { if (this.puffs.length >= MAX) this.puffs.shift(); this.puffs.push({ kind: KIND[kind], pos, vel, age: 0, life: 1, size: 1, grow: 0, spin: Math.random() * 6.28, turn: rnd(-0.35, 0.35), col: [1, 1, 1], alpha: 1, warm: 0, rise: 0, carry: 0, fall: 0, drag: 1, seed: Math.random(), far: 0, ...o }); }
  /** A way out from the middle, `flat` 0 for all around and 1 for along the ground only. */
  private out(up: V3, flat: number): V3 { const v = ball(1), h = dot(v, up); return norm(add(add(v, up, -h), up, Math.abs(h) * (1 - flat) + 0.02)); }

  /** `ground` gives the height of the land, so soot and pieces lie on it. */
  start(b: Blast, ground: (lat: number, lon: number) => number): void {
    const old = this.sites.length > 1 ? this.sites.pop()! : null, used = this.sites.map((s) => s.patch), patch = old?.patch ?? this.patches.find((p) => !used.includes(p))!, S = b.size, few = light.on ? 0.5 : 1, times = (n: number, f: (i: number) => void) => { for (let i = 0, m = Math.max(1, Math.round(n * few)); i < m; i++) f(i); };
    const wide = b.on === 'water' ? (b.calm ? 5.5 : 7) * S : 7.5 * S, go = add(b.vel, b.up, -dot(b.vel, b.up)), way = len(go) > 3 ? norm(go) : this.out(b.up, 1), site: Site = { ...b, at: [...b.at], age: 0, flame: 0, plume: 0, boil: 0, spots: [], chunks: [], again: b.on === 'water' && !b.calm ? 0.28 : 0, pieces: [], patch };
    this.sites.unshift(site); this.lay(site, patch, wide, ground); if (b.on === 'land') this.lay(site, this.pool, 34 * S, ground); patch.how.value.set(1, 0, b.on === 'water' ? 1 : 0, Math.random()); if (b.calm) return;
    const down = (r: number, along: number): V3 => { const p = add(add(b.at, this.out(b.up, 1), r * Math.sqrt(Math.random())), way, along), l = ecefToLla(p); return llaToEcef(l.lat, l.lon, ground(l.lat, l.lon)); };
    for (let i = 0; i < (b.on === 'land' ? 14 : 6); i++) { const big = i < 3 ? 1.7 : 1, kind = i % 3, pos = b.on === 'land' ? down(3.2 * S, rnd(0, 4.5) * S * (i % 2)) : add(down(4 * S, 0), b.up, 0.02), L = rnd(0.5, 1.15) * S * big, size: V3 = kind === 0 ? [L * 1.7, L * 1.1, 0.09 * S] : kind === 1 ? [L * 1.3, 0.6 * L, 0.55 * L] : [L * 2.4, 0.2 * L, 0.14 * L], a = Math.random() * 3.14, e = b.on === 'water' ? 0.05 : rnd(-0.45, 0.45), y = norm(add(b.up, ball(e || 0.01))), f = Math.abs(y[2]) < 0.9 ? ([0, 0, 1] as V3) : ([1, 0, 0] as V3), x = norm(cross(f, y)), z = norm(cross(x, y)), X = add(scale(x, Math.cos(a)), z, Math.sin(a)), Y = cross(y, X); site.pieces.push({ pos: add(pos, b.up, size[2] * (b.on === 'land' ? 0.32 : 0.1)), turn: quat(X, Y, y), size, seed: Math.random(), tint: i % 3 === 2 ? [0.2, 0.21, 0.22] : b.paint }); }
    if (b.on === 'water') { // A crown of water, a slower cloud of spray along the surface, and a second column where the hole closes.
      times(26, () => { const o = this.out(b.up, 1); this.puff('water', add(b.at, o, rnd(0, 1.6) * S), add(add(scale(o, rnd(2, 6.5) * Math.sqrt(S)), b.up, rnd(6, 15.5) * Math.sqrt(S)), b.vel, 0.12), { life: rnd(1.5, 2.6) * S ** 0.25, size: rnd(0.55, 1) * S, grow: 1.5 * S, col: [0.56, 0.62, 0.66], alpha: 0.8, fall: 9.8, drag: 0.25, spin: 0, turn: 0 }); });
      times(14, () => { const o = this.out(b.up, 0.9); this.puff('smoke', add(b.at, o, rnd(0.5, 2) * S), add(scale(o, rnd(6, 13) * Math.sqrt(S)), b.vel, 0.1), { life: rnd(2, 3.6), size: 1.1 * S, grow: 2.3 * S, col: [0.56, 0.61, 0.64], alpha: 0.42, rise: 0.1, carry: 0.6, drag: 1.9 }); }); return;
    }
    // A flash, a ball of burning fuel that turns to black smoke, dust along the ground, and burning bits that trail smoke.
    this.puff('flash', add(b.at, b.up, S), [0, 0, 0], { life: 0.22, size: 15 * S }); const drift = scale(b.vel, 0.16);
    times(30, (i) => { const o = this.out(b.up, i % 3 ? 0.35 : 0.9), k = rnd(0.02, 0.05); this.puff('blast', add(add(b.at, o, rnd(0, 1.8) * S), b.up, 0.5 * S), add(add(drift, o, rnd(3, 13) * Math.sqrt(S)), b.up, rnd(1, 5) * Math.sqrt(S)), { life: rnd(1.1, 2.7) * S ** 0.25, size: rnd(1.2, 1.9) * S, grow: rnd(1.9, 3.1) * S, col: [k, k, k], alpha: 1, warm: 0.3, rise: 4 * Math.sqrt(S), carry: 0.5, drag: 1.9 }); });
    times(12, () => { const o = this.out(b.up, 1); this.puff('smoke', add(b.at, o, rnd(1, 2.5) * S), add(scale(o, rnd(9, 17) * Math.sqrt(S)), drift), { life: rnd(2, 4), size: S, grow: 2.4 * S, col: [0.4, 0.34, 0.26], alpha: 0.45, rise: 0.4, carry: 0.7, drag: 1.8 }); });
    times(8, () => site.chunks.push({ pos: add(b.at, b.up, S), vel: add(add(scale(drift, 1.4), this.out(b.up, 0.5), rnd(9, 19) * Math.sqrt(S)), b.up, rnd(6, 13) * Math.sqrt(S)), due: 0 }));
    for (let i = 0; i < 7; i++) site.spots.push(i ? down(2.6 * S, rnd(0, 3) * S * (i % 2)) : b.at);
  }
  /** Lays the soot over the slope of the ground. Foam lies flat. */
  private lay(s: Site, patch: Patch, wide: number, ground: (lat: number, lon: number) => number): void {
    const g = patch.mesh.geometry, p = g.getAttribute('position') as THREE.BufferAttribute, xy = g.getAttribute('flat2') as THREE.BufferAttribute, e = norm(cross(Math.abs(s.up[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], s.up)), n = cross(s.up, e); for (let i = 0; i < p.count; i++) { let q = add(add(s.at, e, xy.getX(i) * wide), n, xy.getY(i) * wide); if (s.on === 'land') { const l = ecefToLla(q); q = llaToEcef(l.lat, l.lon, ground(l.lat, l.lon) + 0.06); } const d = sub(q, s.at); p.setXYZ(i, d[0], d[1], d[2]); } p.needsUpdate = true;
  }

  private burn(s: Site, dt: number, rain: number): void {
    const S = s.size, few = light.on ? 0.5 : 1; s.age += dt; const t = s.age, left = clamp(1 - t / s.smoke, 0, 1);
    if (s.on === 'water') {
      if (s.again && t > s.again) { s.again = 0; for (let i = 0; i < 9 * few; i++) this.puff('water', add(s.at, this.out(s.up, 1), rnd(0, 0.7) * S), add(scale(this.out(s.up, 1), rnd(0, 2.2) * Math.sqrt(S)), s.up, rnd(9, 15.5) * Math.sqrt(S)), { life: rnd(1.7, 2.7) * S ** 0.25, size: 0.7 * S, grow: 1.5 * S, col: [0.58, 0.64, 0.68], alpha: 0.85, fall: 9.8, drag: 0.2, spin: 0, turn: 0 }); }
      // Air that comes up while it sinks.
      const boil = s.calm ? smoothstep(20, 40, t) * (1 - smoothstep(52, 62, t)) : smoothstep(1, 2.5, t) * (1 - smoothstep(10, 15, t)); s.boil += dt * boil * 7 * few; while (s.boil > 1) { s.boil--; this.puff('smoke', add(s.at, this.out(s.up, 1), rnd(0, 2.4) * S), scale(s.up, rnd(0.5, 1.8)), { life: rnd(0.6, 1.2), size: 0.35 * S, grow: 1.1 * S, col: [0.58, 0.63, 0.66], alpha: 0.4, fall: 1.5, drag: 1 }); }
      const spread = 0.35 + 0.65 * (1 - Math.exp(-t / (s.calm ? 6 : 1.6))) + 0.012 * t; s.patch.how.value.x = spread; s.patch.how.value.y = (s.calm ? 0.55 * smoothstep(0, 5, t) : smoothstep(0, 0.5, t)) * smoothstep(0, 0.55, left); return;
    }
    s.patch.how.value.y = smoothstep(0.1, 0.8, t); const fire = burning(t, s.smoke, rain);
    for (const c of s.chunks) { c.vel = add(scale(c.vel, Math.exp(-0.25 * dt)), s.up, -9.8 * dt); c.pos = add(c.pos, c.vel, dt); if (t < 1.7 && (c.due -= dt) < 0) { c.due = 0.045 / few; const k = rnd(0.05, 0.09); this.puff(t < 0.7 ? 'blast' : 'smoke', c.pos, scale(c.vel, 0.12), { life: rnd(0.7, 1.4), size: 0.22 * S, grow: 0.85 * S, col: [k, k, k], alpha: 0.6 * (1 - t / 2), rise: 0.6, carry: 0.6, drag: 1.5 }); } }
    if (fire > 0.02 && s.spots.length) { s.flame += dt * 20 * few * (0.4 + 0.6 * fire); while (s.flame > 1) { s.flame--; const i = Math.floor(Math.random() ** 1.5 * s.spots.length), big = (i ? 0.62 : 1) * (0.45 + 0.55 * fire); this.puff('flame', add(add(s.spots[i], this.out(s.up, 1), rnd(0, 0.7) * S), s.up, 0.1 * S), scale(s.up, rnd(0.8, 2) * Math.sqrt(S)), { life: rnd(0.45, 0.9) * S ** 0.2, size: rnd(0.8, 1.35) * S * big, grow: 0.35 * S, alpha: 0.95, rise: 3.4 * Math.sqrt(S), carry: 0.4, drag: 2, spin: 0, turn: 0 }); } }
    // Oil smoke, thick and black at first, thinner and greyer as the fire dies. Rain turns part of it to steam.
    const thick = left > 0 ? (0.25 + 0.75 * fire) * smoothstep(0, 0.12, left) : 0; s.plume += dt * thick * 6.5 * (light.on ? 0.6 : 1); while (s.plume > 1) { s.plume--; const g = lerp(0.035, 0.2, (1 - fire) * 0.8 + 0.35 * rain) + rnd(0, 0.03), i = Math.floor(Math.random() * Math.min(4, s.spots.length)); this.puff('smoke', add(add(s.spots[i], this.out(s.up, 1), rnd(0, 0.8) * S), s.up, rnd(0.6, 1.3) * S), scale(s.up, rnd(2, 4) * Math.sqrt(S)), { life: rnd(6.5, 10) * clamp(s.smoke / 30, 0.45, 1.1), size: 0.95 * S, grow: rnd(1.5, 2.2) * S, col: [g, g, g * 1.04], alpha: lerp(0.4, 0.78, fire) * (1 - 0.3 * rain), warm: 0.85 * fire, rise: rnd(3.2, 4.8) * Math.sqrt(S), carry: 0.85, drag: 0.8 }); }
  }

  /** `up` points away from the ground at the camera, and `floor` is the height of the ground at the site compared with the camera, in metres. */
  update(dt: number, cam: V3, up: V3, wind: V3, rain: number): void {
    if (dt) for (const s of this.sites) this.burn(s, dt, rain); const first = this.sites[0]; this.floor.value = first ? dot(sub(first.at, cam), up) : -1e4;
    let kept = 0; for (const b of this.puffs) if ((b.age += dt) < b.life) this.puffs[kept++] = b; this.puffs.length = kept;
    for (const b of this.puffs) { const k = 1 - Math.exp(-b.drag * dt); for (let i = 0; i < 3; i++) { b.vel[i] += (wind[i] * b.carry + up[i] * b.rise - b.vel[i]) * k - up[i] * b.fall * dt; b.pos[i] += b.vel[i] * dt; } b.spin += b.turn * dt; b.warm *= Math.exp(-dt * 0.9); b.far = (b.pos[0] - cam[0]) ** 2 + (b.pos[1] - cam[1]) ** 2 + (b.pos[2] - cam[2]) ** 2; }
    this.puffs.sort((a, b) => b.far - a.far); const A = this.at.array as Float32Array, H = this.how.array as Float32Array, C = this.col.array as Float32Array, V = this.vel.array as Float32Array;
    this.puffs.forEach((b, n) => { const j = n * 4, u = b.age / b.life, fade = b.kind === 3 ? (1 - u) ** 2 : Math.min(1, u * (b.kind === 1 ? 7 : 14)) * (b.kind === 1 ? (1 - u) ** 0.9 : Math.min(1, (1 - u) * 2.4)); for (let i = 0; i < 3; i++) { A[j + i] = b.pos[i] - cam[i]; C[j + i] = b.col[i]; V[n * 3 + i] = b.vel[i]; } A[j + 3] = b.size + b.grow * Math.sqrt(b.age); H[j] = b.kind + clamp(b.warm, 0, 0.98); H[j + 1] = b.spin; H[j + 2] = u; H[j + 3] = b.seed; C[j + 3] = b.alpha * fade; });
    this.send(this.g, this.puffs.length, [this.at, this.how, this.col, this.vel]); this.mesh.visible = this.puffs.length > 0;
    for (const s of this.sites) { const on = s.patch.how.value.y > 0.01; s.patch.mesh.visible = on; if (on) s.patch.at.value.set(s.at[0] - cam[0], s.at[1] - cam[1], s.at[2] - cam[2]); }
    let n = 0; const P = this.bAt.array as Float32Array, T = this.bTurn.array as Float32Array, Z = this.bHow.array as Float32Array, D = this.bTint.array as Float32Array; for (const s of this.sites) for (const p of s.pieces) { if (n >= PIECES) break; const /* Black with soot soon after the fire starts. */ burnt = s.on === 'land' ? 1 - 0.8 * smoothstep(0.2, 3.5, s.age) : 1, bob = s.on === 'water' ? Math.sin(s.age * 1.4 + p.seed * 9) * 0.05 - 0.4 * smoothstep(s.smoke * 0.6, s.smoke, s.age) : 0; for (let i = 0; i < 3; i++) { P[n * 3 + i] = p.pos[i] + s.up[i] * bob - cam[i]; D[n * 3 + i] = p.tint[i] * burnt; } T.set(p.turn, n * 4); Z.set([...p.size, p.seed], n * 4); n++; }
    this.send(this.bg, n, [this.bAt, this.bTurn, this.bHow, this.bTint]); this.bits.visible = n > 0;
    this.flicker += dt; const lit = this.sites.find((s) => s.on === 'land'), k = lit ? Math.max(burning(lit.age, lit.smoke, rain), 2.2 * Math.exp(-lit.age * 1.6)) : 0; this.glow.k = k * (0.86 + 0.1 * Math.sin(this.flicker * 17) + 0.08 * Math.sin(this.flicker * 29.3 + 1)) * (lit ? Math.sqrt(lit.size) : 0); if (lit) this.glow.at = add(lit.at, lit.up, 2.6 * lit.size);
    const Q = this.pool; if ((Q.mesh.visible = !!lit && this.glow.k > 0.01 && shared.uDark.value > 0.02)) { Q.how.value.set(1, 0.42 * this.glow.k, 0, 0); Q.at.value.set(lit!.at[0] - cam[0], lit!.at[1] - cam[1], lit!.at[2] - cam[2]); }
  }
  /** Follows an aircraft that drifts on the water. */ follow(at: V3): void { if (this.sites[0]?.calm) this.sites[0].at = at; }
  private send(g: THREE.InstancedBufferGeometry, n: number, all: THREE.InstancedBufferAttribute[]): void { g.instanceCount = n; if (n) for (const a of all) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; } }
}
/** The turn that lays x, y and z along these three. */
const quat = (x: V3, y: V3, z: V3): [number, number, number, number] => { const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z))); return [q.w, q.x, q.y, q.z]; };
