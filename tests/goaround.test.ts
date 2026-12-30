import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { DEG, EARTH_A, clamp, eulerFrom, wrapPi } from '../src/sim/geo.ts';
import { AIRPORTS, FIELDS } from '../src/world/airports.ts';
import { approachLength, approachSpeed, approachTo, before, onPath, type Approach } from '../src/game/landing.ts';
import { givenUp, goRound, isRound, roundDone, roundOn, roundTip, roundTo } from '../src/game/goaround.ts';
import { Autopilot } from '../src/game/autopilot.ts';

const by = (id: string) => TYPES.find((t) => t.id === id)!, DT = 1 / 120, KT = 0.514444, flat = (p: Approach) => () => p.elev;
const spot = (p: Approach, out: number, side: number) => ({ lat: p.lat - (Math.cos(p.hdg) * out + Math.sin(p.hdg) * side) / EARTH_A, lon: p.lon - (Math.sin(p.hdg) * out - Math.cos(p.hdg) * side) / (EARTH_A * Math.cos(p.lat)) });

/** Somebody who simply flies to the marker, in easy turns. */
function follow(p: Approach, T: AircraftType, out: number, side: number): { legs: string; secs: number; end: ReturnType<typeof onPath>; hdg: number } {
  const v = approachSpeed(T) * KT * 1.25, s = { ...spot(p, out, side), h: p.elev + 40, hdg: p.hdg }, r = goRound(p, onPath(p, s.lat, s.lon, s.h), T, flat(p)); let legs: string = r.leg, i = 0;
  for (; i < 900 * 4; i++) {
    const at = onPath(p, s.lat, s.lon, s.h); if (roundDone(p, r, at, s.hdg, T)) break; if (roundOn(p, r, at, s.h, T)) legs += ` ${r.leg}`; const to = roundTo(p, r, T), n = (to.lat - s.lat) * EARTH_A, e = wrapPi(to.lon - s.lon) * EARTH_A * Math.cos(s.lat), most = ((9.81 * Math.tan(25 * DEG)) / v) * 0.25;
    s.hdg += clamp(wrapPi(Math.atan2(e, n) - s.hdg), -most, most); s.lat += (Math.cos(s.hdg) * v * 0.25) / EARTH_A; s.lon += (Math.sin(s.hdg) * v * 0.25) / (EARTH_A * Math.cos(s.lat)); s.h += clamp(to.h - s.h, -1, 1);
  }
  return { legs, secs: i / 4, end: onPath(p, s.lat, s.lon, s.h), hdg: s.hdg };
}

test('following the marker after a miss leads back to the same runway, for every aircraft at every airport', () => {
  let slowest = 0, which = ''; for (const T of TYPES) for (const a of FIELDS) for (const wind of [0, 180]) for (const side of [-40, 40]) {
    const p = approachTo(a, wind * DEG), f = follow(p, T, -p.runway.length - 300, side), name = `${T.id} at ${a.name} ${p.ident}`; assert.equal(f.legs, 'climb back in', name); assert.ok(f.secs < 420, `${name} takes ${f.secs} s`);
    assert.ok(f.end.out > 1500 && f.end.out < approachLength(T) * 1.4, `${name} turns in at ${f.end.out.toFixed(0)} m`); assert.ok(Math.abs(wrapPi(f.hdg - p.hdg)) < 71 * DEG, name); if (f.secs > slowest) { slowest = f.secs; which = name; }
  } console.log(`the longest way round takes ${slowest.toFixed(0)} s: ${which}`);
});

test('it starts from a turn away as well, and goes round over the lower ground', () => {
  const p = approachTo(AIRPORTS[0], 340 * DEG), T = by('tourer'), f = follow(p, T, 900, 950); assert.match(f.legs, /back in$/);
  for (const s of [1, -1] as const) { const hill = (lat: number, lon: number) => (onPath(p, lat, lon, 0).side * s > 700 ? p.elev + 900 : p.elev), r = goRound(p, { out: -3500, side: 30 * s, up: 60, high: 60 }, T, hill); assert.equal(r.side, -s); assert.equal(r.high, p.elev + 300); }
  const both = goRound(p, { out: -3500, side: 30, up: 60, high: 60 }, T, (lat, lon) => (Math.abs(onPath(p, lat, lon, 0).side) > 700 ? p.elev + 500 : p.elev)); assert.equal(both.side, 1); assert.equal(both.high, p.elev + 700, 'high enough over the hills on both sides');
});

