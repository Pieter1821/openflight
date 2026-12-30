import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { DEG, eulerFrom, wrapPi } from '../src/sim/geo.ts';
import { damaged, fail, freeze, partsOf, sound, wear } from '../src/sim/health.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { Faults, advice, trouble, warnings } from '../src/game/faults.ts';

const DT = 1 / 120, KT = 0.514444, by = (id: string) => TYPES.find((T) => T.id === id)!, calm: World = { ground: () => 0, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
const idle = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }), stick = (throttle = 0): Stick => ({ roll: 0, pitch: 0, yaw: 0, throttle, flaps: 0, brake: 0, trim: 0 });
/** Flies with the assist on until `stop` says so, or the seconds run out. */
function fly(ac: Aircraft, secs: number, k: Stick, stop: () => boolean = () => false): number { const as = new Assist(), c = idle(); let i = 0; for (; i < secs * 120 && !stop(); i++) { as.update(DT, k, ac, c); ac.step(DT, c, calm); } return i / 120; }
const air = (T: AircraftType, kt = T.cruise * 0.85, h = 1500) => new Aircraft(0.5, 0.5, h, 0, kt * KT * Math.sqrt(1 + h / 9000), 2 * DEG, T);
const parked = (T: AircraftType) => { const r = restOf(T); return new Aircraft(0.5, 0.5, r.height, 0, 0, r.pitch, T); };

test('a little too fast is a warning, much too fast breaks something', () => {
  for (const T of TYPES) {
    const till = (k: number) => { const h = sound(); let s = 0; for (; s < 120 && !damaged(h); s += DT) wear(h, T, { kt: T.limits[4] * k, mach: 0, g: 1, flaps: 0, wheels: 0, work: 0.7 }, DT, 0.2); return s; };
    assert.ok(till(0.99) >= 120, `${T.id} at its limit is safe`); const a = till(1.03), b = till(1.1), c = till(1.25); assert.ok(a > 12, `${T.id} ${a}`); assert.ok(b > 2 && b < a, `${T.id} ${b}`); assert.ok(c < 2.2, `${T.id} ${c}`);
    const pull = (g: number) => { const h = sound(); let s = 0; for (; s < 60 && !damaged(h); s += DT) wear(h, T, { kt: T.cruise, mach: 0, g: g * T.gMax, flaps: 0, wheels: 0, work: 0.7 }, DT, 0.2); return s; }; assert.ok(pull(1.0) >= 60); assert.ok(pull(1.25) > 3); assert.ok(pull(1.6) < 0.8);
  }
});

test('ordinary flying never damages anything', () => {
  for (const T of TYPES) { const ac = air(T), k = stick(0.7); ac.wears = true; fly(ac, 25, Object.assign(k, { roll: 1, pitch: 0.6 })); fly(ac, 20, stick(T.combat ? 0.6 : 0.5)); assert.ok(!damaged(ac.h), `${T.id} ${JSON.stringify(ac.h)}`); }
});

test('a dive past the red line damages the airframe, and it still flies', () => {
  for (const id of ['tourer', 'bush', 'aerobat', 'airliner']) {
    const T = by(id), ac = air(T, T.limits[4] * 0.97, 4500), k = stick(1); ac.wears = true; k.pitch = -1; fly(ac, 40, k, () => damaged(ac.h)); assert.ok(damaged(ac.h), `${id} at ${(ac.t.ias / KT).toFixed(0)} kt`); assert.match(advice('frame', ac), /airframe/);
    ac.wears = false; ac.h.news = []; fly(ac, 45, Object.assign(stick(0.35), { pitch: 0.35 }), () => ac.t.vs > 0); const e = eulerFrom(ac.s.q, ac.t.ned); assert.ok(Math.abs(e.roll) < 60 * DEG, `${id} can still be held level`); assert.equal(ac.hits, 0);
  }
});

test('with damage switched off nothing wears', () => { const ac = air(by('tourer'), 160, 4000), k = stick(1); k.pitch = -1; fly(ac, 20, k); assert.ok(!damaged(ac.h)); assert.ok(ac.t.ias / KT > 165); });

