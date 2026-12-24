import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, airDensity, attitude, eulerFrom } from '../src/sim/geo.ts';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { TYPES } from '../src/sim/types.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { GLIDE, approachSpeed } from '../src/game/landing.ts';

const KT = 0.514444, open: World = { ground: () => 0, paved: () => false, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
/** Nobody touches the controls for 20 seconds after a start in the air, with and without assistance. */
for (const T of TYPES) for (const kind of ['approach', 'cruise'] as const) for (const helped of [false, true]) test(`${T.name} starts balanced on ${kind}${helped ? ' with assistance' : ''}`, () => {
  const climb = kind === 'approach' ? -GLIDE : 0, flaps = kind === 'approach' && T.flapSteps[3] ? 2 : 0, V = (kind === 'approach' ? approachSpeed(T) * 1.02 : Math.max(approachSpeed(T) * 1.3, T.cruise * 0.75)) * KT / Math.sqrt(airDensity(1200) / 1.225), ac = new Aircraft(-0.6, 0.3, 1200, 1, V, 0, T); ac.t.up = kind === 'cruise' && !!T.gear.folds;
  const even = ac.settle(climb, flaps), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: even.throttle, flaps, brake: 0, trim: even.trim }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: even.throttle, flaps, brake: 0, trim: even.trim }, p0 = eulerFrom(ac.s.q, ac.t.ned).pitch; as.on = helped; as.reset(T.stab || T.combat ? even.trim : 0); let most = 0;
  assert.ok(Math.abs(even.trim) < 0.95, `trim ${even.trim}`); assert.ok(even.throttle > 0.02 && even.throttle < 0.95, `power ${even.throttle}`);
  for (let i = 0; i < 20 * 120; i++) { as.update(1 / 120, k, ac, c); ac.step(1 / 120, c, open); most = Math.max(most, Math.abs(eulerFrom(ac.s.q, ac.t.ned).pitch - p0) / DEG); }
  const path = 1200 + V * Math.sin(climb) * 20; console.log(`${T.name} ${kind}${helped ? ' helped' : ''}: trim ${even.trim.toFixed(2)}, power ${even.throttle.toFixed(2)}, pitch moved ${most.toFixed(1)} deg, ${(ac.t.lla.h - path).toFixed(0)} m off, ${(ac.t.tas / V * 100).toFixed(0)}% speed`);
  // The aerobatic type is close to neutral, so it wanders a little more.
  assert.ok(most < (T.name.includes('Aerobat') ? 6 : 4), `pitch moved ${most.toFixed(1)} degrees`); assert.ok(Math.abs(ac.t.tas / V - 1) < 0.1, `speed ${ac.t.tas / V}`);
});

/** A crash with the power off afterwards has to come to rest: one or two hits, back on the wheels, and then quiet. */
for (const T of TYPES) test(`${T.name} comes to rest after a crash instead of crashing for ever`, () => {
  for (const slope of [0, 6]) for (const rough of [0, 2]) for (const [pitch, bank, kt] of [[-8, 40, 120], [-25, 0, 130], [-12, -75, 110], [-6, 170, 100]]) {
    const m = (a: number) => (a + 0.6) * 6371000, w: World = { ground: (lat, lon) => m(lat) * Math.tan(slope * DEG) + rough * (Math.sin(m(lat) / 23) + Math.sin(((lon - 0.3) * 6371000) / 17)), paved: () => false, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
    const ac = new Aircraft(-0.6, 0.3, 25 + rough * 2, 0, kt * KT, 0, T), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 1, trim: 0 }; ac.s.q = attitude(-0.6, 0.3, 0, pitch * DEG, bank * DEG);
    let first = -1, late = 0; for (let i = 0; i < 26 * 120; i++) { ac.step(1 / 120, c, w); if (ac.impact) { if (first < 0) first = i; else if (i > first + 10 * 120 && ac.impact.tier > 1) late++; ac.impact = null; } }
    const e = eulerFrom(ac.s.q, ac.t.ned), what = `slope ${slope}, rough ${rough}, pitch ${pitch}, bank ${bank}`; assert.ok(first >= 0, `never hit: ${what}`); assert.equal(late, 0, `${late} more crashes long after the first: ${what}`);
    assert.ok(Math.abs(e.roll) < 0.4 && Math.abs(e.pitch) < 0.5, `not upright, bank ${(e.roll / DEG).toFixed(0)}, pitch ${(e.pitch / DEG).toFixed(0)}: ${what}`); assert.ok(ac.t.agl - ac.rest.height < 1.5, `${ac.t.agl.toFixed(1)} m up: ${what}`);
  }
});
