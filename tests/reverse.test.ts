import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, BACK_SPEED, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { DEG, add, dot, eulerFrom, nedBasis, qToMat, scale, wrapPi } from '../src/sim/geo.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { DRY, GRASS } from '../src/sim/surface.ts';
import { Input } from '../src/ui/input.ts';

const KT = 0.5144, HZ = 120, level = (wind: [number, number, number] = [0, 0, 0], grass = false): World => ({ ground: () => 0, paved: () => !grass, skin: () => (grass ? GRASS : DRY), air: () => ({ wind, gustRoll: 0 }) });
/** An aircraft on the ground that can be driven a few seconds at a time. The lightest one stands 2.5 degrees higher than its springs say, and rocks for a moment when it is put down, so the tilt is measured after that. */
function park(T: AircraftType, o: { kt?: number; on?: boolean; world?: World } = {}) {
  const rest = restOf(T), ac = new Aircraft(0.6, 0.3, rest.height, 0, (o.kt ?? 0) * KT, rest.pitch, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 };
  as.on = o.on ?? true; as.taxi = true; const from = ac.s.pos, b = nedBasis(0.6, 0.3), world = o.world ?? level(); let tip = 0, fast = 0, n = 0;
  const go = (secs: number, set: Partial<Stick> = {}) => { Object.assign(k, set); for (let i = 0; i < secs * HZ; i++) { as.update(1 / HZ, k, ac, c); ac.step(1 / HZ, c, world); if (++n > 4 * HZ) tip = Math.max(tip, Math.abs(eulerFrom(ac.s.q, ac.t.ned).pitch - rest.pitch)); fast = Math.min(fast, dot(ac.s.vel, qToMat(ac.s.q)[0])); } };
  return { ac, c, go, speed: () => dot(ac.s.vel, qToMat(ac.s.q)[0]), hdg: () => wrapPi(eulerFrom(ac.s.q, ac.t.ned).hdg) / DEG, moved: () => { const d = add(ac.s.pos, from, -1); return { ahead: dot(d, b.n), right: dot(d, b.e) }; }, tip: () => tip / DEG, fast: () => fast };
}

for (const T of TYPES) test(`${T.id}: backs up in a straight line at walking pace, and stops gently`, () => {
  for (const on of [true, false]) for (const grass of [false, true]) {
    const p = park(T, { on, world: level([0, 0, 0], grass) }), what = `${on ? 'assist' : 'manual'}${grass ? ' on grass' : ''}`; p.go(4); p.go(15, { back: true });
    assert.ok(p.speed() < -0.8 * BACK_SPEED && p.fast() > -1.1 * BACK_SPEED, `${what}: ${p.speed().toFixed(2)} m/s`); assert.ok(p.moved().ahead < -25, `${what}: ${p.moved().ahead.toFixed(1)} m`);
    assert.ok(Math.abs(p.hdg()) < 1.5 && Math.abs(p.moved().right) < 0.7, `${what}: turned ${p.hdg().toFixed(1)} degrees, ${p.moved().right.toFixed(1)} m aside`);
    const at = p.moved().ahead; p.go(4, { back: false }); assert.ok(Math.abs(p.speed()) < 0.1, `${what}: still ${p.speed().toFixed(2)} m/s`); assert.ok(at - p.moved().ahead < 4, `${what}: took ${(at - p.moved().ahead).toFixed(1)} m to stop`);
    assert.ok(p.tip() < 3.5, `${what}: tipped ${p.tip().toFixed(1)} degrees`); assert.equal(p.ac.hits, 0); assert.ok(p.ac.t.wheels > 1);
  }
});

test('steering right swings the tail right, like a car', () => {
  for (const T of TYPES) for (const on of [true, false]) { const r = park(T, { on }), l = park(T, { on }); r.go(1); l.go(1); r.go(8, { back: true, yaw: 1 }); l.go(8, { back: true, yaw: -1 }); assert.ok(r.hdg() < -8, `${T.id} ${r.hdg().toFixed(0)}`); assert.ok(l.hdg() > 8, `${T.id} ${l.hdg().toFixed(0)}`); assert.ok(r.tip() < 4 && l.tip() < 4, `${T.id} tipped ${r.tip().toFixed(1)}`); }
});

