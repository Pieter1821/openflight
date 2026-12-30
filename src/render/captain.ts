import * as THREE from 'three';
import type { AircraftType } from '../sim/types.ts';

/** The pilot in the seat: one shape in one draw call. Eleven small matrices move its head, arms, hands and the controls, so on a phone it costs next to nothing. Everything is measured in metres from the pilot's eye: x forward, y right, z down. */
type P3 = [number, number, number];
export const BONE = { body: 0, head: 1, armL: 2, foreL: 3, handL: 4, armR: 5, foreR: 6, handR: 7, wheel: 8, lever: 9, shins: 10 } as const;
const BONES = 11, V = (p: P3) => new THREE.Vector3(...p), UPPER = 0.31, FORE = 0.27;
const SKIN = 0xb9825f, HAIR = 0x2a1c14, WHITE = 0xe9ebee, NAVY = 0x141c30, GOLD = 0xc99b3a, BLACK = 0x15161a, GREY = 0x3a3d44, OLIVE = 0x4a5038, HELMET = 0xd5d8da;

/** Collects round shapes into one. */
class Clay {
  private pos: number[] = []; private col: number[] = []; private bone: number[] = []; private idx: number[] = [];
  /** A round bar along a path. Each ring has half a width to the side and half a height, and both ends are closed. `flat` says which way the height points. */
  bar(path: P3[], size: [number, number][], color: number, bone: number, flat: P3 = [0, 0, 1], ring = 9): this {
    const p = path.map(V), first = this.pos.length / 3, start = this.idx.length, c = new THREE.Color(color), up = V(flat), n = p.length, dir = p.map((_, i) => p[Math.min(i + 1, n - 1)].clone().sub(p[Math.max(i - 1, 0)]).normalize());
    const put = (v: THREE.Vector3) => { this.pos.push(v.x, v.y, v.z); this.col.push(c.r, c.g, c.b); this.bone.push(bone); }, rows: [THREE.Vector3, THREE.Vector3, number, number][] = p.map((v, i) => [v, dir[i], ...size[i]]);
    const end = (i: number, s: number): [THREE.Vector3, THREE.Vector3, number, number] => [p[i].clone().addScaledVector(dir[i], s * Math.min(...size[i]) * 0.5), dir[i], size[i][0] * 0.66, size[i][1] * 0.66]; rows.unshift(end(0, -1)); rows.push(end(n - 1, 1));
    for (const [at, t, w, h] of rows) { const a = up.clone().cross(t).normalize(), b = t.clone().cross(a); for (let k = 0; k < ring; k++) { const q = (k / ring) * 2 * Math.PI; put(at.clone().addScaledVector(a, Math.cos(q) * w).addScaledVector(b, Math.sin(q) * h)); } }
    for (let r = 0; r < rows.length - 1; r++) for (let k = 0; k < ring; k++) { const a = first + r * ring + k, b = first + r * ring + ((k + 1) % ring); this.idx.push(a, b, a + ring, b, b + ring, a + ring); }
    for (const [r, s] of [[0, -1], [rows.length - 1, 1]] as const) { const [at, t, w, h] = rows[r], m = this.pos.length / 3; put(at.clone().addScaledVector(t, s * Math.min(w, h) * 0.35)); for (let k = 0; k < ring; k++) { const a = first + r * ring + k, b = first + r * ring + ((k + 1) % ring); if (s < 0) this.idx.push(a, m, b); else this.idx.push(a, b, m); } }
    // Every face has to look outwards.
    let vol = 0; const P = (i: number) => new THREE.Vector3().fromArray(this.pos, this.idx[i] * 3); for (let i = start; i < this.idx.length; i += 3) vol += P(i).dot(P(i + 1).cross(P(i + 2))); if (vol < 0) for (let i = start; i < this.idx.length; i += 3) [this.idx[i], this.idx[i + 1]] = [this.idx[i + 1], this.idx[i]]; return this;
  }
  /** An egg: its middle and half its length, width and height. */
  egg([x, y, z]: P3, [l, w, h]: P3, color: number, bone: number, ring = 12): this { const n = 6, a = Array.from({ length: n }, (_, i) => -0.92 + (1.84 * i) / (n - 1)); return this.bar(a.map((k): P3 => [x, y, z + k * h]), a.map((k): [number, number] => [w * Math.sqrt(1 - k * k), l * Math.sqrt(1 - k * k)]), color, bone, [1, 0, 0], ring); }
  /** Stacked rings from top to bottom: height, middle in x, half the width and half the depth. */
  stack(rows: [number, number, number, number][], color: number, bone: number, ring = 14): this { return this.bar(rows.map(([z, x]): P3 => [x, 0, z]), rows.map(([, , w, d]): [number, number] => [w, d]), color, bone, [1, 0, 0], ring); }
  done(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3)); g.setAttribute('bone', new THREE.Float32BufferAttribute(this.bone, 1)); g.setIndex(this.idx); g.computeVertexNormals(); return g;
  }
}

