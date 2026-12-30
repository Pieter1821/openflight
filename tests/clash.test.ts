import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, add, attitude, len, llaToEcef, nedBasis, scale, type V3 } from '../src/sim/geo.ts';
import { TYPES } from '../src/sim/types.ts';
import { Company, Lookout, clash, hard, hourOf, reachOf, threat, type Solid } from '../src/game/clash.ts';

const LAT = 51.47 * DEG, LON = -0.45 * DEG, B = nedBasis(LAT, LON), O = llaToEcef(LAT, LON, 500) as V3, up = scale(B.d, -1), kind = (id: string) => TYPES.find((T) => T.id === id)!;
/** An aircraft `n` metres north and `e` east, heading `hdg` degrees at `v` m/s. */
const at = (id: string, n: number, e: number, hdg: number, v = 0, ground = true, h = 0): Solid => ({ T: kind(id), pos: add(add(add(O, B.n, n), B.e, e), up, h), q: attitude(LAT, LON, hdg * DEG, 0, 0), vel: add(scale(B.n, Math.cos(hdg * DEG) * v), B.e, Math.sin(hdg * DEG) * v), ground });

test('aircraft touch when their wings or bodies really meet, not when they only pass close by', () => {
  assert.ok(clash(at('airliner', 0, 0, 0), at('airliner', 0, 0, 0), 0.02)); assert.ok(clash(at('airliner', 0, 0, 0), at('airliner', 0, 35, 0), 0.02), 'wingtips'); assert.equal(clash(at('airliner', 0, 0, 0), at('airliner', 0, 37.5, 0), 0.02), null, 'two metres between the wingtips');
  assert.ok(clash(at('tourer', 0, 0, 0), at('tourer', 7, 0, 0), 0.02), 'nose into tail'); assert.equal(clash(at('tourer', 0, 0, 0), at('tourer', 9, 0, 0), 0.02), null); assert.equal(clash(at('tourer', 0, 0, 0), at('airliner', 0, 32, 90), 0.02), null, 'beside the tail of a big one');
  assert.equal(clash(at('airliner', 0, 0, 0, 70, false), at('airliner', 0, 0, 0, 70, false, 12), 0.02), null, 'above each other'); for (const T of TYPES) assert.ok(reachOf(T) >= T.wing.half);
});
test('a fast pass is not missed between two pictures', () => {
  let seen = 0; for (let k = 0; k < 40; k++) { const a = at('swift', -100 + k * 6.6, 0, 0, 200, false), b = at('swift', 100 - k * 6.6, 0, 180, 200, false); if (clash(a, b, 6.6 / 200)) seen++; } assert.ok(seen > 0, 'head-on at 400 m/s');
  const c = clash(at('tourer', 0, 0, 0, 8), at('tourer', 6.8, 0, 0, 0), 0.02)!; assert.ok(Math.abs(c.closing - 8) < 0.8 && c.deep > 0); assert.ok(c.away[0] * B.n[0] + c.away[1] * B.n[1] + c.away[2] * B.n[2] < -0.9, 'pushes back the way it came'); assert.ok(Math.abs(len(c.away) - 1) < 1e-6);
});
test('slow on the ground is a scrape, everything else is a crash', () => {
  const k = (a: Solid, b: Solid) => hard(a, b, clash(a, b, 0.02)!); assert.equal(k(at('tourer', 0, 0, 0, 7), at('tourer', 6, 0, 0)), false); assert.equal(k(at('airliner', 0, 0, 0, 5), at('swift', 20, 0, 90, 8)), false);
  assert.equal(k(at('tourer', 0, 0, 0, 35), at('tourer', 6, 0, 0)), true, 'taking off into somebody'); assert.equal(k(at('tourer', 0, 0, 0, 50, false), at('tourer', 3, 2, 0, 48, false)), true, 'in the air'); assert.equal(k(at('tourer', 0, 0, 0, 60, false), at('tourer', 3, 0, 0, 0)), true, 'landing on somebody');
});
test('there is a warning when a hit is seconds away, and none for traffic that passes clear', () => {
  const t = threat(at('swift', 0, 0, 0, 80, false), at('swift', 1200, 0, 180, 80, false))!; assert.ok(Math.abs(t - 7.5) < 0.1); assert.equal(threat(at('swift', 0, 0, 0, 80, false), at('swift', 1200, 0, 180, 80, false, 150)), null, '500 ft above'); assert.equal(threat(at('swift', 0, 0, 0, 80, false), at('swift', 1200, 200, 180, 80, false)), null); assert.equal(threat(at('swift', 0, 0, 0, 80, false), at('swift', -900, 0, 180, 80, false)), null, 'already past');
  assert.ok(threat(at('tourer', 0, 0, 0, 9), at('tourer', 30, 0, 0))! < 4); assert.equal(threat(at('tourer', 0, 0, 0, 9), at('tourer', 30, 14, 0)), null); assert.equal(threat(at('tourer', 0, 0, 0, 1), at('tourer', 12, 0, 0)), null, 'creeping up to somebody');
  const me = at('tourer', 0, 0, 90, 40, false); for (const [n, e, say] of [[0, 500, 'twelve'], [-500, 0, 'three'], [0, -500, 'six'], [500, 0, 'nine'], [430, 250, 'ten']] as const) assert.equal(hourOf(me, at('tourer', n, e, 0).pos, up), say);
});
test('two pilots flying together pass through each other, but not two who meet by chance', () => {
  const c = new Company(), me = at('jet', 0, 0, 0, 120, false), mate = at('jet', 30, 25, 0, 118, false), other = at('jet', 200, 0, 180, 120, false); let ok = false; for (let i = 0; i < 100; i++) ok = c.look(1, me, mate, 0.1); assert.ok(ok);
  for (let i = 0; i < 100; i++) assert.equal(c.look(2, me, other, 0.1), false); assert.equal(c.look(1, me, at('jet', 5000, 0, 0, 118, false), 0.1), false, 'long gone'); c.join(3); assert.ok(c.look(3, me, other, 0.1)); c.look(3, at('jet', 0, 0, 0), at('jet', 40, 0, 0), 0.1); assert.equal(c.look(3, me, other, 0.1), false, 'over once both are on the ground');
});

test('aircraft that start in the same place pass through each other until they have been apart', () => {
  const solidAt = (n: number) => at('tourer', n, 0, 0), eye = new Lookout(), me = solidAt(0), it = { id: 7, name: 'Heron 12', solid: solidAt(1), real: true }; for (let i = 0; i < 100; i++) assert.equal(eye.look(me, [it], 0.02, false).news.length, 0);
  for (let i = 0; i < 100; i++) eye.look(me, [{ ...it, solid: solidAt(60) }], 0.02, false); assert.ok(eye.look(me, [it], 0.02, false).news.some((n) => n.hit)); assert.equal(eye.look(me, [it], 0.02, true).news.length, 0, 'far from any airfield');
});