test('flaps dragged through fast air never get stuck', () => { const T = by('tourer'), h = sound(); for (let s = 0; s < 60; s += DT) wear(h, T, { kt: T.limits[2] * 1.4, mach: 0, g: 1, flaps: 0.5, wheels: 0, work: 0.6 }, DT, 0.1); assert.ok(h.flaps); });

test('an airliner that loses one engine swings, and rudder holds it', () => {
  const T = by('airliner'), one = air(T, 200, 2000), two = air(T, 200, 2000), c = Object.assign(idle(), { throttle: 0.9 }); fail(one.h, T, 'engine', 0.1); assert.deepEqual(one.h.power, [0, 1]); assert.match(advice('engine', one), /^Left engine/); assert.equal(trouble(one), 'engine failure');
  for (let i = 0; i < 6 * 120; i++) { one.step(DT, c, calm); two.step(DT, c, calm); } const swing = (a: Aircraft) => wrapPi(eulerFrom(a.s.q, a.t.ned).hdg) / DEG; assert.ok(swing(one) < swing(two) - 2, `left engine out turns left: ${swing(one)} against ${swing(two)}`);
  const held = air(T, 210, 2000); fail(held.h, T, 'engine', 0.1); fly(held, 60, stick(1)); assert.ok(held.t.lla.h > 1900, `holds height on one engine: ${held.t.lla.h}`);
});

test('without its engine every aircraft glides instead of falling', () => {
  for (const T of TYPES.filter((x) => !x.deck)) { const ac = air(T, T.limits[1] * 1.6, 2500); fail(ac.h, T, 'engine', 0.1); const from = ac.t.lla.h || 2500; fly(ac, 30, stick(0.8)); const d = Math.hypot(...ac.s.vel) * 30, drop = from - ac.t.lla.h; assert.ok(d / Math.max(drop, 1) > 4, `${T.id} ${(d / drop).toFixed(1)}`); assert.ok(ac.t.stall < 0.3, `${T.id} stalls`); }
});

test('engines burn fuel, get lighter, stop when it is gone, and fill up when parked', () => {
  for (const T of TYPES) {
    const ac = air(T), full = ac.s.fuel, m = ac.mass; fly(ac, 60, stick(0.75)); const used = full - ac.s.fuel; assert.ok(used > 0, T.id); assert.ok(Math.abs(m - ac.mass - used) < 1e-6 * m + 0.01); const hours = full / used / 60; console.log(`${T.id}: ${hours.toFixed(1)} h of fuel`); assert.ok(hours > (T.combat ? 0.2 : 1.7) && hours < 12, `${T.id} ${hours}`);
    ac.s.fuel = 0; const energy = () => ac.t.lla.h + Math.hypot(...ac.s.vel) ** 2 / 19.62, v = energy(); fly(ac, 40, stick(0.75)); assert.ok(energy() < v - 20, `${T.id} loses energy without fuel: ${v.toFixed(0)} to ${energy().toFixed(0)}`); assert.equal(trouble(ac), 'out of fuel');
  }
  const p = parked(by('tourer')); fly(p, 3, stick()); p.s.fuel = 40; fly(p, 5, stick()); assert.equal(Math.round(p.s.fuel), 40, 'no free fuel before the first flight');
});

test('every fault can be flown, is explained, and is mended once parked', () => {
  for (const T of TYPES) for (const part of partsOf(T)) {
    const ac = air(T, T.cruise * 0.75, 2000); fail(ac.h, T, part, 0.2); assert.deepEqual(ac.h.news, [part]); assert.ok(damaged(ac.h), `${T.id} ${part}`); assert.ok(advice(part, ac).length > 20); fly(ac, 0.2, stick(0.6)); assert.ok(warnings(ac, 0).length > 0, `${T.id} ${part} shows on the panel`); assert.ok(part === 'electrics' || trouble(ac), `${T.id} ${part}`);
    fly(ac, 15, stick(0.7)); const e = eulerFrom(ac.s.q, ac.t.ned); assert.ok(Math.abs(e.roll) < 40 * DEG && ac.t.lla.h > 1000 && ac.s.vel.every(Number.isFinite), `${T.id} ${part}: roll ${(e.roll / DEG).toFixed(0)}, ${ac.t.lla.h.toFixed(0)} m`);
    const g = parked(T), f = new Faults(); fail(g.h, T, part, 0.2); fly(g, 1, stick()); let mended = false; for (let i = 0; i < 60; i++) mended = f.update(0.1, g) || mended; assert.ok(mended && !damaged(g.h), `${T.id} ${part} is mended`);
  }
});

