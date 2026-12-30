import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEG, EARTH_A } from '../src/sim/geo.ts';
import { TYPES } from '../src/sim/types.ts';
import { FIELDS, type Airport } from '../src/world/airports.ts';
import { flatten, homeOf, stand } from '../src/world/airfield.ts';
import { before, approachTo } from '../src/game/landing.ts';
import { Bots, type Me } from '../src/game/bots.ts';
import { BULK, GroundCrew, PEOPLE, type Item, type View } from '../src/game/ground.ts';
import { OWN } from '../src/render/lifeModels.ts';

const dice = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647, field = (id: string): Airport => FIELDS.find((f) => f.id === id)!, far = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat)) * EARTH_A;
/** Runs the traffic and the ground crew together. */
function day(a: Airport, mins: number, each: (items: Item[], b: Bots, t: number) => void, me?: View['me'], trouble: View['trouble'] = null): void {
  const b = new Bots(dice(12)), c = new GroundCrew(), out = before(approachTo(a, 0), -16000), s = stand(a, 6)!, view = me ?? { lat: s.lat, lon: s.lon, hdg: s.hdg, T: TYPES[0], ground: true, speed: 0 }, mine: Me = me ? { lat: me.lat, lon: me.lon, h: 0, ground: true, claim: false, hdg: me.hdg, T: me.T } : { lat: out.lat, lon: out.lon, h: 2500, ground: false, claim: false };
  for (let t = 0; t < mins * 60; t += 0.1) { b.update(0.1, a, 158 * DEG, mine, (la, lo) => flatten(la, lo, a.runways[0].a.elev)); each(c.update(0.1, { gates: b.gates, pushed: b.pushed, field: b.home, me: view, trouble }), b, t); }
}
test('every aircraft at a gate has people around it, and nobody stands in an aircraft', () => {
  for (const id of ['FACT', 'NZQN', 'VNLK', 'EGLL']) { let most = 0; day(field(id), 6, (items, b, t) => { most = Math.max(most, items.length); for (const i of items) assert.ok([i.lat, i.lon, i.hdg, i.up, i.walk].every(Number.isFinite), i.kind); if (t > 30 && Math.round(t * 10) % 50 === 0) for (const g of b.gates) if (g.since > 25) { const near = items.filter((i) => far(i, g) < g.T.wing.half + 24); assert.ok(near.length >= 2, `${id}: ${g.T.id} stands alone`); const c = Math.cos(g.hdg), s = Math.sin(g.hdg); for (const i of items) if (PEOPLE.includes(i.kind) && i.up < 0.1) { const n = (i.lat - g.lat) * EARTH_A, e = (i.lon - g.lon) * EARTH_A * Math.cos(g.lat), f = n * c + e * s, r = e * c - n * s; assert.ok(!(Math.abs(r) < 1 && f < g.T.body[0][0] && f > -8), `${i.kind} inside the ${g.T.id}`); } } }); assert.ok(most > (id === 'VNLK' ? 6 : 25), `${id}: ${most}`); }
});
test('people step aside for the player', () => {
  const a = field('FACT'), s = stand(a, 6)!, me = { lat: s.lat, lon: s.lon }; day(a, 0.5, (items) => { for (const i of items) if (PEOPLE.includes(i.kind) || i.kind === 'pilot') assert.ok(far(i, me) > 5, `${i.kind} at ${far(i, me).toFixed(1)} m`); });
});
test('an aircraft is pushed back by a tug that then gets out of the way', () => {
  const a = field('FACT'); let pushed = 0, close = 1e9; day(a, 12, (items, b) => { const tugs = items.filter((i) => i.kind === 'tug'); if (b.pushed.some((g) => g.T.wing.half > 7)) { pushed++; assert.ok(tugs.length > 0); } for (const o of b.others.values()) if (o.s && Math.hypot(...o.s.vel) > 3 && o.s.ground) for (const i of tugs) if (i.size > 0.5) close = Math.min(close, far(i, o.s)); }); assert.ok(pushed > 100); assert.ok(close > 9, `a taxiing aircraft came within ${close.toFixed(0)} m of a tug`);
});
test('the fire engine and the ambulance come to a crash and stop beside it', () => {
  const a = field('FACT'), at = before(approachTo(a, 0), -900), me = { lat: at.lat, lon: at.lon, hdg: 0, T: TYPES[4], ground: true, speed: 0 }; let last: Item[] = []; day(a, 3, (items) => { last = items; }, me, at); const cars = last.filter((i) => i.kind === 'tender' || i.kind === 'ambulance'); assert.equal(cars.length, 2);
  for (const c of cars) { assert.ok(c.flash); const d = far(c, at); assert.ok(d > 25 && d < 55, `${c.kind} stands ${d.toFixed(0)} m away`); }
});
test('the model file fits what the game draws', () => {
  const b = readFileSync('public/models/apron.bin'), n = b.readUInt32LE(0), list = JSON.parse(b.subarray(4, 4 + n).toString()) as { name: string; v: number; n: number; i: number; m: number }[], V = list.reduce((s, h) => s + h.n, 0), M = list.reduce((s, h) => s + h.m, 0); assert.equal(n % 4, 0); assert.equal(b.length, 4 + n + V * 12 + M * 2); assert.ok(b.length < 320_000);
  const names = new Set([...list.map((h) => h.name), ...Object.keys(OWN)]); for (const k of [...PEOPLE, 'pilot', 'steward', 'cone', ...Object.keys(BULK)]) assert.ok(names.has(k), k);
  for (const h of list) for (let i = 0; i < h.m; i++) assert.ok(b.readUInt16LE(4 + n + V * 6 + (h.i + i) * 2) < h.n); for (const [k, make] of Object.entries(OWN)) { const s = make(); assert.ok(s.p.every(Number.isFinite) && s.p.length === s.c.length && s.i.length < 9000, k); assert.ok(Math.min(...s.p.filter((_, i) => i % 3 === 2)) > -0.05, `${k} stands on the ground`); }
});
test('every field with an apron has room for the rescue vehicles', () => { for (const a of FIELDS) { if (!homeOf(a).taxi?.apron) continue; const c = new GroundCrew(), s = stand(a, 6)!, items = c.update(0.1, { gates: [], pushed: [], field: a, me: { lat: s.lat, lon: s.lon, hdg: 0, T: TYPES[0], ground: true, speed: 9 }, trouble: null }); for (const i of items) assert.ok(far(i, s) > 12, `${a.id}: ${i.kind} on the player's stand`); } });