/** Where the controls are, from the pilot's eye. A wheel is held with the left hand and the power with the right, a stick the other way round. */
export interface Seat { stick: boolean; hub: P3; lever: P3; /** How far down the controls are fixed. */ foot: number; suit: 'shirt' | 'overall'; helmet: boolean; size: number; /** A second pilot beside the first. */ mate: number; /** How much further forward the front seat of the drawn aircraft is. Only seen from outside. */ ahead: number }
const AHEAD: Record<string, number> = { tourer: 0.46, swift: 0.86 };
export function seatOf(T: AircraftType): Seat {
  const solo = T.eye[1] === 0, ahead = AHEAD[T.id] ?? 0, shirt = { ahead, stick: false, foot: 0.55, suit: 'shirt', helmet: false, size: 1, mate: 0 } as const;
  if (solo) return { stick: true, hub: [0.42, 0, 0.43], lever: [0.36, -0.27, 0.5], foot: 0.5, suit: 'overall', helmet: true, size: T.combat ? 1 : 0.92, mate: 0, ahead };
  return T.deck ? { ...shirt, hub: [0.51, 0, 0.515], lever: [0.42, 0.4, 0.6], mate: -2 * T.eye[1] } : { ...shirt, hub: [0.51, 0, 0.5], lever: [0.5, Math.min(-T.eye[1], 0.32), 0.55] };
}

