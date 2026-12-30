import * as THREE from 'three';
import { SPECIES, type BirdKind, type Flock } from '../game/birds.ts';
import { clamp, type V3 } from '../sim/geo.ts';
import { GROUND_VS, groundUniforms } from './groundLight.ts';
import { GLOW_LAYER, overSky, pick } from './shared.ts';

const MAX = 420, PAINT: Record<BirdKind, [V3, V3]> = { gull: [[0.8, 0.82, 0.84], [0.3, 0.32, 0.35]], goose: [[0.3, 0.25, 0.2], [0.1, 0.085, 0.07]], crow: [[0.035, 0.036, 0.042], [0.02, 0.02, 0.026]], starling: [[0.045, 0.04, 0.05], [0.03, 0.028, 0.034]] };
/** Body, tail and two wings that bend at the wrist, one metre across. x is ahead, y right, z up. */
function shape(): THREE.BufferGeometry {
  const p: number[] = [], tip: number[] = [], v = (x: number, y: number, z: number, t = 0) => { p.push(x, y, z); tip.push(t); return p.length / 3 - 1; }, ix: number[] = [], ring = (x: number, r: number) => [v(x, 0, r), v(x, r * 0.9, 0), v(x, 0, -r), v(x, -r * 0.9, 0)];
  const beak = v(0.34, 0, 0.005, 0.6), rings = [ring(0.27, 0.035), ring(0.1, 0.062), ring(-0.12, 0.045)], end = v(-0.24, 0, 0); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; ix.push(beak, rings[0][i], rings[0][j]); for (let k = 0; k < 2; k++) ix.push(rings[k][i], rings[k + 1][i], rings[k + 1][j], rings[k][i], rings[k + 1][j], rings[k][j]); ix.push(rings[2][i], end, rings[2][j]); }
  const t0 = v(-0.12, 0, 0.01), t1 = v(-0.38, 0.075, 0.01, 0.5), t2 = v(-0.4, 0, 0.01, 0.5), t3 = v(-0.38, -0.075, 0.01, 0.5); ix.push(t0, t1, t2, t0, t2, t3);
  for (const s of [1, -1]) { const a = v(0.13, 0.03 * s, 0.03), b = v(-0.09, 0.03 * s, 0.02), c = v(0.17, 0.24 * s, 0.03, 0.15), d = v(-0.05, 0.24 * s, 0.02, 0.15), e = v(0.06, 0.41 * s, 0.03, 0.7), f = v(-0.07, 0.37 * s, 0.02, 0.8), g = v(-0.09, 0.5 * s, 0.03, 1); ix.push(a, c, d, a, d, b, c, e, f, c, f, d, e, g, f); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('tip', new THREE.Float32BufferAttribute(tip, 1)); g.setIndex(ix); return g;
}
const VS = GROUND_VS + /* glsl */ `
in vec3 position; in float tip; in vec4 at,go; in vec3 body,wing; uniform mat4 viewMatrix,projectionMatrix; out vec3 vRel,vC,vSun,vSky;
void main(){ vec3 f=normalize(go.xyz), r=normalize(cross(f,uUp)), u=cross(r,f), p=position; float y=abs(p.y), s=sign(p.y);
  /* The arm leads and the hand follows a little later, which is what makes it look like flying. */
  if(y>.025){ float a=sin(go.w)*.62+.12, b=a*.55+sin(go.w-.9)*.75, i=min(y,.24)-.03, o=max(y-.24,0.); p.y=s*(.03+cos(a)*i+cos(b)*o); p.z+=sin(a)*i+sin(b)*o; }
  vRel=at.xyz+(f*p.x+r*p.y+u*p.z)*at.w; vC=mix(body,wing,tip); float cs; vSun=sunFar(vRel,cs); vSky=uSkyIrr*(.6+.4*cs); gl_Position=projectionMatrix*viewMatrix*vec4(vRel,1.); }`;
const FS = GROUND_VS + /* glsl */ `
in vec3 vRel,vC,vSun,vSky; out vec4 o;
void main(){ vec3 n=normalize(cross(dFdx(vRel),dFdy(vRel))); if(dot(n,vRel)>0.) n=-n; float l=dot(n,uSun); /* Light shines through thin wings. */ o=vec4(vC/PI*(vSun*(max(0.,l)+.22*max(0.,-l)+.12)+vSky*(.85+.25*dot(n,uUp))+vec3(.09)*uDark)+vC*lampOn(vRel,n),1.); }`;

