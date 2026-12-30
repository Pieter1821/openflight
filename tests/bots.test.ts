import test from 'node:test';
import assert from 'node:assert/strict';
import { DEG, EARTH_A, eulerFrom, len, llaToEcef, nedBasis, sub } from '../src/sim/geo.ts';
import { TYPES, typeAt } from '../src/sim/types.ts';
import { FIELDS, type Airport } from '../src/world/airports.ts';
import { flatten } from '../src/world/airfield.ts';
import { approachTo, before } from '../src/game/landing.ts';
import { Bots, type Me } from '../src/game/bots.ts';
import { along, busyness, layout, noseOf, padsOf, spotAt, tied } from '../src/game/apron.ts';
import { Lookout, clash, type Solid } from '../src/game/clash.ts';
import type { Other } from '../src/net/client.ts';

const dice = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647, field = (id: string): Airport => FIELDS.find((f) => f.id === id)!, DT = 0.1;
const land = (a: Airport) => (la: number, lo: number) => flatten(la, lo, a.runways[0].a.elev);
const solid = (o: Other): Solid => ({ T: typeAt(o.kind), pos: o.pos, q: o.q, vel: o.s!.vel, ground: o.s!.ground });
/** Watches an airfield for some minutes and checks the rules every step. */
function watch(a: Airport, mins: number, me: (t: number) => Me, seed: number): { seen: Set<string>; calls: string[]; most: number } {
  let most = 0;
  const b = new Bots(dice(seed)), seen = new Set<string>(), calls: string[] = [], g = land(a), last = new Map<number, [number, number, number]>(); b.onCall = (_, x) => calls.push(x);
  for (let t = 0; t < mins * 60; t += DT) {
    b.update(DT, a, 158 * DEG, me(t), g); for (const x of b.state) seen.add(x.phase); const on = b.state.filter((x) => ['landed', 'line', 'run'].includes(x.phase)); on.forEach((x, i) => on.slice(i + 1).forEach((y) => assert.ok(!tied(x.runway, y.runway), `two on runway ${x.runway.a.ident} at ${a.id}`))); assert.ok(b.moving <= busyness(a)); most = Math.max(most, b.moving);
    if (Math.round(t / DT) % 10 === 0) { const all = [...b.others.values()].map(solid); all.forEach((x, i) => all.slice(i + 1).forEach((y) => assert.ok(!clash(x, y, 0.02), `two aircraft touch at ${a.id} after ${t.toFixed(0)} s`))); }
    for (const o of b.others.values()) { const s = o.s!; assert.ok([s.lat, s.lon, s.h, ...o.pos, ...o.q].every(Number.isFinite)); assert.ok(s.h > g(s.lat, s.lon) - 0.5, 'never under the ground'); const p = last.get(o.id); if (p) { const d = Math.hypot(p[0] - o.pos[0], p[1] - o.pos[1], p[2] - o.pos[2]); assert.ok(d < 16, `${a.id}: jumped ${d.toFixed(0)} m`); } last.set(o.id, o.pos); assert.ok(Math.abs(eulerFrom(o.q, nedBasis(s.lat, s.lon)).pitch) < 16 * DEG); }
    for (const id of last.keys()) if (!b.others.has(id)) last.delete(id);
  }
  return { seen, calls, most };
}
const away = (a: Airport): Me => { const p = before(approachTo(a, 158 * DEG), -16000); return { lat: p.lat, lon: p.lon, h: 2500, ground: false, claim: false }; };
for (const id of ['FACT', 'KSFO', 'EGLL', 'LOWI', 'NZWF', 'VNLK', 'NZQN']) test(`traffic at ${id} lands, clears the runway and leaves, and never touches`, () => { const a = field(id), { seen, calls, most } = watch(a, 40, () => away(a), 11); assert.ok(most >= { KSFO: 7, EGLL: 7, FACT: 5 }[id as 'FACT']! || (!['KSFO', 'EGLL', 'FACT'].includes(id) && most >= Math.min(3, busyness(a))), `only ${most} at once`); console.log(`${id}: ${[...seen].join(' ')}; ${calls.length} calls`); assert.ok(seen.has('final') && seen.has('landed')); if (id === 'FACT' || id === 'KSFO') for (const s of ['taxi', 'hold', 'line', 'run', 'climb']) assert.ok(seen.has(s), `never saw ${s}`); });

