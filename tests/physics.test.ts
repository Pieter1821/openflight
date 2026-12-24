import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG, attitude, ecefToLla, eulerFrom, llaToEcef, qToMat, dot, len } from '../src/sim/geo.ts';
import { Aircraft, SPEC, type Controls, type World } from '../src/sim/physics.ts';
import { overlaps } from '../src/net/overlap.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';

const KT = 0.514444, FPM = 196.85, LAT = -34 * DEG, LON = 18.6 * DEG, DT = 1 / 120;
const calm = (ground = -9999, paved = true): World => ({ ground: () => ground, paved: () => paved, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) });
const stick = (o: Partial<Stick> = {}): Stick => ({ roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0, ...o });
const none = (): Controls => ({ aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 });

/** Flies with the assist holding a pitch chosen to keep a target speed, and reports the settled numbers. */
function settle(speedKt: number, throttle: number, flaps = 0, alt = 300, seconds = 70) {
  const ac = new Aircraft(LAT, LON, alt, 0, speedKt * KT, 2 * DEG), as = new Assist(), c = none(), w = calm(); ac.s.flaps = SPEC.flapSteps[flaps] * DEG;
  let n = 0, vs = 0, ias = 0, last = ac.t.ias; const h0 = alt;
  for (let i = 0; i < seconds * 120; i++) {
    const acc = (ac.t.ias - last) / DT; last = ac.t.ias;
    as.update(DT, stick({ throttle, flaps, pitch: Math.max(-0.5, Math.min(0.5, (ac.t.ias - speedKt * KT) * 0.05 + acc * 0.18)) }), ac, c); ac.step(DT, c, w);
    ac.s.pos = llaToEcef(ac.t.lla.lat, ac.t.lla.lon, h0) as typeof ac.s.pos;
    if (i > (seconds - 15) * 120) { n++; vs += ac.t.vs; ias += ac.t.ias; }
  }
  return { vs: (vs / n) * FPM, kt: ias / n / KT, rpm: ac.s.rpm, ac };
}
/** Level flight at full or part throttle; returns the steady speed. */
function level(throttle: number, alt: number) {
  const ac = new Aircraft(LAT, LON, alt, 0, 100 * KT, 2 * DEG), as = new Assist(), c = none(), w = calm();
  for (let i = 0; i < 100 * 120; i++) { const e = alt - ac.t.lla.h; as.update(DT, stick({ throttle, pitch: Math.max(-0.4, Math.min(0.4, e * 0.02 - ac.t.vs * 0.12)) }), ac, c); ac.step(DT, c, w); }
  return { kt: ac.t.ias / KT, tas: ac.t.tas / KT, rpm: ac.s.rpm, err: ac.t.lla.h - alt, alpha: ac.t.alpha / DEG, beta: ac.t.beta / DEG };
}
/** Slows at 1 kt/s in level flight and records the lowest speed with the wing still working. */
function stallSpeed(flaps: number) {
  const ac = new Aircraft(LAT, LON, 1500, 0, 75 * KT, 4 * DEG), c = none(), w = calm(); ac.s.flaps = SPEC.flapSteps[flaps] * DEG; c.flaps = flaps; ac.s.rpm = 900;
  let min = 999, pitchCmd = 0;
  for (let i = 0; i < 90 * 120; i++) {
    const want = 75 - i / 120, e = eulerFrom(ac.s.q, ac.t.ned); pitchCmd += ((-ac.t.vs * 0.02) - ac.s.w[1] * 0.0) * DT;
    c.elevator = Math.max(-1, Math.min(1, pitchCmd - ac.t.vs * 0.05 - ac.s.w[1] * 1.2)); c.aileron = -e.roll * 1.2 - ac.s.w[0] * 0.3; c.rudder = ac.t.beta * 2; void want;
    ac.step(DT, c, w); if (Math.abs(ac.t.g - 1) < 0.06) min = Math.min(min, ac.t.ias / KT); if (ac.t.stall > 0.6) break;
  }
  return min;
}

