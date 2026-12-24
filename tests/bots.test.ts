import test from 'node:test';
import assert from 'node:assert/strict';
import { DEG, eulerFrom, nedBasis } from '../src/sim/geo.ts';
import { FIELDS, type Airport } from '../src/world/airports.ts';
import { flatten } from '../src/world/airfield.ts';
import { approachTo, before } from '../src/game/landing.ts';
import { Bots, type Me } from '../src/game/bots.ts';

const dice = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647, field = (id: string): Airport => FIELDS.find((f) => f.id === id)!, DT = 0.1;
const land = (a: Airport) => (la: number, lo: number) => flatten(la, lo, a.runways[0].a.elev);
/** Watches an airfield for some minutes and checks the rules every step. */
function watch(a: Airport, mins: number, me: (t: number) => Me, seed: number): { seen: Set<string>; calls: string[] } {
  const b = new Bots(dice(seed)), seen = new Set<string>(), calls: string[] = [], g = land(a), last = new Map<number, [number, number, number]>(); b.onCall = (_, x) => calls.push(x);
  for (let t = 0; t < mins * 60; t += DT) {
    b.update(DT, a, 158 * DEG, me(t), g); for (const x of b.state) seen.add(x.phase); const on = b.state.filter((x) => ['landed', 'line', 'run'].includes(x.phase)); assert.ok(on.length < 2, `two on the runway at ${a.id}: ${JSON.stringify(on)}`); assert.ok(b.state.length <= 3);
    for (const o of b.others.values()) { const s = o.s!; assert.ok([s.lat, s.lon, s.h, ...o.pos, ...o.q].every(Number.isFinite)); assert.ok(s.h > g(s.lat, s.lon) - 0.5, 'never under the ground'); const p = last.get(o.id); if (p) { const d = Math.hypot(p[0] - o.pos[0], p[1] - o.pos[1], p[2] - o.pos[2]); assert.ok(d < 16, `${a.id}: jumped ${d.toFixed(0)} m`); } last.set(o.id, o.pos); assert.ok(Math.abs(eulerFrom(o.q, nedBasis(s.lat, s.lon)).pitch) < 16 * DEG); }
    for (const id of last.keys()) if (!b.others.has(id)) last.delete(id);
  }
  return { seen, calls };
}
const away = (a: Airport): Me => { const p = before(approachTo(a, 158 * DEG), 14000); return { lat: p.lat, lon: p.lon, h: 2500, ground: false, claim: false }; };
for (const id of ['FACT', 'KSFO', 'LOWI', 'NZWF', 'VNLK', 'LPMA']) test(`traffic at ${id} lands, clears the runway and leaves`, () => { const a = field(id), { seen, calls } = watch(a, 40, () => away(a), 11); console.log(`${id}: ${[...seen].join(' ')}; ${calls.length} calls`); assert.ok(seen.has('final') && seen.has('landed')); if (id === 'FACT' || id === 'KSFO') for (const s of ['taxi', 'hold', 'line', 'run', 'climb']) assert.ok(seen.has(s), `never saw ${s}`); });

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
