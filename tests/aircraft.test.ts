import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, eulerFrom, nedBasis, dot } from '../src/sim/geo.ts';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { TYPES } from '../src/sim/types.ts';
import { climbAt, level as fastest, roll, stall, takeoff, trimmed } from '../tools/perf.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';

const KT = 0.514444, LAT = -34 * DEG, LON = 18.6 * DEG, DT = 1 / 120;
const calm = (ground = -9999, paved = true): World => ({ ground: () => ground, paved: () => paved, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) });
const stick = (o: Partial<Stick> = {}): Stick => ({ roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0, ...o });
const none = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 });

for (const T of TYPES) test(`${T.name} flies the way its card says`, () => {
  const near = (what: string, got: number, want: number, off: number) => assert.ok(Math.abs(got - want) <= off, `${what} ${got.toFixed(1)}, card says ${want}`), o = takeoff(T), hands = trimmed(T);
  near('full-flap stall', stall(T, 3), T.limits[0], 2.5); near('clean stall', stall(T, 0), T.limits[1], 2.5); near('take-off run', o.run, T.run, T.run * 0.12); near('cruise', fastest(T, 0.75), T.cruise, T.cruise * 0.05);
  assert.ok(fastest(T, 1) < T.limits[4], 'too fast in level flight'); assert.ok(hands.wander < 0.03, `nose wanders ${hands.wander.toFixed(3)} rad/s hands-off`); assert.ok(roll(T) > (T.agile < 1 ? 25 : 40), `rolls at ${roll(T).toFixed(0)} deg/s`);
});

/** An 8 knot wind, 25 degrees off the nose from the right: worse than the game ever starts you with. */
const breeze: World = { ...calm(0), air: (_, agl) => { const v = 8 * KT * Math.min(1, 0.6 + agl / 50), n = -v * Math.cos(25 * DEG), e = -v * Math.sin(25 * DEG), b = attitudeBasis; return { wind: [0, 1, 2].map((i) => b.n[i] * n + b.e[i] * e) as [number, number, number], gustRoll: 0 }; } };
const attitudeBasis = nedBasis(LAT, LON);
for (const T of TYPES) for (const on of [false, true]) test(`${T.name}, assist ${on ? 'on' : 'off'}: stick held right back, the tail stays clear and it tracks the centreline`, () => {
  const ac = new Aircraft(LAT, LON, restOf(T).height, 0, 0, restOf(T).pitch, T), as = new Assist(), c = none(), from = ac.s.pos; as.on = on; let side = 0, up = 0, steep = 0;
  for (let i = 0; i < 60 * 120 && up < 3 * 120; i++) {
    as.update(DT, stick({ throttle: 1, flaps: T.flapSteps[1] ? 1 : 0, pitch: ac.t.ias > T.rotate * KT ? 1 : 0 }), ac, c); ac.step(DT, c, breeze);
    const d = ac.s.pos.map((v, k) => v - from[k]) as typeof from; if (ac.t.wheels) side = Math.max(side, Math.abs(dot(d, attitudeBasis.e))); if (ac.t.agl > T.gear.z + 1.7) up++; if (ac.t.wheels) steep = Math.max(steep, eulerFrom(ac.s.q, ac.t.ned).pitch);
  }
  assert.equal(ac.hits, 0); assert.ok(up > 0, 'never left the ground'); assert.ok(T.gear.nose < 0 || steep < ac.tailAngle - 2 * DEG, `nose reached ${(steep / DEG).toFixed(1)} of ${(ac.tailAngle / DEG).toFixed(1)} degrees`); assert.ok(side < 6, `drifted ${side.toFixed(1)} m`);
});

for (const T of TYPES) test(`${T.name} stands still on its wheels, and its brakes do not tip it over`, () => {
  const R = restOf(T), ac = new Aircraft(LAT, LON, R.height, 0, 0, R.pitch, T), c = none(), w = calm(0), as = new Assist();
  for (let i = 0; i < 5 * 120; i++) { as.update(DT, stick(), ac, c); ac.step(DT, c, w); }
  assert.equal(ac.t.wheels, 3); assert.ok(Math.abs(ac.t.agl - R.height) < 0.08, `settled ${(ac.t.agl - R.height).toFixed(2)} m away`); assert.ok(ac.t.tas < 0.4, `creeps at ${ac.t.tas.toFixed(2)} m/s`);
  const run = new Aircraft(LAT, LON, R.height, 0, T.rotate * 0.8 * KT, R.pitch, T), k = none(); let low = 9;
  for (let i = 0; i < 40 * 120; i++) { as.update(DT, stick({ brake: 1 }), run, k); run.step(DT, k, w); low = Math.min(low, eulerFrom(run.s.q, run.t.ned).pitch); }
  assert.equal(run.hits, 0); assert.ok(run.t.tas < 0.5, 'did not stop'); assert.ok(low > -5 * DEG, `nose dropped to ${(low / DEG).toFixed(1)}`);
});

test('the afterburner lights only at the top of the lever, and only on the military jet', () => {
  for (const T of TYPES) for (const [lever, lit] of [[0.9, false], [1, true]] as const) {
    const ac = new Aircraft(LAT, LON, 3000, 0, T.cruise * 0.8 * KT, 0, T), as = new Assist(), c = none(), w = calm(0); as.on = true;
    for (let i = 0; i < 12 * 120; i++) { as.update(DT, stick({ throttle: lever }), ac, c); ac.step(DT, c, w); }
    assert.ok(Math.abs(ac.t.burner - (lit && T.combat ? 1 : 0)) < 1e-6, `${T.name} at ${lever}`); if (!T.combat || !lit) continue;
    as.update(DT, stick({ throttle: 0.6 }), ac, c); for (let i = 0; i < 60; i++) ac.step(DT, { ...c, throttle: 0.6 }, w); assert.equal(ac.t.burner, 0, 'still lit after the lever came back');
  }
});

test('each aircraft can really reach the height the route list says, and little more', () => {
  for (const T of TYPES) { const at = climbAt(T, T.ceiling); assert.ok(at > 60, `${T.id} climbs at ${at.toFixed(0)} ft/min at ${T.ceiling} m`); if (!T.combat) { const over = climbAt(T, T.ceiling * 1.25); assert.ok(over < 120, `${T.id} still climbs at ${over.toFixed(0)} ft/min above its ceiling`); } }
});
