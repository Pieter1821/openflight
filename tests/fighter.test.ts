import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TYPES } from '../src/sim/types.ts';
import { climb, level } from '../tools/perf.ts';
import { fly } from '../tools/fighter.ts';

const rest = TYPES.filter((T) => !T.combat), jet = TYPES.find((T) => T.combat)!;
test('it outruns and outclimbs everything else by a wide margin', () => {
  const top = level(jet, 1), up = climb(jet); for (const T of rest) { assert.ok(top > level(T, 1) * 1.8, `${T.name} is too close in speed`); assert.ok(up > climb(T) * 3, `${T.name} is too close in climb`); }
  assert.ok(top > 740 && top < 820, `${top.toFixed(0)} kt low down`);
});
test('it takes time to gather speed, and the afterburner clearly helps', () => {
  const run = (throttle: number) => fly(true, 600, 300, 11, (_, ac) => ({ throttle, pitch: (600 - ac.t.lla.h) * 0.002 - ac.t.vs * 0.02 }), 10), dry = run(0.9), wet = run(1);
  assert.ok(wet[1].kt - wet[0].kt > (dry[1].kt - dry[0].kt) * 1.5, `${wet[1].kt - wet[0].kt} against ${dry[1].kt - dry[0].kt}`); assert.ok(wet[1].kt - wet[0].kt < 230, 'gains speed too suddenly'); assert.ok(dry[0].fuel - dry[1].fuel < (wet[0].fuel - wet[1].fuel) / 3, 'the afterburner should cost much more fuel');
});
test('a hard turn costs speed or height, and never passes the load or angle limits', () => {
  for (const on of [false, true]) { const l = fly(on, 3000, 450, 14, (t) => ({ throttle: 0.9, roll: t < 1.2 ? 1 : 0, pitch: t > 0.8 ? 1 : 0 }), 0.25), a = l[4], b = l[l.length - 1], energy = (r: typeof a) => r.h + (r.mach * 330) ** 2 / 19.6;
    assert.ok(energy(b) < energy(a) - 250, 'the turn was free'); assert.ok(Math.max(...l.map((r) => r.g)) < jet.gMax + 1, 'too much load'); assert.ok(Math.max(...l.map((r) => r.aoa)) < jet.wing.hi, 'stalled'); }
});
test('full stick both ways never throws it out of control', () => {
  for (const kt of [180, 300, 600]) for (const p of [1, -1]) { const l = fly(false, 6000, kt, 12, () => ({ throttle: 0.9, pitch: p, roll: 1 }), 0.1); assert.ok(l.every((r) => Math.abs(r.aoa) < jet.wing.hi && Math.abs(r.wx) < 330 && Math.abs(r.wy) < 60), `lost control at ${kt} kt`); }
});
test('it climbs steeply in assisted flight', () => { const l = fly(true, 500, 400, 12, () => ({ pitch: 1 }), 1), b = l[l.length - 1]; assert.ok(b.pitch > 70 && b.vs > 150, `${b.pitch.toFixed(0)} degrees, ${b.vs.toFixed(0)} m/s`); });
test('the engine protects itself when the afterburner runs too long, and it comes back after cooling', () => {
  const l = fly(true, 9000, 350, 230, (_, ac) => ({ pitch: Math.max(-0.3, Math.min(0.3, (9000 - ac.t.lla.h) * 0.0006 - ac.t.vs * 0.01)) }), 5), off = l.findIndex((r) => r.t > 20 && r.burner < 0.05); assert.ok(l[off].t > 100, `cut out after ${l[off].t} s`); assert.ok(l.slice(off).some((r) => r.burner > 0.9), 'never came back'); assert.ok(Math.max(...l.map((r) => r.heat)) < 880);
});
test('it runs out of fuel without breaking, and the airbrake slows it down', () => {
  const hold = (h: number) => (_: number, ac: Parameters<Parameters<typeof fly>[4]>[1]) => ({ pitch: (h - ac.t.lla.h) * 0.002 - ac.t.vs * 0.02 }), slow = (brake: number) => fly(true, 600, 600, 9, (t, ac) => ({ ...hold(600)(t, ac), throttle: 0, brake }), 8)[1].kt;
  assert.ok(slow(1) < slow(0) - 40); const dry = fly(true, 8000, 300, 6, (_, ac) => { ac.s.fuel = 0; return { throttle: 1 }; }, 5)[1]; assert.equal(dry.burner, 0); assert.ok(Number.isFinite(dry.kt));
});
