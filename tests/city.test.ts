import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEG, llaToEcef, type V3 } from '../src/sim/geo.ts';
import { AIRPORTS, FIELDS, runwayAt } from '../src/world/airports.ts';
import { footing, homeOf, specOf } from '../src/world/airfield.ts';
import { City } from '../src/world/city.ts';
import { CITIES, CITY_Z, MADE, TALL, UNITS, blocksOf, cityAt, clip, inTheWay, paint, piecesNear, raise, simple, type CityAsk, type CityReply, type Outline } from '../src/world/cityData.ts';
import { EARTH_AROUND, latOf, lonOf, mercX, mercY } from '../src/world/tiles.ts';

const N = 2 ** CITY_Z, tileOf = (lat: number, lon: number) => ({ x: Math.floor(mercX(lon) * N), y: Math.floor(mercY(lat) * N) });
const T = tileOf(-33.922 * DEG, 18.423 * DEG), UNIT = (EARTH_AROUND * Math.cos(latOf((T.y + 0.5) / N))) / N / UNITS;
/** A box in units of the piece, drawn the way round the map data has it. */
const box = (x: number, y: number, w: number, h: number, hole = false) => { const r = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y }]; return hole ? r.reverse() : r; };
const m = (metres: number) => Math.round(metres / UNIT);
const one = (rings: Outline['rings'], props: Record<string, unknown> = {}): Outline => ({ rings, props });
const flat = () => 10, none = () => null, W = CITIES[0].walls;
const build = (list: Outline[], ground: (lat: number, lon: number) => number = flat, tall = false) => raise(blocksOf(list, T.x, T.y, tall ? TALL : 0), T.x, T.y, ground, none, W);

