import test from 'node:test';
import assert from 'node:assert/strict';
import { Birds, KINDS, SPECIES, activity, dodgeText, habitat, strikeText, type Flyer, type Hit, type Land } from '../src/game/birds.ts';
import { DEG, add, attitude, dot, ecefToLla, len, llaToEcef, nedBasis, scale, sub, type V3 } from '../src/sim/geo.ts';
import { TYPES } from '../src/sim/types.ts';

/** The same row of numbers every time. */
const dice = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const by = (id: string) => TYPES.find((T) => T.id === id)!, LAT = 0.6, LON = 0.3, B = nedBasis(LAT, LON), up = scale(B.d, -1), coast: Land = { ground: () => 0, place: () => ({ water: true, field: 3 }) };
const flyer = (id: string, h: number, v: number): Flyer => { const pos = llaToEcef(LAT, LON, h); return { T: by(id), pos, was: pos, q: attitude(LAT, LON, 0, 0, 0), vel: scale(B.n, v), agl: h }; };
/** Flies straight on for so many seconds, at 30 looks a second unless told otherwise. */
function run(b: Birds, me: Flyer, secs: number, land = coast, busy = 1, dt = 1 / 30, steer?: (me: Flyer, t: number) => void): Hit[] { const all: Hit[] = []; for (let t = 0; t < secs; t += dt) { me.was = me.pos; steer?.(me, t); me.pos = add(me.pos, me.vel, dt); all.push(...b.update(dt, me, land, busy, 0)); } return all; }

