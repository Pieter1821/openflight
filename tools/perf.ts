/** Flies every aircraft through the same test card and prints what it measured. */
import { DEG, airDensity, llaToEcef, eulerFrom } from '../src/sim/geo.ts';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';

const KT = 0.514444, DT = 1 / 120, LAT = -34 * DEG, LON = 18.6 * DEG;
export const air = (ground: number): World => ({ ground: () => ground, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) });
export const none = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 });
const stick = (o: Partial<Stick>): Stick => ({ roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0, ...o });
const lim = (v: number, m: number) => Math.max(-m, Math.min(m, v));

export function level(T: AircraftType, throttle: number, seconds = 90): number {
  const ac = new Aircraft(LAT, LON, 600, 0, T.cruise * KT, 1 * DEG, T), as = new Assist(), c = none(), w = air(-9999);
  for (let i = 0; i < seconds * 120; i++) { as.update(DT, stick({ throttle, pitch: lim(((600 - ac.t.lla.h) * 0.01 - ac.t.vs * 0.06) * Math.min(1, 55 / ac.t.tas) ** 2, 0.4) }), ac, c); ac.step(DT, c, w); }
  return ac.t.ias / KT;
}
export function stall(T: AircraftType, flaps: number): number {
  const v0 = T.limits[1] * 1.45, ac = new Aircraft(LAT, LON, 1500, 0, v0 * KT, 4 * DEG, T), c = none(), w = air(-9999); ac.s.flaps = T.flapSteps[flaps] * DEG; c.flaps = flaps; let min = 999, cmd = 0;
  for (let i = 0; i < 100 * 120; i++) { const e = eulerFrom(ac.s.q, ac.t.ned); cmd += -ac.t.vs * 0.02 * DT; c.elevator = lim(cmd - ac.t.vs * 0.05 - ac.s.w[1] * 1.2, 1); c.aileron = lim(-e.roll * 1.2 - ac.s.w[0] * 0.3, 1); c.rudder = lim(ac.t.beta * 2, 1); ac.step(DT, c, w); if (Math.abs(ac.t.g - 1) < 0.06) min = Math.min(min, ac.t.ias / KT); if (ac.t.stall > 0.6) break; }
  return min;
}
export function takeoff(T: AircraftType): { run: number; kt: number } {
  const ac = new Aircraft(LAT, LON, restOf(T).height, 0, 0, restOf(T).pitch, T), as = new Assist(), c = none(), w = air(0), p0 = ac.s.pos, flaps = T.flapSteps[1] ? 1 : 0;
  for (let i = 0; i < 90 * 120; i++) { as.update(DT, stick({ throttle: 1, flaps, pitch: ac.t.ias > T.rotate * KT ? 0.5 : 0 }), ac, c); ac.step(DT, c, w); if (!ac.t.wheels && ac.t.agl > T.gear.z + 1.2) return { run: Math.hypot(...ac.s.pos.map((v, k) => v - p0[k])), kt: ac.t.ias / KT }; }
  return { run: NaN, kt: ac.t.ias / KT };
}
export function climb(T: AircraftType): number {
  const speed = T.limits[1] * 1.55 * KT, ac = new Aircraft(LAT, LON, 500, 0, speed, 5 * DEG, T), as = new Assist(), c = none(), w = air(-9999); let n = 0, vs = 0, last = speed;
  for (let i = 0; i < 60 * 120; i++) { const a = (ac.t.ias - last) / DT; last = ac.t.ias; as.update(DT, stick({ throttle: 1, pitch: lim((ac.t.ias - speed) * 0.05 + a * 0.18, 0.5) }), ac, c); ac.step(DT, c, w); ac.s.pos = llaToEcef(ac.t.lla.lat, ac.t.lla.lon, 500) as typeof ac.s.pos; if (i > 45 * 120) { n++; vs += ac.t.vs; } }
  return (vs / n) * 196.85;
}
/** Peak roll rate with full stick, degrees a second, kept apart from the hands-off check below. */
export function roll(T: AircraftType): number {
  const ac = new Aircraft(LAT, LON, 2000, 0, T.cruise * 0.85 * KT, 1 * DEG, T), c = none(), w = air(-9999); c.throttle = 0.7; let top = 0;
  for (let i = 0; i < 240; i++) { c.aileron = 1; ac.step(DT, c, w); top = Math.max(top, ac.s.w[0]); } return top / DEG;
}
export function trimmed(T: AircraftType): { deg: number; wander: number } {
  const ac = new Aircraft(LAT, LON, 2000, 0, T.cruise * KT, 1 * DEG, T), as = new Assist(), c = none(), w = air(-9999); let e = 0, n = 0, wander = 0;
  for (let i = 0; i < 40 * 120; i++) { as.update(DT, stick({ throttle: 0.7, pitch: 0 }), ac, c); ac.step(DT, c, w); if (i > 30 * 120) { e += ac.s.elevator; n++; wander = Math.max(wander, Math.abs(ac.s.w[1])); } }
  return { deg: e / n / DEG, wander };
}
if (process.argv[1]?.endsWith('perf.ts')) console.table(Object.fromEntries(TYPES.filter((T) => !process.argv[2] || T.id === process.argv[2]).map((T) => { const o = takeoff(T), t = trimmed(T); return [T.id, { stallFull: +stall(T, 3).toFixed(0), stallClean: +stall(T, 0).toFixed(0), run: Math.round(o.run), liftOff: Math.round(o.kt), climb: Math.round(climb(T)), cruise75: Math.round(level(T, 0.75)), top: Math.round(level(T, 1)), rollRate: Math.round(roll(T)), trimElev: +t.deg.toFixed(1), wander: +t.wander.toFixed(3) }]; })));
/** Best steady climb at a height, in feet a minute. It is held at that height, and speed won or lost counts too, so slow swings cancel out. */
export function climbAt(T: AircraftType, height: number): number {
  const speed = T.limits[1] * 1.45 * KT, ac = new Aircraft(LAT, LON, height, 0, speed / Math.sqrt(airDensity(height) / 1.225), 4 * DEG, T), as = new Assist(), c = none(), w = air(-9999); let up = 0, last = speed, from = 0;
  for (let i = 0; i < 40 * 120; i++) {
    const a = (ac.t.ias - last) / DT; last = ac.t.ias; as.update(DT, stick({ throttle: 1, pitch: lim((ac.t.ias - speed) * 0.05 + a * 0.18, 0.5) }), ac, c); ac.step(DT, c, w); ac.s.pos = llaToEcef(ac.t.lla.lat, ac.t.lla.lon, height) as typeof ac.s.pos;
    if (i === 10 * 120) from = ac.t.tas; if (i > 10 * 120) up += ac.t.vs * DT;
  }
  return ((up + (ac.t.tas ** 2 - from ** 2) / 19.61) / 30) * 196.85;
}