test('a crosswind does not blow it round', () => {
  for (const T of TYPES) { const b = nedBasis(0.6, 0.3), p = park(T, { world: level(scale(b.e, 12 * KT)) }); p.go(4); p.go(15, { back: true }); assert.ok(Math.abs(p.hdg()) < 5, `${T.id} ${p.hdg().toFixed(1)} degrees`); assert.ok(Math.abs(p.moved().right) < 3, `${T.id} ${p.moved().right.toFixed(1)} m`); }
});

test('rolling at taxi speed it slows down first, then goes back', () => {
  for (const T of TYPES) { const p = park(T, { kt: 8 }); p.go(0.2); p.go(12, { back: true }); assert.ok(p.speed() < -0.8 * BACK_SPEED, `${T.id} ${p.speed().toFixed(2)}`); assert.ok(p.tip() < 3.5, `${T.id} tipped ${p.tip().toFixed(1)}`); }
});

test('held all through a landing it never goes back, until you ask again', () => {
  for (const T of TYPES) { const p = park(T, { kt: 40 }); p.go(0.2); p.go(10, { back: true }); p.go(20, { brake: 1 }); p.go(5, { brake: 0 }); assert.ok(p.fast() > -0.3, `${T.id} ${p.fast().toFixed(2)}`); assert.equal(p.c.push, 0); p.go(0.1, { back: false }); p.go(6, { back: true }); assert.ok(p.speed() < -1.5, `${T.id} ${p.speed().toFixed(2)}`); }
});

test('power or the brakes end it, and it drives off forwards again', () => {
  for (const T of TYPES) { const p = park(T); p.go(1); p.go(6, { back: true }); p.go(3, { brake: 1 }); assert.ok(Math.abs(p.speed()) < 0.1, `${T.id} ${p.speed().toFixed(2)}`); p.go(3, { brake: 0 }); assert.ok(p.speed() < -1); p.go(25, { back: false, throttle: 0.35 }); assert.ok(p.speed() > 2, `${T.id} ${p.speed().toFixed(2)}`); assert.equal(p.c.push, 0); assert.ok(p.tip() < 4, `${T.id} tipped ${p.tip().toFixed(1)}`); }
});

test('nothing happens in the air', () => {
  const T = TYPES[0], ac = new Aircraft(0.6, 0.3, 800, 0, 55, 0, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0, back: false };
  for (let i = 0; i < 240; i++) { k.back = i > 60; as.update(1 / HZ, k, ac, c); ac.step(1 / HZ, c, level()); assert.equal(c.push, 0); }
});

test('the key asks for it only when the power was already off', () => {
  const on: Record<string, (e: object) => void> = {}, real = globalThis.window; globalThis.window = { addEventListener: (n: string, f: (e: object) => void) => { on[n] = f; } } as never;
  try {
    const i = new Input({ addEventListener: () => {} } as never), key = (n: 'keydown' | 'keyup', code: string) => on[n]({ code, target: {}, preventDefault() {} }), run = (secs: number) => { for (let t = 0; t < secs; t += 1 / 60) i.update(1 / 60); }; i.enabled = true;
    i.stick.throttle = 0.3; run(0.1); key('keydown', 'KeyZ'); run(2); assert.equal(i.stick.throttle, 0); assert.equal(i.stick.back, false); key('keyup', 'KeyZ'); run(0.1); key('keydown', 'KeyZ'); run(0.1); assert.equal(i.stick.back, true); key('keyup', 'KeyZ'); run(0.1); assert.equal(i.stick.back, false);
    i.stick.throttle = 0.5; i.touch.back = true; run(1); assert.equal(i.stick.throttle, 0); assert.equal(i.stick.back, true); i.touch.back = false; run(0.1); assert.equal(i.stick.back, false);
  } finally { globalThis.window = real; }
});
