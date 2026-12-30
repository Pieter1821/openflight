import * as THREE from 'three';
import { add, clamp, scale, type V3 } from '../sim/geo.ts';
import { GLOW_LAYER, overSky, pick } from './shared.ts';

type Kind = 'smoke' | 'spark' | 'debris' | 'trail' | 'feather';
interface Bit { kind: number; pos: V3; vel: V3; age: number; life: number; size: number; grow: number; spin: number; turn: number; col: [number, number, number]; alpha: number; fall: number; drag: number; /** Half the length of a trail, and which way it runs. */ long: number; dir: V3 | null; /** Fades within this many metres of your eyes, so nothing blots out the view. */ shy: number }
const MAX = 420, KIND: Record<Kind, number> = { smoke: 0, spark: 1, debris: 2, trail: 3, feather: 2.3 };
export type Ground = 'runway' | 'land' | 'water';
const DUST: Record<Ground, [number, number, number]> = { runway: [0.42, 0.41, 0.4], land: [0.5, 0.42, 0.31], water: [0.86, 0.9, 0.93] };

const VS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 position; in vec4 at; in vec4 col; in vec4 how; in vec3 vel; uniform mat4 viewMatrix,projectionMatrix; uniform vec3 uUp; uniform float uFloor; out vec2 p; out vec4 c; flat out float k; out float high;
void main(){ p=position.xy; c=col; k=how.x; vec4 v=viewMatrix*vec4(at.xyz,1.); float s=sin(how.y),q=cos(how.y); vec2 o=mat2(q,s,-s,q)*p*at.w;
  if(k>.5&&k<1.5){ vec3 w=(viewMatrix*vec4(vel,0.)).xyz; vec2 d=w.xy; float l=length(d); d=l>1e-3?d/l:vec2(1.,0.); o=d*p.x*(at.w+l*.018)+vec2(-d.y,d.x)*p.y*at.w; }
  if(k>2.5){ vec2 d=(viewMatrix*vec4(vel,0.)).xy; float l=length(d); d=l>1e-3?d/l:vec2(1.,0.); o=d*p.x*max(how.z*min(l,1.),at.w)+vec2(-d.y,d.x)*p.y*at.w; }
  else if(k>1.5) o.y*=.35+.65*abs(cos(how.y*1.7)); v.xy+=o; high=(dot(at.xyz+vec3(o,0.)*mat3(viewMatrix),uUp)-uFloor)/max(at.w,.01); gl_Position=projectionMatrix*v; }`;
const FS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec2 p; in vec4 c; flat in float k; in float high; out vec4 o; uniform vec3 uSun,uUp,uSkyIrr; uniform float uSunE;
void main(){ float r=length(p); if(k>.5&&k<1.5){ float a=(1.-smoothstep(.2,1.,r))*c.a; o=vec4(c.rgb*a*14.,0.); return; }
  vec3 lit=c.rgb*.3183*(uSunE*.6*max(0.,dot(uSun,uUp)+.12)+uSkyIrr); if(k>1.5&&k<2.5){ if(k>2.1&&abs(p.y)>.3*(1.-p.x*p.x)*(1.+.4*p.x)) discard; o=vec4(lit*(.7+.5*p.y),1.)*c.a; return; }
  if(k>2.5) r=length(vec2(p.x*p.x,p.y));
  /* Fades out just above the ground, so no hard line shows where it meets the surface. */
  float a=c.a*pow(max(0.,1.-r*r),1.4)*smoothstep(0.,.55,high); if(a<.004) discard; o=vec4(lit*(1.+.25*p.y)*a,a); }`;

