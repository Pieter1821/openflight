import { test } from 'node:test';
import assert from 'node:assert/strict';
import { airDensity, len, sub } from '../src/sim/geo.ts';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { TYPES } from '../src/sim/types.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { Autopilot } from '../src/game/autopilot.ts';
import { approachSpeed } from '../src/game/landing.ts';
import { readFlight, type SavedFlight } from '../src/game/saved.ts';
import { FIELDS } from '../src/world/airports.ts';

const DT = 1 / 120, open: World = { ground: () => 0, paved: () => false, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) }, home = FIELDS[0];
function aloft(T: (typeof TYPES)[number]) {
  const kt = Math.max(approachSpeed(T) * 1.3, T.cruise * 0.75), ac = new Aircraft(-0.6, 0.3, 1200, 1, kt * 0.514444 / Math.sqrt(airDensity(1200) / 1.225), 0, T), even = ac.settle(0, 0), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: even.throttle, flaps: 0, brake: 0, trim: even.trim }, k: Stick = { ...c, roll: 0, pitch: 0, yaw: 0 };
  as.reset(T.stab || T.combat ? even.trim : 0); return { ac, as, c, k };
}
function flight(T: (typeof TYPES)[number]): { f: SavedFlight; at: ReturnType<typeof aloft> } {
  const at = aloft(T), { ac, as, c, k } = at; k.roll = 0.4; for (let i = 0; i < 600; i++) { as.update(DT, k, ac, c); ac.step(DT, c, open); } k.roll = 0;
  const { roll, pitch, yaw, throttle, flaps, brake, trim } = k, r = home.runways[0];
  return { at, f: { v: 1, type: T.id, livery: 0, field: home.id, craft: ac.save(), stick: { roll, pitch, yaw, throttle, flaps, brake, trim }, assist: as.save(), auto: new Autopilot().save(), wind: 10, from: 10, sight: null, later: [], dest: { field: home.id, ident: r.a.ident, hdg: 0 }, route: { sight: null, field: home.id, more: [] }, joined: false, practice: false, view: 'chase', trip: { airborne: 5, sink: 0, landed: false, topAgl: 1200, hits: 0, hint: false } } };
}
for (const T of TYPES) test(`${T.name} flies on exactly as it was after being saved`, () => {
  const { f, at } = flight(T), back = readFlight(JSON.stringify(f)); assert.ok(back, 'the saved flight was refused');
  const ac = new Aircraft(0, 0, 0, 0, 0, 0, T), as = new Assist(), c: Controls = { ...at.c, aileron: 0, elevator: 0, rudder: 0 }, k = back.stick; ac.load(back.craft); as.load(back.assist);
  for (let i = 0; i < 20 * 120; i++) { at.as.update(DT, at.k, at.ac, at.c); at.ac.step(DT, at.c, open); as.update(DT, k, ac, c); ac.step(DT, c, open); }
  const off = len(sub(ac.s.pos, at.ac.s.pos)); assert.ok(off < 0.01, `${off} m away after 20 seconds`);
});
test('a flight that cannot be read is refused', () => {
  const { f } = flight(TYPES[0]), bad = (change: (x: any) => void) => { const x = JSON.parse(JSON.stringify(f)); change(x); return readFlight(JSON.stringify(x)); };
  assert.ok(bad(() => {})); assert.ok(bad((x) => { x.leg = { from: 'FACT', secs: 60, skipped: false }; })); assert.equal(bad((x) => { x.leg = { from: 'FACT' }; }), null); assert.equal(readFlight(null), null); assert.equal(readFlight(''), null); assert.equal(readFlight('{"v":1'), null); assert.equal(readFlight('[]'), null);
  for (const change of [(x: any) => { x.v = 0; }, (x: any) => { x.type = 'balloon'; }, (x: any) => { x.field = 'XXXX'; }, (x: any) => { x.craft.s.pos[1] = NaN; }, (x: any) => { delete x.craft.h; }, (x: any) => { x.stick.throttle = '1'; }, (x: any) => { x.view = 'parade'; }, (x: any) => { x.dest.ident = '99'; }, (x: any) => { x.later = [{ name: 'Nowhere' }]; }, (x: any) => { delete x.route; }, (x: any) => { x.auto = { alt: null }; }]) assert.equal(bad(change), null, change.toString());
});
test('fuel used so far is kept, and older flights without it still open', () => { const { f } = flight(TYPES[0]); assert.equal(readFlight(JSON.stringify({ ...f, used: 12.5 }))?.used, 12.5); assert.ok(readFlight(JSON.stringify(f))); assert.equal(readFlight(JSON.stringify({ ...f, used: 'a lot' })), null); });