test('earth conversions round-trip to under a millimetre', () => {
  for (const [a, b, h] of [[-33.98, 18.6, 44], [47.26, 11.34, 580], [0, 180, 9000], [84, -120, 12000]]) {
    const p = llaToEcef(a * DEG, b * DEG, h), l = ecefToLla(p), q = llaToEcef(l.lat, l.lon, l.h);
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-3); assert.ok(Math.abs(l.h - h) < 1e-3);
  }
});
test('performance matches a 180 hp fixed-gear tourer', () => {
  const clean = stallSpeed(0), full = stallSpeed(3), climb = settle(78, 1), glide = settle(76, 0), top = level(1, 300), cruise = level(0.72, 1200);
  console.log({ stallClean: +clean.toFixed(1), stallFull: +full.toFixed(1), climbFpm: Math.round(climb.vs), climbRpm: Math.round(climb.rpm), glideRatio: +((glide.kt * 101.27) / -glide.vs).toFixed(1), topKt: +top.kt.toFixed(1), topRpm: Math.round(top.rpm), cruiseTas: +cruise.tas.toFixed(1), cruiseRpm: Math.round(cruise.rpm), cruiseAlpha: +cruise.alpha.toFixed(2), beta: +top.beta.toFixed(2) });
  assert.ok(clean > 46 && clean < 56, `clean stall ${clean}`); assert.ok(full < clean - 4 && full > 38, `full-flap stall ${full}`);
  assert.ok(climb.vs > 600 && climb.vs < 1050, `climb ${climb.vs}`); assert.ok(top.kt > 118 && top.kt < 142, `top ${top.kt}`); assert.ok(Math.abs(top.err) < 15);
  const gr = (glide.kt * 101.27) / -glide.vs; assert.ok(gr > 7.5 && gr < 12, `glide ${gr}`);
});
test('hands-off, it settles instead of diverging', () => {
  const ac = new Aircraft(LAT, LON, 2000, 0, 105 * KT, 1 * DEG), c = none(), w = calm(); c.throttle = 0.7; let maxP = 0;
  for (let i = 0; i < 60 * 120; i++) { ac.step(DT, c, w); const e = eulerFrom(ac.s.q, ac.t.ned); c.aileron = -e.roll * 0.8 - ac.s.w[0] * 0.2; c.rudder = ac.t.beta; if (i > 40 * 120) maxP = Math.max(maxP, Math.abs(ac.s.w[1])); }
  assert.equal(ac.hits, 0); assert.ok(maxP < 0.08, `pitch rate still ${maxP}`);
});
test('parks still, then takes off and leaves the runway', () => {
  const ac = new Aircraft(LAT, LON, 1.25, 0), as = new Assist(), c = none(), w = calm(0);
  for (let i = 0; i < 6 * 120; i++) { as.update(DT, stick({ brake: 1 }), ac, c); ac.step(DT, c, w); }
  assert.equal(ac.t.wheels, 3); assert.ok(len(ac.s.vel) < 0.05, `creep ${len(ac.s.vel)}`);
  const p0 = ac.s.pos; let run = 0, lift = 0;
  for (let i = 0; i < 60 * 120 && !lift; i++) { as.update(DT, stick({ throttle: 1, pitch: ac.t.ias > 55 * KT ? 0.5 : 0, flaps: 1 }), ac, c); ac.step(DT, c, w); if (ac.t.agl > 5) { lift = ac.t.ias / KT; run = Math.hypot(...(ac.s.pos.map((v, k) => v - p0[k]) as [number, number, number])); } }
  console.log({ liftoffKt: +lift.toFixed(1), runM: Math.round(run) });
  assert.equal(ac.hits, 0); assert.ok(run > 180 && run < 650, `run ${run}`);
});
test('assist holds bank and refuses to stall', () => {
  const ac = new Aircraft(LAT, LON, 2000, 0, 100 * KT, 2 * DEG), as = new Assist(), c = none(), w = calm();
  for (let i = 0; i < 1.2 * 120; i++) { as.update(DT, stick({ throttle: 0.8, roll: 0.5 }), ac, c); ac.step(DT, c, w); }
  for (let i = 0; i < 10 * 120; i++) { as.update(DT, stick({ throttle: 0.8 }), ac, c); ac.step(DT, c, w); }
  const e = eulerFrom(ac.s.q, ac.t.ned); assert.ok(e.roll > 25 * DEG && e.roll < 65 * DEG, `bank ${e.roll / DEG}`); assert.ok(Math.abs(ac.t.beta) < 2.5 * DEG, `slip ${ac.t.beta / DEG}`);
  let worst = 0; for (let i = 0; i < 40 * 120; i++) { as.update(DT, stick({ throttle: 0, pitch: 1 }), ac, c); ac.step(DT, c, w); worst = Math.max(worst, ac.t.stall); }
  assert.equal(ac.hits, 0); assert.ok(worst < 0.45, `stalled ${worst}`);
});
test('without assist, a held stall breaks and loses height', () => {
  const ac = new Aircraft(LAT, LON, 2500, 0, 70 * KT, 5 * DEG), c = none(), w = calm(); let worst = 0; const h0 = 2500;
  for (let i = 0; i < 30 * 120; i++) { c.elevator = Math.min(1, i / 1200); ac.step(DT, c, w); worst = Math.max(worst, ac.t.stall); }
  assert.ok(worst > 0.5, `never stalled: ${worst}`); assert.ok(ac.t.lla.h < h0 - 60);
});
test('same inputs give the same flight, bit for bit', () => {
  const fly = () => { const ac = new Aircraft(LAT, LON, 900, 1, 100 * KT, 2 * DEG), c = none(), w = calm(); for (let i = 0; i < 3000; i++) { c.aileron = Math.sin(i / 90) * 0.4; c.elevator = Math.cos(i / 130) * 0.2; c.throttle = 0.7; ac.step(DT, c, w); } return [...ac.s.pos, ...ac.s.q]; };
  assert.deepEqual(fly(), fly());
});
test('one physics step is far cheaper than a frame', () => {
  const ac = new Aircraft(LAT, LON, 900, 1, 100 * KT, 2 * DEG), c = none(), w = calm(); c.throttle = 0.7; for (let i = 0; i < 20000; i++) ac.step(DT, c, w);
  const t = performance.now(); for (let i = 0; i < 50000; i++) { ac.step(DT, c, w); } const us = ((performance.now() - t) / 50000) * 1000;
  console.log({ stepMicroseconds: +us.toFixed(2) }); assert.ok(us < 60);
  void qToMat; void dot;
});

