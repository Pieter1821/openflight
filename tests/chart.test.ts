import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEG } from '../src/sim/geo.ts';
import { PX, type HeightTile } from '../src/world/heights.ts';
import { CELLS, hills, nameOf, shows, sourceOf, weight, type ChartName, type ChartReply } from '../src/ui/chartData.ts';
import { Chart } from '../src/ui/chart.ts';
import { find, fold, place, townsOf } from '../src/ui/places.ts';

test('a chart piece comes from its own data, and past the deepest from a part of it', () => {
  assert.deepEqual(sourceOf(9, 282, 307), { z: 9, x: 282, y: 307, f: 1, ox: 0, oy: 0 }); assert.deepEqual(sourceOf(14, 9030, 9834), { z: 14, x: 9030, y: 9834, f: 1, ox: 0, oy: 0 });
  assert.deepEqual(sourceOf(15, 18061, 19668), { z: 14, x: 9030, y: 9834, f: 2, ox: 1, oy: 0 }); assert.deepEqual(sourceOf(16, 36123, 39338), { z: 14, x: 9030, y: 9834, f: 4, ox: 3, oy: 2 });
});

test('hills are bright towards the north-west light and dark behind it', () => {
  const tile = (h: (i: number, j: number) => number): HeightTile => ({ z: 12, x: 2257, y: 2458, slopeSent: false, data: Float32Array.from({ length: PX * PX }, (_, k) => h(k % PX, Math.floor(k / PX))) }), mid = (t: HeightTile | null) => hills(t, 12, 2257, 2458)[(CELLS * (CELLS / 2) + CELLS / 2) * 4];
  const flat = mid(tile(() => 600)), lit = mid(tile((i) => 600 + (i - PX / 2) * 6)), dark = mid(tile((i) => 600 - (i - PX / 2) * 6)), north = mid(tile((_, j) => 600 + (j - PX / 2) * 6)), south = mid(tile((_, j) => 600 - (j - PX / 2) * 6));
  assert.ok(dark < flat - 40 && lit >= flat, `${dark} ${flat} ${lit}`); assert.ok(south < flat - 40 && north >= flat, `${south} ${flat} ${north}`); assert.equal(mid(null), hills(null, 12, 0, 0)[0]); assert.ok(hills(null, 3, 1, 1).every((v, i) => i % 4 !== 3 || v === 255));
});

test('names are read in letters you can read, placed on the world, and not twice', () => {
  const n = nameOf('place', { class: 'city', name: '上海市', 'name:latin': 'Shanghai', rank: 1 }, 2048, 1024, 2, 3, 1)!; assert.deepEqual(n, { name: 'Shanghai', kind: 'city', rank: 1, x: 3.5 / 4, y: 1.25 / 4, h: 0 });
  assert.equal(nameOf('place', { class: 'city', name: 'X' }, 4096, 10, 2, 3, 1), null, 'the next piece names it'); assert.equal(nameOf('place', { class: 'city' }, 5, 5, 2, 3, 1), null); assert.equal(nameOf('mountain_peak', { class: 'cliff', name: 'X' }, 5, 5, 2, 3, 1), null); assert.equal(nameOf('mountain_peak', { class: 'peak', name: 'X', ele: 1086 }, 5, 5, 2, 3, 1)!.h, 1086);
});
test('big names win from small ones, and small ones wait until you zoom in', () => {
  const n = (kind: ChartName['kind'], rank: number): ChartName => ({ name: kind, kind, rank, x: 0, y: 0, h: 0 }); assert.deepEqual([n('suburb', 1), n('peak', 1), n('town', 9), n('city', 2), n('country', 6), n('city', 1)].sort((a, b) => weight(a) - weight(b)).map((x) => x.name + x.rank), ['country6', 'city1', 'city2', 'town9', 'peak1', 'suburb1']);
  assert.ok(shows(n('country', 1), 2) && !shows(n('country', 1), 9)); assert.ok(!shows(n('town', 1), 6) && shows(n('town', 1), 9)); assert.ok(shows(n('city', 3), 5) && !shows(n('city', 9), 5));
});

