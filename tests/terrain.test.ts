import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { DEG, llaToEcef } from '../src/sim/geo.ts';
import { GRID, SLOPE_SIZE, latOf, lonOf, mercX, mercY, type TileRequest, type TileResult } from '../src/world/tiles.ts';

/** Ground nobody has built on, with a known shape: a slope to the north and to the east. */
const LAT = -31.3 * DEG, LON = 21.4 * DEG, shape = (la: number, lo: number) => 700 + (la - LAT) * 40000 + (lo - LON) * 25000;
let asked: string[] = [], answer: (key: string) => number = () => 200, clock = 0;
class Helper {
  onmessage: (e: { data: unknown }) => void = () => {};
  postMessage(r: TileRequest | { slopeOf: number[] }): void { queueMicrotask(() => {
    if ('slopeOf' in r) { this.onmessage({ data: { slopeOf: r.slopeOf.join('/'), slope: new Uint8Array(SLOPE_SIZE ** 2 * 4) } }); return; }
    const N = GRID + 1, n = 2 ** r.z, heights = new Float32Array(N * N), positions = new Float32Array((N * N + 4 * N) * 3), center = llaToEcef(latOf((r.y + 0.5) / n), lonOf((r.x + 0.5) / n), 0); let minH = Infinity, maxH = -Infinity, radius = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const la = latOf((r.y + j / GRID) / n), lo = lonOf((r.x + i / GRID) / n), h = Math.min(Math.max(shape(la, lo), 0), 3000), p = llaToEcef(la, lo, h); heights[j * N + i] = h; minH = Math.min(minH, h); maxH = Math.max(maxH, h); radius = Math.max(radius, Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2])); }
    this.onmessage({ data: { slopeOf: `${r.z}/${r.x}/${r.y}`, slope: new Uint8Array(SLOPE_SIZE ** 2 * 4) } }); this.onmessage({ data: { id: r.id, ok: true, positions, heights, center, radius, minH, maxH, hz: r.z, hx: r.x, hy: r.y } satisfies TileResult });
  }); }
}
Object.assign(globalThis, { Worker: Helper, createImageBitmap: async () => ({ width: 1, height: 1, close() {} }), fetch: async (u: string) => { const key = /(\d+\/\d+\/\d+)\.webp$/.exec(u)![1]; asked.push(key); const code = answer(key); if (!code) throw new Error('no line'); return new Response(code === 200 ? 'x' : null, { status: code }); } });
performance.now = () => clock;
const { Terrain } = await import('../src/world/terrain.ts');
beforeEach(() => { asked = []; answer = () => 200; clock = 1000; });

type Inside = { images: Map<string, { state: string; busy: boolean }>; stats: { tiles: number }; slopes: Map<string, unknown> };
function world() {
  const t = new Terrain({ initTexture() {} } as unknown as THREE.WebGLRenderer, 1), cam = new THREE.PerspectiveCamera(60, 1.6, 0.5, 1e6);
  /** Lets some frames go by above a place, looking down at it. */
  const stay = async (frames: number, lat = LAT, lon = LON, ms = 16) => { const h = 1100, at = llaToEcef(lat, lon, h); cam.up.set(0, 0, 1); cam.lookAt(-at[0], -at[1], -at[2]); cam.updateMatrixWorld(true); cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); for (let i = 0; i < frames; i++) { clock += ms; t.update(at, { lat, lon, h }, cam); await new Promise((r) => setImmediate(r)); } };
  return { t, stay, inside: t as unknown as Inside };
}
const tile = (z: number, lat = LAT, lon = LON) => `${z}/${Math.floor(mercX(lon) * 2 ** z)}/${Math.floor(mercY(lat) * 2 ** z)}`;

