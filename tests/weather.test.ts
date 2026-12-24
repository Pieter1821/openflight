import test from 'node:test';
import assert from 'node:assert/strict';
import { EARTH_A, dot, nedBasis, type V3 } from '../src/sim/geo.ts';
import { Weather, cellsNear, soak, type WeatherSettings } from '../src/sim/weather.ts';
import { TYPES } from '../src/sim/types.ts';
import { ride } from '../tools/shake.ts';

const DT = 0.02, base: WeatherSettings = { fromDeg: 270, speedKt: 10, gust: 0, seed: 3 }, flat = () => 100, at = { lat: -0.59, lon: 0.33 }, KT = 0.514444;
/** Wind as degrees it blows from, knots, and metres a second upwards. */
const feel = (w: Weather, p: { lat: number; lon: number }, agl: number) => { const { wind } = w.air({ ...p, h: 100 + agl }, agl, DT, 50), b = nedBasis(p.lat, p.lon), n = dot(wind, b.n), e = dot(wind, b.e); return { from: ((Math.atan2(-e, -n) * 180) / Math.PI + 360) % 360, kt: Math.hypot(n, e) / KT, up: -dot(wind, b.d as V3) }; };
const off = (p: { lat: number; lon: number }, n: number, e: number) => ({ lat: p.lat + n / EARTH_A, lon: p.lon + e / (EARTH_A * Math.cos(p.lat)) });

test('wind grows and turns with height, the other way round in the south', () => {
  const w = new Weather({ ...base }, flat), low = feel(w, at, 10), high = feel(w, at, 1500), north = feel(new Weather({ ...base }, flat), { lat: 0.8, lon: 0.33 }, 1500); assert.ok(Math.abs(low.from - 270) < 2 && Math.abs(low.kt - 10) < 0.6, JSON.stringify(low)); assert.ok(high.kt > low.kt * 1.4); assert.ok(high.from < 255, `south ${high.from}`); assert.ok(north.from > 285, `north ${north.from}`);
});
test('the wind wanders on a gusty day and the tower reads the same wind you feel', () => {
  const w = new Weather({ ...base, gust: 0.8 }, flat); let lo = 999, hi = 0; for (let i = 0; i < 300 * 50; i++) { w.air({ ...at, h: 110 }, 10, DT, 0); const n = w.now(); lo = Math.min(lo, n.from); hi = Math.max(hi, n.from); } assert.ok(hi - lo > 12 && hi - lo < 50, `${lo} to ${hi}`);
  const still = new Weather({ ...base }, flat); still.air({ ...at, h: 110 }, 10, 60, 0); assert.deepEqual(still.now(), { from: 270, kt: 10 });
});
test('thermals lift over warm land in places, and never over the sea or without sun', () => {
  const up = (lift: number, g: () => number) => { const w = new Weather({ ...base, speedKt: 0, lift, base: 1800 }, g), list: number[] = []; for (let x = 0; x < 9000; x += 60) list.push(feel(w, off(at, 0, x), 600).up); return list; }, sun = up(1, flat); assert.ok(Math.max(...sun) > 1.2, `${Math.max(...sun)}`); assert.ok(Math.min(...sun) < -0.05); assert.ok(Math.max(...sun) < 6);
  assert.ok(Math.max(...up(0, flat)) < 0.01); const sea = new Weather({ ...base, speedKt: 0, lift: 1 }, () => 0); let best = 0; for (let x = 0; x < 9000; x += 60) best = Math.max(best, sea.air({ ...off(at, 0, x), h: 600 }, 600, DT, 50).wind.reduce((a, b) => a + b * b, 0)); assert.ok(best < 0.01);
  const top = new Weather({ ...base, speedKt: 0, lift: 1, base: 900 }, flat); let above = 0; for (let x = 0; x < 9000; x += 60) above = Math.max(above, feel(top, off(at, 0, x), 1600).up); assert.ok(above < 0.05, 'nothing above the clouds');
});
test('a storm pushes headwind, then sinking air, then tailwind', () => {
  const cells = cellsNear(at.lat, at.lon, 1); assert.ok(cells.length > 5 && cells.length < 26); assert.deepEqual(cells, cellsNear(at.lat, at.lon, 1), 'the same for everybody'); const c = cells[12 % cells.length], w = new Weather({ ...base, speedKt: 0, storm: 1 }, flat), n = (d: number, agl: number) => { const p = off(c, d, 0), b = nedBasis(p.lat, p.lon), v = w.air({ ...p, h: 100 + agl }, agl, 1e-4, 60).wind; return { north: dot(v, b.n), up: -dot(v, b.d) }; };
  const before = n(-c.r * 0.42, 100), mid = n(0, 250), after = n(c.r * 0.42, 100); console.log(`headwind ${before.north.toFixed(1)}, sink ${mid.up.toFixed(1)}, tailwind ${after.north.toFixed(1)} m/s`); assert.ok(before.north < -6 && after.north > 6); assert.ok(mid.up < -2); assert.ok(n(c.r * 0.35, 1800).up > 3, 'it rises inside the cloud');
  assert.ok(soak(cells, c) > 0.5); assert.equal(soak(cells, off(c, 0, 1e6)), 0); assert.equal(cellsNear(at.lat, at.lon, 0).length, 0);
});
test('hot air is thin and it gets colder higher up', () => { const w = new Weather({ ...base, warm: 35, field: 100 }, flat); assert.ok((w.air({ ...at, h: 110 }, 10, DT, 0).thin ?? 1) < 0.94); assert.equal(w.temp(100), 35); assert.ok(Math.abs(w.temp(2100) - 22) < 0.01); });
for (const T of TYPES) test(`${T.name}: rough air heaves and rocks slowly, and never trembles`, () => {
  const light = ride(T, 0.35, 8, 900, 40), rough = ride(T, 1, 40, 900, 40); console.log(`${T.name} rough: ${rough.g.toFixed(2)} g, roll ${rough.roll.toFixed(1)}, ${rough.turns.toFixed(1)} changes a second`);
  assert.ok(light.g < 0.12 && light.jerk < 0.05, JSON.stringify(light)); assert.ok(rough.g > 0.06 && rough.g < 0.45, `${rough.g} g`); assert.ok(rough.turns < 1, `${rough.turns} changes a second`); assert.ok(rough.jerk < 0.1, `${rough.jerk}`);
});
