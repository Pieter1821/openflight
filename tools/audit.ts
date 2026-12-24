/** Checks each aircraft against what comparable real ones do, and prints the numbers side by side. */
import { DEG, add, dot, eulerFrom, llaToEcef, nedBasis, scale, wrapPi, type V3 } from '../src/sim/geo.ts';
import { Aircraft, restOf, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { approachSpeed } from '../src/game/landing.ts';
import type { Skin } from '../src/sim/surface.ts';
import { climb, level, none, roll, takeoff } from './perf.ts';

const KT = 0.514444, DT = 1 / 120, LAT = -34 * DEG, LON = 18.6 * DEG, B = nedBasis(LAT, LON);
const lim = (v: number, m: number) => Math.max(-m, Math.min(m, v)), stick = (o: Partial<Stick>): Stick => ({ roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0, ...o });
/** `n` and `e` are the wind in m/s towards north and east. */
export const sky = (ground: number, n = 0, e = 0, skin?: Skin): World => ({ ground: () => ground, paved: () => true, ...(skin ? { skin: () => skin } : {}), air: () => ({ wind: add(scale(B.n, n), B.e, e), gustRoll: 0 }) });
const start = (T: AircraftType, h: number, kt: number, pitch = 1) => { const ac = new Aircraft(LAT, LON, h, 0, kt * KT, pitch * DEG, T); return ac; };

/** Best distance per metre lost with the engine idling, and the speed it happens at. */
export function glide(T: AircraftType): { ratio: number; kt: number } {
  let best = { ratio: 0, kt: 0 };
  for (const f of [1.2, 1.35, 1.5, 1.7, 1.95, 2.2]) {
    const kt = T.limits[1] * f, ac = start(T, 2000, kt, -2), as = new Assist(), c = none(), w = sky(-9999); let far = 0, down = 0, last = ac.t.ias;
    for (let i = 0; i < 60 * 120; i++) { const a = (ac.t.ias - last) / DT; last = ac.t.ias; as.update(DT, stick({ pitch: lim((ac.t.ias - kt * KT) * 0.04 + a * 0.15, 0.4) }), ac, c); ac.step(DT, c, w); ac.s.pos = llaToEcef(LAT, LON, 1500) as V3; if (i > 40 * 120) { far += Math.hypot(ac.t.tas, 0) * DT; down -= ac.t.vs * DT; } }
    if (far / down > best.ratio && down > 0) best = { ratio: far / down, kt };
  }
  return best;
}
/** Hands-off energy: with the engine idling an aircraft may trade speed for height, but the total must only ever fall. */
export function gain(T: AircraftType): { gained: number; lost: number } {
  const ac = start(T, 2000, T.cruise * 0.9), as = new Assist(), c = none(), w = sky(-9999); const E = () => ac.t.lla.h + dot(ac.s.vel, ac.s.vel) / 19.613; for (let i = 0; i < 360; i++) { as.update(DT, stick({}), ac, c); ac.step(DT, c, w); }
  let worst = 0, low = E(); const from = low; for (let i = 0; i < 30 * 120; i++) { as.update(DT, stick({ pitch: Math.sin(i / 200) * 0.6 }), ac, c); ac.step(DT, c, w); const e = E(); worst = Math.max(worst, e - low); low = Math.min(low, e); } return { gained: worst, lost: from - low };
}
/** Speed lost in a zoom climb of 150 m at three quarter power, next to what pure exchange of energy would cost. */
export function zoom(T: AircraftType): { lost: number; pure: number } {
  const ac = start(T, 1000, T.cruise), as = new Assist(), c = none(), w = sky(-9999); for (let i = 0; i < 600; i++) { as.update(DT, stick({ throttle: 0.75 }), ac, c); ac.step(DT, c, w); } const v0 = ac.t.tas, h0 = ac.t.lla.h;
  for (let i = 0; i < 40 * 120 && ac.t.lla.h < h0 + 150; i++) { as.update(DT, stick({ throttle: 0.75, pitch: 0.6 }), ac, c); ac.step(DT, c, w); } return { lost: (v0 - ac.t.tas) / KT, pure: (v0 - Math.sqrt(Math.max(0, v0 * v0 - 2 * 9.807 * 150))) / KT };
}
/** Highest load with the stick hard back at cruise and at the speed limit, with help and without. */
export function pull(T: AircraftType, assist: boolean, kt: number): { g: number; rate: number } {
  const ac = start(T, 3000, kt / Math.sqrt(0.742)), as = new Assist(), c = none(), w = sky(-9999); as.on = assist; let g = 0, rate = 0; const s = stick({ throttle: 0.8 }), even = ac.settle(0, 0); s.throttle = even.throttle; s.trim = even.trim; as.reset(T.stab || T.combat ? even.trim : 0);
  for (let i = 0; i < 4 * 120; i++) { s.pitch = i > 60 ? 1 : 0; as.update(DT, s, ac, c); ac.step(DT, c, w); g = Math.max(g, ac.t.g); rate = Math.max(rate, ac.s.w[1] / DEG); } return { g, rate };
}
/** Level turn with 45 degrees of bank: measured turn rate over the textbook one. */
export function turning(T: AircraftType): number {
  const ac = start(T, 2000, T.cruise * 0.85), as = new Assist(), c = none(), w = sky(-9999); let was = 0, sum = 0, book = 0; for (let i = 0; i < 40 * 120; i++) { const e = eulerFrom(ac.s.q, ac.t.ned); as.update(DT, stick({ throttle: 0.9, roll: lim((44 * DEG - e.roll) * 2, 0.5), pitch: lim((2000 - ac.t.lla.h) * 0.01 - ac.t.vs * 0.08, 0.6) }), ac, c); ac.step(DT, c, w); const trk = Math.atan2(dot(ac.s.vel, B.e), dot(ac.s.vel, B.n)); if (i > 25 * 120) { sum += wrapPi(trk - was); book += ((9.807 * Math.tan(e.roll)) / ac.t.tas) * DT; } was = trk; } return sum / book;
}
/** From 15 m over the threshold to a stop: air distance and ground roll in metres, with a 3 degree approach. */
export function landing(T: AircraftType, skin?: Skin, cross = 0): { air: number; roll: number; fpm: number; side: number; bank: number; hits: number } {
  const V = approachSpeed(T), R = restOf(T).height, ac = start(T, 60 + R, V, 0), as = new Assist(), c = none(), w = sky(0, 0, cross * KT, skin), flaps = T.flapSteps[3] ? 3 : 0, even = ac.settle(-3 * DEG, flaps); as.reset(T.stab || T.combat ? even.trim : 0); const p0 = ac.s.pos, along = () => dot(ac.s.pos.map((v, i) => v - p0[i]) as V3, B.n), off = () => dot(ac.s.pos.map((v, i) => v - p0[i]) as V3, B.e);
  let at50 = NaN, down = NaN, power = even.throttle, last = V, acc = 0, sink = 0, side = 0, bank = 0; ac.t.up = false;
  for (let i = 0; i < 200 * 120; i++) {
    const t = ac.t, e = eulerFrom(ac.s.q, t.ned), over = t.agl - R, kt = t.ias / KT; if (Number.isNaN(at50) && over < 15) at50 = along(); acc += ((kt - last) / DT - acc) * DT * 2; last = kt; const flare = 3 + T.size * 4, k = stick({ flaps });
    if (Number.isNaN(down)) { const want = over < flare ? 0.6 + over * 0.2 : t.tas * 0.0524; k.pitch = over < flare ? 0 : lim((-want - t.vs) * 0.09, 0.5); power = Math.max(0.03, Math.min(1, power + ((V - kt) * 0.02 - acc * 0.12) * DT)); k.throttle = over < flare ? 0 : power; const drift = dot(ac.s.vel, B.e) / Math.max(t.tas, 20); k.roll = lim((-off() / 400 - drift) * 3 - e.roll * 1.2, 0.5); if (cross && over < flare * 0.7) k.yaw = lim(-e.hdg * 4, 1); } else { k.brake = 1; }
    if (!t.wheels) sink = t.vs; as.update(DT, k, ac, c); ac.step(DT, c, w); if (ac.t.wheels && Number.isNaN(down)) { down = along(); side = off(); bank = e.roll / DEG; } if (!Number.isNaN(down) && ac.t.wheels === 3 && Math.hypot(...ac.s.vel) < 0.5) return { air: down - at50, roll: along() - down, fpm: -sink * 196.85, side, bank, hits: ac.hits };
  } return { air: down - at50, roll: NaN, fpm: -sink * 196.85, side, bank, hits: ac.hits };
}
/** Sideways drift over the ground in a crosswind with the wings level, as a share of the wind. */
export function drift(T: AircraftType, kt = 20): number { const ac = start(T, 1000, T.cruise * 0.8), as = new Assist(), c = none(), w = sky(-9999, 0, kt * KT); for (let i = 0; i < 40 * 120; i++) { as.update(DT, stick({ throttle: 0.7 }), ac, c); ac.step(DT, c, w); } const e = eulerFrom(ac.s.q, ac.t.ned), side = dot(ac.s.vel, B.e) - ac.t.tas * Math.sin(e.hdg) * Math.cos(e.pitch); return side / (kt * KT); }
/** Full power, nose down from 4,000 m: the highest speed it reaches in knots as the dial shows it. */
export function dive(T: AircraftType): number { const ac = start(T, 5500, T.cruise), as = new Assist(), c = none(), w = sky(-9999); let top = 0; for (let i = 0; i < 60 * 120 && ac.t.lla.h > 300; i++) { as.update(DT, stick({ throttle: 1, pitch: -1 }), ac, c); ac.step(DT, c, w); top = Math.max(top, ac.t.ias / KT); } return top; }

if (process.argv[1]?.endsWith('audit.ts')) {
  const T = TYPES.find((t) => t.id === process.argv[2])!, dry = landing(T), wet = landing(T, { paved: true, water: 1.5, rough: 0 }), pool = landing(T, { paved: true, water: 3.5, rough: 0 }), cross = landing(T, undefined, 15), g = glide(T), e = gain(T), z = zoom(T), o = takeoff(T), n = (v: number, d = 0) => +v.toFixed(d);
  console.log(JSON.stringify({ id: T.id, run: n(o.run), climb: n(climb(T)), cruise: n(level(T, 0.75)), top: n(level(T, 1)), roll: n(roll(T)), glide: n(g.ratio, 1), at: n(g.kt), gained: n(e.gained, 2), lost: n(e.lost), zoom: `${n(z.lost)}/${n(z.pure)}`, turn: n(turning(T), 3), gOn: n(pull(T, true, T.limits[3]).g, 1), gOff: n(pull(T, false, T.limits[3]).g, 1), gMax: T.gMax, air: n(dry.air), rollDry: n(dry.roll), rollWet: n(wet.roll), rollPool: n(pool.roll), fpm: n(dry.fpm), cross: `side ${n(cross.side, 1)} bank ${n(cross.bank, 1)} roll ${n(cross.roll)} hits ${cross.hits}`, drift: n(drift(T), 2), dive: n(dive(T)), vne: T.limits[4] }));
}
