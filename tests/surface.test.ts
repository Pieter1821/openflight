import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, eulerFrom } from '../src/sim/geo.ts';
import { Aircraft, restOf, type Controls, type World } from '../src/sim/physics.ts';
import { DRY, Film, filmFor, grip, planing, wetness, type Skin } from '../src/sim/surface.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { approachSpeed } from '../src/game/landing.ts';

const KT = 0.514444, DT = 1 / 120, LAT = -34 * DEG, LON = 18.6 * DEG;
const over = (skin: Skin, wind: [number, number, number] = [0, 0, 0]): World => ({ ground: () => 0, paved: () => skin.paved, skin: () => skin, air: () => ({ wind, gustRoll: 0 }) });
const still = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 });

/** Rolls onto the brakes at touchdown speed and measures how far it takes to stop. */
function brake(T: AircraftType, skin: Skin): number {
  const rest = restOf(T), ac = new Aircraft(LAT, LON, rest.height, 0, approachSpeed(T) * KT * 0.85, rest.pitch, T), c = still(), as = new Assist(), k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 1, trim: 0 }; as.reset(0); let far = 0; ac.t.up = false;
  for (let i = 0; i < 180 * 120; i++) { as.update(DT, k, ac, c); ac.step(DT, c, over(skin)); far += Math.hypot(...ac.s.vel) * DT; if (Math.hypot(...ac.s.vel) < 1) return far; } return Infinity;
}

test('grip falls with water and with speed, and deep water lifts the tyres', () => {
  const at = (water: number, kt: number) => grip({ paved: true, water, rough: 0 }, kt * KT, 38); assert.equal(at(0, 100), 0.75); assert.ok(at(1, 20) < 0.75 && at(1, 100) < at(1, 20)); assert.ok(at(4, planing(38) * 1.1) < 0.09, 'riding on water'); assert.ok(at(4, planing(38) * 0.7) > 0.35, 'below that speed the tyre reaches the runway');
  assert.ok(planing(25) < planing(200)); assert.deepEqual([0, 0.2, 0.5, 1].map((r) => wetness(filmFor(r))), ['dry', 'damp', 'wet', 'flooded']);
});

test('water gathers within seconds and takes minutes to dry', () => { const f = new Film(); for (let i = 0; i < 30; i++) f.update(1, 1); assert.ok(f.mm > 3.5); for (let i = 0; i < 60; i++) f.update(1, 0); assert.ok(f.mm > 1, `${f.mm}`); for (let i = 0; i < 600; i++) f.update(1, 0); assert.equal(f.mm, 0); });

for (const T of TYPES) test(`${T.name} needs more runway to stop when it is wet`, () => {
  const [dry, wet, deep] = [0, 1.2, 3.8].map((water) => brake(T, { paved: true, water, rough: 0 })); console.log(`${T.name}: stops in ${dry.toFixed(0)} m dry, ${wet.toFixed(0)} m wet, ${deep.toFixed(0)} m on standing water`);
  assert.ok(wet > dry * 1.12 && wet < dry * 2.6, `${dry} ${wet}`); assert.ok(deep > wet * 1.02 && deep < 4000, `${wet} ${deep}`);
});

/** Bumps must be felt, never thrown about: no hops, no tail strikes and no sideways drift on the way to flying speed. */
for (const T of TYPES) for (const rough of [0.003, 0.006, 0.014]) test(`${T.name} takes off cleanly over ${rough * 1000} mm bumps`, () => {
  const rest = restOf(T), ac = new Aircraft(LAT, LON, rest.height, 0, 0, rest.pitch, T), as = new Assist(), c = still(), k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 1, flaps: T.flapSteps[1] ? 1 : 0, brake: 0, trim: 0 }, lon = ac.t.lla.lon; as.reset(0); let hops = 0, was = 3, shake = 0, off = 0, up = 0;
  for (let i = 0; i < 90 * 120; i++) {
    const kt = ac.t.ias / KT; k.pitch = kt > T.rotate ? 0.45 : 0; as.update(DT, k, ac, c); ac.step(DT, c, over({ ...DRY, rough })); const t = ac.t; if (kt < T.rotate * 0.8 && i > 120) { if (!t.wheels && was) hops++; shake = Math.max(shake, Math.abs(t.g - 1)); } was = t.wheels;
    if (t.wheels) off = Math.max(off, Math.abs(t.lla.lon - lon) * 6371000 * Math.cos(LAT)); else if (t.agl > 15) { up = i / 120; break; }
  }
  assert.ok(up, 'never left the ground'); assert.equal(ac.hits, 0, 'scraped something'); assert.ok(hops < 3, `${hops} hops`); assert.ok(shake < 0.75, `${shake.toFixed(2)} g of shaking`); assert.ok(off < 6, `drifted ${off.toFixed(1)} m`); assert.ok(Math.abs(eulerFrom(ac.s.q, ac.t.ned).roll) < 0.2);
});

test('a parked aircraft stays put on bumps and in the wet', () => {
  for (const T of TYPES) { const rest = restOf(T), ac = new Aircraft(LAT, LON, rest.height, 0, 0, rest.pitch, T), c = { ...still(), brake: 1 }; for (let i = 0; i < 8 * 120; i++) ac.step(DT, c, over({ paved: true, water: 3.8, rough: 0.014 }, [0, 4, 0])); assert.ok(Math.hypot(...ac.s.vel) < 0.3, `${T.name} creeps at ${Math.hypot(...ac.s.vel).toFixed(2)} m/s`); assert.equal(ac.hits, 0); }
});
