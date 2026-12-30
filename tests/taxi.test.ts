import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, TAXI_POWER, type Stick } from '../src/sim/assist.ts';
import { len, nedBasis, scale } from '../src/sim/geo.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { FIELDS, runwayAt, runwayHeading } from '../src/world/airports.ts';
import { homeOf, taxiing } from '../src/world/airfield.ts';

const KT = 0.5144, level: World = { ground: () => 0, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
function drive(T: AircraftType, throttle: number, secs: number, o: { taxi?: boolean; on?: boolean; yaw?: number; from?: number; world?: World } = {}) {
  const rest = restOf(T), ac = new Aircraft(0.6, 0.3, rest.height, 0, (o.from ?? 0) * KT, rest.pitch, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: o.yaw ?? 0, throttle, flaps: 0, brake: 0, trim: 0 };
  as.on = o.on ?? true; as.taxi = o.taxi ?? true; let most = 0; for (let i = 0; i < secs * 120; i++) { as.update(1 / 120, k, ac, c); ac.step(1 / 120, c, o.world ?? level); most = Math.max(most, len(ac.s.vel) / KT); } return { kt: len(ac.s.vel) / KT, most, hits: ac.hits };
}

for (const T of TYPES) test(`${T.id}: taxis at 20 knots at most, gets there, and slows for a turn`, () => {
  const full = drive(T, TAXI_POWER, 45), turn = drive(T, TAXI_POWER, 45, { yaw: 1 });
  assert.ok(full.most < 22, `${full.most.toFixed(1)} kt`); assert.ok(full.kt > 16, `${full.kt.toFixed(1)} kt`); assert.ok(turn.kt < 12, `turning at ${turn.kt.toFixed(1)} kt`); assert.equal(full.hits + turn.hits, 0);
});

test('off the taxiway, or without the assist, the power is all yours', () => {
  const T = TYPES[0]; assert.ok(drive(T, 1, 15, { taxi: false }).kt > 40); assert.ok(drive(T, 1, 15, { on: false }).kt > 40);
});

test('a strong wind neither stops you taxiing nor makes you faster, and parked it stays where it is', () => {
  for (const T of TYPES) { const world: World = { ...level, air: () => ({ wind: scale(nedBasis(0.6, 0.3).n, -25 * KT), gustRoll: 0 }) }, r = drive(T, TAXI_POWER, 30, { world }), p = drive(T, 0, 6, { world }); assert.ok(r.kt > 14 && r.most < 22, `${T.id} ${r.kt.toFixed(1)} kt`); assert.ok(p.kt < 0.3, `${T.id} parked at ${p.kt.toFixed(1)} kt`); }
});

test('rolling onto a taxiway too fast slows down gently', () => {
  for (const T of TYPES) { const r = drive(T, 0, 30, { from: 35 }); assert.ok(r.kt < 12, `${T.id} ${r.kt.toFixed(1)} kt`); assert.equal(r.hits, 0, T.id); }
});

test('taxiing covers the taxiway, the grass beside it and crossing a runway, but not a take-off', () => {
  const x = homeOf(FIELDS.find((f) => f.id === 'FACT')!), t = x.taxi!, hdg = runwayHeading(x.runway), way = runwayAt(x.runway, t.exits[0].s, t.side * (t.hold + 8)), mid = runwayAt(x.runway, x.runway.length / 2, 0);
  assert.equal(taxiing(false, way.lat, way.lon, hdg), true); assert.equal(taxiing(true, mid.lat, mid.lon, hdg + Math.PI / 2), true);
  assert.equal(taxiing(true, mid.lat, mid.lon, hdg), false); assert.equal(taxiing(true, mid.lat, mid.lon, hdg + Math.PI), false); assert.equal(taxiing(false, mid.lat, mid.lon, hdg + Math.PI / 2), false);
  assert.equal(taxiing(true, 0, 0, 0), true); assert.equal(taxiing(false, 0, 0, 0), false); // Drifting onto the grass changes nothing, and a field landing is not taxiing.
});
