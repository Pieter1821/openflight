import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { trouble } from '../src/game/faults.ts';
import { Gauge, TANKS, levelOf, needFor, reach, sip, startFuel, timeText, weightText } from '../src/game/fuel.ts';
import { airDensity } from '../src/sim/geo.ts';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { TYPES } from '../src/sim/types.ts';

const KT = 0.514444, DT = 1 / 120, by = (id: string) => TYPES.find((t) => t.id === id)!, calm: World = { ground: () => -1e5, paved: () => false, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) }, land: World = { ground: () => 0, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
/** Level at easy cruise, with the power that holds it. */
function cruise(id: string, h = 2500): { ac: Aircraft; c: Controls; run: (secs: number, w?: World) => void } {
  const T = by(id), ac = new Aircraft(0.5, 0.5, h, 0, (T.cruise * 0.9 * KT) / Math.sqrt(airDensity(h) / 1.225), 0, T), e = ac.settle(0, 0), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: e.throttle, flaps: 0, brake: 0, trim: e.trim }; ac.s.rpm = T.engine.kind === 'jet' ? 3000 * (0.3 + 0.7 * e.throttle) : 2400;
  return { ac, c, run: (secs, w = calm) => { for (let i = 0; i < secs / DT; i++) ac.step(DT, c, w); } };
}

