import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, eulerFrom, wrapPi } from '../src/sim/geo.ts';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { AIRPORTS, FIELDS, areaOf, reach, runwayHeading, sightsNear, startsIn, toursNear } from '../src/world/airports.ts';
import { Steady, advise, approachLength, approachSpeed, approachTo, before, linedUp, onPath, rate, stopped, usedEnd, type OnPath } from '../src/game/landing.ts';

const KT = 0.514444, DT = 1 / 120;
/** Published lengths in feet, to catch a mistyped coordinate. */
const LENGTHS: Record<string, number[]> = { FALW: [7689, 7680], FAOB: [10203, 6926], NZWF: [3937], NZNV: [7251], LOIJ: [2461], LIPB: [5708], EDDM: [13123, 13123], LOWS: [9022], LPPS: [9861], KHAF: [5000], KOAK: [10520, 6213], KSJC: [11000, 11000], /* Measured from the landing threshold; the full strip is 10,991. */ VNKT: [10101] };

test('every new runway has its published length and points the way its number says', () => {
  for (const [id, list] of Object.entries(LENGTHS)) { const a = FIELDS.find((f) => f.id === id); assert.ok(a, id); assert.equal(a.runways.length, list.length, id); a.runways.forEach((r, i) => assert.ok(Math.abs(r.length * 3.28084 - list[i]) < list[i] * 0.04, `${id} ${r.a.ident} is ${(r.length * 3.28084).toFixed(0)} ft, published ${list[i]}`)); }
  for (const a of FIELDS) for (const r of a.runways) { const off = Math.abs(wrapPi(runwayHeading(r) - parseInt(r.a.ident) * 10 * DEG)) / DEG; assert.ok(off < 32, `${a.id} ${r.a.ident} points ${off.toFixed(0)} degrees away from its number`); }
});

test('every start has somewhere to land and something to see', () => { let routes = 0; for (const a of FIELDS) { assert.ok(reach(a).length > 0 && !reach(a).includes(a), a.id); assert.ok(sightsNear(a).length > 0, a.id); assert.ok(startsIn(areaOf(a)).includes(a), a.id); assert.ok(toursNear(a).every((t) => t.stops.length > 1 && t.stops.every(Boolean)), a.id); routes += reach(a).length + sightsNear(a).length + toursNear(a).length; } console.log(`${FIELDS.length} starts, ${routes} routes`); assert.ok(routes > 150); });

test('the approach is measured as the pilot sees it, from either end', () => {
  for (const a of FIELDS) for (const wind of [0, 90, 180, 270]) {
    const p = approachTo(a, wind * DEG), b = before(p, 3000), at = onPath(p, b.lat, b.lon, b.h); assert.ok(Math.abs(at.out - 3000) < 12, `${a.id} out ${at.out}`); assert.ok(Math.abs(at.side) < 12, `${a.id} side ${at.side}`); assert.ok(Math.abs(at.high) < 2);
    if (a.land) assert.equal(p.ident, a.land); const right = onPath(p, b.lat - (Math.sin(p.hdg) * 100) / 6378137, b.lon + (Math.cos(p.hdg) * 100) / (6378137 * Math.cos(b.lat)), b.h); assert.ok(right.side > 85 && right.side < 115, `${a.id} right side reads ${right.side}`);
    assert.equal(usedEnd(a, p.runway, p.hdg).ident, p.ident); assert.ok(linedUp(p, at, p.hdg, TYPES[0])); assert.ok(!linedUp(p, at, p.hdg + Math.PI, TYPES[0]));
  }
});

test('the score rewards a soft touch in the right place', () => {
  const p = approachTo(AIRPORTS[0], 0), best = rate({ fpm: 110, side: 0.5, past: p.aim, knocked: false, stoppedOn: true }, p), hard = rate({ fpm: 700, side: 14, past: 1500, knocked: false, stoppedOn: true }, p);
  assert.equal(best.points, 100); assert.ok(hard.points < 45, `${hard.points}`); assert.ok(rate({ fpm: 110, side: 0, past: p.aim, knocked: true, stoppedOn: true }, p).points <= 25); assert.ok(rate({ fpm: 110, side: 0, past: -50, knocked: false, stoppedOn: true }, p).points < 80);
});

