import * as THREE from 'three';
import { budgetOf, type Budget } from '../game/device.ts';
import { FULL } from '../game/pace.ts';
import { clamp, dot, llaToEcef, smoothstep, sub, wrapPi, EARTH_A, type Lla, type V3 } from '../sim/geo.ts';
import { overSky, pick, shared, thrift } from '../render/shared.ts';
import { FAR_Z, NEAR_Z, lateShare, streetsNear, type Hue, type StreetMesh } from './streetData.ts';

export type StreetAsk = { kind: 'lamps'; key: string; z: number; x: number; y: number; most: number } | { kind: 'map'; far: boolean; lat: number; lon: number; wide: number; size: number };
export type StreetReply = { kind: 'lamps'; key: string; ok: false } | { kind: 'lamps'; key: string; ok: true; mesh: StreetMesh | null } | { kind: 'map'; far: boolean; ok: false } | { kind: 'map'; far: boolean; ok: true; /** False when a part could not be fetched. */ whole: boolean; lat: number; lon: number; wide: number; size: number; center: V3; e: V3; n: V3; data: Uint8Array };

/* Reach: where the lamps close by hand over to those of the whole town, how far those go, the share that is drawn, and how strong. */
const HEAD = `precision highp float; precision highp sampler2D; uniform mat4 modelMatrix,viewMatrix,projectionMatrix; uniform vec4 uReach; uniform vec3 uTownHue[2]; uniform vec2 uLate; uniform float uPx,uDark,uSize,uRise; out vec3 vC;
/* A lamp is far smaller than a point on the screen, so it gets dimmer instead of smaller. */
void show(vec3 w,float size,float gain,float least){ float d=max(length(w),1.), px=uPx*size/d, big=clamp(px,least,9.); vec4 v=viewMatrix*vec4(w,1.); gain*=pow(min(1.,px/big),.5)*uReach.w*uRise; vC*=gain; v.xyz*=1.-.004-.02*smoothstep(800.,20000.,d); gl_Position=gain<.004?vec4(2.,2.,2.,1.):projectionMatrix*v; gl_PointSize=big*2.7; }
`;
const VS = HEAD + /* glsl */ `
in vec4 position,how; uniform vec3 uUp; uniform float uCount,uFar;
void main(){
  vec3 w=modelMatrix[3].xyz+position.xyz*uSize; float d=length(w), rank=float(gl_VertexID)/uCount, seed=position.w, other=how.w, kind=floor(how.z*255.+.5);
  /* Further away fewer of them are drawn, always the same ones, and each fades by itself. */
  float keep=(uFar>.5?mix(1.,.4,smoothstep(20000.,uReach.y,d)):mix(1.,.34,smoothstep(1500.,9000.,d)))*uReach.z*1.06, a=1.-smoothstep(keep-.06,keep,rank);
  a*=uFar>.5?smoothstep(uReach.x*.72,uReach.x,d)*(1.-smoothstep(uReach.y*.7,uReach.y,d)):1.-smoothstep(uReach.x*.72,uReach.x,d);
  /* They come on one after the other when it gets dark, and people go to bed. */
  a*=smoothstep(.5+seed*.42,.58+seed*.42,uDark); a*=kind>.5&&kind<1.5?1.-smoothstep(uLate.x-.05,uLate.x,other*.95):uLate.y;
  /* From low above the ground, houses and trees stand in front of most lamps further on. */
  a*=mix(.22,1.,smoothstep(.008,.075,-dot(w,uUp)/max(d,1.)));
  vC=kind>1.5?.25+.9*pow(.5+.5*cos(6.283*(other+vec3(0.,.33,.67))),vec3(1.6)):mix(uTownHue[0],uTownHue[1],how.x); a/=mix(1.,keep,.5);
  show(w,uFar>.5?7.:1.5,a*how.y*2.*(uFar>.5?.8:.95),uFar>.5?2.:2.3);
}`;
const CAR_VS = HEAD + /* glsl */ `
in vec4 position,to; uniform float uTime;
void main(){
  vec3 dir=(to.xyz-position.xyz)*uSize; float l=max(length(dir),1.), t=fract(position.w+uTime*to.w*50./l); vec3 w=modelMatrix[3].xyz+position.xyz*uSize+dir*t; float d=length(w);
  /* White towards you, red away from you. */
  float to1=dot(dir/l,-w/max(d,1.)); vC=to1>0.?vec3(1.,.93,.8)*(.35+.65*smoothstep(0.,.5,to1)):vec3(1.,.05,.02)*(.3+.2*smoothstep(0.,.4,-to1));
  float a=smoothstep(0.,.04,t)*smoothstep(1.,.96,t)*(1.-smoothstep(uReach.x*.55,uReach.x*.8,d))*smoothstep(.5,.8,uDark)*step(fract(position.w*37.),uReach.z*uLate.y*1.01); show(w,1.3,a*1.5,1.9);
}`;
const FS = `precision highp float; precision highp sampler2D; in vec3 vC; out vec4 o; void main(){ float r=length(gl_PointCoord-.5)*2.; if(r>1.) discard; float g=1.-r; o=vec4(vC*(exp(-r*r*5.)*(1.-r*r)+.04*g*g),1.); }`;
export const STREET_SHADERS: [string, string][] = [[VS, FS], [CAR_VS, FS]];

