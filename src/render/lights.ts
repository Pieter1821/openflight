import * as THREE from 'three';
import type { AircraftType } from '../sim/types.ts';
import { GLOW_LAYER, overSky, pick } from './shared.ts';

/** Which lights are on. The three steady ones on the wingtips and the tail always are. */
export interface Lit { beacon: boolean; strobe: boolean; landing: boolean; taxi: boolean }
export const DARK: Lit = { beacon: false, strobe: false, landing: false, taxi: false };
/** The pilot's routine: beacon while the engine runs, taxi light on the way to the runway, strobes and landing lights from the runway on, and landing lights off above 10,000 ft. */
export function litBy(s: { engine: boolean; taxiing: boolean; height: number }): Lit { return { beacon: s.engine, strobe: s.engine && !s.taxiing, landing: s.engine && !s.taxiing && s.height < 3048, taxi: s.engine && s.taxiing }; }

type At = [x: number, y: number, z: number];
/** Where the lights sit, in body axes: x forward, y right, z down. */
export interface Spots { left: At; right: At; tail: At; beacons: At[]; landing: At[]; taxi: At }
/** Finds those places on the drawn shape, so no light floats beside it. */
export function spotsOf(T: AircraftType, p: { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number }): Spots {
  const NOWHERE: At = [0, 0, 0], W = T.wing, near = T.size * 0.6 + 0.3, far = (ok: (x: number, y: number, z: number) => boolean, score: (x: number, y: number, z: number) => number): At => { let top = -Infinity, best: At = NOWHERE; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); if (!ok(x, y, z)) continue; const n = score(x, y, z); if (n > top) { top = n; best = [x, y, z]; } } return best; };
  const all = () => true, mid = (x: number, y: number) => Math.abs(y) < 0.4 && Math.abs(x - W.x) < near, up = (a: At, by: number): At => [a[0], a[1], a[2] + by], G = T.gear, root = T.deck ? 2.4 : T.combat ? 1.3 : W.half * 0.42;
  return {
    left: far(all, (x, y) => -y + x * 0.05), right: far(all, (x, y) => y + x * 0.05), tail: far((_, y) => Math.abs(y) < 0.5, (x) => -x),
    // Small aircraft carry one beacon on top of the fin, the others one on the back and one on the belly.
    beacons: T.deck || T.combat ? [up(far(mid, (_x, _y, z) => -z), -0.05), up(far(mid, (_x, _y, z) => z), 0.05)] : [up(far(all, (_x, _y, z) => -z), -0.05)],
    // On the front edge of the wing. Some wings have few corners there, so it looks wider until it finds one.
    landing: [-1, 1].map((s) => [0.3, 0.6, 1.2, 2.4].map((k) => far((x, y) => Math.abs(y - root * s) < k * T.size && y * s > 0.5 && x < W.x + W.root, (x) => x)).find((a) => a !== NOWHERE) ?? NOWHERE), taxi: G.nose > G.main ? [G.nose + 0.15, 0, G.noseZ * 0.62] : [T.body[0][0], 0, 0.3],
  };
}

