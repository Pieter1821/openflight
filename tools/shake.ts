/** How a rough day feels in each aircraft, flown level with nobody touching the stick. `node tools/shake.ts` */
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { Weather } from '../src/sim/weather.ts';
import { DEG, add, eulerFrom } from '../src/sim/geo.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';

const DT = 1 / 120, KT = 0.514444;
export interface Ride { /** Strongest bump, in g away from 1. */ g: number; /** Usual roll and pitch rocking, in degrees. */ roll: number; pitch: number; /** How quickly the attitude is seen to jerk, in degrees a second for each frame drawn: what the eye reads as trembling. */ jerk: number; /** Times a second the rocking changes direction. */ turns: number }
export function ride(T: AircraftType, gust: number, wind: number, agl = 900, seconds = 60): Ride {
  const w = new Weather({ fromDeg: 160, speedKt: wind, gust, seed: 11 }, () => 0), world: World = { ground: () => 0, paved: () => false, air: w.air.bind(w) };
  const ac = new Aircraft(-0.59, 0.32, agl, 0, T.cruise * 0.85 * KT, 1 * DEG, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0.6, flaps: 0, brake: 0, trim: 0 };
  // It starts out already moving with the wind, as a real flight would.
  { const { wind } = w.air({ lat: -0.59, lon: 0.32, h: agl }, agl, DT, 60); ac.s.vel = add(ac.s.vel, wind); }
  const g: number[] = [], roll: number[] = [], pitch: number[] = []; 
  for (let i = 0; i < (15 + seconds) * 120; i++) {
    k.throttle = Math.min(1, Math.max(0.1, k.throttle + (T.cruise * 0.85 * KT - ac.t.tas) * 0.00005)); as.update(DT, k, ac, c); ac.step(DT, c, world);
    if (i >= 15 * 120 && i % 2 === 0) { const e = eulerFrom(ac.s.q, ac.t.ned); g.push(ac.t.g); roll.push(e.roll / DEG); pitch.push(e.pitch / DEG); }
  }
  const sd = (a: number[]) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
  const speed = (a: number[]) => a.slice(1).map((v, i) => (v - a[i]) * 60), r = speed(roll), p = speed(pitch), jr = speed(r).map((v) => v / 60), jp = speed(p).map((v) => v / 60);
  const flips = (a: number[]) => { let n = 0, s = 0; for (const v of a) { const q = v > 0.4 ? 1 : v < -0.4 ? -1 : 0; if (q && q !== s) { if (s) n++; s = q; } } return n; };
  return { g: g.map((v) => Math.abs(v - 1)).sort((a, b) => a - b)[Math.floor(g.length * 0.995)], roll: sd(roll), pitch: sd(pitch), jerk: Math.hypot(sd(jr), sd(jp)), turns: Math.max(flips(r), flips(p)) / seconds };
}
if (import.meta.main) for (const [gust, wind] of [[0.35, 8], [0.6, 20], [1, 40]]) for (const T of TYPES) { const r = ride(T, gust, wind); console.log(`gusts ${gust} wind ${wind} kt  ${T.name.padEnd(9)} bumps ${r.g.toFixed(2)} g  roll ${r.roll.toFixed(1)}  pitch ${r.pitch.toFixed(1)}  jerk ${r.jerk.toFixed(2)}  changes ${r.turns.toFixed(1)}/s`); }
