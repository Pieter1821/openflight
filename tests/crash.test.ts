import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { DEG, eulerFrom, len } from '../src/sim/geo.ts';
import { damaged, peck, sound } from '../src/sim/health.ts';
import { DRY, SEA } from '../src/sim/surface.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { approachSpeed } from '../src/game/landing.ts';
import { strikes } from '../src/game/clash.ts';

const KT = 0.514444, DT = 1 / 120, air = () => ({ wind: [0, 0, 0] as [number, number, number], gustRoll: 0 }), sea: World = { ground: () => 0, paved: () => false, skin: () => SEA, air }, land: World = { ground: () => 0, paved: () => true, skin: () => DRY, air };
const none = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }), idle = (flaps: number): Stick => ({ roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps, brake: 0, trim: 0 }), by = (id: string) => TYPES.find((T) => T.id === id)!;
/** Comes down flat from a few metres at approach speed, wheels up where they fold. */
function descend(T: AircraftType, fpm: number, roll = 0, world = sea) {
  const v = approachSpeed(T) * KT, flaps = T.flapSteps[3] ? 3 : 0, ac = new Aircraft(0.6, 0.3, ac0(T) + 2.5, 0.5, v, 3 * DEG, T), k = idle(flaps), c = none(), as = new Assist(); ac.t.up = !!T.gear.folds; ac.settle(-fpm / 196.85 / v, flaps); as.reset(); if (roll) ac.s.q = new Aircraft(0.6, 0.3, 0, 0.5, 0, 0, T).s.q;
  return { ac, k, c, as, step: () => { if (!ac.afloat && !ac.lost && !ac.hits) as.update(DT, k, ac, c); ac.step(DT, c, world); } };
}
const ac0 = (T: AircraftType) => new Aircraft(0, 0, 0, 0, 0, 0, T).rest.height;

for (const T of TYPES) test(`${T.id}: a gentle landing on water slides, floats for a while and then goes under`, () => {
  const { ac, step } = descend(T, 200); let t = 0; for (; t < 60 && !ac.afloat; t += DT) step(); assert.ok(ac.afloat, `still going ${len(ac.s.vel).toFixed(0)} m/s at ${ac.t.agl.toFixed(1)} m`); assert.equal(ac.hits, 0, `hit at ${ac.hit.toFixed(1)} m/s`); assert.ok(t > 3 && t < 40, `slid for ${t.toFixed(1)} s`);
  for (let i = 0; i < 12 * 120; i++) step(); const e = eulerFrom(ac.s.q, ac.t.ned); assert.ok(ac.t.agl > -0.5 && ac.t.agl < 3, `rides at ${ac.t.agl.toFixed(1)} m`); assert.ok(Math.abs(e.roll) < 8 * DEG && Math.abs(e.pitch) < 8 * DEG); assert.ok(len(ac.s.vel) < 3); assert.ok(ac.flood > 0.1 && ac.flood < 0.4); assert.equal(ac.t.wheels, 0);
  for (let i = 0; i < 45 * 120; i++) step(); assert.equal(ac.flood, 1); assert.ok(ac.t.agl < -T.fin.h, `went down to ${ac.t.agl.toFixed(1)} m`); assert.ok(ac.s.pos.every(Number.isFinite));
});

test('touching water lightly and climbing away again is possible', () => {
  const T = by('tourer'), { ac, k, c, as, step } = descend(T, 150); let wet = false, top = 0; for (let i = 0; i < 25 * 120; i++) { step(); if (ac.scrape) wet = true; if (wet) { k.throttle = 1; k.flaps = 1; k.pitch = ac.t.ias > T.rotate * KT ? 0.5 : 0.1; } if (wet) top = Math.max(top, ac.t.agl); } void c; void as; assert.ok(wet); assert.ok(!ac.afloat && top > 15, `reached ${top.toFixed(1)} m, afloat ${ac.afloat}`);
});

