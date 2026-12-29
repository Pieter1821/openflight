import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { DEG, clamp, eulerFrom, wrapPi } from '../src/sim/geo.ts';
import { TYPES } from '../src/sim/types.ts';
import { Figures, figuresOf, readBests, type Figure } from '../src/game/figures.ts';

const DT = 1 / 120, by = (id: string) => TYPES.find((T) => T.id === id)!, still: World = { ground: () => -9999, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
type Pilot = (e: { roll: number; pitch: number; hdg: number }, k: Stick, turned: { roll: number; pull: number }, ac: Aircraft) => boolean;
/** Flies level, then the figure with full controls, then level again, and returns what was recognised. */
function fly(id: string, pilot: Pilot): Figure[] {
  const T = by(id), ac = new Aircraft(0.6, 0.3, 3500, 0, T.combat ? 215 : 88, 2 * DEG, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, f = new Figures(), seen: Figure[] = [], turned = { roll: 0, pull: 0 }; let done = false;
  for (let i = 0; i < 80 * 120; i++) {
    const e = eulerFrom(ac.s.q, ac.t.ned), k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: T.combat ? 0.85 : 1, flaps: 0, brake: 0, trim: 0 }; as.on = i < 240 || done;
    if (i >= 240 && !done) { turned.roll += ac.s.w[0] * DT; turned.pull += ac.s.w[1] * DT; done = pilot(e, k, turned, ac); }
    as.update(DT, k, ac, c); ac.step(DT, c, still); const got = f.watch(DT, ac); if (got) seen.push(got);
  }
  return seen;
}
const wings = (roll: number, ac: Aircraft) => clamp(-roll * 1.5 - ac.s.w[0] * 0.4, -1, 1), near = (a: number, deg: number) => Math.abs(a) >= deg * DEG;
const pull = (id: string) => (id === 'jet' ? 0.6 : 0.5);
const PILOTS: Record<string, (id: string) => Pilot> = {
  roll: () => { let up = 0; return (_, k, t) => { if (up++ < 60) k.pitch = 0.25; else k.roll = 1; return near(t.roll, 352); }; },
  loop: (id) => (_, k, t) => { k.pitch = pull(id); return near(t.pull, 352); },
  immelmann: (id) => { let half = false; return (e, k, t) => { half ||= near(t.pull, 170); if (half) k.roll = 1; else k.pitch = pull(id); return half && Math.abs(e.roll) < 12 * DEG; }; },
  splits: (id) => { let half = false; return (e, k, t, ac) => { half ||= near(t.roll, 172); if (!half) k.roll = 1; else { k.pitch = pull(id); k.throttle = 0.2; if (Math.abs(e.roll) > 90 * DEG) k.roll = wings(wrapPi(e.roll - Math.PI), ac); } return half && e.pitch > -4 * DEG && Math.abs(e.roll) < 90 * DEG; }; },
};
for (const id of ['aerobat', 'jet']) for (const [name, make] of Object.entries(PILOTS)) test(`${id}: a ${name} is recognised once and scored`, () => {
  const seen = fly(id, make(id)); console.log(id, name, JSON.stringify(seen)); assert.deepEqual(seen.map((s) => s.id), [name]); assert.ok(seen[0].points > 0 && seen[0].points <= 100);
});
test('steep turns and plain flying are never taken for a figure', () => {
  for (const id of ['aerobat', 'jet']) assert.deepEqual(fly(id, (e, k, t, ac) => { k.roll = clamp((70 * DEG - e.roll) * 1.5 - ac.s.w[0] * 0.4, -1, 1); k.pitch = 0.3; return t.pull > 400 * DEG; }), [], id);
  assert.deepEqual(fly('aerobat', () => true), []);
});
test('only the Aerobat and the Jet are scored, and broken scores are ignored', () => {
  assert.deepEqual(TYPES.filter((T) => figuresOf(T).length).map((T) => T.id), ['aerobat', 'jet']); assert.deepEqual(fly('swift', PILOTS.loop('swift')), []);
  assert.deepEqual(readBests('{"jet roll":80,"x":"y"}'), { 'jet roll': 80 }); for (const bad of [null, '', '[1]', 'nope', 'null']) assert.deepEqual(readBests(bad), {});
});