const flat = (paved = true): World => calm(0, paved);
/** A 40 degree mountainside rising to the north. */
const slope: World = { ...calm(0, false), ground: (lat) => Math.max(0, (lat - LAT) * 6371000 * Math.tan(40 * DEG)) };
const drop = (h: number, kt: number, pitch: number, roll: number, sink: number) => {
  const ac = new Aircraft(LAT, LON, h, 0, kt * KT, 0); ac.s.q = attitude(LAT, LON, 0, pitch * DEG, roll * DEG); ac.s.vel = ac.s.vel.map((v, i) => v + ac.t.ned.d[i] * sink) as typeof ac.s.vel; return ac;
};
const cases: [string, Aircraft, World][] = [
  ['hard landing', drop(1.7, 65, 3, 0, 11.8), flat()], ['vertical dive', drop(30, 10, -85, 0, 75), flat()], ['upside down', drop(5, 80, 0, 180, 10), flat()], ['knife edge', drop(6, 90, 0, 90, 8), flat(false)],
  ['into the sea', drop(20, 110, -30, 20, 30), flat(false)], ['into a mountain', drop(60, 120, 0, 0, 0), slope], ['terrain rises over it', drop(-40, 100, 0, 30, 0), flat(false)],
];
for (const [name, ac, w] of cases) test(`${name}: no stop, no reset, and it flies again`, () => {
  const c = none(), as = new Assist(), from = [...ac.s.pos], energy = 0.5 * dot(ac.s.vel, ac.s.vel) + 9.81 * Math.max(ac.t.lla.h, 2); let top = 0;
  for (let i = 0; i < 14 * 120; i++) { ac.step(DT, c, w); top = Math.max(top, 0.5 * dot(ac.s.vel, ac.s.vel) + 9.81 * ac.t.agl); }
  const e = eulerFrom(ac.s.q, ac.t.ned); if (name !== 'terrain rises over it') assert.ok(ac.hits > 0, 'no impact seen'); assert.ok(ac.s.pos.every(Number.isFinite) && ac.s.q.every(Number.isFinite)); const moved = Math.hypot(...ac.s.pos.map((v, i) => v - from[i])); assert.ok(moved < 900, `moved ${moved.toFixed(0)} m`);
  if (w === slope) { assert.ok(ac.t.ias > 45 * KT && ac.t.agl > 10 && Math.abs(e.roll) < 1, `not flying away: ${(ac.t.ias / KT).toFixed(0)} kt, ${ac.t.agl.toFixed(0)} m`); return; }
  assert.ok(top <= energy * 1.02 + 60, `gained energy: ${energy.toFixed(0)} to ${top.toFixed(0)}`);
  assert.ok(ac.t.agl > 3 ? Math.abs(e.roll) < 0.6 : ac.t.wheels === 3 && Math.abs(e.roll) < 0.06 && Math.abs(e.pitch) < 0.15, `wheels ${ac.t.wheels} roll ${e.roll.toFixed(2)} pitch ${e.pitch.toFixed(2)}`);
  for (let i = 0; i < 60 * 120 && ac.t.agl < 60; i++) { as.update(DT, stick({ throttle: 1, flaps: 1, pitch: ac.t.ias > 58 * KT ? 0.4 : 0 }), ac, c); ac.step(DT, c, w); }
  assert.ok(ac.t.agl >= 60, `did not climb away: ${ac.t.agl.toFixed(1)} m at ${(ac.t.ias / KT).toFixed(0)} kt`);
});

test('a pilot on the same spot is hidden, and returns without flicker', () => {
  assert.ok(overlaps(0, false)); assert.ok(overlaps(11, false)); assert.ok(!overlaps(12, false)); assert.ok(overlaps(12, true)); assert.ok(!overlaps(14.5, true));
});
