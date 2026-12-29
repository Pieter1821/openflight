import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { Weather } from '../src/sim/weather.ts';
import { DEG, EARTH_A, clamp, wrapPi } from '../src/sim/geo.ts';
import { TYPES } from '../src/sim/types.ts';
import { AIRPORTS } from '../src/world/airports.ts';
import { approachSpeed, approachTo, onPath } from '../src/game/landing.ts';
import { Autopilot, type Course } from '../src/game/autopilot.ts';
import { circleHere, floorFor, type Ground, type Way } from '../src/game/highground.ts';

const DT = 1 / 60, KT = 0.514444, by = (id: string) => TYPES.find((T) => T.id === id)!, P = approachTo(AIRPORTS[0], 340 * DEG);
/** Land made from metres past the runway start (north along its line) and to the right of it. The field itself stays flat. */
const land = (f: (along: number, side: number) => number): Ground => (la, lo) => { const at = onPath(P, la, lo, 0), a = -at.out; return Math.abs(at.side) < 400 && a > -9000 && a < P.runway.length + 1500 ? P.elev : P.elev + Math.max(0, f(a, at.side)); };
interface Flight { low: number; hit: boolean; why: string; h: number; at: { out: number; side: number }; lowest: number; kt: number }
/** Flies one aircraft with the autopilot on, in a steady wind across the line. `past` and `side` say where it starts. */
function fly(id: string, ground: Ground, o: { past: number; side: number; up: number; turn?: number; kt?: number; /** Nose above the horizon, in degrees. */ nose?: number; throttle?: number; secs: number; course: (ac: Aircraft) => Course; land?: boolean; alt?: number }): Flight {
  const T = by(id), hdg = P.hdg + (o.turn ?? 0) * DEG, lat = P.lat + (Math.cos(P.hdg) * o.past - Math.sin(P.hdg) * o.side) / EARTH_A, lon = P.lon + (Math.sin(P.hdg) * o.past + Math.cos(P.hdg) * o.side) / (EARTH_A * Math.cos(P.lat)), h = ground(lat, lon) + o.up;
  const ac = new Aircraft(lat, lon, h, hdg, (o.kt ?? T.cruise * 0.8) * KT * Math.sqrt(1 + h / 9000), (o.nose ?? 1) * DEG, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: o.throttle ?? 0.9, flaps: 0, brake: 0, trim: 0 }, ap = new Autopilot();
  const w = new Weather({ fromDeg: P.hdg / DEG + 90, speedKt: 14, gust: 0.35, seed: 4 }, ground), world: World = { ground, paved: (la, lo) => { const at = onPath(P, la, lo, 0); return Math.abs(at.side) < 40 && at.out < 0 && at.out > -P.runway.length; }, air: w.air.bind(w) };
  let why = '', low = 1e9, lowest = 1e9; ap.onOff = (x) => { why = x; }; ac.step(DT, c, world); ac.t.agl = o.up; assert.equal(ap.engage(ac, k, o.course(ac)), null); if (o.alt) { ap.alt = o.alt; ap.change('alt', 1, T); ap.change('alt', -1, T); } if (o.land) assert.equal(ap.land(true, T, P), null);
  for (let i = 0; i < o.secs * 60 && ap.on && !ac.hits; i++) {
    const at = onPath(P, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); if (id === 'tourer' && o.land) k.throttle = clamp(k.throttle + ((at.out < 7000 && Math.abs(at.side) < 500 ? 72 : 100) - ac.t.ias / KT) * 0.0008, 0.05, 1);
    ap.update(DT, ac, k, o.course(ac), ground); if (id === 'tourer' || id === 'bush') k.throttle = ap.stick.throttle; as.update(DT, ap.stick, ac, c); ac.step(DT, c, world); if (Math.abs(at.side) > 500 || at.out > 6000 || at.out < -P.runway.length - 800) low = Math.min(low, ac.t.agl); lowest = Math.min(lowest, ac.t.lla.h);
  }
  const at = onPath(P, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); return { low, hit: ac.hits > 0, why, h: ac.t.lla.h, at, lowest, kt: ac.t.ias / KT };
}
/** A place on the runway line, `past` metres beyond its start. */
const place = (past: number, side = 0) => ({ lat: P.lat + (Math.cos(P.hdg) * past - Math.sin(P.hdg) * side) / EARTH_A, lon: P.lon + (Math.sin(P.hdg) * past + Math.cos(P.hdg) * side) / (EARTH_A * Math.cos(P.lat)) });

const ridge = land((a) => 1500 - Math.abs(a - 22000) * 0.32);
for (const id of ['tourer', 'bush', 'jet', 'airliner', 'narrow', 'delta']) test(`${id}: climbs over or goes round a ridge right after take-off`, () => {
  const f = fly(id, ridge, { past: 5000, side: 0, up: 160, secs: 420, course: () => ({ goal: place(45000), runway: null }) });
  console.log(`${id}: lowest ${f.low.toFixed(0)} m above the ground, ${f.h.toFixed(0)} m high at the end`); assert.ok(!f.hit); assert.equal(f.why, ''); assert.ok(f.low > 60, `${f.low} m`);
});

test('tourer: does not fly into the end of a valley it cannot climb out of', () => {
  const valley = land((a, s) => Math.max(Math.abs(s) * 0.9 - 1900, (a - 14000) * 0.55, 0)), f = fly('tourer', valley, { past: 5000, side: 0, up: 200, secs: 1500, course: () => ({ goal: place(60000), runway: null }) });
  console.log(`valley: lowest ${f.low.toFixed(0)} m above the ground, ${f.h.toFixed(0)} m high at the end`); assert.ok(!f.hit); assert.equal(f.why, ''); assert.ok(f.low > 60, `${f.low} m`);
});

