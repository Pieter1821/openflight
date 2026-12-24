/** Flies the fighter through the things only a fighter does, and prints what happened. */
import { DEG, eulerFrom } from '../src/sim/geo.ts';
import { Aircraft } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { TYPES } from '../src/sim/types.ts';
import { air, none } from './perf.ts';

const KT = 0.514444, DT = 1 / 120, T = TYPES[3], W = air(-9999);
export interface Log { t: number; kt: number; mach: number; h: number; g: number; aoa: number; pitch: number; roll: number; vs: number; fuel: number; heat: number; burner: number; wx: number; wy: number }
/** Flies `secs` seconds from height `h` and speed `kt`, with a stick that may depend on time. */
export function fly(on: boolean, h: number, kt: number, secs: number, f: (t: number, ac: Aircraft) => Partial<Stick>, every = 1): Log[] {
  const ac = new Aircraft(-34 * DEG, 18.6 * DEG, h, 0, kt * KT, 1 * DEG, T), as = new Assist(), c = none(), out: Log[] = []; as.on = on; ac.s.rpm = 2800;
  for (let i = 0; i < secs * 120; i++) {
    const t = i / 120; as.update(DT, { roll: 0, pitch: 0, yaw: 0, throttle: 1, flaps: 0, brake: 0, trim: 0, ...f(t, ac) }, ac, c); ac.step(DT, c, W);
    if (i % Math.round(every * 120) === 0) { const e = eulerFrom(ac.s.q, ac.t.ned); out.push({ t, kt: ac.t.ias / KT, mach: ac.t.mach, h: ac.t.lla.h, g: ac.t.g, aoa: ac.t.alpha / DEG, pitch: e.pitch / DEG, roll: e.roll / DEG, vs: ac.t.vs, fuel: ac.s.fuel, heat: ac.t.heat, burner: ac.t.burner, wx: ac.s.w[0] / DEG, wy: ac.s.w[1] / DEG }); }
  }
  return out;
}
const show = (name: string, l: Log[]) => { console.log(name); for (const r of l) console.log('  ' + Object.entries(r).map(([k, v]) => `${k} ${v.toFixed(k === 'mach' || k === 'burner' ? 2 : k === 'g' ? 1 : 0)}`).join('  ')); };
if (process.argv[1]?.endsWith('fighter.ts')) {
  show('Full control: pull hard at 450 kt, dry power, 12 s', fly(false, 3000, 450, 12, (t) => ({ throttle: 0.9, roll: t < 0.5 ? 0.9 : 0, pitch: t > 0.6 ? 1 : 0 }), 1));
  show('Assist: bank hard at 450 kt, dry power, 20 s', fly(true, 3000, 450, 20, (t) => ({ throttle: 0.9, roll: t < 0.7 ? 1 : 0 }), 2));
  show('Assist: pull up from 400 kt with the burner', fly(true, 500, 400, 40, () => ({ pitch: 1 }), 4));
  show('Full control: full stick back and full roll together', fly(false, 5000, 250, 10, () => ({ throttle: 0.9, pitch: 1, roll: 1 }), 1));
  show('Full control: hands off after a snatch', fly(false, 3000, 500, 8, (t) => ({ throttle: 0.7, pitch: t < 0.4 ? 1 : 0, roll: t > 2 && t < 2.4 ? 1 : 0 }), 0.5));
  show('Top speed at 11 km', fly(true, 11000, 300, 240, (_, ac) => ({ pitch: Math.max(-0.3, Math.min(0.3, (11000 - ac.t.lla.h) * 0.0006 - ac.t.vs * 0.01)) }), 24));
  show('Slow down from 700 kt: power off, then with the airbrake', [...fly(true, 600, 700, 21, (_, ac) => ({ throttle: 0, pitch: (600 - ac.t.lla.h) * 0.002 - ac.t.vs * 0.02 }), 10), ...fly(true, 600, 700, 21, (_, ac) => ({ throttle: 0, brake: 1, pitch: (600 - ac.t.lla.h) * 0.002 - ac.t.vs * 0.02 }), 10)]);
}
