import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { DEG, eulerFrom, wrapPi } from '../src/sim/geo.ts';
import { TYPES } from '../src/sim/types.ts';

const calm: World = { ground: () => 0, paved: () => false, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
for (const [id, speed] of [['jet', 200], ['jet', 110], ['aerobat', 75], ['aerobat', 55]] as const) test(`${id} at ${speed} m/s: holding the stick over rolls right round, letting go levels`, () => {
  const T = TYPES.find((x) => x.id === id)!, ac = new Aircraft(0.6, 0.3, 2500, 0, speed, 2 * DEG, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0.9, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0.9, flaps: 0, brake: 0, trim: 0 };
  let turned = 0, last = 0, low = 1e9;
  const run = (secs: number) => { for (let i = 0; i < secs * 120; i++) { as.update(1 / 120, k, ac, c); ac.step(1 / 120, c, calm); const r = eulerFrom(ac.s.q, ac.t.ned).roll; turned += wrapPi(r - last); last = r; low = Math.min(low, ac.t.lla.h); } };
  run(2); turned = 0; k.roll = 1; run(5); const round = turned / DEG; k.roll = 0; run(5); const bank = last / DEG;
  console.log(`${id} ${speed}: rolled ${round.toFixed(0)} deg in 5 s, bank ${bank.toFixed(0)} after letting go, lowest ${low.toFixed(0)} m`);
  assert.ok(round > 360); assert.ok(Math.abs(bank) < 10); assert.equal(ac.hits, 0); assert.ok(low > 1500);
});

test('the airliner still stops at its bank limit', () => {
  const T = TYPES.find((x) => x.id === 'airliner')!, ac = new Aircraft(0.6, 0.3, 2500, 0, 120, 2 * DEG, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0.9, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 1, pitch: 0, yaw: 0, throttle: 0.9, flaps: 0, brake: 0, trim: 0 };
  let most = 0; for (let i = 0; i < 8 * 120; i++) { as.update(1 / 120, k, ac, c); ac.step(1 / 120, c, calm); most = Math.max(most, Math.abs(eulerFrom(ac.s.q, ac.t.ned).roll) / DEG); }
  assert.ok(most < 55, `${most}`);
});

for (const id of ['tourer', 'bush', 'jet', 'airliner', 'narrow']) test(`${id}: flaps fold away when flown too fast and come back when slow`, () => {
  const T = TYPES.find((x) => x.id === id)!, run = (kt: number, from: number) => { const ac = new Aircraft(0.6, 0.3, 2500, 0, kt * 0.5144, 2 * DEG, T), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0.5, flaps: 2, brake: 0, trim: 0 }; ac.s.flaps = from; for (let i = 0; i < 120; i++) ac.step(1 / 120, c, calm); return ac; };
  const fast = run(T.limits[2] * 1.3, 0.3), slow = run(T.limits[2] * 0.8, 0);
  assert.ok(fast.s.flaps < 0.3 - 5 * DEG, 'folding'); assert.ok(slow.s.flaps > 5 * DEG, 'coming out'); assert.ok(fast.h.flaps);
});