test('faults come only when asked for', () => {
  const T = by('tourer'), run = (mode: 'off' | 'rare' | 'training', mins: number) => { let n = 0; const f = new Faults(((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(42)); f.set(mode); const ac = air(T); fly(ac, 0.1, stick(0.6)); for (let i = 0; i < mins * 60; i++) { f.update(1, ac); if (damaged(ac.h)) { n++; ac.h = sound(); } } return n; };
  assert.equal(run('off', 600), 0); const rare = run('rare', 600), hard = run('training', 60); console.log(`rare: ${rare} in 10 hours, training: ${hard} in 1 hour`); assert.ok(rare >= 4 && rare <= 20); assert.ok(hard >= 12);
});

test('training sends a real flock when there is one to send, and breaks something itself when there is not', () => {
  const count = (send: boolean): [number, number] => { const f = new Faults(((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(42)), ac = air(by('tourer'), 90, 700); let sent = 0, broke = 0; f.flock = () => { if (send) sent++; return send; }; f.set('training'); fly(ac, 0.1, stick(0.6)); for (let i = 0; i < 7200; i++) { f.update(1, ac); if (damaged(ac.h)) { broke++; ac.h = sound(); } } return [sent, broke]; };
  const [sent, broke] = count(true), [none, all] = count(false); assert.ok(sent >= 3, `${sent} flocks`); assert.equal(none, 0); assert.ok(broke > 0 && all > broke, `${broke} and ${all}`);
});

test('brakes heat up, fade, and cool down again', () => {
  const T = by('airliner'), ac = parked(T), c = Object.assign(idle(), { brake: 1 }), spin = (kt: number) => { const n = ac.t.ned; ac.s.vel = [0, 1, 2].map((i) => n.n[i] * kt * KT) as [number, number, number]; }; ac.step(DT, idle(), calm);
  spin(140); let first = 0; while (Math.hypot(...ac.s.vel) > 3 && first < 90) { ac.step(DT, c, calm); first += DT; } const one = ac.h.hot; spin(140); let next = 0; while (Math.hypot(...ac.s.vel) > 3 && next < 200) { ac.step(DT, c, calm); next += DT; } console.log(`stops in ${first.toFixed(0)} s at ${one.toFixed(2)}, then ${next.toFixed(0)} s at ${ac.h.hot.toFixed(2)}`);
  assert.ok(one > 0.3 && one < 1, `one landing is fine: ${one}`); assert.ok(ac.h.hot > one); assert.ok(next > first); const hot = ac.h.hot; for (let i = 0; i < 60 * 120; i++) ac.step(DT, idle(), calm); assert.ok(ac.h.hot < hot);
});

test('ice builds in cold cloud, costs speed, and the heating melts it', () => {
  const T = by('tourer'), h = sound(); for (let i = 0; i < 120; i++) freeze(h, T, -6, 1, 0.8, 1); assert.ok(h.ice > 0.6); freeze(h, T, 12, 0, 0.8, 1); h.heating = true; for (let i = 0; i < 40; i++) freeze(h, T, -6, 1, 0.8, 1); assert.equal(h.ice, 0); const warm = sound(); for (let i = 0; i < 200; i++) freeze(warm, T, 8, 1, 0.8, 1); assert.equal(warm.ice, 0);
  const damp = sound(); for (let i = 0; i < 100; i++) freeze(damp, T, 10, 0.8, 0.2, 1); assert.ok(damp.carb > 0.5, 'low power on a damp day'); const inj = sound(); for (let i = 0; i < 100; i++) freeze(inj, by('bush'), 10, 0.8, 0.2, 1); assert.equal(inj.carb, by('bush').engine.kind === 'fixed' ? inj.carb : 0);
  const clean = air(T), iced = air(T); iced.h.ice = 1; fly(clean, 60, stick(0.75)); fly(iced, 60, stick(0.75)); assert.ok(clean.t.ias > iced.t.ias + 2, `${clean.t.ias / KT} against ${iced.t.ias / KT}`);
});
