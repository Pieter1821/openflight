import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KIND, growth, plant } from '../src/world/grove.ts';
import { FAR, MAP, NEAR, ridges, sweep } from '../src/world/ridge.ts';
import { DEG } from '../src/sim/geo.ts';
import { FIELDS } from '../src/world/airports.ts';
import { inTheWay } from '../src/world/cityData.ts';
import { FAIR, SWITCHES, readSettings } from '../src/game/settings.ts';

const FOREST: [number, number, number] = [34, 52, 30], MEADOW: [number, number, number] = [96, 128, 70], DRY: [number, number, number] = [128, 108, 72], TOWN: [number, number, number] = [139, 137, 132], LAKE: [number, number, number] = [4, 7, 17], SNOW: [number, number, number] = [225, 232, 240];
const grow = (c: [number, number, number], slope = 0.1, high = 300, lat = 47 * DEG, level = false) => growth(...c, slope, high, lat, level);

test('the photo decides what grows', () => {
  assert.ok(grow(FOREST).full > 0.4); assert.ok(grow(MEADOW).full < 0.06 && grow(MEADOW).full > 0); assert.equal(grow(DRY).kind, KIND.scrub); assert.equal(grow(TOWN).full, 0, 'streets and roofs stay bare'); assert.equal(grow(SNOW).full, 0); assert.equal(grow(LAKE, 0, 300, 47 * DEG, true).full, 0, 'nothing grows on a lake');
  assert.equal(grow(FOREST, 1.4).full, 0, 'nor on a cliff'); assert.equal(grow(FOREST, 0.1, 2900).full, 0, 'nor above the tree line'); assert.ok(grow(FOREST, 0.1, 2900, 28 * DEG).full > 0, 'which lies higher near the equator'); assert.equal(grow(FOREST, 0.1, 900).kind, KIND.pine); assert.equal(grow(FOREST, 0.1, 300, 5 * DEG).kind, KIND.broad); assert.equal(grow(FOREST, 0.1, 20, 51.5 * DEG).kind, KIND.broad, 'a park in London has no firs');
});

test('the same square always gets the same trees, and any first part of them is an even share', () => {
  const make = () => plant(34500, 22900, 420, 47 * DEG, () => FOREST, (u, v) => 500 + 20 * u + 10 * v, () => true)!, a = make(), b = make(); assert.deepEqual(a, b); assert.ok(a.count > 600 && a.count < 2400, `${a.count} trees`);
  const third = Math.floor(a.count / 3), mean = (k: number, n: number) => { let s = 0; for (let i = 0; i < n; i++) s += a.at[i * 3 + k]; return s / n; }; assert.ok(Math.abs(mean(0, third)) < 15 && Math.abs(mean(1, third)) < 15, 'spread over the whole square'); for (let i = 1; i < a.count; i++) assert.ok(a.tint[i * 4 + 3] >= a.tint[(i - 1) * 4 + 3]);
  for (let i = 0; i < a.count; i++) assert.ok(Math.abs(a.at[i * 3]) <= 210 && Math.abs(a.at[i * 3 + 1]) <= 210); assert.equal(plant(34500, 22900, 420, 47 * DEG, () => TOWN, () => 20, () => true), null); assert.equal(plant(34500, 22900, 420, 47 * DEG, () => FOREST, () => 0, () => true), null, 'the sea');
});

test('no tree stands on a runway, a taxiway or in the way of a landing', () => {
  for (const f of FIELDS) for (const r of f.runways) { const at = (s: number): [number, number] => [r.a.lat + (r.b.lat - r.a.lat) * s, r.a.lon + (r.b.lon - r.a.lon) * s]; for (const s of [0, 0.25, 0.5, 0.75, 1]) assert.ok(inTheWay(...at(s), r.a.elev + 12), `${f.id} ${r.a.ident} at ${s}`); assert.ok(inTheWay(...at(-300 / r.length), Math.max(r.a.elev, r.b.elev) + 14), `${f.id} before ${r.a.ident}`); }
});

test('a ridge throws a shadow as long as the sun is low', () => {
  const N = 200, step = 10, h = new Float32Array(N * 2), over = new Float32Array(N * 2), top = new Float32Array(N * 2); for (let j = 0; j < 2; j++) for (let i = 48; i <= 52; i++) h[j * N + i] = 300;
  const long = (tan: number) => { sweep(h, N, step, tan, null, over, top); let n = 0; for (let i = 53; i < N; i++) if (over[i] > 0) n++; return n * step; };
  assert.ok(Math.abs(long(0.5) - 600) <= 10, `${long(0.5)}`); assert.ok(Math.abs(long(0.25) - 1200) <= 10); assert.ok(long(4) <= 80); sweep(h, N, step, 0.5, null, over, top); assert.ok(over[20] < 0, 'in the sun before the ridge'); assert.ok(Math.abs(over[63] - (300 - 11 * 5)) < 6, 'the upper edge comes down evenly');
});

test('both maps agree, and a mountain outside the fine map still shades it', () => {
  // The light travels east. A wall of 2 000 m stands 12 km to the west, outside the fine map.
  const r = ridges({ lat: 0, lon: 0, e: 1, n: 0, tan: 0.12 }, (e) => (Math.abs(e + 12000) < 400 ? 2000 : 0)), at = (e: number, W: number, k: number) => r.data[((MAP / 2) * MAP + Math.floor((e / W + 0.5) * MAP)) * 4 + k];
  assert.ok(at(-3000, NEAR, 0) > 200, 'shade in the fine map'); assert.ok(at(6500, NEAR, 0) < 127, 'sun again further on'); assert.ok(at(-3000, FAR, 1) > 200); assert.ok(at(12000, FAR, 1) < 127); assert.ok(at(-20000, FAR, 1) < 127); assert.ok(Math.abs(at(0, FAR, 2) * 8 - (2000 - 12000 * 0.12)) < 80, 'how high the shade reaches');
});

test('each new effect has its own switch, and older saved settings switch them on', () => {
  for (const k of ['trees', 'shades', 'close', 'glass'] as const) { assert.ok(SWITCHES.includes(k)); assert.equal(FAIR[k], true); assert.equal(readSettings('{"cloud":0.2}')[k], true); assert.equal(readSettings(`{"${k}":false}`)[k], false); }
});
