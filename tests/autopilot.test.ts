import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { Weather } from '../src/sim/weather.ts';
import { DEG, EARTH_A, clamp, eulerFrom, wrapPi } from '../src/sim/geo.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { AIRPORTS } from '../src/world/airports.ts';
import { approachTo, onPath, type Approach } from '../src/game/landing.ts';
import { Autopilot, skillsOf } from '../src/game/autopilot.ts';

const DT = 1 / 120, KT = 0.514444, by = (id: string) => TYPES.find((T) => T.id === id)!;
const stick = (throttle: number): Stick => ({ roll: 0, pitch: 0, yaw: 0, throttle, flaps: 0, brake: 0, trim: 0 }), idle = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 });
/** Flat land around the runway, with real wind. */
function sky(p: Approach, wind: number, gust: number): World {
  const ground = (la: number, lo: number) => { const at = onPath(p, la, lo, 0), t = clamp(-at.out / p.runway.length, 0, 1), e = p.flip ? [p.runway.b.elev, p.runway.a.elev] : [p.runway.a.elev, p.runway.b.elev]; return e[0] + (e[1] - e[0]) * t; };
  const w = new Weather({ fromDeg: p.hdg / DEG + 35, speedKt: wind, gust, seed: 5 }, ground); return { ground, paved: () => true, air: w.air.bind(w) };
}
/** `out` and `side` are metres before the runway and to the right of its line. */
function start(T: AircraftType, p: Approach, out: number, side: number, up: number, hdg: number, kt: number): Aircraft { const lat = p.lat - (Math.cos(p.hdg) * out + Math.sin(p.hdg) * side) / EARTH_A, lon = p.lon - (Math.sin(p.hdg) * out - Math.cos(p.hdg) * side) / (EARTH_A * Math.cos(p.lat)); return new Aircraft(lat, lon, p.elev + up, hdg, kt * KT * Math.sqrt(1 + up / 9000), 1 * DEG, T); }

for (const id of ['tourer', 'bush', 'swift', 'jet', 'airliner', 'narrow', 'delta']) test(`${id}: holds a new heading, height and speed`, () => {
  const T = by(id), S = skillsOf(T)!, p = approachTo(AIRPORTS[0], 340 * DEG), ac = start(T, p, 20000, 0, 900, 0, T.cruise * 0.8), as = new Assist(), c = idle(), world = sky(p, 15, 0.4), ap = new Autopilot(), k = stick(0.95); ac.t.agl = 900; ac.step(DT, c, world);
  assert.equal(ap.engage(ac, k, { goal: null, runway: null }), null); ap.hdg = 200; ap.alt = 5000; const kt = ap.kt; let worst = 0, bank = 0;
  for (let i = 0; i < 260 * 120; i++) { ap.update(DT, ac, k, { goal: null, runway: null }); assert.ok(ap.on); as.update(DT, ap.stick, ac, c); ac.step(DT, c, world); const e = eulerFrom(ac.s.q, ac.t.ned); bank = Math.max(bank, Math.abs(e.roll / DEG)); if (i > 220 * 120) worst = Math.max(worst, Math.abs(ac.t.lla.h * 3.28084 - 5000)); }
  const e = eulerFrom(ac.s.q, ac.t.ned), off = Math.abs(wrapPi(e.hdg - 200 * DEG)) / DEG; console.log(`${id}: ${off.toFixed(1)} deg off, ${worst.toFixed(0)} ft off, ${(ac.t.ias / KT).toFixed(0)} of ${S.speed ? kt : '-'} kt, bank to ${bank.toFixed(0)}`);
  assert.ok(off < 4); assert.ok(worst < 40, `${worst} ft`); assert.ok(bank < S.bank + 8); if (S.speed) assert.ok(Math.abs(ac.t.ias / KT - kt) < 12);
});

