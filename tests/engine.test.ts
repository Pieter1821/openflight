import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG } from '../src/sim/geo.ts';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { TYPES } from '../src/sim/types.ts';
import { Starter, type Stance } from '../src/game/starter.ts';

const DT = 1 / 120, flat: World = { ground: () => 0, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) }, none = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 1, trim: 0 });
const stood: Stance = { ground: true, speed: 0, throttle: 0, waiting: false, crashed: false }, run = (s: Starter, off: boolean, secs: number, o: Partial<Stance> = {}) => { for (let t = 0; t < secs; t += 0.1) off = s.update(0.1, off, { ...stood, ...o }); return off; };

test('the engine stops a few seconds after the aircraft, and power starts it again', () => {
  const s = new Starter(); assert.equal(run(s, false, 60, { speed: 5 }), false, 'rolling'); assert.equal(run(s, false, 2), false, 'a short stop'); assert.equal(run(s, false, 5), true, 'stopped');
  assert.equal(run(s, true, 5, { speed: 1 }), true, 'pushed back with the engine off'); assert.equal(run(s, true, 0.1, { throttle: 0.2 }), false, 'power');
});
test('the engine keeps running in the air, while waiting for the tower, and when the switch is off', () => {
  const s = new Starter(); assert.equal(run(s, false, 60, { ground: false }), false); assert.equal(run(s, true, 0.1, { ground: false }), false, 'never off in the air'); assert.equal(run(s, false, 60, { waiting: true }), false); s.on = false; assert.equal(run(s, false, 60), false); assert.equal(run(s, true, 0.1), false);
});
test('a crash stops the engine, and you can still fly on', () => { const s = new Starter(); assert.equal(run(s, false, 1, { crashed: true, speed: 20 }), false, 'still sliding'); assert.equal(run(s, false, 0.1, { crashed: true, speed: 1 }), true); s.on = false; assert.equal(run(s, true, 5, { crashed: true }), true); assert.equal(run(s, true, 0.1, { crashed: true, throttle: 1 }), false); });

for (const T of TYPES) test(`${T.name}: the engine winds down to nothing, starts again and takes off power`, () => {
  const ac = new Aircraft(-34 * DEG, 18 * DEG, restOf(T).height, 0, 0, restOf(T).pitch, T), c = none(), go = (secs: number) => { for (let i = 0; i < secs * 120; i++) ac.step(DT, c, flat); };
  go(6); const idle = ac.s.rpm; assert.ok(idle > 440, `idle ${idle}`); const fuel = ac.s.fuel; ac.off = true; go(3); assert.ok(ac.s.rpm < idle, 'winding down'); go(17); assert.ok(ac.s.rpm < 40, `still ${ac.s.rpm.toFixed(0)}`); assert.ok(Math.abs(ac.t.thrust) < 40, `thrust ${ac.t.thrust}`);
  const left = ac.s.fuel; go(5); assert.equal(ac.s.fuel, left, 'no fuel used'); assert.ok(left <= fuel); ac.off = false; go(8); assert.ok(ac.s.rpm > idle * 0.85, `back at ${ac.s.rpm.toFixed(0)} of ${idle.toFixed(0)}`);
  c.throttle = 1; go(12); assert.ok(ac.s.rpm > 2000, `full power ${ac.s.rpm.toFixed(0)}`); assert.ok([...ac.s.vel, ac.s.rpm, ac.t.thrust].every(Number.isFinite));
});