test('falling onto water breaks the aircraft up, and what is left sinks within seconds', () => {
  for (const T of TYPES) {
    const { ac, c } = descend(T, 200); ac.s.vel = ac.s.vel.map((v, i) => v + ac.t.ned.d[i] * 9) as [number, number, number]; for (let i = 0; i < 120 && !ac.impact; i++) ac.step(DT, c, sea); assert.equal(ac.impact?.tier, 3, T.id); assert.ok(ac.impact!.sink > 6);
    ac.lose('water'); for (let i = 0; i < 14 * 120; i++) ac.step(DT, c, sea); assert.equal(ac.flood, 1); assert.ok(ac.t.agl < -2 && len(ac.s.vel) < 1.5, `${T.id} ${ac.t.agl}`); assert.ok(eulerFrom(ac.s.q, ac.t.ned).pitch < -30 * DEG, 'nose first');
  }
});

test('a wreck on land stays exactly where it fell, and hard landings are still only hard landings', () => {
  const T = by('airliner'), { ac, c } = descend(T, 200, 0, land); ac.lose('land'); const at = [...ac.s.pos]; for (let i = 0; i < 600; i++) ac.step(DT, c, land); assert.deepEqual([...ac.s.pos], at); assert.equal(ac.t.tas, 0); assert.equal(ac.s.rpm, 0);
  const b = by('tourer'), d = new Aircraft(0.6, 0.3, ac0(b) + 1.9, 0, approachSpeed(b) * KT * 0.5, 2 * DEG, b); let worst = 0; for (let i = 0; i < 240; i++) { d.step(DT, none(), land); if (d.impact) { worst = Math.max(worst, d.impact.tier); d.impact = null; } } assert.ok(worst < 3); assert.equal(d.lost, null);
});

test('what a bird hits depends on where it is', () => {
  for (const T of TYPES) {
    const nose = T.body[0][0], hit = (y: number, z: number, x = nose + 4) => strikes(T, [x, y, z], [-40, y, z], 0.3), E = T.engine, W = T.wing; assert.equal(hit(0, -30), null, `${T.id} above`); assert.equal(hit(W.half + 5, 0), null, `${T.id} beside`);
    for (const k of [1, -1]) { const w = hit(k * W.half * 0.55, W.z - Math.tan(W.dihedral * DEG) * W.half * 0.55); assert.equal(w?.spot, 'wing', `${T.id} wing`); assert.equal(w!.side, k > 0 ? 1 : 0); }
    if (E.kind !== 'jet') assert.equal(hit(E.diameter * 0.3, 0.1)?.spot, 'engine', `${T.id} propeller`); else if (E.pods) { const p = hit(-E.pods.y, E.pods.z); assert.equal(p?.spot, 'engine'); assert.equal(p!.side, 0); assert.equal(hit(0, -1.2)?.spot, 'glass'); } else assert.equal(hit(0, 0.3)?.spot, 'engine', `${T.id} intake`);
    assert.equal(strikes(T, [nose + 60, 0, 0], [nose + 30, 0, 0], 0.3), null, 'not there yet');
  }
});

test('faster and heavier birds do more harm, and a whole flock still leaves enough to fly home', () => {
  for (const T of TYPES) {
    const lost = (force: number) => { const h = sound(); peck(h, T, 'engine', 0, force); return 1 - h.power[0]; }; assert.ok(lost(1) > lost(0.4) && lost(0.4) > 0, T.id); assert.equal(lost(0.07), 0, 'a small bird is only a bump'); assert.ok(lost(1) < 0.35, 'one gull is not the end');
    const h = sound(); for (let i = 0; i < 60; i++) for (const s of ['engine', 'wing', 'tail', 'body', 'glass'] as const) peck(h, T, s, (i & 1) as 0 | 1, 3); assert.ok(damaged(h)); assert.ok(Math.max(...h.power) >= 0.4, `${T.id} ${h.power}`); assert.ok(h.controls >= 0.7 && h.torn[0] <= 0.1 && h.torn[1] <= 0.1 && h.drag <= 0.5);
    const g = sound(); assert.ok(!peck(g, T, 'glass', 0, 3)); assert.ok(!damaged(g), 'the windscreen holds');
  }
});
