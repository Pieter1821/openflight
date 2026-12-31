import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { DEG, clamp, dot, eulerFrom, len, nedBasis, qToMat, scale, sub, wrapPi } from '../src/sim/geo.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';

const KT = 0.5144, HZ = 120, B = nedBasis(0.6, 0.3);
/** An aircraft rolling along a runway. `stick` steers the way a thumb on a phone does, `keys` the way [Q] and [E] do. */
function roll(T: AircraftType, o: { v?: number; cross?: number; gust?: number; water?: number; on?: boolean; keys?: boolean; power?: number } = {}) {
  const rest = restOf(T), ac = new Aircraft(0.6, 0.3, rest.height, 0, o.v ?? 0, rest.pitch, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: o.power ?? 0.75, flaps: 0, brake: 0, trim: 0 }, from = ac.s.pos;
  let t = 0; as.on = o.on ?? true; const world: World = { ground: () => 0, paved: () => true, skin: () => ({ paved: true, water: o.water ?? 0, rough: 0.003 }), air: () => ({ wind: scale(B.e, ((o.cross ?? 0) + (o.gust ?? 0) * Math.sin(t * 1.3)) * KT), gustRoll: 0 }) };
  const slip = () => { const m = qToMat(ac.s.q); return len(ac.s.vel) < 3 ? 0 : Math.abs(Math.atan2(dot(ac.s.vel, m[1]), dot(ac.s.vel, m[0]))) / DEG; }, hdg = () => wrapPi(eulerFrom(ac.s.q, ac.t.ned).hdg) / DEG, seen = { slip: 0, lean: 0, aside: 0, pedal: 0 };
  /** Goes on for some seconds, or until it leaves the ground. */
  const go = (secs: number, want = 0) => { for (let i = 0; i < secs * HZ; i++) { t += 1 / HZ; const to = (v: number, up: number, down: number) => v + clamp(want - v, -(want ? up : down) / HZ, (want ? up : down) / HZ), was = c.rudder; k.yaw = to(k.yaw, 2.5, 5); if (!o.keys) k.roll = to(k.roll, 3.2, 6); as.update(1 / HZ, k, ac, c); ac.step(1 / HZ, c, world); if (!ac.t.wheels && t > 1) return false; seen.pedal += Math.abs(c.rudder - was); seen.slip = Math.max(seen.slip, slip()); seen.lean = Math.max(seen.lean, Math.abs(eulerFrom(ac.s.q, ac.t.ned).roll) / DEG); seen.aside = Math.max(seen.aside, Math.abs(dot(sub(ac.s.pos, from), B.e))); } return true; };
  return { ac, k, as, go, slip, hdg, seen, turn: () => Math.abs(ac.s.w[2]) / DEG };
}

for (const T of TYPES) test(`${T.id}: steering at speed turns it without sliding, and letting go calms it at once`, () => {
  for (const on of [true, false]) for (const water of [0, 1]) for (const share of [0.4, 0.65, 0.85]) {
    const r = roll(T, { v: share * T.rotate * KT, on, water, keys: !on }), what = `${on ? 'help' : 'no help'}, ${water} mm, ${share} of take-off speed`; r.go(1); const was = r.hdg(); r.seen.slip = r.seen.lean = 0; r.go(1.2, 1); r.go(1);
    assert.ok(r.hdg() - was > 0.7, `${what}: turned only ${(r.hdg() - was).toFixed(1)}`); assert.ok(r.seen.slip < 6, `${what}: slid ${r.seen.slip.toFixed(1)} degrees`); assert.ok(r.seen.lean < 9, `${what}: leaned ${r.seen.lean.toFixed(1)}`); assert.ok(r.turn() < 3 && r.slip() < 4.5, `${what}: still turning ${r.turn().toFixed(1)}, sliding ${r.slip().toFixed(1)}`); assert.equal(r.ac.hits, 0);
  }
});

for (const T of TYPES) test(`${T.id}: a whole take-off run stays straight with nobody steering, also in a side wind`, () => {
  for (const [cross, gust] of [[3, 0], [10, 4]]) { const r = roll(T, { cross, gust, power: 1 }), left = () => { r.k.pitch = r.ac.t.ias > T.rotate * KT ? 0.5 : 0; return !r.go(0.1); }; let secs = 0; while (secs < 60 && !left()) secs += 0.1; assert.ok(secs < 60, 'never took off'); assert.ok(r.seen.aside < 4, `${cross} kt: ${r.seen.aside.toFixed(1)} m off the line`); assert.ok(r.seen.slip < 4, `${cross} kt: slid ${r.seen.slip.toFixed(1)}`); assert.equal(r.ac.hits, 0); }
});

test('the pedals do not tremble', () => {
  for (const T of TYPES) for (const v of [4, 8, 15, 25]) { const r = roll(T, { v, power: 0.3, cross: 6 }); r.go(1); r.seen.pedal = 0; r.go(4); assert.ok(r.seen.pedal / 4 < 0.6, `${T.id} at ${v} m/s: ${(r.seen.pedal / 4).toFixed(2)} a second`); }
});

test('at walking pace it still turns sharply enough for a taxiway corner', () => {
  for (const T of TYPES) { const r = roll(T, { v: 4, power: 0.25, keys: true }); r.as.taxi = true; r.go(12, 1); const m = Math.abs(T.gear.nose - T.gear.main); assert.ok(len(r.ac.s.vel) / Math.max(Math.abs(r.ac.s.w[2]), 1e-6) < Math.max(14, m * 3.4), `${T.id}: circle of ${(len(r.ac.s.vel) / Math.abs(r.ac.s.w[2])).toFixed(0)} m`); assert.ok(r.slip() < 12, `${T.id} slides ${r.slip().toFixed(1)}`); }
});

test('what it is holding is saved with the flight', () => { const r = roll(TYPES[0], { v: 15, cross: 12 }); r.go(3); const kept = r.as.save(), next = new Assist(); next.load(kept); assert.ok(kept.press !== 0); assert.deepEqual(next.save(), kept); });
