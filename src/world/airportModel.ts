import * as THREE from 'three';
import { dot, lerp, llaToEcef, norm, sub, type V3 } from '../sim/geo.ts';
import { groundUniforms } from '../render/groundLight.ts';
import { leaner, pick } from '../render/shared.ts';
import { SPECS, flatten, homeOf, planeAt, stand, type Spec } from './airfield.ts';
import { runwayAt, type Runway } from './airports.ts';
import { SIGNS, siteOf, type Site, type Solid, type Word } from './buildings.ts';
import { lampsOf, type Lamp } from './fieldLights.ts';
import { COVER_FS, COVER_VS, GRASS_FS, HOUSE_FS, HOUSE_VS, LAYER_VS, LIGHT_FS, LIGHT_VS, PAVE_FS, POST_FS, POST_VS, RUNWAY_FS, SOCK_FS, SOCK_VS, STREAK_FS, STREAK_VS } from './fieldShaders.ts';

/** Everything an airfield is drawn with, so it can be compiled before the first one is built. */
export const FIELD_SHADERS: [string, string][] = [...[RUNWAY_FS, PAVE_FS, GRASS_FS].map((fs): [string, string] => [LAYER_VS, fs]), [COVER_VS, COVER_FS], [HOUSE_VS, HOUSE_FS], [SOCK_VS, SOCK_FS], [LIGHT_VS, LIGHT_FS], [STREAK_VS, STREAK_FS], [POST_VS, POST_FS]];