function sculpt(S: Seat): THREE.BufferGeometry {
  const c = new Clay(), B = BONE, cloth = S.suit === 'shirt' ? WHITE : OLIVE, legs = S.suit === 'shirt' ? NAVY : OLIVE;
  // Body and lap.
  c.stack([[0.15, -0.1, 0.06, 0.05], [0.185, -0.1, 0.115, 0.066], [0.215, -0.1, 0.178, 0.086], [0.27, -0.1, 0.2, 0.108], [0.38, -0.1, 0.182, 0.116], [0.5, -0.1, 0.162, 0.112], [0.62, -0.1, 0.166, 0.116], [0.72, -0.1, 0.16, 0.11]], cloth, B.body, 14);
  c.bar([[-0.1, 0, 0.09], [-0.1, 0, 0.19]], [[0.053, 0.055], [0.058, 0.06]], SKIN, B.body, [1, 0, 0], 8);
  for (const s of [-1, 1]) {
    c.bar([[-0.1, 0.09 * s, 0.7], [0.1, 0.1 * s, 0.68], [0.34, 0.12 * s, 0.645], [0.42, 0.12 * s, 0.67]], [[0.09, 0.085], [0.085, 0.08], [0.064, 0.062], [0.05, 0.05]], legs, B.body, [0, 0, 1], 8); c.bar([[0.4, 0.12 * s, 0.67], [0.46, 0.12 * s, 0.86], [0.53, 0.12 * s, 1.06]], [[0.055, 0.056], [0.054, 0.056], [0.04, 0.042]], legs, B.shins, [1, 0, 0], 8); c.bar([[0.48, 0.12 * s, 1.08], [0.62, 0.12 * s, 1.09], [0.72, 0.12 * s, 1.1]], [[0.045, 0.045], [0.046, 0.034], [0.034, 0.022]], BLACK, B.shins, [0, 0, 1], 7);
    // Belts, and four gold stripes for the captain.
    c.bar([[-0.02, 0.095 * s, 0.2], [0.012, 0.085 * s, 0.32], [0.02, 0.04 * s, 0.58]], [[0.02, 0.006], [0.02, 0.006], [0.02, 0.006]], S.helmet ? GREY : BLACK, B.body, [1, 0, 0], 6);
    if (!S.helmet) { c.bar([[-0.1, 0.1 * s, 0.176], [-0.1, 0.19 * s, 0.205]], [[0.036, 0.012], [0.036, 0.012]], NAVY, B.body, [0, 0, 1], 8); for (let i = 0; i < 4; i++) { const y = 0.125 + 0.016 * i; c.bar([[-0.13, y * s, 0.171 + (y - 0.1) * 0.32], [-0.07, y * s, 0.171 + (y - 0.1) * 0.32]], [[0.0045, 0.0045], [0.0045, 0.0045]], GOLD, B.body, [0, 0, 1], 6); } }
  }
  if (!S.helmet) c.bar([[-0.036, 0, 0.19], [0.004, 0, 0.24], [0.02, 0, 0.36], [0.02, 0, 0.5]], [[0.016, 0.008], [0.017, 0.008], [0.03, 0.007], [0.022, 0.006]], NAVY, B.body, [1, 0, 0], 8);
  // The head turns about its neck, so it is measured from there.
  const h = (z: number, x: number, w: number, d: number): [number, number, number, number] => [z - 0.12, x + 0.1, w, d];
  c.stack([h(-0.12, -0.1, 0.04, 0.045), h(-0.095, -0.1, 0.064, 0.078), h(-0.05, -0.099, 0.077, 0.1), h(0, -0.097, 0.077, 0.101), h(0.045, -0.09, 0.068, 0.092), h(0.085, -0.078, 0.052, 0.07), h(0.11, -0.068, 0.034, 0.042)], SKIN, B.head);
  c.bar([[0.1, 0, -0.118], [0.12, 0, -0.092], [0.113, 0, -0.08]], [[0.007, 0.006], [0.013, 0.012], [0.012, 0.008]], SKIN, B.head, [1, 0, 0], 8); for (const s of [-1, 1]) c.egg([0.096, 0.031 * s, -0.122], [0.014, 0.025, 0.018], BLACK, B.head, 10);
  if (S.helmet) { c.egg([-0.008, 0, -0.165], [0.13, 0.112, 0.115], HELMET, B.head, 16); c.egg([0.045, 0, -0.14], [0.085, 0.092, 0.05], BLACK, B.head, 14); c.egg([0.085, 0, -0.045], [0.035, 0.038, 0.034], GREY, B.head, 10); for (const s of [-1, 1]) c.egg([-0.01, 0.092 * s, -0.11], [0.055, 0.03, 0.06], HELMET, B.head, 10); }
  else {
    c.stack([h(-0.125, -0.11, 0.045, 0.05), h(-0.1, -0.112, 0.07, 0.086), h(-0.05, -0.122, 0.0825, 0.092), h(0, -0.135, 0.0815, 0.07), h(0.04, -0.143, 0.07, 0.05)], HAIR, B.head);
    if (S.mate) c.stack([[-0.31, -0.02, 0.09, 0.09], [-0.295, -0.006, 0.122, 0.132], [-0.268, 0, 0.112, 0.124], [-0.238, 0, 0.088, 0.108]], NAVY, B.head, 12).stack([[-0.25, 0, 0.0905, 0.111], [-0.228, 0, 0.0895, 0.11]], GOLD, B.head, 12).bar([[0.08, 0, -0.232], [0.135, 0, -0.222], [0.16, 0, -0.21]], [[0.074, 0.007], [0.06, 0.006], [0.028, 0.004]], BLACK, B.head); /* Under a small canopy there is no room for a cap. */
    for (const s of [-1, 1]) { c.egg([0, 0.086 * s, -0.11], [0.034, 0.018, 0.042], GREY, B.head, 10); c.bar([[-0.004, 0.09 * s, -0.14], [-0.006, 0.096 * s, -0.2], [-0.006, 0.094 * s, -0.235]], [[0.004, 0.011], [0.004, 0.011], [0.004, 0.011]], GREY, B.head, [1, 0, 0], 6); } c.bar([[0.01, -0.095, -0.09], [0.07, -0.07, -0.06], [0.1, -0.03, -0.048]], [[0.004, 0.004], [0.004, 0.004], [0.008, 0.008]], BLACK, B.head, [0, 0, 1], 6);
  }
  // Arms lie along x and are stretched between their joints later.
  for (const s of [-1, 1]) {
    const arm = s < 0 ? B.armL : B.armR, fore = s < 0 ? B.foreL : B.foreR, hand = s < 0 ? B.handL : B.handR, long = S.suit === 'overall';
    c.bar([[-0.02, 0, 0], [0.06, 0, 0], [UPPER * 0.7, 0, 0]], [[0.058, 0.06], [0.056, 0.058], [0.053, 0.054]], cloth, arm, [0, 0, 1], 14); c.bar([[UPPER * 0.76, 0, 0], [UPPER, 0, 0]], [[0.043, 0.044], [0.04, 0.041]], long ? cloth : SKIN, arm, [0, 0, 1], 12); c.bar([[0, 0, 0], [0.07, 0, 0], [FORE * 0.72, 0, 0], [FORE, 0, 0]], [[0.041, 0.042], [0.043, 0.041], [0.032, 0.028], [0.027, 0.022]], long ? cloth : SKIN, fore, [0, 0, 1], 12);
    if (s < 0) { c.bar([[FORE - 0.035, 0, 0], [FORE - 0.012, 0, 0]], [[0.0315, 0.0265], [0.0315, 0.0265]], BLACK, fore); c.egg([FORE - 0.024, 0, -0.027], [0.017, 0.017, 0.006], GREY, fore, 10); }
    // A hand around a grip that stands upright at its middle.
    const skin = S.helmet ? GREY : SKIN; c.bar([[-0.03, 0.012 * s, -0.04], [-0.034, 0.013 * s, 0], [-0.034, 0.013 * s, 0.038]], [[0.03, 0.016], [0.034, 0.019], [0.029, 0.017]], skin, hand, [1, 0, 0]); c.bar([[-0.085, 0.012 * s, 0.03], [-0.04, 0.012 * s, 0.012]], [[0.026, 0.021], [0.03, 0.02]], skin, hand);
    for (let i = 0; i < 4; i++) { const z = -0.034 + 0.0215 * i, r = i === 3 ? 0.0085 : 0.0102; c.bar([[-0.03, 0.036 * s, z], [0.002, 0.04 * s, z - 0.002], [0.026, 0.02 * s, z - 0.002], [0.026, -0.008 * s, z], [0.008, -0.025 * s, z + 0.001]], [[r, r], [r, r], [r, r], [r, r], [r * 0.85, r * 0.85]], skin, hand, [0, 0, 1], 6); }
    c.bar([[-0.04, -0.01 * s, -0.022], [-0.022, -0.03 * s, -0.04], [0.004, -0.03 * s, -0.052]], [[0.013, 0.013], [0.0115, 0.0115], [0.0095, 0.0095]], skin, hand, [0, 0, 1], 6);
  }
  if (S.stick) { c.bar([[0, 0, 0], [0.01, 0, -S.foot * 0.6], [0, 0, 0.09 - S.foot]], [[0.014, 0.014], [0.012, 0.012], [0.013, 0.013]], GREY, B.wheel, [1, 0, 0], 8); c.bar([[0, 0, 0.1 - S.foot], [0, 0, -S.foot]], [[0.017, 0.02], [0.02, 0.022]], BLACK, B.wheel, [1, 0, 0], 8); }
  else {
    for (const s of [-1, 1]) c.bar([[0, 0, 0.012], [0, 0.07 * s, 0.03], [0, 0.128 * s, 0.018], [0, 0.15 * s, -0.03], [0.004, 0.147 * s, -0.09]], [[0.014, 0.02], [0.013, 0.017], [0.0135, 0.016], [0.0145, 0.0155], [0.013, 0.013]], BLACK, B.wheel, [1, 0, 0], 8);
    c.egg([-0.004, 0, 0.014], [0.022, 0.042, 0.03], BLACK, B.wheel); if (S.mate) c.bar([[0.01, 0, 0.02], [0.05, 0, 0.1], [0.06, 0, S.foot]], [[0.022, 0.022], [0.024, 0.024], [0.03, 0.03]], GREY, B.wheel, [1, 0, 0]); else c.bar([[0.01, 0, 0.03], [0.42, 0, 0.17]], [[0.013, 0.013], [0.013, 0.013]], GREY, B.wheel);
  }
  c.bar([[0.02, 0, 0.2], [0, 0, 0.012]], [[0.009, 0.014], [0.009, 0.012]], GREY, B.lever, [1, 0, 0], 8); c.bar([[0, -0.03, 0], [0, 0.03, 0]], [[0.017, 0.017], [0.017, 0.017]], BLACK, B.lever, [0, 0, 1], 10);
  return c.done();
}
const shapes = new Map<string, { g: THREE.BufferGeometry; S: Seat }>();
const shapeOf = (T: AircraftType) => { let s = shapes.get(T.id); if (!s) { const S = seatOf(T); shapes.set(T.id, (s = { g: sculpt(S), S })); } return s; };