for (const id of ['airliner', 'jet', 'narrow', 'delta']) test(`${id}: switched on low down and close to stalling, it recovers and speeds up`, () => {
  const T = by(id), f = fly(id, land(() => 0), { past: 4500, side: 0, up: 150, kt: approachSpeed(T) * 1.1, nose: 8, throttle: 0.6, secs: 240, course: () => ({ goal: place(90000), runway: null }) });
  console.log(`${id}: ${f.kt.toFixed(0)} kt, never below ${(f.lowest - P.elev).toFixed(0)} m`); assert.ok(!f.hit); assert.ok(f.lowest > P.elev + 75, `${f.lowest - P.elev} m`); assert.ok(f.kt > T.limits[1] * 1.25);
});

test('the player can ask for a height that is too low, and it still clears the ground', () => {
  const hills = land((a, s) => 420 + 260 * Math.sin(a / 2300) * Math.cos(s / 2900)), f = fly('tourer', hills, { past: 9000, side: 0, up: 500, alt: 600, secs: 600, course: () => ({ goal: place(70000), runway: null }) });
  console.log(`hills: lowest ${f.low.toFixed(0)} m above the ground`); assert.ok(!f.hit); assert.ok(f.low > 60, `${f.low} m`);
});

test('tourer: comes over a mountain, circles down and finds the runway', () => {
  const wall = land((a, s) => 1300 - Math.abs(s - 9000) * 0.35), f = fly('tourer', wall, { past: -9000, side: 17000, up: 900, turn: -90, secs: 2400, land: true, course: () => ({ goal: P, runway: P }) });
  console.log(`behind the mountain: ${f.why || 'still flying'} lowest ${f.low.toFixed(0)} m, ${f.at.side.toFixed(0)} m off the line`); assert.ok(!f.hit); assert.match(f.why, /land by hand/); assert.ok(Math.abs(f.at.side) < 25); assert.ok(f.low > 60);
});

test('airliner: flies a long way high and fast, then starts the approach and lands by itself', () => {
  const T = by('airliner'), flat = land(() => 0), at = place(-120000, 9000), ac = new Aircraft(at.lat, at.lon, P.elev + 400, P.hdg, 95, 2 * DEG, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0.9, flaps: 0, brake: 0, trim: 0 }, ap = new Autopilot(), world: World = { ground: flat, paved: () => true, air: () => ({ wind: [0, 0, 0], gust: [0, 0, 0] }) as never };
  const w = new Weather({ fromDeg: P.hdg / DEG + 20, speedKt: 10, gust: 0.2, seed: 4 }, flat); world.air = w.air.bind(w); let why = '', notes = '', fast = 0, high = 0, i = 0, swing = 0; ap.onOff = (x) => { why = x; }; ap.onNote = (x) => { notes += x; }; ac.step(DT, c, world); assert.equal(ap.engage(ac, k, { goal: P, runway: P }), null);
  for (; i < 1500 * 60 && ap.on && !ac.hits; i++) { ap.update(DT, ac, k, { goal: P, runway: P }, flat); as.update(DT, ap.stick, ac, c); ac.step(DT, c, world); fast = Math.max(fast, Math.hypot(...ac.s.vel) * 3.6); high = Math.max(high, ac.t.lla.h); if (ap.landing && ac.t.lla.h > 2500) swing = Math.max(swing, -ac.t.vs); }
  console.log(`120 km in ${(i / 3600).toFixed(1)} min, up to ${fast.toFixed(0)} km/h at ${high.toFixed(0)} m, sinking at most ${swing.toFixed(1)} m/s: ${why}`); assert.equal(ac.hits, 0); assert.match(notes, /Starting the approach/); assert.match(why, /Landed/); assert.ok(fast > 620); assert.ok(high > 3000); assert.ok(swing < 20); assert.ok(i < 18 * 3600);
});

test('it says no to a runway that is too short for the airliner', () => {
  const T = by('airliner'), short = { ...P, runway: { ...P.runway, length: 750 } }, ap = new Autopilot(); assert.match(ap.land(true, T, short) ?? '', /too short/); assert.ok(!ap.landing); assert.equal(ap.land(true, T, P), null); assert.equal(ap.land(true, by('tourer'), short), null);
});

test('a circle stays over one spot in the wind, so one clear lap means every lap is clear', () => {
  const ground: Ground = land((a, s) => (Math.hypot(a - 3000, s - 9000) > 2600 ? 900 : 0)), at = place(3000, 9000), w: Way = { ...at, h: P.elev + 400, hdg: 0.4, bank: 0, speed: 45, wind: [-9, 6], climb: 0, most: 20 * DEG, roll: 0.18, gap: () => 100 };
  const a = circleHere(w, 1), one = floorFor(w, a, 1e9, ground), wide = floorFor({ ...w, speed: 110 }, circleHere({ ...w, speed: 110 }, 1), 1e9, ground); console.log(`radius ${a.r.toFixed(0)} m, safe from ${(one - P.elev).toFixed(0)} m; fast ${(wide - P.elev).toFixed(0)} m`); assert.ok(one - P.elev < 120); assert.ok(wide - P.elev > 900); assert.ok(Math.abs(wrapPi(a.to)) <= Math.PI);
});