type Helper = Pick<Worker, 'postMessage' | 'terminate'> & { onmessage: ((e: MessageEvent<StreetReply>) => void) | null; onerror: ((e: ErrorEvent) => void) | null };
interface Piece { lamps: THREE.Points | null; cars: THREE.Points | null; at: V3; far: boolean; rise: { value: number }; used: number }
interface Flat { tex: THREE.DataTexture; lat: number; lon: number; wide: number; center: V3; e: V3; n: V3; whole: boolean; at: number; shown: number }
/** Above this height over the ground no single street can be made out any more. */ const HIGH = 8500;
export const HUES = { real: [[1, 0.42, 0.09], [1, 0.79, 0.5]], warm: [[1, 0.38, 0.07], [1, 0.54, 0.18]], white: [[1, 0.74, 0.44], [0.94, 0.95, 0.96]] } as const satisfies Record<Hue, unknown>;

/** The lights of towns at night: lamps along real roads, houses, signs and cars, and the light they throw on the ground. Nothing is fetched by day, and the flight never waits for it. */
export class Streets {
  readonly group = new THREE.Group(); on = false; /** What the player chose: how bright, how many, how far, and which extras. */ bright = 1; many = 1; range = 1; cars = true; mirror = true; clouds = true; late = true;
  reach: Budget['lamps'] = budgetOf('medium', false).lamps; /** Share that is drawn. Comes down by itself when the computer falls behind. */ share = 1; private easy = 0;
  fit(reach: Budget['lamps']): void { if (reach.most !== this.reach.most) this.rest(); this.reach = reach; } readonly stats = { pieces: 0, lamps: 0, waiting: 0 };
  private uReach = { value: new THREE.Vector4(0, 7e4, 1, 1) }; private px = { value: 800 }; private helper: Helper | null = null; private pieces = new Map<string, Piece>(); private busy = new Set<string>(); private drawing = new Set<string>(); private later = new Map<string, number>(); private ready: Extract<StreetReply, { kind: 'lamps'; ok: true }>[] = []; private missed = 0; private tick = 0; private last = 0; private clear = 0; private open = 0; private gone = 0; private near: Flat | null = null; private wide: Flat | null = null; private fresh: Extract<StreetReply, { kind: 'map'; ok: true }>[] = []; private none = new THREE.DataTexture(new Uint8Array(4), 1, 1); private few: boolean; private spawn: () => Helper; private now: () => number;
  constructor(few = false, spawn: () => Helper = () => new Worker(new URL('./streets.worker.ts', import.meta.url), { type: 'module' }), now: () => number = () => performance.now()) { this.few = few; this.spawn = spawn; this.now = now; this.none.needsUpdate = true; shared.uTownA.value = shared.uTownB.value = this.none; }
  set hue(h: Hue) { HUES[h].forEach((c, i) => shared.uTownHue.value[i].set(c[0], c[1], c[2])); }