const ways: [string, number, number, number, number][] = [['straight in', 26000, 900, 1100, 0], ['from the left', 9000, -9000, 900, 90], ['from behind the runway', -7000, 3000, 900, 0], ['flying away', 6000, 2500, 800, 180]];
for (const id of ['tourer', 'airliner', 'narrow', 'delta']) for (const [name, out, side, up, turn] of ways) test(`${id}: finds the runway ${name}`, () => {
  const T = by(id), p = approachTo(AIRPORTS[0], 340 * DEG), ac = start(T, p, out, side, up, p.hdg + turn * DEG, id === 'tourer' ? 105 : 220), as = new Assist(), c = idle(), world = sky(p, 12, 0.35), ap = new Autopilot(), k = stick(0.62); let why = '', sink = 0, touch: { fpm: number; side: number; past: number } | null = null; ap.onOff = (w) => { why = w; };
  ac.step(DT, c, world); ap.engage(ac, k, { goal: null, runway: p }); ap.land(true); let i = 0;
  for (; i < 1500 * 120 && ap.on; i++) { const at = onPath(p, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); if (id === 'tourer') { k.throttle = clamp(k.throttle + ((at.out < 9000 && Math.abs(at.side) < 400 ? 70 : 100) - ac.t.ias / KT) * 0.0004, 0.05, 1); k.flaps = ac.t.ias / KT < 84 ? 2 : 0; } ap.update(DT, ac, k, { goal: null, runway: p }); if (!ap.on) break; as.update(DT, ap.stick, ac, c); if (!ac.t.wheels) sink = ac.t.vs; ac.step(DT, c, world); if (ac.t.wheels && !touch) { const w = onPath(p, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); touch = { fpm: -sink * 196.85, side: w.side, past: -w.out }; } }
  const at = onPath(p, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); console.log(`${id} ${name}: ${why || 'still flying'} after ${(i / 120).toFixed(0)} s, ${at.side.toFixed(1)} m off, ${at.high.toFixed(1)} m high${touch ? `, ${touch.fpm.toFixed(0)} ft/min ${touch.side.toFixed(1)} m off ${touch.past.toFixed(0)} m along` : ''}, hits ${ac.hits}`);
  assert.equal(ac.hits, 0); if (id === 'tourer') { assert.match(why, /land by hand/); assert.ok(Math.abs(at.side) < 15); assert.ok(Math.abs(at.high) < 14); } else { assert.match(why, /slowed down/); assert.ok(touch!.fpm < 420); assert.ok(Math.abs(at.side) < 12); assert.ok(touch!.past > 60 && touch!.past < 1200); }
});

test('the simple aircraft have simple autopilots, and the stick always wins', () => {
  const T = by('aerobat'), p = approachTo(AIRPORTS[0], 340 * DEG), ap = new Autopilot(), ac = start(T, p, 9000, 0, 900, 0, 150), c = { goal: null, runway: null }; ac.step(DT, idle(), sky(p, 0, 0)); assert.match(ap.engage(ac, stick(0.6), c) ?? '', /no autopilot/); assert.ok(!ap.on);
  const b = start(by('bush'), p, 9000, 0, 900, 0, 95); b.step(DT, idle(), sky(p, 0, 0)); assert.equal(ap.engage(b, stick(0.6), { goal: p, runway: p }), null); assert.ok(ap.follow, 'the Bush follows a route too'); b.h.electrics = false; let why = ''; ap.onOff = (w) => { why = w; }; ap.update(DT, b, stick(0.6), c); assert.match(why, /electrics/); assert.ok(!ap.on);
});

test('airliner: stays on the line and lands at the first try in a strong, gusty crosswind', () => {
  const T = by('airliner'), p = approachTo(AIRPORTS[0], 340 * DEG), ac = start(T, p, 14000, -2500, 800, p.hdg + 0.4, 200), as = new Assist(), c = idle(), world = sky(p, 30, 0.8), ap = new Autopilot(), k = stick(0.62), notes: string[] = []; let worst = 0, side = NaN; ap.onNote = (t) => notes.push(t);
  ac.step(DT, c, world); ap.engage(ac, k, { goal: null, runway: p }); ap.land(true);
  for (let i = 0; i < 500 * 120 && ap.on; i++) { ap.update(DT, ac, k, { goal: null, runway: p }); as.update(DT, ap.stick, ac, c); ac.step(DT, c, world); const at = onPath(p, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); if (at.out < 4000 && at.out > 400) worst = Math.max(worst, Math.abs(at.side)); if (ac.t.wheels && Number.isNaN(side)) side = at.side; }
  assert.ok(!notes.some((t) => /another try/.test(t)), notes.join(' ')); assert.ok(worst < 18, `${worst.toFixed(1)} m off the line`); assert.ok(Math.abs(side) < 12, `touched ${side.toFixed(1)} m off`); assert.equal(ac.hits, 0);
});
