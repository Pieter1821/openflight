import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coast, framed, level, offshore, settle, watery, type Photo } from '../src/world/water.ts';

const S = 64, field = (h: (x: number, y: number) => number) => Float32Array.from({ length: S * S }, (_, i) => h(i % S, (i / S) | 0));
/** Rough land in half-metre steps, like the real data. */
const rough = (x: number, y: number) => 100 + Math.round(6 * (Math.sin(x * 1.7) + Math.cos(y * 2.3 + x))) / 2, disc = (x: number, y: number, r: number) => Math.hypot(x - 30, y - 32) < r;
const photo = (c: (x: number, y: number) => [number, number, number]): Photo => { const px = new Uint8ClampedArray(S * S * 4); for (let i = 0; i < S * S; i++) px.set([...c(i % S, (i / S) | 0), 255], i * 4); return { size: S, px }; };
const find = (d: Float32Array, p: Photo | null) => { const { map, lakes } = level(d, S); settle(map, lakes, S, p); return map; }, count = (m: Uint8Array) => m.reduce((n, v) => n + (v === 1 ? 1 : 0), 0);

test('colours of real water and of land that is just as level', () => {
  // Read from the photos: Wakatipu, Tahoe, Zürich, Como, Achensee, Walchensee, Garda, Chiemsee, San Francisco Bay.
  for (const c of [[4, 7, 17], [2, 3, 12], [34, 43, 47], [11, 25, 27], [34, 68, 68], [40, 70, 67], [28, 48, 50], [12, 29, 21], [71, 100, 86]]) assert.ok(watery(c[0], c[1], c[2]), `${c}`);
  // Cape Town and San Jose airports, the Cape Flats, Munich, the Central Valley, a green field, snow.
  for (const c of [[94, 93, 69], [212, 192, 171], [139, 137, 124], [204, 206, 194], [195, 177, 149], [63, 101, 61], [225, 232, 240]]) assert.ok(!watery(c[0], c[1], c[2]), `${c}`);
});

test('a mountain lake is found, and the same level place with grass on it is not', () => {
  const d = field((x, y) => (disc(x, y, 14) ? 309.5 : rough(x, y))), blue: [number, number, number] = [4, 7, 17], green: [number, number, number] = [63, 101, 61];
  const lake = find(d, photo((x, y) => (disc(x, y, 14) ? blue : green))), n = count(lake); assert.ok(n > 560 && n < 660, `${n} places`); assert.equal(lake[32 * S + 30], 1); assert.equal(lake[2 * S + 2], 0);
  assert.equal(count(find(d, photo(() => green))), 0, 'a level field'); assert.equal(count(find(d, null)), 0, 'without a photo nothing is guessed');
});

test('small level patches are never lakes, not even in the shade, unless they run over the edge', () => {
  const dark = photo(() => [6, 9, 12]); assert.equal(count(find(field((x, y) => (disc(x, y, 4) ? 50 : rough(x, y))), dark)), 0);
  assert.ok(count(find(field((x, y) => (y < 3 && x > 20 && x < 40 ? 50 : rough(x, y))), dark)) > 40);
});

test('the sea needs no photo, and the shore distance grows evenly from the land', () => {
  const d = field((x, y) => (x < 40 ? 0 : 5 + rough(x, y))), map = find(d, null); assert.equal(map[10 * S + 5], 1); assert.equal(map[10 * S + 45], 0);
  const o = offshore(map, S, 20), row = (x: number) => o[30 * S + x]; assert.equal(row(50), 0); assert.equal(row(39), 1); assert.equal(row(30), 10); assert.equal(row(5), 20, 'far out it is all the same'); for (let y = 0; y < S; y++) assert.ok(o[y * S] === 20, 'the edge of the square is not a shore');
});

test('on a low coast the photo decides, but a hill or a green field stays land', () => {
  const d = field((x, y) => (x < 20 ? 0 : x < 40 ? 4 + ((x * 7 + y * 3) % 5) : 40 + ((x * 5 + y * 3) % 7))), sea: [number, number, number] = [20, 60, 70], sand: [number, number, number] = [200, 185, 150], p = photo((x) => (x < 30 || x > 45 ? sea : sand)), { map, lakes } = level(d, S); settle(map, lakes, S, p); coast(map, d, S, p);
  assert.equal(map[10 * S + 27], 1, 'water in the photo'); assert.equal(map[10 * S + 33], 0, 'sand in the photo'); assert.equal(map[10 * S + 50], 0, 'high ground is never sea');
});

test('the shore of the next square counts too', () => {
  const sea = new Float32Array(S * S), beach = field((x) => (x < 5 ? 0 : 6)), { map } = level(sea, S), P = 20, W = S + 2 * P, o = offshore(framed(map, sea, S, P, (dx, dy) => (dx === 1 && !dy ? beach : null)), W, 20), at = (x: number) => o[(P + 30) * W + P + x];
  assert.equal(at(S - 1), 6, 'one step to the edge and five more'); assert.equal(at(S - 11), 16); assert.equal(at(10), 20); assert.equal(o[(P + 30) * W + 5], 20, 'nothing is known on the left, so no shore');
});