test('there is no height before anything has loaded, and the right one after', async () => {
  const { t, stay } = world(); assert.equal(t.heightAt(LAT, LON), null); await stay(150); for (const [a, b] of [[0, 0], [1e-4, 2e-4], [-3e-4, 1e-4], [2e-4, -3e-4]]) { const h = t.heightAt(LAT + a, LON + b)!; assert.ok(Math.abs(h - shape(LAT + a, LON + b)) < 0.5, `${h} instead of ${shape(LAT + a, LON + b)}`); } assert.ok(t.drawnZoom(LAT, LON) >= 13, `drawn at ${t.drawnZoom(LAT, LON)}`);
});
test('the height has no jumps from one piece of ground to the next', async () => {
  const { t, stay } = world(); await stay(150); let last = t.heightAt(LAT, LON - 6e-4)!; for (let i = 1; i <= 400; i++) { const h = t.heightAt(LAT, LON - 6e-4 + i * 3e-6)!; assert.ok(Math.abs(h - last - 0.075) < 0.05, `jumps ${h - last} m`); last = h; }
});
test('ground left behind is thrown away, and the wheels still have ground where you are', async () => {
  const { t, stay, inside } = world(); await stay(150); const here = inside.stats.tiles, near = tile(13); assert.ok(inside.images.has(near)); const far = LON + 12 * DEG; await stay(900, LAT, far, 20); assert.ok(!inside.images.has(near), 'the old picture stayed'); assert.ok(inside.stats.tiles < here * 1.6, `${inside.stats.tiles} pieces held, ${here} needed`); assert.ok(t.heightAt(LAT, far) !== null);
  assert.ok(t.heightAt(LAT, LON) !== null, 'the coarse ground must stay for places far away'); await stay(200); assert.ok(Math.abs(t.heightAt(LAT, LON)! - shape(LAT, LON)) < 0.5, 'it does not come back');
});
test('climbing away without a line, the ground you already see stays sharp until the wide picture is there', async () => {
  const { t, stay } = world(); await stay(200); const cam = new THREE.PerspectiveCamera(60, 1.6, 0.5, 1e6), before = t.drawnZoom(LAT, LON); assert.ok(before >= 13); answer = () => 0;
  const up = async (h: number) => { const at = llaToEcef(LAT, LON, h); cam.up.set(0, 0, 1); cam.lookAt(-at[0], -at[1], -at[2]); cam.updateMatrixWorld(true); cam.matrixWorldInverse.copy(cam.matrixWorld).invert(); clock += 16; t.update(at, { lat: LAT, lon: LON, h }, cam); await new Promise((r) => setImmediate(r)); };
  for (let i = 0; i < 300; i++) { await up(1100 + i * 60); const z = t.drawnZoom(LAT, LON); assert.ok(z >= 8, `drawn at ${z}, ${1100 + i * 60} m up`); }
});
test('where there is no sharp picture a coarser one is shown, and it is asked for once', async () => {
  answer = (k) => (+k.split('/')[0] > 10 ? 404 : 200); const { t, stay, inside } = world(); await stay(200); assert.equal(inside.images.get(tile(13))?.state, 'missing'); assert.equal(inside.images.get(tile(10))?.state, 'ready'); assert.ok(t.drawnZoom(LAT, LON) >= 13); assert.equal(asked.filter((k) => k === tile(13)).length, 1);
});
for (const [what, code] of [['a broken server', 503], ['no connection', 0]] as const) test(`after ${what} the coarser picture stands in at once, and the sharp one comes back later`, async () => {
  answer = (k) => (+k.split('/')[0] > 10 ? code : 200); const { t, stay, inside } = world(); await stay(120); assert.equal(inside.images.get(tile(13))?.state, 'failed'); assert.ok(clock < 4000); assert.ok(t.drawnZoom(LAT, LON) >= 13, `drawn at ${t.drawnZoom(LAT, LON)}`);
  await stay(600, LAT, LON, 50); const tries = asked.filter((k) => k === tile(13)).length; assert.ok(tries >= 3 && tries <= 6, `asked ${tries} times in half a minute`); assert.ok(t.drawnZoom(LAT, LON) >= 13, 'the ground went away while it tried again');
  answer = () => 200; await stay(700, LAT, LON, 100); assert.equal(inside.images.get(tile(13))?.state, 'ready');
});
