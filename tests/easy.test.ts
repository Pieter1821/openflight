import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, eulerFrom, nedBasis, scale, add } from '../src/sim/geo.ts';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { AIRPORTS } from '../src/world/airports.ts';
import { Easy } from '../src/game/easy.ts';
import { approachLength, approachSpeed, approachTo, before, onPath, type Approach } from '../src/game/landing.ts';

const KT = 0.5144, DT = 1 / 120, FIELD = AIRPORTS[0], P = approachTo(FIELD, 340 * DEG);
/** The runway with flat land around it, and a steady wind in knots from the left of it. */
function flat(p: Approach, cross = 0): World {
  const e = p.flip ? [p.runway.b.elev, p.runway.a.elev] : [p.runway.a.elev, p.runway.b.elev], b = nedBasis(p.lat, p.lon), wind = scale(add(scale(b.e, Math.cos(p.hdg)), b.n, -Math.sin(p.hdg)), cross * KT);
  return { ground: (la, lo) => e[0] + (e[1] - e[0]) * Math.max(0, Math.min(1, -onPath(p, la, lo, 0).out / p.runway.length)), paved: () => true, air: () => ({ wind, gustRoll: 0 }) };
}
/** Someone who only ever holds the stick or lets go of it. */
function rig(ac: Aircraft, world: World) {
  const easy = new Easy(), as = new Assist(), c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, notes: string[] = []; easy.onNote = (s) => notes.push(s); let sink = 0;
  return { ac, k, easy, notes, get sink() { return sink; }, fly(secs: number, p: Approach | null = null, until: () => boolean = () => false) { for (let i = 0; i < secs * 120 && !until(); i++) { if (!ac.t.wheels) sink = ac.t.vs; easy.update(DT, ac, k, p, true, world.ground); as.update(DT, easy.stick, ac, c); ac.step(DT, c, world); } } };
}
const parked = (T: AircraftType, p = P) => { const s = before(p, -60), rest = restOf(T); return new Aircraft(s.lat, s.lon, p.elev + rest.height, p.hdg, 0, rest.pitch, T); };
const flying = (T: AircraftType, high = 600) => new Aircraft(P.lat, P.lon, P.elev + high, P.hdg, T.cruise * (T.deck || T.combat ? 0.55 : 0.85) * KT, 2 * DEG, T);

for (const T of TYPES) {
  test(`${T.name}: easy take-off needs nothing but power`, () => {
    const r = rig(parked(T), flat(P)); r.k.flaps = T.flapSteps[1] ? 1 : 0; r.k.throttle = 0.4; r.fly(150); const t = r.ac.t, e = eulerFrom(r.ac.s.q, t.ned);
    assert.equal(r.ac.hits, 0); assert.ok(t.agl > 120 && t.agl < 480, `${t.agl.toFixed(0)} m high`); assert.ok(Math.abs(t.vs) < 1.2, `still ${t.vs.toFixed(1)} m/s`); assert.ok(Math.abs(e.roll) < 4 * DEG); assert.equal(r.k.flaps, 0); assert.ok(t.ias / KT > T.limits[1] * 1.25 && t.ias / KT < T.limits[3], `${(t.ias / KT).toFixed(0)} kt`);
  });
  test(`${T.name}: let go of the stick and it flies level`, () => {
    const r = rig(flying(T), flat(P)); r.k.throttle = 0.6; r.k.roll = 1; r.k.pitch = 1; r.fly(12); const turned = eulerFrom(r.ac.s.q, r.ac.t.ned); assert.ok(turned.roll > 15 * DEG && turned.roll < 65 * DEG, `${(turned.roll / DEG).toFixed(0)} degrees of bank`);
    r.k.roll = r.k.pitch = 0; r.fly(25); const h = r.ac.t.lla.h; r.fly(20); assert.ok(h > P.elev + 610, 'it climbed'); assert.ok(Math.abs(eulerFrom(r.ac.s.q, r.ac.t.ned).roll) < 3 * DEG); assert.ok(Math.abs(r.ac.t.lla.h - h) < 25, `drifted ${(r.ac.t.lla.h - h).toFixed(0)} m`); assert.equal(r.ac.hits, 0);
  });
  test(`${T.name}: holding the nose down never ends in a crash`, () => {
    const r = rig(flying(T, 300), flat(P)); r.k.throttle = 1; r.k.pitch = -1; r.k.roll = 0.5; r.fly(400, null, () => r.ac.t.wheels > 1); assert.ok(r.ac.t.wheels > 1, `still ${r.ac.t.agl.toFixed(0)} m up`); assert.ok(r.ac.t.ias / KT < approachSpeed(T) * 1.15, `touched down at ${(r.ac.t.ias / KT).toFixed(0)} kt`); r.k.pitch = r.k.roll = 0; r.fly(90); assert.equal(r.ac.hits, 0); assert.ok(r.sink * -196.85 < 600, `${(r.sink * -196.85).toFixed(0)} ft/min`); assert.ok(Math.hypot(...r.ac.s.vel) < 2, 'it brakes to a stop');
  });
  for (const cross of [0, 12, -12]) test(`${T.name}: lands by itself with ${cross} kt across the runway`, () => {
    const s = before(P, approachLength(T) * 1.2), ac = new Aircraft(s.lat + 150 / 6378137, s.lon, s.h - 20, P.hdg + 0.2, (approachSpeed(T) + 35) * KT, 1 * DEG, T), r = rig(ac, flat(P, cross)); r.k.throttle = 0.7; r.fly(420, P, () => ac.t.wheels > 0 && Math.hypot(...ac.s.vel) < 1.5);
    const at = onPath(P, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h), fpm = -r.sink * 196.85; console.log(T.id, cross, `${fpm.toFixed(0)} ft/min, side ${at.side.toFixed(1)}, stopped ${(-at.out).toFixed(0)} m along`, r.notes.join()); assert.ok(ac.t.wheels, 'it never landed'); assert.equal(ac.hits, 0); assert.ok(fpm < 500, `${fpm.toFixed(0)} ft/min`); assert.ok(Math.abs(at.side) < 12, `${at.side.toFixed(1)} m to one side`); assert.ok(-at.out > 0 && -at.out < P.runway.length);
  });
  test(`${T.name}: climbs over a hill by itself`, () => {
    const hill = T.deck ? 260 : 220, base = flat(P), world: World = { ...base, ground: (la, lo) => { const d = -onPath(P, la, lo, 0).out - (T.combat || T.deck ? 9000 : 5500); return P.elev + hill * Math.exp(-((d / 1700) ** 2)); } }, r = rig(flying(T, 150), world); r.k.throttle = 0.8; let least = 1e9; r.fly(1); r.fly(150, null, () => { least = Math.min(least, r.ac.t.agl); return false; }); assert.equal(r.ac.hits, 0); assert.ok(least > 25, `${least.toFixed(0)} m above the hill`);
  });
}