test('every part of the landing is measured and judged', () => {
  const p = approachTo(AIRPORTS[0], 0), good = rate({ fpm: 160, side: 1, past: p.aim + 30, knocked: false, stoppedOn: true, kt: 58, want: 61, steady: 0.95, roll: 420, surface: 'wet' }, p); assert.deepEqual(good.rows.map((r) => r.label), ['Touchdown', 'Centreline', 'Position', 'Approach', 'Speed', 'Braking']); assert.ok(good.points > 92, `${good.points}`); assert.equal(good.rows[5].value, '420 m, wet');
  const wild = rate({ fpm: 160, side: 1, past: p.aim, knocked: false, stoppedOn: true, kt: 85, want: 61, steady: 0.2, roll: 900 }, p); assert.ok(wild.points < good.points - 15, `${wild.points}`); assert.equal(wild.rows[4].verdict, 'Poor'); assert.equal(rate({ fpm: 160, side: 1, past: p.aim, knocked: false, stoppedOn: true, exit: 'Alpha 3' }, p).rows[3].value, 'Left at Alpha 3');
  const calm = new Steady(), rough = new Steady(); for (let out = 3600; out > 60; out -= 8) { calm.watch({ out, side: 2, up: out * 0.05 + 20, high: 3 }, approachSpeed(TYPES[0]), 0.05, TYPES[0]); rough.watch({ out, side: 90 * Math.sin(out / 90), up: out * 0.05 + 20, high: 60 * Math.sin(out / 70) }, approachSpeed(TYPES[0]) * 1.3, 0.5, TYPES[0]); } assert.ok(calm.share! > 0.97, `${calm.share}`); assert.ok(rough.share! < 0.35, `${rough.share}`); assert.equal(new Steady().share, null);
});

/** Flies the assisted aircraft down the guided path using only what the player can see, then brakes to a stop. */
function land(T: AircraftType, extra = 0) {
  const p = approachTo(AIRPORTS[0], 340 * DEG), s = before(p, approachLength(T)), ac = new Aircraft(s.lat, s.lon, s.h, p.hdg, approachSpeed(T) * KT * 1.12, 1 * DEG, T), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0.42, flaps: T.flapSteps[3] ? 2 : 0, brake: 0, trim: 0 };
  const world: World = { ground: (la, lo) => { const at = onPath(p, la, lo, 0), t = Math.max(0, Math.min(1, -at.out / p.runway.length)), e = p.flip ? [p.runway.b.elev, p.runway.a.elev] : [p.runway.a.elev, p.runway.b.elev]; return e[0] + (e[1] - e[0]) * t; }, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
  const said = new Set<string>(); let sink = 0, touch: { fpm: number; side: number; past: number } | null = null, power = 0.42, last = approachSpeed(T) * 1.12, accel = 0;
  for (let i = 0; i < 400 * 120; i++) {
    const t = ac.t, at = onPath(p, t.lla.lat, t.lla.lon, t.lla.h), e = eulerFrom(ac.s.q, t.ned), kt = t.ias / KT, over = t.agl - ac.rest.height;
    if (!touch) {
      if (i % 60 === 0) said.add(advise(at, kt, over, T, k.flaps, true, false)); if (T.flapSteps[3] && kt < T.limits[2] - 4) k.flaps = 3;
      const flare = 3 + T.size * 4, want = over < flare ? 0.6 + over * 0.2 : t.tas * 0.0524 + Math.max(-2.5, Math.min(2.5, at.high * 0.05)); accel += ((kt - last) / DT - accel) * DT * 2; last = kt;
      k.pitch = over < flare ? 0 : Math.max(-0.5, Math.min(0.5, (-want - t.vs) * 0.09)); power = Math.max(0.05, Math.min(1, power + ((approachSpeed(T) + extra - kt) * 0.02 - accel * 0.12) * DT)); k.throttle = over < flare ? 0 : power;
      const hdg = p.hdg - Math.max(-0.3, Math.min(0.3, at.side / 500)); k.roll = Math.max(-0.5, Math.min(0.5, wrapPi(hdg - e.hdg) * 2.2 - e.roll * 1.2)); if (over < 4) k.roll = Math.max(-0.2, Math.min(0.2, -e.roll * 2));
    } else { k.pitch = 0; k.roll = 0; k.throttle = 0; k.brake = 1; }
    if (!t.wheels) sink = t.vs; as.update(DT, k, ac, c); ac.step(DT, c, world); if (ac.t.wheels && !touch) { const w = onPath(p, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); touch = { fpm: -sink * 196.85, side: w.side, past: -w.out }; }
    if (touch && ac.t.tas < 2 && ac.t.wheels === 3) return { touch, stop: -onPath(p, ac.t.lla.lat, ac.t.lla.lon, 0).out, p, hits: ac.hits, said, secs: i / 120 };
  }
  return { touch, stop: Infinity, p, hits: ac.hits, said, secs: 400 };
}
/** Real pilots are a little slow or fast, so each type lands three times. */
for (const T of TYPES) for (const extra of [-3, 0, 7]) test(`${T.name} lands by following the guidance, ${extra} kt off speed`, () => {
  const r = land(T, extra); assert.ok(r.touch, `never touched down: ${[...r.said].join(' | ')}`); const s = rate({ ...r.touch, knocked: r.hits > 0, stoppedOn: r.stop < r.p.runway.length }, r.p);
  console.log(`${T.name} ${extra}: ${s.points} points, ${r.touch.fpm.toFixed(0)} ft/min, ${r.touch.side.toFixed(1)} m off, ${r.touch.past.toFixed(0)} m along, stopped at ${r.stop.toFixed(0)} m after ${r.secs.toFixed(0)} s, hits ${r.hits}`); assert.equal(r.hits, 0); assert.ok(![...r.said].some((x) => /Go around/.test(x)), 'told to go around on a good approach'); assert.ok(r.touch.fpm < 450, `${r.touch.fpm} ft/min`); assert.ok(s.points >= 70, `${s.points} points`);
});