test('while the player is on the runway nobody lands on it or takes off', () => {
  const a = field('FACT'), p = approachTo(a, 158 * DEG), at = before(p, -300), me: Me = { lat: at.lat, lon: at.lon, h: p.elev, ground: true, claim: true }, { seen } = watch(a, 40, () => me, 5); assert.ok(!seen.has('landed') && !seen.has('run') && !seen.has('line'), [...seen].join(' '));
});
test('switched off, there is nobody', () => { const a = field('FACT'), b = new Bots(dice(3)); b.on = false; for (let i = 0; i < 6000; i++) b.update(0.1, a, 0, away(a), land(a)); assert.equal(b.others.size, 0); });
test('nobody else is cleared for the runway while the player has it', () => {
  // The player flies a landing every six minutes: on final for two, rolling out for one, then away.
  const a = field('FACT'), p = approachTo(a, 158 * DEG), far = away(a); let mine = false, mineOut = 0, told = 0, waited = 0;
  for (const seed of [2, 9, 21]) {
    const b = new Bots(dice(seed)); b.onCall = (_, x) => { if (/cleared/.test(x)) { told++; /* Someone well ahead of the player on final may land first. */ const first = mineOut > 0 && b.state.some((s) => s.phase === 'final' && s.out < mineOut - 200); assert.ok(!mine || (first && /land/.test(x)), `"${x}" while the player has the runway`); } if (/number two/.test(x)) waited++; };
    for (let t = 0; t < 40 * 60; t += DT) { const s = t % 360, out = s < 120 ? 8000 - s * 68 : -900, at = before(p, out); mine = s < 180; mineOut = out; b.update(DT, a, 158 * DEG, mine ? { lat: at.lat, lon: at.lon, h: p.elev + Math.max(0, out * 0.052), ground: s >= 120, claim: true } : far, land(a)); }
  }
  console.log(`${told} clearances, ${waited} told to wait`); assert.ok(told > 15 && waited > 0);
});