/** Sparks, dust, smoke and loose bits. Everything is one draw call, and nothing here affects the flight or other pilots. */
export class Effects {
  readonly mesh: THREE.Mesh; private g = new THREE.InstancedBufferGeometry(); private bits: Bit[] = []; private floor = { value: 0 };
  private at = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); private col = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); private how = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4); private vel = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
  constructor() {
    this.g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); this.g.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [n, a] of [['at', this.at], ['col', this.col], ['how', this.how], ['vel', this.vel]] as const) { a.setUsage(THREE.DynamicDrawUsage); this.g.setAttribute(n, a); }
    this.mesh = new THREE.Mesh(this.g, overSky(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide, uniforms: { ...pick('uSun', 'uUp', 'uSkyIrr', 'uSunE'), uFloor: this.floor } }), false, true)); this.mesh.layers.set(GLOW_LAYER);
    this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5;
  }
  /** Only the part in use is sent to the graphics chip. */ private sent = [this.at, this.col, this.how, this.vel];
  get count(): number { return this.bits.length; }
  private add(kind: Kind, pos: V3, vel: V3, o: Partial<Bit>): void { if (this.bits.length >= MAX) this.bits.shift(); this.bits.push({ kind: KIND[kind], pos: [...pos], vel: [...vel], age: 0, life: 1, size: 0.3, grow: 0, spin: Math.random() * 6, turn: 0, col: [1, 1, 1], alpha: 1, fall: 0, drag: 1, long: 0, dir: null, shy: 0, ...o }); }
  private near(p: V3, r: number): V3 { return [p[0] + (Math.random() - 0.5) * r, p[1] + (Math.random() - 0.5) * r, p[2] + (Math.random() - 0.5) * r]; }

  sparks(p: V3, v: V3, up: V3, n: number): void { for (let i = 0; i < n; i++) this.add('spark', this.near(p, 0.3), add(add(scale(v, 0.35 + Math.random() * 0.4), this.near([0, 0, 0], 9)), up, 1 + Math.random() * 5), { life: 0.25 + Math.random() * 0.6, size: 0.025 + Math.random() * 0.03, col: [1, 0.52 + Math.random() * 0.25, 0.16], fall: 9.8, drag: 0.8 }); }
  puff(p: V3, v: V3, up: V3, n: number, on: Ground, size = 1): void { for (let i = 0; i < n; i++) this.add('smoke', this.near(p, size), add(add(scale(v, 0.12 + Math.random() * 0.2), this.near([0, 0, 0], 4 * size)), up, (on === 'water' ? 5 : 1.2) * Math.random() * size), { life: 0.9 + Math.random() * 1.1, size: 0.35 * size, grow: 2.2 * size, turn: Math.random() - 0.5, col: DUST[on], alpha: on === 'water' ? 0.6 : 0.4, fall: on === 'water' ? 5 : -0.3, drag: 1.8 }); }
  /** Fuel in the air behind a wing: white, thin, and soon gone. */
  leak(p: V3, dir: V3, run: number, k: number, n: number, stay: number): void { for (let i = 0; i < n; i++) this.add('trail', this.near(add(p, dir, (run * (i + 0.5)) / n), 0.05 * k), [0, 0, 0], { life: (0.45 + 0.35 * k + Math.random() * 0.3) * stay, size: 0.11 * k, grow: 0.42 * k, col: [0.86, 0.88, 0.9], alpha: 0.2, fall: 0, long: (run / n) * 1.6, dir, shy: 9 + 3 * k }); }
  /** Feathers and down, left behind in the air. */
  feathers(p: V3, v: V3, up: V3, n: number, col: [number, number, number]): void { for (let i = 0; i < n; i++) this.add('feather', this.near(p, 0.5), add(add(scale(v, 0.25 + Math.random() * 0.4), this.near([0, 0, 0], 5)), up, Math.random() * 2), { life: 1.2 + Math.random() * 1.8, size: 0.05 + Math.random() * 0.09, turn: (Math.random() - 0.5) * 16, col, fall: 1.6, drag: 1.9 }); for (let i = 0; i < 3; i++) this.add('smoke', this.near(p, 0.4), add(scale(v, 0.4), this.near([0, 0, 0], 2)), { life: 0.5 + Math.random() * 0.5, size: 0.12, grow: 0.7, turn: 1, col: [0.5 + col[0] * 0.5, 0.5 + col[1] * 0.5, 0.5 + col[2] * 0.5], alpha: 0.3, fall: 0, drag: 1.6 }); }
  /** Water thrown up behind the wheels on a wet runway. */
  spray(p: V3, v: V3, up: V3, thick: number, size: number): void { this.add('smoke', this.near(p, 0.4 * size), add(add(scale(v, 0.35 + Math.random() * 0.25), this.near([0, 0, 0], 3 * size)), up, (1 + Math.random() * 2.2) * size), { life: 0.5 + Math.random() * 0.5, size: 0.28 * size, grow: 2.1 * size, turn: Math.random() - 0.5, col: [0.8, 0.84, 0.88], alpha: 0.34 * thick, fall: 3, drag: 1.4 }); }
  /** A hull that ploughs through water: a white wall on both sides and foam behind it. */
  plough(p: V3, v: V3, right: V3, up: V3, k: number): void { for (const s of [-1, 1]) for (let i = 0; i < 2; i++) this.add('smoke', this.near(add(p, right, s * 0.5 * k), 0.5 * k), add(add(add(scale(v, 0.45 + Math.random() * 0.3), right, s * (3 + Math.random() * 4.5) * k), up, (2.2 + Math.random() * 3.4) * Math.sqrt(k)), this.near([0, 0, 0], 1.5)), { life: 0.7 + Math.random() * 0.8, size: 0.3 * k, grow: 1.7 * k, turn: Math.random() - 0.5, col: [0.86, 0.9, 0.93], alpha: 0.62, fall: 6.5, drag: 1.1 }); }
  /** Fine spray that a low aircraft lifts off the water. */
  mist(p: V3, v: V3, up: V3, thick: number, size: number): void { for (let i = 0; i < 3; i++) this.add('smoke', this.near(p, 1.6 * size), add(add(scale(v, 0.1 + Math.random() * 0.3), this.near([0, 0, 0], 3.5 * size)), up, (0.6 + Math.random() * 2.6) * size), { life: 0.45 + Math.random() * 0.7, size: 0.1 * size, grow: (0.7 + Math.random() * 1.5) * size, turn: Math.random() * 2 - 1, col: [0.84, 0.88, 0.92], alpha: 0.13 * thick, fall: 2.5, drag: 2 }); }
  /** A thin stretch of exhaust haze left hanging behind a jet. `run` is how far it flew since the last one, in metres. */
  trail(p: V3, dir: V3, run: number, thick: number, white = false): void { this.add('trail', p, [0, 0, 0], { life: white ? 0.7 : 1.5, size: white ? 0.07 : 0.24, grow: white ? 0.12 : 0.75, col: white ? [0.92, 0.94, 0.97] : [0.24, 0.24, 0.25], alpha: thick, fall: 0, long: run * 0.95, dir }); }
  /** Smoke from a failing engine, laid along the stretch just flown so it reads as one plume. `back` is how far, in metres. */
  fumes(p: V3, dir: V3, back: number, v: V3, n: number): void { for (let i = 0; i < n; i++) { const g = 0.28 + Math.random() * 0.12; this.add('smoke', this.near(add(p, dir, (back * (i + Math.random())) / n), 0.12), add(scale(v, 0.1), this.near([0, 0, 0], 1.6)), { life: 0.8 + Math.random() * 0.8, size: 0.45, grow: 2.3, turn: Math.random() - 0.5, col: [g * 0.42, g * 0.42, g * 0.45], alpha: 0.42, fall: 0, drag: 0.6 }); } }
  /** A wisp of cloud over the wing in a hard turn. It is gone almost at once. */
  vapour(p: V3, v: V3, thick: number): void { this.add('smoke', p, scale(v, 0.93), { life: 0.16, size: 0.5, grow: 1.6, turn: 2, col: [0.93, 0.95, 0.98], alpha: thick, fall: 0, drag: 0 }); }
  /** One short burst: a dark cloud, dust from the ground and a few loose panels. Gone within about three seconds. */
  burst(p: V3, v: V3, up: V3, on: Ground, size: number, paint: [number, number, number]): void {
    this.puff(p, v, up, 34, on, 1.6 * size); if (on !== 'water') this.sparks(p, v, up, 50);
    for (let i = 0; i < 26; i++) { const k = 0.1 + Math.random() * 0.13; this.add('smoke', this.near(p, 2.5 * size), add(add(scale(v, 0.15 + Math.random() * 0.15), this.near([0, 0, 0], 9 * size)), up, 2 + Math.random() * 7), { life: 1.6 + Math.random() * 1.5, size: 0.9 * size, grow: 3 * size, turn: Math.random() - 0.5, col: [k, k, k * 1.05], alpha: 0.62, fall: -1.2, drag: 1.3 }); }
    for (let i = 0; i < 18; i++) this.add('debris', this.near(p, 1.5 * size), add(add(scale(v, 0.3 + Math.random() * 0.4), this.near([0, 0, 0], 16)), up, 4 + Math.random() * 9), { life: 1.8 + Math.random() * 1.2, size: (0.1 + Math.random() * 0.22) * size, turn: (Math.random() - 0.5) * 22, col: i % 3 ? paint : [0.2, 0.21, 0.22], fall: 9.8, drag: 0.35 });
  }

  /** `floor` is the height of the ground compared with the camera, in metres. */
  update(dt: number, cam: V3, up: V3, floor: number): void {
    this.floor.value = floor;
    let n = 0; const A = this.at.array as Float32Array, C = this.col.array as Float32Array, H = this.how.array as Float32Array, W = this.vel.array as Float32Array;
    let kept = 0; for (const b of this.bits) if ((b.age += dt) < b.life) this.bits[kept++] = b; this.bits.length = kept;
    for (const b of this.bits) {
      const k = Math.exp(-b.drag * dt); for (let i = 0; i < 3; i++) { b.vel[i] = b.vel[i] * k - up[i] * b.fall * dt; b.pos[i] += b.vel[i] * dt; } b.spin += b.turn * dt; const u = b.age / b.life, fade = b.kind === 1 || (b.kind >= 2 && b.kind < 3) ? clamp((1 - u) * 3, 0, 1) : Math.min(1, u * (b.kind === 3 ? 50 : 9)) * (1 - u) ** 1.3;
      const j = n * 4, d = b.dir ?? b.vel; for (let i = 0; i < 3; i++) { A[j + i] = b.pos[i] - cam[i]; C[j + i] = b.col[i]; W[n * 3 + i] = d[i]; } A[j + 3] = b.size + b.grow * Math.sqrt(b.age); C[j + 3] = b.alpha * fade * (b.shy ? clamp(Math.hypot(A[j], A[j + 1], A[j + 2]) / b.shy - 0.4, 0, 1) : 1); H[j] = b.kind; H[j + 1] = b.spin; H[j + 2] = b.long; n++;
    }
    this.g.instanceCount = n; this.mesh.visible = n > 0; if (n) for (const a of this.sent) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
  }
}