/** How far a pilot has to sit lower than the eye point to fit under the roof or canopy, in metres, and how much smaller to stay above the floor. The drawn aircraft are not all as roomy as the view from the seat, and in some the eye is even above the roof. */
export function fit(T: AircraftType, shells: THREE.BufferGeometry[]): { low: number; size: number } {
  const S = seatOf(T), [ex, ey, ez] = T.eye, top = (S.helmet ? 0.29 : 0.25) * S.size, tall = top + 0.84 * S.size; let high = Infinity, deep = -Infinity;
  for (const [dx, dy] of [[-0.1, 0], [-0.02, 0], [-0.18, 0], [-0.1, 0.07], [-0.1, -0.07]]) {
    const x = ex + S.ahead + dx * S.size, y = ey + dy * S.size;
    let roof = Infinity; for (const g of shells) { const p = g.attributes.position, idx = g.index; for (let i = 0, n = idx ? idx.count : p.count; i < n; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (idx ? idx.getX(i + k) : i + k)), ax = p.getX(a) - x, ay = p.getY(a) - y, bx = p.getX(b) - x, by = p.getY(b) - y, cx = p.getX(c) - x, cy = p.getY(c) - y, u = bx * cy - by * cx, v = cx * ay - cy * ax, w = ax * by - ay * bx, sum = u + v + w; if ((u < 0 || v < 0 || w < 0) && (u > 0 || v > 0 || w > 0)) continue; if (Math.abs(sum) < 1e-9) continue;
      const z = (u * p.getZ(a) + v * p.getZ(b) + w * p.getZ(c)) / sum - ez; if (z < 0.4 && z > -1.2) roof = Math.min(roof, z); deep = Math.max(deep, z);
    } }
    // The lowest part of the roof above the head counts.
    if (roof < Infinity) high = high === Infinity ? roof : Math.max(high, roof);
  }
  if (high === Infinity) return { low: 0, size: 1 }; const size = deep > high + 0.5 ? THREE.MathUtils.clamp((deep - high - 0.06) / tall, 0.72, 1) : 1; return { low: Math.max(0, top * size + 0.03 + high), size };
}