test('small fields are quiet and large ones are full', () => {
  for (const [id, n] of [['VNLK', 2], ['TFFJ', 2], ['NZQN', 5], ['FACT', 6], ['KSFO', 8], ['EDDM', 8], ['EGLL', 8]] as const) assert.equal(busyness(field(id)), n, id);
  for (const id of ['KSFO', 'EDDM', 'EGLL']) { const a = field(id), l = layout(a, approachTo(a, 158 * DEG).runway); assert.equal(l.arrive.length, 2, `both runways at ${id}`); assert.ok(!tied(l.arrive[0].runway, l.arrive[1].runway)); }
  const a = field('FACT'), b = new Bots(dice(4)); b.crowd = 'quiet'; for (let t = 0; t < 1200; t += DT) { b.update(DT, a, 158 * DEG, away(a), land(a)); assert.ok(b.moving <= 3); }
});
test('aircraft stand at the gates, with room between them and for the player', () => {
  for (const a of FIELDS) for (const p of padsOf(a)) for (const g of p.gates) { assert.ok(p.gates.every((o) => o === g || Math.abs(o.s - g.s) > p.wide * 2 + 4), `gates of ${a.id}`); assert.ok(p.fleet.every((T) => g.nose - noseOf(T) - 26 < g.nose), a.id); }
  const a = field('FACT'), b = new Bots(dice(8)); b.update(DT, a, 158 * DEG, away(a), land(a)); assert.ok(b.gates.length >= 4, `${b.gates.length} parked`); assert.ok([...b.others.values()].every((o) => o.parked && len(o.s!.vel) === 0));
});
/** Runs until one aircraft does what we are looking for. */
function until(b: Bots, a: Airport, me: Me, want: (s: Bots['state'][number]) => boolean): number { for (let t = 0; t < 3600; t += DT) { b.update(DT, a, 158 * DEG, me, land(a)); const x = b.state.find(want); if (x) return x.id; } throw new Error('never happened'); }
test('an aircraft that taxis stops for the player', () => {
  const a = field('FACT'), T = TYPES[0]; for (const seed of [3, 12, 31]) {
    const b = new Bots(dice(seed)), id = until(b, a, away(a), (s) => s.phase === 'taxi' && s.goal === 'hold' && s.v > 8), o = b.others.get(id)!, h = eulerFrom(o.q, nedBasis(o.s!.lat, o.s!.lon)).hdg, ahead = 130, lat = o.s!.lat + (Math.cos(h) * ahead) / EARTH_A, lon = o.s!.lon + (Math.sin(h) * ahead) / (EARTH_A * Math.cos(o.s!.lat));
    const me: Me = { lat, lon, h: a.runways[0].a.elev, ground: true, claim: false, hdg: h + Math.PI / 2, T }, at = llaToEcef(lat, lon, land(a)(lat, lon) + 1); for (let t = 0; t < 60; t += DT) b.update(DT, a, 158 * DEG, me, land(a));
    const gap = len(sub(o.pos, at)); assert.ok(len(o.s!.vel) < 0.3 && gap > noseOf(typeAt(o.kind)) + 5 && gap < 80, `stands ${gap.toFixed(0)} m away at ${len(o.s!.vel).toFixed(1)} m/s`);
    for (let t = 0; t < 40; t += DT) b.update(DT, a, 158 * DEG, away(a), land(a)); assert.ok(len(sub(o.pos, at)) > gap + 5 || b.state.find((s) => s.id === id)?.phase !== 'taxi', 'goes on once the way is clear');
  }
});
test('a landing aircraft goes around when the player drives onto the runway', () => {
  const a = field('FACT'), p = approachTo(a, 158 * DEG), at = before(p, -600); let around = 0; for (const seed of [2, 7, 19]) {
    const b = new Bots(dice(seed)), id = until(b, a, away(a), (s) => s.phase === 'final' && s.out < 1500); let low = 1e9; b.onCall = (_, x) => { if (/go around/.test(x)) around++; };
    for (let t = 0; t < 40; t += DT) { b.update(DT, a, 158 * DEG, { lat: at.lat, lon: at.lon, h: p.elev, ground: true, claim: true, runway: p.runway }, land(a)); const s = b.state.find((x) => x.id === id); if (s && s.out < 100) low = Math.min(low, s.up); } assert.ok(low > 25, `passed ${low.toFixed(0)} m above the runway`);
  }
  assert.equal(around, 3);
});
test('flying into somebody is noticed, and they come down', () => {
  const a = field('FACT'), b = new Bots(dice(6)), id = until(b, a, away(a), (s) => s.phase === 'final' && s.out < 3000), eye = new Lookout(), T = TYPES[0], fell: number[] = []; b.onFell = (o) => fell.push(o.id); let hit = false, warned = false;
  for (let t = 6; t > -0.5 && !hit; t -= DT) { b.update(DT, a, 158 * DEG, away(a), land(a)); const o = b.others.get(id)!, n = nedBasis(o.s!.lat, o.s!.lon), v = [0, 1, 2].map((i) => o.s!.vel[i] + n.e[i] * 40) as [number, number, number], me: Solid = { T, pos: [0, 1, 2].map((i) => o.pos[i] - n.e[i] * 40 * t) as [number, number, number], q: o.q, vel: v, ground: false }; for (const x of eye.look(me, [{ id, name: o.name, solid: solid(o), real: false }], DT, false).news) { if (x.hit) hit = true; else warned = true; } }
  assert.ok(hit && warned, 'warned first, then hit'); b.hit(id, true); for (let t = 0; t < 40; t += DT) b.update(DT, a, 158 * DEG, away(a), land(a)); assert.deepEqual(fell, [id]); assert.ok(!b.others.has(id));
});
test('after a slow knock it stands still for a while and then goes on', () => {
  const a = field('FACT'), b = new Bots(dice(5)), id = until(b, a, away(a), (s) => s.phase === 'taxi' && s.v > 6); b.hit(id, false); b.update(DT, a, 158 * DEG, away(a), land(a)); const now = () => b.state.find((s) => s.id === id); assert.equal(now()?.phase, 'stuck'); for (let t = 0; t < 40; t += DT) b.update(DT, a, 158 * DEG, away(a), land(a)); assert.notEqual(now()?.phase, 'stuck');
});
test('the lane, the gates and the runway belong together', () => { for (const a of FIELDS) for (const p of padsOf(a)) for (const g of p.gates) { const q = spotAt(p.x, g.s, g.nose); assert.ok(Number.isFinite(q.lat) && Number.isFinite(along(p.x, 1)) && g.nose > p.lane + p.wide, a.id); } });