/** Area of everything that faces up, and of everything that stands upright, plus the volume inside. */
function measure(M: NonNullable<ReturnType<typeof build>>) {
  const up = M.center.map((c) => c / Math.hypot(...M.center)), p = (i: number) => [0, 1, 2].map((k) => M.pos[i * 3 + k]); let roof = 0, wall = 0, volume = 0, wrong = 0;
  for (let i = 0; i < M.index.length; i += 3) {
    const [a, b, c] = [p(M.index[i]), p(M.index[i + 1]), p(M.index[i + 2])], u = b.map((v, k) => v - a[k]), v = c.map((q, k) => q - a[k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], area = Math.hypot(...n) / 2, k = M.index[i] * 4;
    if (M.face[k + 3] === MADE.roof) roof += area; else wall += area; volume += (a[0] * n[0] + a[1] * n[1] + a[2] * n[2]) / 6;
    if (n[0] * M.face[k] + n[1] * M.face[k + 1] + n[2] * M.face[k + 2] <= 0) wrong++;
  }
  return { roof, wall, volume, wrong, up };
}

test('a plain block gets four walls and a roof of the right size, all facing outwards', () => {
  const M = build([one([box(1000, 1000, m(40), m(30))], { render_height: 20 })])!; assert.equal(M.count, 1); assert.equal(M.index.length / 3, 4 * 2 + 2);
  const q = measure(M), w = m(40) * UNIT, d = m(30) * UNIT; assert.ok(Math.abs(q.roof - w * d) < w * d * 0.01, `${q.roof}`); assert.ok(Math.abs(q.wall - 2 * (w + d) * 24) < 40, `${q.wall}`); assert.equal(q.wrong, 0);
});
test('a courtyard stays open, and its walls face into it', () => {
  const M = build([one([box(1000, 1000, m(60), m(60)), box(1000 + m(20), 1000 + m(20), m(20), m(20), true)], { render_height: 18 })])!, q = measure(M), a = (m(60) * UNIT) ** 2 - (m(20) * UNIT) ** 2; assert.equal(M.count, 1); assert.ok(Math.abs(q.roof - a) < a * 0.01, `${q.roof} ${a}`); assert.equal(q.wrong, 0);
});
test('sheds and small houses are skipped, and so is what the map says to hide', () => {
  const small = box(500, 500, m(15), m(12)), large = box(1500, 500, m(25), m(20));
  assert.equal(blocksOf([one([small], { render_height: 5 })], T.x, T.y).length, 0); assert.equal(blocksOf([one([small], { render_height: 13 })], T.x, T.y).length, 1, 'small but tall'); assert.equal(blocksOf([one([large], { render_height: 5 })], T.x, T.y).length, 1, 'low but large');
  assert.equal(blocksOf([one([large])], T.x, T.y)[0].h, 5, 'no height given'); assert.equal(blocksOf([one([large], { render_height: 30, hide_3d: true })], T.x, T.y).length, 0); assert.equal(build([one([small])]), null);
});
test('from far away only the skyline is made, and the tallest always come first', () => {
  const list = [12, 80, 18, 40, 24].map((h, i) => one([box(300 + i * 500, 700, m(30), m(30))], { render_height: h })); assert.equal(build(list, flat, true)!.count, 2); const M = build(list)!; assert.equal(M.count, 5);
  const tall = M.upTo[TALL], all = M.upTo[0]; for (let h = 1; h <= TALL; h++) assert.ok(M.upTo[h] <= M.upTo[h - 1]); assert.equal(M.upTo[13], M.upTo[18]); assert.ok(tall > 0 && tall < all && all === M.index.length); for (let i = 0; i < all; i++) { const h = M.tint[M.index[i] * 4 + 3] * 2; if (i < tall) assert.ok(h >= TALL); else assert.ok(h < TALL + 1); }
});
test('walls reach below the ground on a slope, and the roof is level', () => {
  const slope = (lat: number) => 100 + (lat - latOf((T.y + 0.5) / N)) * 6.37e6 * 0.3, M = build([one([box(2000, 2000, m(50), m(50))], { render_height: 15 })], slope)!; const heights: number[][] = [[], []];
  for (let i = 0; i < M.pos.length / 3; i++) { const p = [0, 1, 2].map((k) => M.pos[i * 3 + k] + M.center[k]), lat = Math.atan2(p[2], Math.hypot(p[0], p[1]) * (1 - 0.00669438)), lon = Math.atan2(p[1], p[0]), g = llaToEcef(lat, lon, 0), h = Math.hypot(...p) - Math.hypot(...g); heights[M.face[i * 4 + 3] === MADE.roof ? 0 : 1].push(h - slope(lat)); if (M.face[i * 4 + 3] === MADE.roof) heights[0][heights[0].length - 1] = h; }
  assert.ok(Math.max(...heights[0]) - Math.min(...heights[0]) < 0.2, 'level roof'); assert.ok(Math.min(...heights[1]) < -3.5); let floating = 0; for (let i = 0; i < heights[1].length; i += 4) if (heights[1][i] > 0) floating++; assert.equal(floating, 0);
});
test('a building that already shows up in the height data as a lump does not get taller, and no roof is ever buried', () => {
  const la = latOf((T.y + 0.5) / N), lo = lonOf((T.x + 0.5) / N), lump = (lat: number, lon: number) => 10 + 25 * Math.exp(-(((lat - la) * 6.37e6) ** 2 + ((lon - lo) * 6.37e6 * Math.cos(la)) ** 2) / 900), s = m(70), here = box(UNITS / 2 - s / 2, UNITS / 2 - s / 2, s, s), top = (h: number) => { const M = build([one([here], { render_height: h })], lump)!; let up = -Infinity; for (let i = 0; i < M.pos.length / 3; i++) { const p = [0, 1, 2].map((k) => M.pos[i * 3 + k] + M.center[k]); up = Math.max(up, (p[0] * M.center[0] + p[1] * M.center[1] + p[2] * M.center[2]) / Math.hypot(...M.center) - Math.hypot(...M.center)); } return up; };
  assert.ok(Math.abs(top(60) - 72) < 3, `${top(60)}`); assert.ok(top(6) > 35, `${top(6)}`);
  assert.equal(build([one([here], { render_height: 160 })], () => 0), null, 'a bridge tower in the sea'); assert.equal(build([one([here], { render_height: 9 })], () => 0)!.count, 1, 'a shed on a pier');
});
test('a tower on a base starts where the map says, and is closed below', () => {
  const M = build([one([box(1000, 1000, m(40), m(40))], { render_height: 60, render_min_height: 20 })])!, q = measure(M), a = (m(40) * UNIT) ** 2; assert.equal(M.index.length / 3, 4 * 2 + 4); assert.ok(Math.abs(q.volume - a * 40) < a * 0.5, `${q.volume} ${a * 40}`); assert.equal(q.wrong, 0);
});
test('a building on the edge of two pieces is cut without a wall there, and both halves look the same', () => {
  const shape = (dx: number) => one([box(UNITS - m(20) - dx, 800, m(40), m(25))], { render_height: 30 }), a = blocksOf([shape(0)], T.x, T.y), b = blocksOf([shape(UNITS)], T.x + 1, T.y); assert.equal(a.length, 1); assert.equal(b.length, 1); assert.equal(a[0].seed, b[0].seed);
  const A = raise(a, T.x, T.y, flat, none, W)!, B = raise(b, T.x + 1, T.y, flat, none, W)!; for (const M of [A, B]) assert.equal(M.index.length / 3, 3 * 2 + 2, 'three walls'); assert.deepEqual([...A.tint.slice(0, 4)], [...B.tint.slice(0, 4)]); const area = m(40) * UNIT * m(25) * UNIT; assert.ok(Math.abs(measure(A).roof + measure(B).roof - area) < area * 0.02);
});
test('odd shapes from the map do no harm', () => {
  assert.equal(blocksOf([one([[]]), one([[{ x: 1, y: 1 }, { x: 1, y: 1 }]]), one([[{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 900, y: 0 }, { x: 0, y: 0 }]], { render_height: 50 })], T.x, T.y).length, 0); assert.equal(clip([[-50, 10], [-10, 10], [-10, 60]]).length, 0);
  assert.deepEqual(simple([[0, 0], [50, 0.2], [100, 0], [100, 100], [0, 100]], 1), [[0, 0], [100, 0], [100, 100], [0, 100]]); assert.equal(blocksOf([one([box(100, 100, 300, 300)], { render_height: 'x', render_min_height: 90 })], T.x, T.y)[0].low, 4);
  assert.equal(paint('red'), null); assert.equal(paint(undefined), null); for (const c of ['#ff0000', '#ffffff', '#000000']) for (const v of paint(c)!) assert.ok(v >= 0.03 && v <= 0.75);
});

const near = ['FACT', 'KSFO', 'SBRJ', 'SBGL', 'EGLL', 'EGLC'].map((id) => FIELDS.find((f) => f.id === id)!);
test('nothing stands on a runway, taxiway or apron near the three cities', () => {
  for (const f of near) for (const r of f.runways) {
    const x = specOf(r), side = x.taxi?.side ?? 1, spots: [number, number][] = [[0, 0], [r.length / 2, 0], [r.length, 0], [r.length / 2, side * (x.taxi?.at ?? 0)]]; if (x.taxi?.apron) spots.push([x.taxi.apron.s, side * (x.taxi.apron.y + x.taxi.apron.depth / 2)], [x.taxi.apron.s, side * (x.taxi.apron.y + x.taxi.apron.depth + 60)]);
    for (const [s, y] of spots) {
      const p = runwayAt(r, s, y); if (y && !footing(p.lat, p.lon) && Math.abs(y) <= (x.taxi?.at ?? 0)) continue; assert.ok(inTheWay(p.lat, p.lon, 0), `${f.id} ${r.a.ident} ${s} ${y}`); const t = tileOf(p.lat, p.lon), u = (mercX(p.lon) * N - t.x) * UNITS, v = (mercY(p.lat) * N - t.y) * UNITS; if (u < 60 || v < 60 || u > UNITS - 160 || v > UNITS - 160) continue;
      assert.equal(raise(blocksOf([one([box(Math.round(u) - 50, Math.round(v) - 50, 100, 100)], { render_height: 40 })], t.x, t.y), t.x, t.y, () => r.a.elev, none, W), null, `${f.id} ${r.a.ident} ${s} ${y}`);
    }
  }
});
test('the way down to every runway near a city is clear, without emptying the city', () => {
  for (const f of near) for (const r of f.runways) for (const back of [false, true]) for (const d of [200, 600, 1200, 2500]) { const p = runwayAt(r, back ? r.length + d : -d, 0), elev = back ? r.b.elev : r.a.elev; assert.ok(inTheWay(p.lat, p.lon, elev + d * 0.0524), `${f.id} ${d}`); }
  for (const c of CITIES) for (const [lat, lon] of c.cores.slice(0, 1)) assert.ok(!inTheWay(lat, lon, 60), c.name); assert.ok(homeOf(near[0]).taxi?.apron);
});

test('buildings are only looked for near the three cities', () => {
  for (const c of CITIES) { assert.equal(cityAt(c.lat, c.lon), c); const p = piecesNear(c.cores[0][0], c.cores[0][1], 5000, 16000); assert.ok(p.length > 15 && p.length < 60, `${c.name} ${p.length}`); assert.equal(p[0].d, 0); for (let i = 1; i < p.length; i++) assert.ok(p[i].d >= p[i - 1].d); assert.ok(p.every((q) => q.tall === q.d > 5000)); }
  for (const a of AIRPORTS.filter((x) => !['FACT', 'KSFO', 'SBRJ', 'EGLL'].includes(x.id))) assert.equal(piecesNear(a.runways[0].a.lat, a.runways[0].a.lon, 5000, 16000).length, 0, a.id);
  const c = CITIES[0]; assert.equal(piecesNear(c.lat - 0.02, c.lon, 5000, 16000).every((p) => { const la = latOf((p.y + 0.5) / N), lo = lonOf((p.x + 0.5) / N); return Math.hypot(la - c.lat, (lo - c.lon) * Math.cos(c.lat)) * 6378 < c.reach + 1; }), true);
});

/** A helper that answers when told to, and a clock that is moved by hand. */
function rig(answer: (a: CityAsk) => CityReply) {
  const asked: CityAsk[] = [], made: { ended: boolean; onmessage: ((e: MessageEvent<CityReply>) => void) | null; onerror: ((e: ErrorEvent) => void) | null }[] = []; let t = 1000; const queue: CityAsk[] = [];
  const city = new City(() => { const h = { ended: false, onmessage: null, onerror: null, postMessage: (a: CityAsk) => { asked.push(a); queue.push(a); }, terminate() { this.ended = true; } }; made.push(h); return h as never; }, () => t);
  const run = (lat: number, lon: number, h: number, seconds: number) => { for (let i = 0; i < seconds * 60; i++) { t += 1000 / 60; city.update(llaToEcef(lat, lon, h) as V3, { lat, lon, h }); for (const a of queue.splice(0)) made[made.length - 1].onmessage?.({ data: answer(a) } as MessageEvent<CityReply>); } }; return { city, asked, made, run, queue, drop: () => queue.splice(0) };
}
const solid = (a: CityAsk): CityReply => ({ key: a.key, tall: a.tall, ok: true, mesh: raise(blocksOf([one([box(1000, 1000, 200, 200)], { render_height: 40 }), one([box(2000, 1000, 200, 200)], { render_height: 9 })], a.x, a.y, a.tall ? TALL : a.low), a.x, a.y, flat, none, W) });
const [LA, LO] = CITIES[0].cores[0];

test('the city comes in piece by piece, and everything is freed once it is left behind', () => {
  const r = rig(solid); r.run(LA, LO, 300, 20); assert.ok(r.city.stats.pieces > 15); assert.ok(r.city.group.visible && r.city.stats.triangles > 0); assert.equal(new Set(r.asked.map((a) => a.key)).size, r.asked.length, 'nothing is asked for twice'); let freed = 0; const all = r.city.group.children.length; for (const m of r.city.group.children) (m as unknown as { geometry: { addEventListener: (n: string, f: () => void) => void } }).geometry.addEventListener('dispose', () => { freed++; });
  r.run(LA + 1, LO, 300, 25); assert.equal(r.city.group.children.length, 0); assert.equal(freed, all); assert.equal(r.city.stats.pieces, 0); assert.ok(r.made[0].ended, 'the helper is stopped as well');
});
test('a city that is suddenly far away takes its shadows with it', () => {
  const r = rig(solid); r.run(LA, LO, 300, 20); const shown = () => r.city.group.children.filter((m) => m.visible).length; assert.ok(shown() > 0); r.run(LA + 1, LO, 300, 0.5); assert.ok(r.city.group.children.length > 0, 'still kept for a while'); assert.equal(shown(), 0);
});
test('nothing is fetched far from a city, high above it, or with the buildings switched off', () => {
  const r = rig(solid); r.run(-34.6 * DEG, 20 * DEG, 500, 2); r.run(LA, LO, 11000, 2); r.city.on = false; r.run(LA, LO, 300, 2); assert.equal(r.asked.length, 0); assert.equal(r.made.length, 0);
  r.city.on = true; r.run(LA, LO, 300, 5); assert.ok(r.city.group.children.length > 0); r.city.on = false; r.run(LA, LO, 300, 1); assert.equal(r.city.group.children.length, 0); assert.ok(!r.city.group.visible);
});
test('a failed download leaves the ground flat, waits, and tries again', () => {
  let bad = true; const r = rig((a) => (bad ? { key: a.key, tall: a.tall, ok: false } : solid(a))); r.run(LA, LO, 300, 10); const first = r.asked.length; assert.equal(r.city.group.children.length, 0); assert.ok(first < 80, `${first}`); bad = false; r.run(LA, LO, 300, 120); assert.ok(r.city.group.children.length > 15);
});
test('a helper that crashes is replaced later, not at once', () => {
  const r = rig(solid); r.run(LA, LO, 300, 0.02); r.drop(); r.made[0].onerror!({} as ErrorEvent); assert.ok(r.made[0].ended); r.run(LA, LO, 300, 20); assert.ok(r.city.group.children.length > 10);
});
test('less of the city is drawn when pictures take too long, and more again afterwards', () => {
  const r = rig(solid); r.city.ease(40); assert.equal(r.city.share, 1, 'not while there is no city'); r.run(LA, LO, 300, 20); const full = r.city.stats.triangles; for (let i = 0; i < 12; i++) r.city.ease(30); assert.ok(r.city.share < 0.5 && r.city.share >= 0.45); r.run(LA, LO, 300, 1); assert.ok(r.city.stats.triangles < full); for (let i = 0; i < 200; i++) r.city.ease(16.7); assert.equal(r.city.share, 1);
  for (let i = 0; i < 9; i++) r.city.ease(33.3, 5); assert.equal(r.city.share, 1, 'a phone that saves its battery'); r.city.ease(33.3, 24); assert.ok(r.city.share < 1, 'a graphics chip that cannot keep up');
});