type Uniforms = Record<string, THREE.IUniform>;
const GLSL3 = THREE.GLSL3, near = (a: V3, b: V3) => { const d = sub(a, b); return dot(d, d); };
/** Letters squeezed or stretched to fill a box, the way they are painted on a runway. */
function fill(c: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number): void {
  c.save(); c.font = '700 200px "Arial Narrow", Arial, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; const m = c.measureText(text), up = m.actualBoundingBoxAscent, tall = up + m.actualBoundingBoxDescent, wide = m.actualBoundingBoxRight + m.actualBoundingBoxLeft;
  c.translate(x, y); c.scale(w / wide, h / tall); c.fillText(text, m.actualBoundingBoxLeft, up); c.restore();
}
function numbers(r: Runway): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512; const x = c.getContext('2d')!; x.fillStyle = '#000'; x.fillRect(0, 0, 512, 512); x.fillStyle = '#fff';
  // Digits on top, letter below: you fly over the letter first.
  [r.a.ident, r.b.ident].forEach((t, i) => { const n = parseInt(t, 10).toString().padStart(r.width > 30 || t.length > 1 ? 2 : 1, '0'), l = t.replace(/\d/g, ''), ox = i * 256, h = l ? 214 : 500, w = n.length > 1 ? 232 : 104; fill(x, n, ox + (256 - w) / 2, 6, w, h); if (l) fill(x, l, ox + 74, 292, 108, h); });
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
}
function signs(words: Word[]): THREE.CanvasTexture {
  const w = 256, h = 64, c = document.createElement('canvas'); c.width = w * SIGNS.across; c.height = h * SIGNS.down; const x = c.getContext('2d')!; x.fillStyle = '#111'; x.fillRect(0, 0, c.width, c.height); x.font = '700 50px Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  words.slice(0, SIGNS.across * SIGNS.down).forEach((t, i) => { const X = (i % SIGNS.across) * w, Y = Math.floor(i / SIGNS.across) * h; x.fillStyle = t.paper; x.fillRect(X, Y, w, h); if (t.paper === '#0b0b0b') { x.strokeStyle = t.ink; x.lineWidth = 4; x.strokeRect(X + 5, Y + 5, w - 10, h - 10); } x.fillStyle = t.ink; x.fillText(t.text, X + w / 2, Y + h / 2 + 3, w - 24); });
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** Everything drawn for one runway. The heavy parts are built the first time you come near. */
class Field {
  readonly spec: Spec; readonly mid: V3; readonly group = new THREE.Group(); private fwd: V3; private right: V3; private up: V3; private parts: { o: THREE.Object3D; reach: number }[] = [];
  private sunL = { value: new THREE.Vector3(0, 0, 1) }; private lamps: Lamp[] = []; private lampAt: THREE.BufferAttribute | null = null; private posts: THREE.LineSegments | null = null; built = 0;
  constructor(x: Spec) {
    this.spec = x; const r = x.runway, A = llaToEcef(r.a.lat, r.a.lon, r.a.elev), B = llaToEcef(r.b.lat, r.b.lon, r.b.elev); this.mid = llaToEcef((r.a.lat + r.b.lat) / 2, (r.a.lon + r.b.lon) / 2, (r.a.elev + r.b.elev) / 2);
    const up = this.up = norm(this.mid), run = sub(B, A), k = dot(run, up), f = this.fwd = norm([run[0] - up[0] * k, run[1] - up[1] * k, run[2] - up[2] * k]); this.right = [f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]]; this.group.visible = false;
  }
  /** A place on the level ground of this airfield, `h` metres above it, seen from the middle of the runway. */
  private at(s: number, y: number, h: number): V3 { const p = runwayAt(this.spec.runway, s, y); return sub(llaToEcef(p.lat, p.lon, this.level(p, s) + h), this.mid); }
  /** Exactly the ground the wheels stand on, also where another runway is close. */
  private level(p: { lat: number; lon: number }, s: number): number { return flatten(p.lat, p.lon, planeAt(this.spec.runway, s)); }
  private turn(v: number[]): V3 { const { fwd: f, right: r, up: u } = this; return [0, 1, 2].map((i) => f[i] * v[0] + r[i] * v[1] + u[i] * v[2]) as V3; }

  /** A flat sheet cut at the given places, fine enough to follow the slope of the runway. */
  private sheet(rects: [number, number, number, number][], h: number): THREE.BufferGeometry {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (const [s0, s1, y0, y1] of rects) { const busy = this.spec.field.runways.length > 1, n = Math.max(1, Math.ceil((s1 - s0) / (busy ? 20 : 40))), m = Math.max(1, Math.ceil((y1 - y0) / (busy ? 20 : 120))), o = pos.length / 3; for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { const s = lerp(s0, s1, i / n), y = lerp(y0, y1, j / m); pos.push(...this.at(s, y, h)); uv.push(s, y); } for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const a = o + i * (m + 1) + j, b = a + m + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
  }
  private add(o: THREE.Object3D, reach: number, order: number): void { o.frustumCulled = false; o.renderOrder = order; this.group.add(o); this.parts.push({ o, reach }); }
  private layer(g: THREE.BufferGeometry, fs: string, own: Uniforms, reach: number, order: number, pull: number): void {
    this.add(new THREE.Mesh(g, leaner(new THREE.RawShaderMaterial({ glslVersion: GLSL3, vertexShader: LAYER_VS, fragmentShader: fs, side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { ...groundUniforms(), ...this.layout(), ...own, uPull: { value: pull } } }))), reach, order);
  }
  /** The same sheet a hair lower, drawn before the ground. */
  private cover(g: THREE.BufferGeometry, run: number): void {
    this.add(new THREE.Mesh(g, leaner(new THREE.RawShaderMaterial({ glslVersion: GLSL3, vertexShader: COVER_VS, fragmentShader: COVER_FS, side: THREE.DoubleSide, colorWrite: false, uniforms: { ...groundUniforms(), ...this.layout(), uRun: { value: run }, uPull: { value: 0.0006 } } }))), 3000, 0.2);
  }
  private shared: Uniforms | null = null;
  private layout(): Uniforms {
    if (this.shared) return this.shared; const x = this.spec, r = x.runway, t = x.taxi, major = x.grade === 'major', small = x.grade === 'strip', a = t?.apron, exits = t?.exits.map((e) => e.s) ?? [], pitch = major ? 52 : small ? 16 : 34, spot = t ? stand(x.field, 6) : null, home = homeOf(x.field) === x;
    return this.shared = {
      uStrip: { value: new THREE.Vector4(r.length, r.width / 2, t?.side ?? 0, major ? 60 : small ? 18 : 38) }, uTaxi: { value: new THREE.Vector4(t?.at ?? 0, t?.half ?? 0, t?.hold ?? 0, t ? ['full', 'apron', 'link'].indexOf(t.kind) : 0) }, uSpan: { value: new THREE.Vector2(...(t?.span ?? [0, 0])) },
      uApron: { value: new THREE.Vector4(a?.s ?? 0, a?.y ?? 0, a?.half ?? 0, a?.depth ?? 0) }, uStand: { value: a ? new THREE.Vector4(home && spot ? spot.s : a.s, pitch, t!.kind === 'full' ? t!.at : a.y + Math.min(a.depth * 0.22, 26), a.y + a.depth * 0.62) : new THREE.Vector4(0, 1, 0, 0) },
      uExit: { value: Array.from({ length: 8 }, (_, i) => exits[i] ?? 0) }, uExits: { value: exits.length }, uLit: { value: x.lights.edge ? 1 : 0 }, uSeed: { value: ((x.field.id.charCodeAt(2) * 7 + x.field.id.charCodeAt(3) * 3 + x.index * 5) % 23) / 23 }, uWear: { value: x.wear }, uConcrete: { value: r.concrete ? 1 : 0 },
    };
  }

  /** Built in steps, one per frame, so coming near an airfield never makes the picture stutter. */
  build(): void {
    const x = this.spec, r = x.runway, H = r.width / 2, L = r.length, t = x.taxi, major = x.grade === 'major', small = x.grade === 'strip', M = x.marks, step = this.built++, order = x.index * 0.01;
    if (step === 0) {
      const sh = major ? 6 : small ? 0.2 : 1.5, stop = major ? 60 : 0, [a, b] = M.ends, zone = (z: number[]) => Array.from({ length: 6 }, (_, i) => z[i] ?? -1), tall = r.a.ident.length > 2 || r.b.ident.length > 2 ? M.letter * 2.33 : M.letter;
      const top = this.sheet([[-stop, L + stop, -H - sh - 0.9, H + sh + 0.9]], 0.04); this.cover(top, 1);
      this.layer(top, RUNWAY_FS, {
        uNums: { value: numbers(r) }, uAim: { value: new THREE.Vector4(a.aim, a.aimLength, b.aim, b.aimLength) }, uMark: { value: new THREE.Vector4(M.stripes, tall, M.side, M.letter * 0.76) }, uBlock: { value: new THREE.Vector4(M.gap, M.block, 30, major ? 0.92 : small ? 0.22 : 0.66) },
        uShift: { value: new THREE.Vector2(a.shift, b.shift) }, uZone: { value: [...zone(a.zone), ...zone(b.zone)] }, uShoulder: { value: sh }, uTrack: { value: major ? 4.6 : small ? 1.6 : 3 },
      }, 95e3, -1 - order, 0.0019);
    } else if (step === 1) this.light(null);
    else if (step === 2) {
      const rects: [number, number, number, number][] = [], put = (s0: number, s1: number, v0: number, v1: number) => rects.push(t!.side > 0 ? [s0, s1, v0, v1] : [s0, s1, -v1, -v0]), k = major ? 30 : small ? 9 : 19;
      if (t) { const top = t.kind === 'full' ? t.at - t.half - k : t.at; for (const e of t.exits) put(e.s - t.half - k, e.s + t.half + k, H - 0.5, top); if (t.kind === 'full') { const A = t.apron; put(t.span[0] - t.half - 2, t.span[1] + t.half + 2, top, A ? A.y : t.at + t.half + 2); if (A) for (const [p, q] of [[t.span[0] - t.half - 2, A.s - A.half], [A.s + A.half, t.span[1] + t.half + 2]]) if (q > p) put(p, q, A.y, t.at + t.half + 12); } if (t.apron) put(t.apron.s - t.apron.half, t.apron.s + t.apron.half, t.apron.y, t.apron.y + t.apron.depth + 1); }
      const flat = this.sheet(rects, 0.025); if (rects.length) this.cover(flat, 0);
      if (rects.length) this.layer(flat, PAVE_FS, { ...this.shadows(), uCross: { value: [0, 1].map((i) => { const c = t!.crosses[i]; return c ? new THREE.Vector4(c.s, c.ds, c.dy, c.hold) : new THREE.Vector4(); }) }, uCrosses: { value: Math.min(2, t!.crosses.length) } }, 22e3, -2 - order, 0.0015);
    } else if (step === 3) {
      const m = x.margin, far = t ? (t.apron ? t.apron.y + t.apron.depth : t.kind === 'full' ? t.at + t.half : t.at) + m : 0, lo = t && t.side < 0 ? -far : -H - m, hi = t && t.side > 0 ? far : H + m;
      this.layer(this.sheet([[-m, L + m, Math.min(lo, -H - m), Math.max(hi, H + m)]], 0.01), GRASS_FS, { ...this.shadows(), uGrass: { value: new THREE.Vector3(...x.grass) }, uMargin: { value: m } }, 16e3, -3 - order, 0.0011);
    } else if (step === 4) this.houses();
  }
  private place: Site | null = null;
  private get site(): Site { return this.place ??= siteOf(this.spec, homeOf(this.spec.field) === this.spec); }
  private shadows(): Uniforms { const h = this.site.houses; return { uHouse: { value: Array.from({ length: 12 }, (_, i) => (h[i] ? new THREE.Vector4(h[i].s, h[i].v, h[i].hs, h[i].hv) : new THREE.Vector4())) }, uTall: { value: Array.from({ length: 12 }, (_, i) => h[i]?.h ?? 0) }, uHouses: { value: h.length }, uSunL: this.sunL }; }

  private houses(): void {
    const S = this.site, tex = { value: signs(S.words) }, mesh = (b: Solid, clear: boolean, reach: number) => {
      if (!b.index.length) return; const g = new THREE.BufferGeometry(), pos: number[] = [], nor: number[] = []; for (let i = 0; i < b.pos.length; i += 3) { pos.push(...this.at(b.pos[i], b.pos[i + 1], b.pos[i + 2])); nor.push(...this.turn(b.normal.slice(i, i + 3))); }
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2)); g.setAttribute('tint', new THREE.Float32BufferAttribute(b.tint, 3)); g.setAttribute('kind', new THREE.Float32BufferAttribute(b.kind, 1)); g.setIndex(b.index);
      this.add(new THREE.Mesh(g, leaner(new THREE.RawShaderMaterial({ glslVersion: GLSL3, vertexShader: HOUSE_VS, fragmentShader: HOUSE_FS, side: THREE.DoubleSide, transparent: clear, depthWrite: !clear, uniforms: { ...groundUniforms(), uSigns: tex } }))), reach, clear ? 0.5 : 0);
    };
    mesh(S.solid, false, 14e3); mesh(S.fence, true, 2500);
    const pos: number[] = [], ring: number[] = [], idx: number[] = []; for (const k of S.socks) { const o = pos.length / 3, p = this.at(k.s, k.y, k.h); for (let i = 0; i <= 10; i++) for (let j = 0; j <= 12; j++) { pos.push(...p); ring.push((j / 12) * 2 * Math.PI, i / 10, 0.45 - 0.2 * (i / 10)); } for (let i = 0; i < 10; i++) for (let j = 0; j < 12; j++) { const a = o + i * 13 + j; idx.push(a, a + 1, a + 13, a + 1, a + 14, a + 13); } }
    if (idx.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('ring', new THREE.Float32BufferAttribute(ring, 3)); g.setIndex(idx); this.add(new THREE.Mesh(g, new THREE.RawShaderMaterial({ glslVersion: GLSL3, vertexShader: SOCK_VS, fragmentShader: SOCK_FS, side: THREE.DoubleSide, uniforms: { ...groundUniforms(), ...pick('uWindTo', 'uWindLift'), uTop: { value: new THREE.Vector3(...this.up) } } })), 5000, 0); }
  }

  /** Lamps beyond the level ground stand on whatever is there, so they follow the terrain once it is known. */
  light(ground: ((lat: number, lon: number) => number | null) | null): void {
    const r = this.spec.runway; if (!this.lampAt) {
      const L = this.lamps = lampsOf(this.spec, this.site.beacon); if (!L.length) return; const g = new THREE.BufferGeometry(), pos: number[] = []; for (const l of L) pos.push(...this.at(l.s, l.y, l.h)); this.lampAt = new THREE.Float32BufferAttribute(pos, 3); g.setAttribute('position', this.lampAt);
      g.setAttribute('ahead', new THREE.Float32BufferAttribute(L.flatMap((l) => l.ahead), 3)); g.setAttribute('back', new THREE.Float32BufferAttribute(L.flatMap((l) => l.back), 3)); g.setAttribute('how', new THREE.Float32BufferAttribute(L.flatMap((l) => [l.kind, l.param, l.size, l.way]), 4));
      this.add(new THREE.Points(g, new THREE.RawShaderMaterial({ glslVersion: GLSL3, vertexShader: LIGHT_VS, fragmentShader: LIGHT_FS, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, uniforms: { ...pick('uPower', 'uDark', 'uTime'), uPx: Field.px, uDir: { value: new THREE.Vector3(...this.fwd) }, uTop: { value: new THREE.Vector3(...this.up) } } })), 26e3, 1);
      const wet = new THREE.BufferGeometry(); for (const k of ['position', 'ahead', 'back', 'how']) wet.setAttribute(k, g.getAttribute(k)); wet.setIndex(L.flatMap((l, i) => (!l.loose && l.h < 1 && l.kind < 2 && l.s >= 0 && l.s <= r.length ? [i] : [])));
      this.add(new THREE.Points(wet, new THREE.RawShaderMaterial({ glslVersion: GLSL3, vertexShader: STREAK_VS, fragmentShader: STREAK_FS, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, uniforms: { ...pick('uPower', 'uDark', 'uWet', 'uPool'), uPx: Field.px, uDir: { value: new THREE.Vector3(...this.fwd) }, uTop: { value: new THREE.Vector3(...this.up) } } })), 2600, 1);
      const n = L.filter((l) => l.loose).length; if (n) { const p = new THREE.BufferGeometry(); p.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 6), 3)); this.posts = new THREE.LineSegments(p, new THREE.RawShaderMaterial({ glslVersion: GLSL3, vertexShader: POST_VS, fragmentShader: POST_FS, transparent: true, depthWrite: false, uniforms: { ...pick('uSun', 'uUp', 'uSkyIrr', 'uSunE'), uPx: Field.px } })); this.add(this.posts, 0, 0); }
      return;
    }
    if (!ground) return; let j = 0; const P = this.posts?.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    this.lamps.forEach((l, i) => { if (!l.loose) return; const p = runwayAt(r, l.s, l.y), base = this.level(p, l.s), g = ground(p.lat, p.lon) ?? base, h = Math.max(l.h, g - base + 0.6), q = this.at(l.s, l.y, h), f = this.at(l.s, l.y, g - base); this.lampAt!.setXYZ(i, ...q); P?.setXYZ(j++, ...f); P?.setXYZ(j++, ...q); });
    this.lampAt.needsUpdate = true; if (P) { P.needsUpdate = true; this.parts.find((x) => x.o === this.posts)!.reach = 900 + this.spec.runway.length / 2; }
  }
  static px = { value: 800 };

  update(cam: V3, sun: THREE.Vector3): void {
    const d = sub(this.mid, cam), far = Math.max(0, Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]) - this.spec.runway.length * 0.5); this.group.visible = this.built > 0; this.group.position.set(...d); for (const p of this.parts) p.o.visible = far < p.reach;
    const v: V3 = [sun.x, sun.y, sun.z]; this.sunL.value.set(dot(v, this.fwd), dot(v, this.right) * (this.spec.taxi?.side ?? 1), dot(v, this.up));
  }
}

/** Runways, taxiways, grass, lights and buildings of every airfield. */
export class AirportModels {
  readonly group = new THREE.Group(); private fields = SPECS.map((x) => new Field(x)); private ground: (lat: number, lon: number) => number | null; private count = 0;
  constructor(ground: (lat: number, lon: number) => number | null) { this.ground = ground; for (const f of this.fields) this.group.add(f.group); }

  update(cam: V3, pixelsPerRadian: number, sun: THREE.Vector3): void {
    Field.px.value = pixelsPerRadian; let next: Field | null = null, best = 45e3 ** 2;
    for (const f of this.fields) { const d = near(f.mid, cam); if (d < 95e3 ** 2 && f.built === 0) f.build(); if (f.built < 5 && d < best) { best = d; next = f; } f.update(cam, sun); }
    if (next) next.build();
    if (++this.count % 120 === 0) for (const f of this.fields) if (f.built > 1 && near(f.mid, cam) < 81e6) f.light(this.ground);
  }
}