const KIND = { steady: 0, beacon: 1, strobe: 2, landing: 3, taxi: 4 } as const;
/** `aim` is where a light shines and the cosine of how far to the side you still see it. `how` is its kind, its size in metres and its place in the rhythm. */
export const LAMP_VS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec3 position; in vec3 col; in vec4 aim; in vec3 how; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform vec4 uOn; uniform vec3 uSelf; uniform float uPx,uDark,uTime,uHaze,uMist; out vec3 vC; flat out float vCore;
void main(){
  vec4 w=modelMatrix*vec4(position,1.), v=viewMatrix*w; float d=max(length(v.xyz),.1), k=how.x, t, gain=smoothstep(aim.w-.12,aim.w+.12,dot(-w.xyz/d,mat3(modelMatrix)*aim.xyz)/length(modelMatrix[0].xyz));
  /* You mostly see your own aircraft from behind, where its red and green would be hidden. */
  if(k<.5) gain=max(gain,uSelf.y)*mix(.2,1.,uDark);
  else if(k<1.5){ t=fract(uTime*.75+how.z+uSelf.x); gain*=uOn.x*smoothstep(0.,.05,t)*(1.-smoothstep(.12,.26,t))*mix(.5,1.,uDark); }
  else if(k<2.5){ t=fract(uTime*.8+how.z+uSelf.x); gain*=uOn.y*(step(t,.045)+step(.13,t)*step(t,.175))*mix(.6,1.,uDark); }
  else gain*=(k<3.5?uOn.z:uOn.w)*mix(.45,1.,uDark);
  /* Too far to see the lamp itself, it stays a point of light that fades, and shines out long after the aircraft is gone from sight. */
  float px=uPx*how.y/d, show=clamp(px,2.,26.), halo=1.8+2.6*uDark+3.*uMist; gain*=min(1.,pow(px/show,.42))*exp(-d*uHaze*(.000022+.0009*uMist));
  vC=col*gain; vCore=1./halo; v.xyz*=1.-min(.5,uSelf.z/d); gl_Position=projectionMatrix*v; gl_PointSize=show*halo; if(gain<.003) gl_Position=vec4(2.,2.,2.,1.); }`;
export const LAMP_FS = `precision highp float; precision highp sampler2D; in vec3 vC; flat in float vCore; out vec4 o; void main(){ float r=length(gl_PointCoord-.5)*2.; if(r>1.) discard; float a=exp(-r*r/(vCore*vCore)*2.2), g=1.-r; o=vec4(vC*(a+.05*g*g*g),1.); }`;
export const LAMP_SHADERS: [string, string][] = [[LAMP_VS, LAMP_FS]];

/** Set by the world each frame: pixels per radian, and how deep the camera is in cloud. */
export const lampView = { uPx: { value: 1000 }, uMist: { value: 0 } };

export function lampShape(T: AircraftType, s: Spots): THREE.BufferGeometry {
  const at: number[] = [], col: number[] = [], aim: number[] = [], how: number[] = [], big = Math.max(1, T.size * 0.55), add = (p: At, c: At, kind: number, size: number, to: At = [1, 0, 0], cone = -2, beat = 0) => { at.push(...p); col.push(...c); aim.push(...to, cone); how.push(kind, size * big, beat); };
  // Red on the left and green on the right, from straight ahead to a little past the wing. White fills in behind.
  const side = Math.cos(0.96), out = Math.sin(0.96); add(s.left, [5, 0.12, 0.06], KIND.steady, 0.07, [side, -out, 0], 0.57); add(s.right, [0.05, 4, 0.9], KIND.steady, 0.07, [side, out, 0], 0.57); add(s.tail, [3, 3, 2.8], KIND.steady, 0.06, [-1, 0, 0], 0.34);
  s.beacons.forEach((b, i) => add(b, [9, 0.35, 0.12], KIND.beacon, 0.13, [0, 0, i ? 1 : -1], -0.35, i * 0.5));
  for (const p of [s.left, s.right]) add(p, [11, 11.5, 13], KIND.strobe, 0.15);
  for (const p of s.landing) add(p, [9, 8.6, 7.6], KIND.landing, 0.2, [1, 0, 0.08], 0.86); add(s.taxi, [5, 4.7, 4], KIND.taxi, 0.13, [1, 0, 0.1], 0.72);
  const g = new THREE.BufferGeometry(); for (const [name, list, n] of [['position', at, 3], ['col', col, 3], ['aim', aim, 4], ['how', how, 3]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(list, n)); return g;
}

/** All lights of one aircraft, in one draw. `own` is the aircraft you fly. */
export class Lamps {
  readonly mesh: THREE.Points; private on = new THREE.Vector4();
  constructor(T: AircraftType, shape: THREE.BufferGeometry, own = false) {
    // Each aircraft keeps its own rhythm, or a busy field would blink as one.
    this.mesh = new THREE.Points(shape, overSky(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: LAMP_VS, fragmentShader: LAMP_FS, uniforms: { ...pick('uDark', 'uTime', 'uHaze'), ...lampView, uOn: { value: this.on }, uSelf: { value: new THREE.Vector3(own ? 0 : Math.random(), own ? 0.45 : 0, 0.3 * T.size) } } }), true));
    this.mesh.layers.set(GLOW_LAYER); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
  }
  set(l: Lit): void { this.on.set(+l.beacon, +l.strobe, +l.landing, +l.taxi); }
  /** The shape belongs to every aircraft of the type, so only the paint goes. */
  dispose(): void { (this.mesh.material as THREE.Material).dispose(); this.mesh.removeFromParent(); }
}