test('the hours in the list are what each aircraft really flies on full tanks', () => {
  for (const T of TYPES) { const { ac, run } = cruise(T.id); run(8); const f = ac.s.fuel; run(15); const hours = T.fuel! / ((f - ac.s.fuel) / 15) / 3600; assert.ok(Math.abs(hours / T.hours - 1) < 0.15, `${T.id}: ${hours.toFixed(2)} h, listed ${T.hours}`); }
});
test('the gauge tells the time left at the power you use, and does not jump about', () => {
  const { ac, c, run } = cruise('tourer'), g = new Gauge(); g.reset(ac.s.fuel); for (let i = 0; i < 60; i++) { run(0.5); g.update(0.5, ac.s.fuel, ac.type, 1, true); } const easy = g.secs(ac.s.fuel); assert.ok(Math.abs(easy / 3600 / 4.4 - 1) < 0.15, `${easy / 3600} h`);
  c.throttle = 1; run(0.5); g.update(0.5, ac.s.fuel, ac.type, 1, true); assert.ok(g.secs(ac.s.fuel) > easy * 0.9); for (let i = 0; i < 80; i++) { run(0.5); g.update(0.5, ac.s.fuel, ac.type, 1, true); } assert.ok(g.secs(ac.s.fuel) < easy * 0.95); assert.ok(Math.abs(g.used - (by('tourer').fuel! - ac.s.fuel)) < 0.01);
  g.update(0.5, by('tourer').fuel!, ac.type, 1, false); const used = g.used; g.update(0.5, by('tourer').fuel! - 5, ac.type, 1, true, 5); assert.ok(Math.abs(g.used - used) < 1e-9, 'filling up and leaking are not using');
});
test('fuel burns as many times faster as you ask, and the aircraft gets lighter by just that', () => {
  const spent = (k: number) => { const { ac, run } = cruise('narrow'); ac.thirst = k; const m = ac.mass, f = ac.s.fuel; run(10); assert.ok(Math.abs(m - ac.mass - (f - ac.s.fuel)) < 0.5); return f - ac.s.fuel; }, one = spent(1); assert.ok(Math.abs(spent(10) / one - 10) < 0.3); assert.ok(Math.abs(spent(0.5) / one - 0.5) < 0.05);
});
test('tanks at the start: full, a share, or what the route needs with some in hand', () => {
  for (const T of TYPES) { const full = T.fuel!; assert.deepEqual(TANKS.slice(0, 4).map((k) => startFuel(T, k, 100) / full), [1, 0.75, 0.5, 0.25]); assert.equal(startFuel(T, 'route', null), full); const near = startFuel(T, 'route', 40), far = startFuel(T, 'route', 400); assert.ok(near < far && far <= full && near > full * 0.05, T.id); assert.equal(startFuel(T, 'route', 1e5), full); assert.ok(startFuel(T, 'route', 60, 5) > startFuel(T, 'route', 60, 1)); assert.ok(reach(T, needFor(T, 80)) > 80 * 1.1, T.id); assert.ok(reach(T, needFor(T, 40, 4), 4) > 40, T.id); }
  const T = by('tourer'), { ac, run } = cruise('tourer'); ac.s.fuel = needFor(T, 10, 20); ac.thirst = 20; run((10000 / (T.cruise * 0.9 * KT))); assert.ok(ac.s.fuel > 0, 'the fuel for a route is really enough'); assert.ok(sip(T, 20) > sip(T) * 19);
});
test('empty tanks stop the engine, or leave a little power when you want that', () => {
  const after = (id: string, limp: boolean) => { const { ac, c, run } = cruise(id); c.throttle = 1; ac.s.fuel = 0; ac.limp = limp; run(25); const t = ac.t.thrust, v = ac.t.lla.h + Math.hypot(...ac.s.vel) ** 2 / 19.62; run(15); return { thrust: t, rate: (ac.t.lla.h + Math.hypot(...ac.s.vel) ** 2 / 19.62 - v) / 15, rpm: ac.s.rpm }; };
  for (const T of TYPES) { const dead = after(T.id, false), limps = after(T.id, true); assert.ok(dead.rate < -0.5, `${T.id} glides, ${dead.rate}`); assert.ok(limps.rate > dead.rate + 0.5, `${T.id} keeps some power, ${limps.rate} and ${dead.rate}`); }
});
test('on the last drops the engine coughs, more and more, and only when that is on', () => {
  const coughs = (secs: number, on = true) => { const { ac, run } = cruise('tourer'); ac.coughs = on; ac.s.fuel = sip(ac.type) * secs; let low = 0, n = 0, was = 1; for (let i = 0; i < 80; i++) { run(0.1); ac.s.fuel = sip(ac.type) * secs; if (ac.feed < 1) { low++; if (was === 1) n++; } was = ac.feed; } return { low, n }; };
  assert.equal(coughs(300).low, 0); assert.equal(coughs(5, false).low, 0); const some = coughs(40), many = coughs(5); assert.ok(some.n >= 1 && many.low > some.low * 1.3, `${JSON.stringify(some)} ${JSON.stringify(many)}`);
});
test('dumping stops by itself with a quarter left, and never works on the ground', () => {
  const { ac, run } = cruise('airliner'), full = ac.type.fuel!; ac.s.fuel = full * 0.3; ac.dump = true; run(3); assert.ok(ac.s.fuel < full * 0.285); assert.ok(ac.spilt > full * 0.02); run(6); assert.ok(!ac.dump); assert.ok(ac.s.fuel > full * 0.24 && ac.s.fuel <= full * 0.25);
  const p = new Aircraft(0.5, 0.5, 0, 0, 0, 0, by('airliner')); p.s.pos = new Aircraft(0.5, 0.5, p.rest.height, 0, 0, 0, by('airliner')).s.pos; const c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 1, trim: 0 }; for (let i = 0; i < 240; i++) p.step(DT, c, land); p.dump = true; const f = p.s.fuel; p.step(DT, c, land); p.step(DT, c, land); assert.ok(f - p.s.fuel < 1); assert.ok(!p.dump);
});
test('standing still fills the tanks only where that is allowed', () => {
  const park = (fills: boolean) => { const T = by('bush'), ac = new Aircraft(0.5, 0.5, new Aircraft(0, 0, 0, 0, 0, 0, T).rest.height, 0, 0, new Aircraft(0, 0, 0, 0, 0, 0, T).rest.pitch, T), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 1, trim: 0 }; const kept = ac.save(); ac.load({ ...kept, left: true }); ac.fills = fills; ac.s.fuel = 30; for (let i = 0; i < 600; i++) ac.step(DT, c, land); return ac.s.fuel; };
  assert.ok(park(true) > 34); assert.ok(park(false) <= 30);
});
test('fuel in words: levels, weights and times', () => {
  assert.deepEqual([1, 0.25, 0.2, 0.1, 0].map(levelOf), [0, 0, 1, 2, 3]); assert.deepEqual([weightText(12.4), weightText(1840)], ['12 kg', '1.8 t']); assert.deepEqual([0, 30, 600, 3700, 8000, 4e4, Infinity].map(timeText), ['Empty', '1 min', '10 min', '1 h 00', '2 h 10', '9 h +', '9 h +']);
});
test('the time left stays sensible in a glide with the engine at rest', () => {
  for (const T of TYPES) { const g = new Gauge(), full = T.fuel!; g.reset(full); let f = full; for (let i = 0; i < 200; i++) { f -= sip(T) * 0.02; g.update(0.5, f, T, 1, true); } assert.ok(g.secs(f) < T.hours * 3600 * 1.8, T.id); }
});
test('very low on fuel is a reason for the tower to let you land first, but broken engines come before it', () => {
  const { ac, run } = cruise('tourer'); run(0.1); assert.equal(trouble(ac), null); assert.equal(trouble(ac, true), 'very low on fuel'); ac.s.fuel = 0; assert.equal(trouble(ac, true), 'out of fuel');
});
test('only the airliners have the button to dump fuel, and it has a key', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8'), keys = readFileSync(new URL('../src/ui/input.ts', import.meta.url), 'utf8'); assert.match(page, /data-act="dump" class="dumps"/); assert.match(keys, /KeyY: 'dump'/);
});