test('it says go around when the approach is spoiled, and stays quiet when it is not', () => {
  for (const T of TYPES) for (const L of [527, 3213]) {
    const v = approachSpeed(T), tip = (at: OnPath, kt = v) => advise(at, kt, at.up + T.gear.z, T, 3, true, false, L), off = /Go around/;
    for (const out of [850, 500, 200]) { const up = (out + 300) * 0.0524; assert.doesNotMatch(tip({ out, side: 5, up, high: 4 }), off); assert.match(tip({ out, side: 0, up: up + 90, high: 90 }), /Too high.*Go around/); assert.match(tip({ out, side: 140, up, high: 0 }), /one side.*Go around/); assert.match(tip({ out, side: 0, up, high: 0 }, v * 1.5), /Too fast.*Go around/); }
    assert.match(tip({ out: -L * 0.6, side: 0, up: 28, high: 20 }), /runway left.*Go around/); assert.doesNotMatch(tip({ out: 2500, side: 0, up: 300, high: 160 }), off); assert.doesNotMatch(tip({ out: -120, side: 0, up: 1, high: 1 }), off);
  }
});

test('a parked aircraft counts as stopped in wind, and a rolling one does not', () => {
  for (const T of TYPES) for (const wind of [0, 5, 10]) {
    const r = AIRPORTS[0].runways[0], hdg = runwayHeading(r), rest = restOf(T), ac = new Aircraft(r.a.lat, r.a.lon, r.a.elev + rest.height, hdg, 0, rest.pitch, T), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 1, trim: 0 }, n = ac.t.ned;
    const from: [number, number, number] = [0, 1, 2].map((i) => -wind * (n.n[i] * Math.cos(hdg) + n.e[i] * Math.sin(hdg))) as [number, number, number];
    const world: World = { ground: () => r.a.elev, paved: () => true, air: () => ({ wind: from, gustRoll: 0 }) }; for (let i = 0; i < 6 * 120; i++) ac.step(DT, c, world);
    assert.ok(stopped(ac), `${T.name} in ${wind} m/s: ${Math.hypot(...ac.s.vel).toFixed(2)} m/s over the ground, ${ac.t.wheels} wheels`); if (wind > 4) assert.ok(ac.t.tas > 2.5, 'the wind should show as airspeed');
    ac.s.vel = [0, 1, 2].map((i) => 6 * (n.n[i] * Math.cos(hdg) + n.e[i] * Math.sin(hdg))) as [number, number, number]; assert.ok(!stopped(ac), `${T.name} rolling`);
  }
});