/** What the hands are doing: the controls from -1 to 1, power from 0 to 1. */
export interface Hands { roll: number; pitch: number; power: number; /** Rolling on the ground, where one hand stays on the power. */ ground: boolean; /** Seen from the seat itself. */ inside: boolean }
const X = new THREE.Vector3(), Y = new THREE.Vector3(), Z = new THREE.Vector3(), DOWN = new THREE.Vector3(0, 0, 1), ease = (k: number) => k * k * (3 - 2 * k);

/** One seated pilot. `mate` sits beside the captain with hands on the knees, and their controls move along. */
export class Captain {
  readonly mesh: THREE.Mesh; readonly bones = Array.from({ length: BONES }, () => new THREE.Matrix4()); private S: Seat; private mate: boolean;
  /** How much lower and smaller it sits when you look from outside. */ seat = { low: 0, size: 1 }; private x: number; private z: number;
  private roll = 0; private pitch = 0; private power = -1; private was = 0; private busy = 0; private onLever = 0; private glance = 0; private time = 0;
  constructor(T: AircraftType, mate = false) {
    const { g, S } = shapeOf(T), m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, side: THREE.DoubleSide /* What the edge of the view cuts open looks solid that way. */ }), bones = this.bones; this.S = S; this.mate = mate;
    m.onBeforeCompile = (s) => { s.uniforms.uBones = { value: bones }; s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute float bone; uniform mat4 uBones[${BONES}];`).replace('#include <beginnormal_vertex>', 'mat4 joint=uBones[int(bone+.5)]; vec3 objectNormal=mat3(joint)*normal;').replace('#include <begin_vertex>', 'vec3 transformed=(joint*vec4(position,1.)).xyz;'); s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nif(!gl_FrontFacing) normal=vec3(0.,0.,1.);').replace('#include <opaque_fragment>', 'outgoingLight*=.7; /* The roof keeps some of the light out. */\n#include <opaque_fragment>'); };
    m.customProgramCacheKey = () => 'openflight-captain'; this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.position.set(T.eye[0], T.eye[1] + (mate ? S.mate : 0), T.eye[2]); this.mesh.scale.setScalar(S.size); this.x = T.eye[0]; this.z = T.eye[2];
  }
  /** Puts a stretched limb between two joints. */
  private limb(bone: number, a: THREE.Vector3, b: THREE.Vector3, rest: number): void { X.copy(b).sub(a); const l = X.length() || 1e-6; X.divideScalar(l); Y.copy(DOWN).cross(X).normalize(); Z.copy(X).cross(Y); this.bones[bone].makeBasis(X.multiplyScalar(l / rest), Y, Z).setPosition(a); }
  update(dt: number, h: Hands): void {
    const S = this.S, B = this.bones, k = (r: number) => 1 - Math.exp(-r * dt), fresh = this.power < 0; this.time += dt; this.roll += (THREE.MathUtils.clamp(h.roll, -1, 1) - this.roll) * k(9); this.pitch += (THREE.MathUtils.clamp(h.pitch, -1, 1) - this.pitch) * k(9); this.power += (h.power - this.power) * (fresh ? 1 : k(10));
    // A hand moves over to the power when that changes, and goes back a moment later.
    if (fresh) this.was = h.power; if (Math.abs(h.power - this.was) > 0.02) { this.was = h.power; this.busy = 2.2; } else this.busy = Math.max(0, this.busy - dt); const want = S.stick || h.ground || this.busy > 0 ? 1 : 0; this.onLever += THREE.MathUtils.clamp(want - this.onLever, -dt / 0.55, dt / 0.55); if (fresh) this.onLever = want;
    const wheel = B[BONE.wheel], lever = B[BONE.lever], hub = V(S.hub); if (S.stick) wheel.makeRotationFromEuler(new THREE.Euler(this.roll * 0.3, this.pitch * 0.26, 0)).setPosition(hub.x, hub.y, hub.z + S.foot); else wheel.makeRotationX(this.roll * 0.8).setPosition(hub.x - this.pitch * 0.055, hub.y, hub.z); lever.makeRotationY(0).setPosition(S.lever[0] - 0.05 + 0.1 * this.power, S.lever[1], S.lever[2]);
    // From outside nobody sees the feet, and in a small aircraft they would stick out below.
    this.mesh.position.z = this.z + (h.inside ? 0 : this.seat.low); this.mesh.position.x = this.x + (h.inside ? 0 : S.ahead); this.mesh.scale.setScalar(S.size * (h.inside ? 1 : this.seat.size)); if (h.inside) B[BONE.shins].identity(); else B[BONE.shins].makeScale(0, 0, 0).setPosition(0.3, 0, 0.6);
    B[BONE.body].identity(); const head = B[BONE.head]; if (h.inside && !this.mate) head.makeScale(0, 0, 0).setPosition(0, 0, 0.4); else { this.glance += (Math.sin(this.time * 0.43) * Math.sin(this.time * 0.19 + 1) * 0.55 + this.roll * 0.35 - this.glance) * k(2.5); head.makeRotationZ(this.glance).setPosition(-0.1, 0, 0.12); }
    for (const s of [-1, 1]) {
      const grip = S.stick ? new THREE.Vector3(0, 0, 0.045 - S.foot) : new THREE.Vector3(0.001, 0.149 * s, -0.045), hold = new THREE.Matrix4().makeTranslation(grip).premultiply(wheel), power = new THREE.Matrix4().makeRotationY(-1.05).setPosition(0, 0, -0.012).premultiply(lever), knee = new THREE.Matrix4().makeRotationY(-1.25).setPosition(0.2, 0.125 * s, 0.575);
      // With a stick the right hand flies and the left has the power. With a wheel it is the other way round.
      const to = this.mate ? 0 : s === (S.stick ? -1 : 1) ? ease(this.onLever) : 0, a = this.mate ? knee : hold, at = new THREE.Vector3(), q = new THREE.Quaternion(), one = new THREE.Vector3(); a.decompose(at, q, one); if (to > 0) { const p2 = new THREE.Vector3(), q2 = new THREE.Quaternion(); power.decompose(p2, q2, one); at.lerp(p2, to); at.z -= 0.05 * Math.sin(Math.PI * to); q.slerp(q2, to); }
      const hand = B[s < 0 ? BONE.handL : BONE.handR].compose(at, q, one.set(1, 1, 1)), wrist = new THREE.Vector3(-0.082, 0.012 * s, 0.028).applyMatrix4(hand), shoulder = new THREE.Vector3(h.inside && !this.mate ? -0.05 : -0.1, 0.185 * s, 0.235), d = wrist.clone().sub(shoulder), reach = (UPPER + FORE) * 0.985; d.normalize();
      // For the last bit the shoulder comes along, as it does in a real seat.
      shoulder.addScaledVector(d, THREE.MathUtils.clamp(wrist.distanceTo(shoulder) - reach, 0, 0.12)); const far = Math.min(wrist.distanceTo(shoulder), (UPPER + FORE) * 0.998);
      // Two bones and the distance between shoulder and wrist leave one circle for the elbow. It hangs down and a little outwards.
      const along = (UPPER ** 2 - FORE ** 2 + far ** 2) / (2 * far), out = Math.sqrt(Math.max(0, UPPER ** 2 - along ** 2)), pole = new THREE.Vector3(-0.15, 0.5 * s, 0.85); pole.addScaledVector(d, -pole.dot(d)).normalize(); const elbow = shoulder.clone().addScaledVector(d, along).addScaledVector(pole, out); this.limb(s < 0 ? BONE.armL : BONE.armR, shoulder, elbow, UPPER); this.limb(s < 0 ? BONE.foreL : BONE.foreR, elbow, wrist, FORE);
    }
  }
  /** The shape is kept for the next aircraft of this type. */
  dispose(): void { (this.mesh.material as THREE.Material).dispose(); this.mesh.removeFromParent(); }
}