test('full power and climbing away counts as giving up, an ordinary approach does not', () => {
  assert.ok(givenUp({ out: 200, side: 0, up: 50, high: 25 }, 1, 4)); assert.ok(givenUp({ out: -600, side: 0, up: 20, high: 20 }, 1, 3)); assert.ok(!givenUp({ out: 200, side: 0, up: 50, high: 25 }, 0.4, 2)); assert.ok(!givenUp({ out: 3000, side: 0, up: 300, high: 100 }, 1, 4)); assert.ok(!givenUp({ out: 300, side: 0, up: 18, high: -10 }, 1, 2), 'only getting back up to the way down');
  const p = approachTo(AIRPORTS[0], 340 * DEG), T = by('tourer'), at = { out: -800, side: 0, up: 60, high: 60 }, r = goRound(p, at, T, flat(p)); assert.ok(!roundDone(p, r, at, p.hdg, T), 'over the runway it still points along it'); assert.ok(!roundDone(p, r, { ...at, out: 900 }, p.hdg, T));
  assert.match(roundTip(p, r, at, T, p.hdg, p.elev + 60, false, 2), /hold \[Shift\]/); assert.match(roundTip(p, r, { ...at, up: 120 }, T, p.hdg, p.elev + 120, true, 2), /tap Flaps up/); r.leg = 'back'; assert.match(roundTip(p, r, at, T, p.hdg, p.elev + 200, false, 0), new RegExp(`Turn left.*runway ${p.ident}`)); assert.match(roundTip(p, r, at, T, p.hdg + Math.PI, p.elev + 300, false, 0), /on your left/); r.leg = 'in'; assert.match(roundTip(p, r, at, T, 0, p.elev + 300, false, 0), /Turn in/);
  assert.ok(isRound(r)); for (const bad of [null, {}, { ...r, leg: 'up' }, { ...r, side: 0 }, { ...r, wide: null }]) assert.ok(!isRound(bad));
});

for (const id of ['tourer', 'bush', 'swift', 'jet', 'airliner', 'narrow', 'delta']) test(`${id}: the autopilot goes around when it is switched on after a miss, and comes back to the same runway`, () => {
  const T = by(id), p = approachTo(AIRPORTS[0], 340 * DEG), L = p.runway.length, q = spot(p, -L * 0.8, 15), kt = approachSpeed(T), ac = new Aircraft(q.lat, q.lon, p.elev + 75, p.hdg, kt * KT, 2 * DEG, T), as = new Assist(), ap = new Autopilot(), notes: string[] = [], k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5, flaps: T.flapSteps[3] ? 2 : 0, brake: 0, trim: 0 }, c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 };
  const world: World = { ground: flat(p), paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) }, goal = { name: '', ...before(p, approachLength(T)) }, way = { goal, runway: p }; let why = '', low = Infinity, sunk = Infinity, turned = Infinity, i = 0; ap.onOff = (w) => { why = w; }; ap.onNote = (t) => notes.push(t);
  ac.settle(0, k.flaps); ac.step(DT, c, world); assert.equal(ap.engage(ac, k, way), null);
  for (; i < 900 * 120 && ap.on; i++) { ap.update(DT, ac, k, way); if (!ap.on) break; if (ap.stick.throttle > k.throttle) k.throttle = ap.stick.throttle; else if (ac.t.agl > 250) k.throttle = 0.55; if (ac.t.ias / KT > T.limits[2] - 8) k.flaps = 0; as.update(DT, ap.stick, ac, c); ac.step(DT, c, world); const now = onPath(p, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); low = i < 60 * 120 ? Math.min(low, ac.t.agl) : low; if (i > 90 * 120 && now.out < 3000 && Math.abs(now.side) > 400) sunk = Math.min(sunk, ac.t.agl); if (turned === Infinity && Math.abs(wrapPi(eulerFrom(ac.s.q, ac.t.ned).hdg - p.hdg)) > 25 * DEG) turned = ac.t.agl; }
  const at = onPath(p, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); console.log(`${id}: ${why || 'still flying'} after ${(i / 120).toFixed(0)} s, lowest ${low.toFixed(0)} m and ${sunk.toFixed(0)} m beside the runway, first turn at ${turned.toFixed(0)} m, ${at.side.toFixed(1)} m off the line, ${at.out.toFixed(0)} m out`);
  assert.match(notes[0], new RegExp(`Going around.*runway ${p.ident}`)); assert.match(why, /slowed down|land by hand/); assert.ok(low > 50, `down to ${low.toFixed(0)} m`); assert.ok(sunk > 220, `down to ${sunk.toFixed(0)} m beside the runway`); assert.ok(i < 600 * 120, `takes ${(i / 120).toFixed(0)} s`); assert.equal(notes.filter((t) => /another try|circling/.test(t)).length, 0, notes.join(' ')); assert.ok(turned > 200, `turned at ${turned.toFixed(0)} m`); assert.ok(Math.abs(at.side) < 20); assert.equal(ac.hits, 0);
});
