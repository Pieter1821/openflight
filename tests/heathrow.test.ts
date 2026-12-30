import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CITY_Z, REAL, UNITS, blocksOf, cityAt, outside, raise, realAt, siteBlocks, type RealSite } from '../src/world/cityData.ts';
import { AIRPORTS, FIELDS, reach, runwayPos, sightsNear, toursNear } from '../src/world/airports.ts';
import { footing, specOf, toPavement } from '../src/world/airfield.ts';
import { siteOf } from '../src/world/buildings.ts';
import { STATIONS } from '../src/world/radio.ts';
import { latOf, lonOf, mercX, mercY } from '../src/world/tiles.ts';
import { DEG } from '../src/sim/geo.ts';

const site = JSON.parse(readFileSync(new URL('../src/world/heathrow.json', import.meta.url), 'utf8')) as RealSite, lhr = AIRPORTS.find((a) => a.id === 'EGLL')!, N = 2 ** CITY_Z, R = REAL[0];
const pieces: [number, number][] = []; for (let y = R.y0; y <= R.y1; y++) for (let x = R.x0; x <= R.x1; x++) pieces.push([x, y]);

test('London has an area of its own, with places to land and see', () => {
  assert.equal(lhr.place, 'United Kingdom'); assert.deepEqual(reach(lhr).map((a) => a.id).sort(), ['EGKB', 'EGKK', 'EGLC']); assert.ok(sightsNear(lhr).length >= 8); assert.ok(toursNear(lhr).every((t) => t.stops.every(Boolean)));
  assert.ok(Math.abs(lhr.runways[0].length - 3902) < 15, `${lhr.runways[0].length}`); assert.ok(Math.abs(lhr.runways[1].length - 3660) < 15); const p = runwayPos(lhr.runways[0], lhr.runways[1].a.lat, lhr.runways[1].a.lon); assert.ok(Math.abs(p.across - 1414) < 15, 'south of the other one');
  for (const a of [lhr, ...reach(lhr)]) { const s = STATIONS[a.id]; assert.equal(s.main.kind, 'tower'); assert.ok(s.ground && s.approach); } assert.equal(cityAt(51.5 * DEG, -0.1 * DEG)?.name, 'London');
});

test('the terminals and the tower stand where they do in real life', () => {
  const tall = (lat: number, lon: number, wide: number) => { const u = mercX(lon * DEG) * N * UNITS, v = mercY(lat * DEG) * N * UNITS; let most = 0; for (const [[h], r] of site.buildings) { let x = 0, y = 0, sx = 0, sy = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; sx += x; sy += y; } const n = r.length / 2; if (Math.hypot(sx / n / site.fine - u, sy / n / site.fine - v) < wide * 2.7) most = Math.max(most, h); } return most; };
  assert.equal(tall(51.4716, -0.4879, 120), 40, 'Terminal 5'); assert.equal(tall(51.4697, -0.4496, 160), 40, 'Terminal 2'); assert.ok(tall(51.4598, -0.4469, 150) >= 20, 'Terminal 4'); assert.ok(Math.max(...site.buildings.map((b) => b[0][0])) > 80, 'the tower');
});

test('every piece of the airport has its buildings once, none on the taxiways, and neighbours outside the fence are left to the map', () => {
  let made = 0, count = 0, lost = 0; for (const [x, y] of pieces) {
    assert.equal(realAt(x, y), 'EGLL'); const { list, inside } = siteBlocks(site, x, y), blocks = blocksOf(list, x, y); made += blocks.length; const m = raise(blocks, x, y, () => 24, () => null, [[0.5, 0.5, 0.5]]); count += m?.count ?? 0; lost += blocks.length - (m?.count ?? 0);
    for (const b of blocks) { assert.ok(b.real); const la = latOf((y + b.mid[1] / UNITS) / N), lo = lonOf((x + b.mid[0] / UNITS) / N); if (b.area > 200) assert.ok(inside(...b.mid), 'inside the fence'); void la; void lo; } if (m) for (const v of m.uv) assert.ok(v > -32768 && v < 32767, 'fits in the numbers');
  }
  assert.ok(made > 400, `${made}`); assert.ok(lost < made * 0.05, `${lost} of ${made} stand in the way`); assert.ok(count > 400); assert.equal(realAt(R.x0 - 1, R.y0), null); const { inside } = siteBlocks(site, R.x0, R.y0); const at = (lat: number, lon: number) => inside((mercX(lon * DEG) * N - R.x0) * UNITS, (mercY(lat * DEG) * N - R.y0) * UNITS); assert.ok(at(51.471, -0.46)); assert.ok(!at(51.4855, -0.46), 'the villages to the north'); assert.ok(!at(51.45, -0.47));
});

test('the map does not draw the airport a second time', () => {
  const { inside } = siteBlocks(site, 8169, 5450), at = (lat: number, lon: number) => [[-9, -9], [9, -9], [9, 9], [-9, 9]].map(([x, y]) => ({ x: (mercX(lon * DEG) * N - 8169) * UNITS + x, y: (mercY(lat * DEG) * N - 5450) * UNITS + y }));
  const town = at(51.4855, -0.49), pier = at(51.4735, -0.4885); assert.deepEqual(outside([town, pier, []], inside), [town], 'one item of the map with a house in the village and a pier'); assert.deepEqual(outside([pier, town], inside), [town]);
});

test('the aprons end before the real piers, and no made-up terminal is put in front of them', () => {
  for (const r of lhr.runways) { const x = specOf(r), A = x.taxi!.apron!, s = siteOf(x, true); assert.equal(s.beacon, null); assert.equal(s.houses.length, 0); assert.ok(footing(r.a.lat, r.a.lon)?.kind === 'runway'); assert.ok(A.y + A.depth < 400); }
  let near = Infinity; for (const [x, y] of pieces) for (const b of blocksOf(siteBlocks(site, x, y).list, x, y)) if (b.area > 11000) for (const p of b.rings[0]) for (const r of lhr.runways) { const q = runwayPos(r, latOf((y + p[1] / UNITS) / N), lonOf((x + p[0] / UNITS) / N)); near = Math.min(near, toPavement(specOf(r), q.along, q.across)); } assert.ok(near > 5, `the closest terminal is ${near.toFixed(0)} m from the apron`);
  assert.equal(new Set(FIELDS.map((f) => f.id)).size, FIELDS.length);
});