/** A painter that answers when told to. */
function painter() { const asked: string[] = [], h = { onmessage: null as ((e: MessageEvent<ChartReply>) => void) | null, onerror: null as ((e: ErrorEvent) => void) | null, terminate() {}, postMessage(a: { key: string }) { asked.push(a.key); } }; let closed = 0; const answer = (key: string, ok = true) => h.onmessage!({ data: ok ? { key, ok, bmp: { width: 512, close: () => closed++ } as unknown as ImageBitmap, names: [] } : { key, ok } } as MessageEvent<ChartReply>); return { asked, answer, h, chart: new Chart(() => h), get closed() { return closed; } }; }
test('the middle of the map is painted first, each piece once, a few at a time', () => {
  const p = painter(); for (let round = 0; round < 3; round++) { for (let i = 0; i < 9; i++) p.chart.get(5, i, 3, 512, Math.abs(i - 6)); p.chart.work(0, 50); } assert.equal(p.asked.length, 4); assert.equal(p.asked[0], '5/6/3'); assert.equal(new Set(p.asked).size, 4);
  p.answer('5/6/3'); assert.ok(p.chart.get(5, 6, 3, 512, 0)); assert.ok(p.chart.held(5, 6 + 32, 3), 'once round the world is the same piece'); assert.ok(p.chart.held(5, 6 - 32, 3));
});
test('pieces out of view are let go, and their memory with them', () => { const p = painter(); for (let i = 0; i < 8; i++) { p.chart.get(5, i, 3, 512, 0); p.chart.work(0, 50); p.answer(`5/${i}/3`); } p.chart.get(5, 0, 3, 512, 0); p.chart.work(0, 3); assert.equal(p.closed, 5); assert.ok(p.chart.held(5, 0, 3), 'the one in use went'); });
test('when nothing can be painted the map falls back to photos, and tries again when opened', () => {
  const p = painter(); let now = 0; for (let i = 0; i < 4; i++) { p.chart.get(5, i, 3, 512, 0); p.chart.work((now = performance.now()), 50); p.answer(`5/${i}/3`, false); } assert.ok(p.chart.broken); p.chart.get(5, 9, 3, 512, 0); p.chart.work(now, 50); assert.equal(p.asked.length, 4); p.chart.retry(); assert.ok(!p.chart.broken); p.chart.get(5, 9, 3, 512, 0); p.chart.work(now, 50); assert.equal(p.asked.length, 5);
  const q = painter(); q.chart.get(5, 1, 3, 512, 0); q.chart.work(0, 50); q.answer('5/1/3', false); q.chart.get(5, 1, 3, 512, 0); q.chart.work(performance.now(), 50); assert.equal(q.asked.length, 1, 'asked again at once'); q.chart.get(5, 1, 3, 512, 0); q.chart.work(performance.now() + 5000, 50); assert.equal(q.asked.length, 2); q.h.onerror!({} as ErrorEvent); assert.ok(q.chart.broken);
});

const towns = townsOf(readFileSync('src/world/towns.txt', 'utf8'), (c) => new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? c), field = place({ name: 'Cape Town', lat: -33.97 * DEG, lon: 18.6 * DEG, h: 40 }, 'Airfield, South Africa', 0, undefined, 'FACT'), all = [field, ...towns], first = (q: string) => find(q, all)[0];
test('search finds places whatever you type', () => {
  assert.equal(fold('  São   PAULO! '), 'sao paulo'); assert.equal(fold('Łódź'), 'lodz'); assert.equal(fold('東京'), '東京'); assert.equal(first('sao paulo').sight.name, 'São Paulo'); assert.equal(first('pretoria').note, 'South Africa'); assert.equal(first('PRET').sight.name, 'Pretoria'); assert.equal(first('fact'), field);
  assert.deepEqual(find('cape town', all).slice(0, 2).map((p) => p.note), ['Airfield, South Africa', 'South Africa']); assert.equal(first('queenstown south africa').note, 'South Africa'); assert.equal(first('new york').sight.name, 'New York City'); assert.equal(first('london').note, 'United Kingdom');
  assert.deepEqual(find('zzzqqq', all), []); assert.deepEqual(find('  ', all), []); assert.deepEqual(find('...', all), []); assert.equal(find('san', all).length, 8);
});
test('every town has a usable place', () => { assert.ok(towns.length > 30000); for (const { sight: s, text } of towns) assert.ok(text && Math.abs(s.lat) < 90 * DEG && Math.abs(s.lon) <= 180 * DEG && s.h >= 0 && s.h < 6000, s.name); const s = first('suva').sight; assert.ok(s.lon > 178 * DEG); });
test('a search over every town is quick enough to follow your typing', () => { const t = performance.now(); for (const q of ['s', 'sa', 'san', 'san f']) find(q, all); assert.ok(performance.now() - t < 400, `${performance.now() - t} ms`); });
