import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { DEG } from '../src/sim/geo.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { approachSpeed } from '../src/game/landing.ts';

const KT = 0.514444, DT = 1 / 120, level: World = { ground: () => 0, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
const still = (throttle: number, pitch: number, flaps: number): Stick => ({ roll: 0, pitch, yaw: 0, throttle, flaps, brake: 0, trim: 0 }), none = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 });

/** Comes down to the runway from 2.5 m and lets it roll, without touching anything else. */
function touch(T: AircraftType, fast: number, fpm: number, pitch: number, throttle: number) {
  const v = (approachSpeed(T) + fast) * KT, flaps = T.flapSteps[3] ? 3 : 0, ac = new Aircraft(0.6, 0.3, 2.5, 0, v, 3 * DEG, T), k = still(throttle, pitch, flaps), c = none(), as = new Assist(); ac.s.pos = new Aircraft(0.6, 0.3, ac.rest.height + 2.5, 0, v, 0, T).s.pos; ac.t.up = false; ac.settle(-fpm / 196.85 / v, flaps); as.reset();
  let at = -1, high = 0, air = 0; for (let i = 0; i < 20 * 120 && !ac.hits && (at < 0 || i < at + 6 * 120); i++) { as.update(DT, k, ac, c); ac.step(DT, c, level); if (at < 0 && ac.t.wheels) at = i; if (at >= 0) { high = Math.max(high, ac.t.agl - ac.rest.height); if (!ac.t.wheels) air += DT; } } return { down: at >= 0, high, air, hits: ac.hits };
}

for (const T of TYPES) test(`${T.id}: stays down after an ordinary touchdown, whatever the stick is doing`, () => {
  for (const fast of [-5, 0, 5, 15]) for (const fpm of [200, 400]) for (const [pitch, throttle] of [[0, 0], [1, 0], [0, 0.2]]) {
    const r = touch(T, fast, fpm, pitch, throttle), what = `${fast} kt fast, ${fpm} ft/min, stick ${pitch}, power ${throttle}: ${r.high.toFixed(2)} m up, ${r.air.toFixed(1)} s in the air`; assert.ok(r.down, `never landed, ${what}`); assert.equal(r.hits, 0, what); assert.ok(r.high < 1 && r.air < 2.2, what);
  }
});

test('power still takes you up again after touching down', () => {
  for (const T of TYPES) {
    const v = (approachSpeed(T) + 5) * KT, flaps = T.flapSteps[3] ? 2 : 0, ac = new Aircraft(0.6, 0.3, 6, 0, v, 3 * DEG, T), k = still(0, 0, flaps), c = none(), as = new Assist(); ac.t.up = false; ac.settle(-1.2 / v, flaps); as.reset(); let at = -1, top = 0;
    for (let i = 0; i < 50 * 120; i++) { if (at < 0 && ac.t.wheels) at = i; if (at >= 0 && i > at + 60) { k.throttle = 1; k.pitch = ac.t.ias > T.rotate * 1.05 * KT && ac.t.vs < 3 ? 0.6 : 0; } as.update(DT, k, ac, c); ac.step(DT, c, level); if (at >= 0) top = Math.max(top, ac.t.agl); } assert.ok(at >= 0, `${T.id} never touched`); assert.equal(ac.hits, 0, T.id); assert.ok(top > 60, `${T.id} only reached ${top.toFixed(0)} m`);
  }
});

test('a fast low pass with the power off can still pull up', () => {
  for (const id of ['jet', 'aerobat', 'tourer']) { const T = TYPES.find((x) => x.id === id)!, v = T.limits[3] * (T.combat ? 0.5 : 0.9) * KT, ac = new Aircraft(0.6, 0.3, 9, 0, v, 1 * DEG, T), k = still(0, 1, 0), c = none(), as = new Assist(); ac.t.up = !!T.gear.folds; ac.settle(-0.005, 0); as.reset(); let top = 0; for (let i = 0; i < 6 * 120; i++) { as.update(DT, k, ac, c); ac.step(DT, c, level); top = Math.max(top, ac.t.agl); } assert.ok(top > 50, `${id} reached ${top.toFixed(0)} m`); assert.equal(ac.hits, 0, id); }
});