  /** `agl` is how high the camera is above the ground, `ppr` how many points on the screen one radian is, and `hour` the time there. */
  update(cam: V3, at: Lla, agl: number, ppr: number, hour: number): void {
    const now = this.now(), dt = clamp((now - this.last) / 1000, 0, 0.1), s = shared; this.last = now; this.tick++; const dark = this.on ? s.uDark.value : 0, l = this.on && this.late ? lateShare(hour) : 1; s.uLate.value.set(l, this.on && this.late ? 0.72 + 0.28 * Math.min(1, l * 1.6) : 1);
    if (dark < 0.02) { this.group.visible = false; s.uTownK.value.set(0, 0, 0, 0); if ((this.pieces.size || this.helper) && !this.gone) this.gone = now; if (this.gone && now - this.gone > 20000) this.rest(); return; }
    this.gone = 0; this.group.visible = true; const R = this.reach, far = R.far * this.range, low = agl < HIGH, near = low ? R.near : 0;
    if (this.tick % 15 === 1) this.plan(at, near, far, low, now);
    // One piece or one map in a picture at most, so a new part of a town never costs a visible hitch.
    if (this.tick % 3 === 0) { const f = this.fresh.shift(); if (f) this.lay(f, now); else if (this.ready.length) this.put(this.ready.shift()!); }
    this.clear += clamp(this.open - this.clear, -dt * 5000, dt * 2500); const share = clamp(this.share * this.many, 0.02, 1); this.uReach.value.set(Math.max(this.clear, 1), far, share, 0.9 * this.bright); this.px.value = ppr; let lamps = 0;
    for (const p of this.pieces.values()) {
      p.rise.value = Math.min(1, p.rise.value + dt / 1.6); for (const m of [p.lamps, p.cars]) { if (!m) continue; m.position.set(p.at[0] - cam[0], p.at[1] - cam[1], p.at[2] - cam[2]); const g = m.geometry, d = Math.max(0, m.position.length() - g.boundingSphere!.radius); m.visible = p.far ? d < far : d < this.clear && (m === p.lamps || (this.cars && d < this.clear * 0.8)); if (!m.visible) continue; const n = m.userData.count as number, keep = m === p.cars ? 1 : Math.min(1, share * 1.07 * (p.far ? 1 - 0.6 * clamp((d - 2e4) / Math.max(far - 2e4, 1), 0, 1) : 1)), use = Math.ceil(n * keep); g.setDrawRange(0, use); lamps += use; }
    }
    const K = s.uTownK.value; K.set(0, 0, this.mirror ? 1 : 0, this.clouds ? 1 : 0); for (const [i, f] of [this.near, this.wide].entries()) { if (!f) continue; f.shown = Math.min(1, f.shown + dt / 1.5); const o = sub(cam, f.center); s.uTownE.value[i].set(f.e[0] / f.wide, f.e[1] / f.wide, f.e[2] / f.wide, 0.5 + dot(o, f.e) / f.wide); s.uTownN.value[i].set(f.n[0] / f.wide, f.n[1] / f.wide, f.n[2] / f.wide, 0.5 + dot(o, f.n) / f.wide); }
    s.uTownFar.value = this.wide?.shown ?? 0; K.x = Math.max(this.wide?.shown ?? 0, this.near?.shown ?? 0) * smoothstep(0.55, 0.98, dark) * this.bright * s.uLate.value.y; K.y = this.near?.shown ?? 0; Object.assign(this.stats, { pieces: this.pieces.size, lamps, waiting: this.busy.size + this.drawing.size + this.ready.length + this.fresh.length });
  }

  private plan(at: Lla, near: number, far: number, low: boolean, now: number): void {
    const want = [...(low ? streetsNear(at.lat, at.lon, NEAR_Z, near) : []), ...streetsNear(at.lat, at.lon, FAR_Z, far)]; let open = near; const turn = (w: (typeof want)[number]) => (w.z === NEAR_Z ? w.d : 2500 + w.d * 0.2); want.sort((a, b) => turn(a) - turn(b)); /* Where you are first, then the towns around you, then the rest. */
    for (const w of want) { const p = this.pieces.get(w.key); if (p) p.used = now; else if (w.z === NEAR_Z) open = Math.min(open, Math.max(w.d * 0.95, 0)); } this.open = open;
    this.chart(at, false, low, now); this.chart(at, true, !low || !!this.near, now);
    for (const w of want) { if (this.busy.size >= (this.few ? 2 : 4)) break; if (this.pieces.has(w.key) || this.busy.has(w.key) || this.ready.some((r) => r.key === w.key) || (this.later.get(w.key) ?? 0) > now) continue; this.later.delete(w.key); this.busy.add(w.key); this.hire().postMessage({ kind: 'lamps', key: w.key, z: w.z, x: w.x, y: w.y, most: Math.round(this.reach.most) } satisfies StreetAsk); }
    for (const [k, p] of this.pieces) if (now - p.used > (this.few ? 6000 : 20000)) { this.drop(p); this.pieces.delete(k); }
  }
  /** Asks for a new map of the light on the ground once you have flown a good part of the old one away. */
  private chart(at: Lla, far: boolean, use: boolean, now: number): void {
    const key = far ? 'far' : 'near', wide = far ? this.reach.far * this.range * 1.7 : this.reach.near * 1.9, have = far ? this.wide : this.near; if (!use || this.drawing.has(key) || (this.later.get(key) ?? 0) > now || this.fresh.some((f) => f.far === far)) return;
    if (have && have.wide === wide && (have.whole || now - have.at < 15000)) { const x = wrapPi(at.lon - have.lon) * Math.cos(have.lat) * EARTH_A, y = (at.lat - have.lat) * EARTH_A; if (Math.hypot(x, y) < have.wide * 0.09) return; }
    this.drawing.add(key); this.hire().postMessage({ kind: 'map', far, lat: at.lat, lon: at.lon, wide, size: this.reach.map } satisfies StreetAsk);
  }
  private hire(): Helper {
    if (this.helper) return this.helper; const h = this.helper = this.spawn(); if (this.few) h.postMessage({ keep: 14 });
    h.onmessage = ({ data: r }) => { const key = r.kind === 'map' ? (r.far ? 'far' : 'near') : r.key; this.busy.delete(key); this.drawing.delete(key); if (!r.ok) { this.missed++; this.later.set(key, this.now() + Math.min(5000 * 1.7 ** Math.min(this.missed, 6), 90000)); return; } this.missed = 0; if (r.kind === 'map') this.fresh.push(r); else this.ready.push(r); };
    // Without its helper the land stays dark, and it is tried again a minute later.
    h.onerror = () => { h.terminate(); this.helper = null; for (const k of [...this.busy, 'far', 'near']) this.later.set(k, this.now() + 60000); this.busy.clear(); this.drawing.clear(); }; return h;
  }