/* What a bird leaves on the glass: a pale greasy smear that the wind has drawn upwards, with a few bits of down in it. */
const MARK_VS = /* glsl */ `precision highp float; precision highp sampler2D; in vec3 position; uniform mat4 modelViewMatrix,projectionMatrix; out vec2 p; void main(){ p=position.xy*2.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;
const MARK_FS = /* glsl */ `
precision highp float; precision highp sampler2D; in vec2 p; out vec4 o; uniform sampler2D uGround; uniform vec3 uSkyIrr,uSun,uUp; uniform float uSunE,uK,uSeed;
void main(){ vec2 q=p; float n=texture(uGround,q*.16+uSeed).a, m=texture(uGround,vec2(q.x*1.1,q.y*.09)+uSeed*3.).a, r=length(vec2(q.x,q.y+.35)*vec2(1.5,1.7)); float hit=1.-smoothstep(.22,.62,r+(n-.5)*.7), run=smoothstep(.45,.8,m)*(1.-smoothstep(.05,.42+.25*n,abs(q.x)))*smoothstep(-.45,-.1,q.y)*(1.-smoothstep(.1,1.,q.y));
  float fl=smoothstep(.78,.9,texture(uGround,q*.62+uSeed*7.).a)*(1.-smoothstep(.3,.95,length(q))), a=clamp(hit*(.34+.4*n)+run*.42+fl*.5,0.,.78)*uK*(1.-smoothstep(.75,1.,length(q))); if(a<.01) discard; vec3 L=.3183*(uSunE*.5*max(0.,dot(uSun,uUp)+.1)+uSkyIrr); o=vec4(mix(vec3(.46,.43,.38),vec3(.72,.7,.66),fl)*L*a,a); }`;
export const BIRD_SHADERS: [string, string][] = [[VS, FS], [MARK_VS, MARK_FS]];

/** Every bird in one draw call. Far away they stay just big enough to notice in time. */
export class BirdView {
  readonly mesh: THREE.Mesh; private g = new THREE.InstancedBufferGeometry(); private at: THREE.InstancedBufferAttribute; private go: THREE.InstancedBufferAttribute; private body: THREE.InstancedBufferAttribute; private wing: THREE.InstancedBufferAttribute;
  constructor() {
    const s = shape(); for (const n of ['position', 'tip']) this.g.setAttribute(n, s.getAttribute(n)); this.g.setIndex(s.getIndex()); const buf = (n: string, size: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX * size), size); a.setUsage(THREE.DynamicDrawUsage); this.g.setAttribute(n, a); return a; }; this.at = buf('at', 4); this.go = buf('go', 4); this.body = buf('body', 3); this.wing = buf('wing', 3);
    this.mesh = new THREE.Mesh(this.g, new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide, uniforms: groundUniforms() })); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 0.3;
  }
  /** `pixel` is how much of the view one dot of the picture covers, in radians. */
  update(flocks: Flock[], cam: V3, pixel: number): void {
    let n = 0; const A = this.at.array as Float32Array, G = this.go.array as Float32Array, B = this.body.array as Float32Array, W = this.wing.array as Float32Array;
    for (const f of flocks) { const S = SPECIES[f.kind], [b, w] = PAINT[f.kind]; for (const q of f.birds) { if (n >= MAX) break; const x = q.pos[0] - cam[0], y = q.pos[1] - cam[1], z = q.pos[2] - cam[2], d = Math.hypot(x, y, z), far = clamp((3200 - d) / 500, 0, 1); if (!far) continue; A[n * 4] = x; A[n * 4 + 1] = y; A[n * 4 + 2] = z; A[n * 4 + 3] = Math.max(S.span * 1.15, d * pixel * 7) * far;
      const v = q.vel, rest = Math.sin(f.age * 0.37 + q.phase * 3) * 0.5 + 0.5 < S.glide, i = n * 4, beat = f.age * S.flap * 6.283 * (0.92 + 0.02 * q.phase) + q.phase; G[i] = v[0]; G[i + 1] = v[1]; G[i + 2] = v[2]; G[i + 3] = rest ? 0.12 * Math.sin(f.age * 1.3 + q.phase) : beat % 6.2831853; B.set(b, n * 3); W.set(w, n * 3); n++; } }
    this.g.instanceCount = n; this.mesh.visible = n > 0; if (n) for (const a of [this.at, this.go, this.body, this.wing]) { a.clearUpdateRanges(); a.addUpdateRange(0, n * a.itemSize); a.needsUpdate = true; }
  }
}

/** Marks on the windscreen, seen from the pilot's seat. Rain washes them off, and time wears them away. */
export class Marks {
  readonly group = new THREE.Group(); private all: { mesh: THREE.Mesh; k: THREE.IUniform<number>; seed: THREE.IUniform<number>; left: number }[] = []; private next = 0;
  constructor() {
    const g = new THREE.PlaneGeometry(1, 1); for (let i = 0; i < 3; i++) { const k = { value: 0 }, seed = { value: 0 }, mesh = new THREE.Mesh(g, overSky(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: MARK_VS, fragmentShader: MARK_FS, side: THREE.DoubleSide, uniforms: { ...pick('uGround', 'uSkyIrr', 'uSun', 'uUp', 'uSunE'), uK: k, uSeed: seed } }), false, true)); mesh.layers.set(GLOW_LAYER); mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 6; this.group.add(mesh); this.all.push({ mesh, k, seed, left: 0 }); }
  }
  /** `side` is -1 to 1 across the glass. The eye is where the pilot's is, in the axes of the aircraft. */
  hit(eye: V3, side: number, big: number): void { const m = this.all[this.next++ % this.all.length], az = clamp(side, -1, 1) * 0.42, el = 0.1 + Math.random() * 0.12, d = 0.95, dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), -Math.sin(el)); m.mesh.position.set(eye[0] + dir.x * d, eye[1] + dir.y * d, eye[2] + dir.z * d); const up = new THREE.Vector3(0.45, 0, -0.9).normalize(), x = new THREE.Vector3().crossVectors(up, dir).normalize(), y = new THREE.Vector3().crossVectors(dir, x); m.mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, dir)); m.mesh.scale.setScalar(clamp(0.2 * Math.sqrt(big), 0.13, 0.42)); m.seed.value = Math.random(); m.left = 1; }
  clear(): void { for (const m of this.all) m.left = 0; this.update(0, 0, false); }
  get count(): number { return this.all.filter((m) => m.left > 0).length; }
  update(dt: number, rain: number, on: boolean): void { for (const m of this.all) { if (m.left > 0) m.left = Math.max(0, m.left - dt * (0.004 + 0.03 * rain)); m.k.value = Math.min(1, m.left * 2.5); m.mesh.visible = on && m.left > 0; } }
}