test('most birds are up around dawn and dusk, few at night and in bad weather', () => {
  const at = (h: number, rain = 0, storm = 0, fog = 0) => activity(h, 6, 19, rain, storm, fog); assert.ok(at(6) > 1.4 && at(19) > 1.4); assert.ok(at(12.5) > 0.6 && at(12.5) < 1); assert.ok(at(0.5) < 0.12 && at(23) < 0.12); assert.ok(at(12, 1) < 0.4 * at(12)); assert.ok(at(12, 0, 1) < 0.3 * at(12)); assert.ok(at(12, 0, 0, 1) < 0.6 * at(12));
});
test('gulls keep to water, crows to the land, and airfields draw more birds than open country', () => {
  const sum = (w: Record<string, number>) => KINDS.reduce((s, k) => s + w[k], 0), sea = habitat({ water: true, field: 50 }, 0), field = habitat({ water: false, field: 0.5 }, 0), far = habitat({ water: false, field: 50 }, 0); assert.ok(sea.gull > 0.9 && sea.crow === 0); assert.ok(field.crow > field.goose); assert.ok(sum(field) > 2 * sum(far)); assert.ok(sum(sea) > 2 * sum(far)); assert.ok(habitat({ water: false, field: 1 }, 1).starling > 4 * field.starling);
});
test('flocks appear around you at a distance, low, and go away again', () => {
  const b = new Birds(dice(7)), me = flyer('tourer', 200, 50); b.amount = 1; let first = 0; const seen = new Set<number>(); for (let i = 0; i < 300; i++) { run(b, me, 0.1); for (const f of b.flocks) if (!seen.has(f.id)) { seen.add(f.id); const d = len(sub(f.at, me.pos)); assert.ok(d > 600 && d < 2700, `new flock at ${d.toFixed(0)} m`); first ||= i; } }
  assert.ok(seen.size >= 4, `${seen.size} flocks`); assert.ok(b.flocks.length <= 8); for (const f of b.flocks) for (const q of f.birds) { const h = ecefToLla(q.pos).h; assert.ok(h > 1.5 && h < 420, `${f.kind} at ${h.toFixed(0)} m`); }
  me.pos = add(me.pos, B.n, 9000); me.agl = 5000; run(b, me, 1); assert.equal(b.flocks.length, 0);
});
test('the number of birds follows the setting, and none means none', () => {
  const count = (amount: number) => { const b = new Birds(dice(11)), me = flyer('tourer', 150, 0); b.amount = amount; run(b, me, 40); return b.flocks.length; }; assert.equal(count(0), 0); assert.ok(count(1) > count(0.3)); const b = new Birds(dice(3)), me = flyer('tourer', 150, 0); b.amount = 1; run(b, me, 30); assert.ok(b.flocks.length); b.amount = 0; run(b, me, 0.2); assert.equal(b.flocks.length, 0);
  const high = new Birds(dice(5)); high.amount = 1; run(high, flyer('airliner', 3000, 0), 30); assert.equal(high.flocks.length, 0, 'nobody up here');
});
test('in low flying birds hit you now and then, not all the time, and you are warned first', () => {
  const quarter = (amount: number, seed: number) => { const b = new Birds(dice(seed)), me = flyer('airliner', 120, 72); b.amount = amount; let warned = 0, struck = 0, cold = 0, t = -99; const known = new Set<number>(); for (let s = 0; s < 900; s += 0.05) { me.was = me.pos; const l = ecefToLla(me.pos), n = nedBasis(l.lat, l.lon); me.vel = add(scale(n.n, 72), n.d, (l.h - 120) * 0.1); me.q = attitude(l.lat, l.lon, 0, 0, 0); me.pos = add(me.pos, me.vel, 0.05); const w = b.watch(me, 11); if (w && !known.has(w.flock.id)) { known.add(w.flock.id); warned++; } const h = b.update(0.05, me, coast, 0.8, 0); if (h.length) { if (s - t > 5) { struck++; if (!known.size) cold++; } t = s; } } return { warned, struck, cold }; };
  const some = [quarter(0.4, 5), quarter(0.4, 77)], many = [quarter(1, 5), quarter(1, 77)], sum = (l: { struck: number }[]) => l.reduce((s, x) => s + x.struck, 0); console.log('birds in 15 minutes of low flying, some:', JSON.stringify(some), 'many:', JSON.stringify(many)); assert.ok(sum(some) <= 6); assert.ok(sum(many) >= 1 && sum(many) <= 16); for (const x of [...some, ...many]) { assert.ok(x.warned >= x.struck); assert.equal(x.cold, 0); }
});
test('a slow aircraft gives birds the time to get away, a fast one does not', () => {
  const hits = (id: string, v: number) => { let n = 0; for (let s = 1; s <= 24; s++) { const b = new Birds(dice(s * 97)), me = flyer(id, 120, v); b.amount = 1; const f = b.ahead(me, coast, 5); f.bold = false; n += run(b, me, 7, coast, 0).length; } return n / 24; };
  const slow = hits('tourer', 45), quick = hits('jet', 220), big = hits('airliner', 75); assert.ok(slow < 0.7, `slow ${slow.toFixed(2)} a flock`); assert.ok(quick > slow, `fast ${quick.toFixed(2)}`); assert.ok(big > slow, `big ${big.toFixed(2)}`);
});
test('a practice flock is really in the way, and climbing or turning in time saves you', () => {
  let hit = 0, dodged = 0; for (let s = 1; s <= 20; s++) { for (const turn of [false, true]) { const b = new Birds(dice(s * 131)), me = flyer('tourer', 150, 55), n = (b.ahead(me, coast), run(b, me, 10, coast, 0, 1 / 30, (m, t) => { if (turn && t > 1.5) m.vel = add(scale(B.n, 53), up, Math.min(8, (t - 1.5) * 5)); }).length); if (turn) dodged += n ? 0 : 1; else hit += n ? 1 : 0; assert.ok(!b.flocks.length || b.flocks[0].past); } }
  assert.ok(hit >= 15, `hit in ${hit} of 20`); assert.ok(dodged >= 17, `dodged ${dodged} of 20`);
});
test('no bird slips through at speed or at a low picture rate', () => {
  for (const dt of [1 / 60, 1 / 10]) { let n = 0; for (let s = 1; s <= 12; s++) { const b = new Birds(dice(s * 53)), me = flyer('airliner', 150, 130); const f = b.ahead(me, coast, 3); f.birds.forEach((q) => { q.off = [0, 0, 0]; }); n += run(b, me, 5, coast, 0, dt).length > 0 ? 1 : 0; } assert.ok(n >= 11, `${n} of 12 at ${(1 / dt).toFixed(0)} a second`); }
});
test('the warning names what is ahead and stays quiet about what is not', () => {
  const b = new Birds(dice(9)), me = flyer('tourer', 150, 55); b.ahead(me, coast, 8); const w = b.watch(me, 12)!; assert.ok(w && w.in > 6 && w.in < 10 && Math.abs(w.bearing) < 20 * DEG && Math.abs(w.over) < 20); assert.equal(b.watch(me, 4), null); assert.equal(b.watch({ ...me, vel: scale(B.n, -55) }, 12), null); assert.equal(b.watch({ ...me, pos: add(me.pos, up, 300) }, 12), null);
  assert.match(dodgeText('gull', 0), /gulls, at your height/); assert.match(dodgeText('goose', -60), /below you/); const h: Hit = { kind: 'crow', spot: 'engine', side: 1, body: [0, 0, 0], at: [0, 0, 0], force: 1 }; assert.equal(strikeText(h, true, true), 'Crows hit the right engine. It has lost power, so turn back and land.'); assert.equal(strikeText({ ...h, spot: 'glass' }, false, false), 'Crows hit the windscreen. No damage.');
});
test('heavier birds at higher speed hit harder', () => { for (const k of KINDS) assert.ok(SPECIES[k].mass > 0 && SPECIES[k].span > 0.2); const force = (id: string, v: number) => { for (let s = 1; s < 60; s++) { const b = new Birds(dice(s * 7)), me = flyer(id, 150, v); b.ahead(me, coast, 4).birds.forEach((q: { off: V3 }) => { q.off = [0, 0, 0]; }); const h = run(b, me, 6, coast, 0); if (h.length && h[0].kind === 'gull') return h[0].force; } return NaN; }; const a = force('tourer', 45), b = force('jet', 200); assert.ok(b > 8 * a, `${a.toFixed(2)} and ${b.toFixed(2)}`); assert.ok(dot(up, up) > 0.99); });