  private lay(r: Extract<StreetReply, { kind: 'map'; ok: true }>, now: number): void {
    const old = r.far ? this.wide : this.near; let tex = old?.tex; if (tex && tex.image.width === r.size) tex.image.data = r.data as Uint8Array<ArrayBuffer>; else { tex?.dispose(); tex = new THREE.DataTexture(r.data as Uint8Array<ArrayBuffer>, r.size, r.size, THREE.RGFormat); tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.anisotropy = this.few ? 1 : 4; }
    tex.needsUpdate = true; const f: Flat = { tex, lat: r.lat, lon: r.lon, wide: r.wide, center: llaToEcef(r.lat, r.lon, 0), e: r.e, n: r.n, whole: r.whole, at: now, shown: old?.shown ?? 0 }; if (r.far) { this.wide = f; shared.uTownB.value = tex; } else { this.near = f; shared.uTownA.value = tex; }
  }
  private put(r: Extract<StreetReply, { kind: 'lamps'; ok: true }>): void { const old = this.pieces.get(r.key); if (old) this.drop(old); this.pieces.set(r.key, this.build(r.mesh, r.key.startsWith(`${FAR_Z}/`))); }
  private build(M: StreetMesh | null, far: boolean): Piece {
    const p: Piece = { lamps: null, cars: null, at: M?.center ?? [0, 0, 0], far, rise: { value: 0 }, used: this.now() }; if (!M) return p;
    const make = (vs: string, count: number, parts: Record<string, [Int16Array<ArrayBuffer> | Uint8Array<ArrayBuffer>, number]>): THREE.Points => {
      const g = new THREE.BufferGeometry(); for (const [k, [a, n]] of Object.entries(parts)) g.setAttribute(k, new THREE.BufferAttribute(a, n, true)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), M.size * 0.95);
      const m = new THREE.Points(g, thrift(overSky(new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: vs, fragmentShader: FS, uniforms: { ...pick('uUp', 'uDark', 'uTime', 'uTownHue', 'uLate'), uReach: this.uReach, uPx: this.px, uSize: { value: M.size }, uCount: { value: count }, uFar: { value: far ? 1 : 0 }, uRise: p.rise } }), true))); m.userData.count = count; m.visible = false; this.group.add(m); return m;
    };
    if (M.count) p.lamps = make(VS, M.count, { position: [M.at, 4], how: [M.how, 4] }); if (M.cars) p.cars = make(CAR_VS, M.cars.count, { position: [M.cars.a, 4], to: [M.cars.b, 4] }); return p;
  }
  private drop(p: Piece): void { for (const m of [p.lamps, p.cars]) if (m) { this.group.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); } p.lamps = p.cars = null; }
  /** Draws fewer of them when pictures take too long, like the city does. */
  ease(gap: number, gpu = 0, every = FULL): void { const k = every / FULL; if (!this.group.visible || !this.stats.lamps) return; if (gap > 21 * k && (!gpu || gpu > 10 * k)) { this.share = Math.max(0.3, this.share * 0.86); this.easy = 0; } else if ((gap < 17.5 * k || (gpu && gpu < 8 * k)) && this.share < 1 && ++this.easy > 8) { this.share = Math.min(1, this.share + 0.06); this.easy = 0; } }
  /** By day nothing of it is kept. */
  private rest(): void { for (const p of this.pieces.values()) this.drop(p); this.pieces.clear(); this.helper?.terminate(); this.helper = null; this.busy.clear(); this.drawing.clear(); this.later.clear(); this.ready.length = this.fresh.length = 0; this.near?.tex.dispose(); this.wide?.tex.dispose(); this.near = this.wide = null; shared.uTownA.value = shared.uTownB.value = this.none; this.clear = this.open = 0; this.gone = 0; }
}
