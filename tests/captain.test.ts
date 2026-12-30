import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BONE, Captain, fit, seatOf, type Hands } from '../src/render/captain.ts';
import { TYPES } from '../src/sim/types.ts';

const still: Hands = { roll: 0, pitch: 0, power: 0.5, ground: false, inside: true }, at = (c: Captain, b: number, p: [number, number, number] = [0, 0, 0]) => new THREE.Vector3(...p).applyMatrix4(c.bones[b]);
const run = (c: Captain, h: Partial<Hands>, secs = 1.5) => { for (let i = 0; i < secs * 30; i++) c.update(1 / 30, { ...still, ...h }); };

for (const T of TYPES) test(`${T.name}: the captain holds the controls and the arms stay whole`, () => {
  const c = new Captain(T), S = seatOf(T), fly = S.stick ? BONE.handR : BONE.handL; c.update(1 / 30, still);
  for (const roll of [-1, 0, 1]) for (const pitch of [-1, 0, 1]) for (const power of [0, 1]) {
    run(c, { roll, pitch, power }); for (const [arm, fore, hand] of [[BONE.armL, BONE.foreL, BONE.handL], [BONE.armR, BONE.foreR, BONE.handR]]) {
      const elbow = at(c, arm, [0.31, 0, 0]), start = at(c, fore), wrist = at(c, fore, [0.27, 0, 0]), palm = at(c, hand, [-0.082, 0, 0.028]); assert.ok(elbow.distanceTo(start) < 1e-6, 'the elbow comes apart'); assert.ok(wrist.distanceTo(palm) < 0.03, `the wrist comes apart by ${wrist.distanceTo(palm).toFixed(3)}`); const long = start.distanceTo(wrist); assert.ok(long > 0.25 && long < 0.33, `a forearm of ${long.toFixed(2)} m at ${roll}/${pitch}/${power}`);
    }
    const grip = at(c, fly), hold = S.stick ? at(c, BONE.wheel, [0, 0, 0.045 - S.foot]) : at(c, BONE.wheel, [0.001, -0.149, -0.045]); assert.ok(grip.distanceTo(hold) < 1e-6, 'the hand lets go of the controls');
  }
  assert.ok(c.mesh.geometry.index!.count / 3 <= 6000, `${c.mesh.geometry.index!.count / 3} triangles`); for (const v of c.mesh.geometry.attributes.position.array) assert.ok(Number.isFinite(v)); for (const v of c.mesh.geometry.attributes.normal.array) assert.ok(Number.isFinite(v)); c.dispose();
});
test('the controls move the way the pilot moves them', () => {
  const wheel = new Captain(TYPES[0]); run(wheel, { roll: 1 }); assert.ok(at(wheel, BONE.wheel, [0, 0.15, 0]).z > at(wheel, BONE.wheel, [0, -0.15, 0]).z + 0.1, 'to the right the right side goes down'); run(wheel, { pitch: 1 }); const back = at(wheel, BONE.wheel).x; run(wheel, { pitch: -1 }); assert.ok(back < at(wheel, BONE.wheel).x - 0.1, 'pulling brings it closer');
  const stick = new Captain(TYPES[3]), top: [number, number, number] = [0, 0, -0.5]; run(stick, { roll: 1 }); assert.ok(at(stick, BONE.wheel, top).y > 0.1); run(stick, { pitch: 1 }); const pulled = at(stick, BONE.wheel, top).x; run(stick, { pitch: -1 }); assert.ok(pulled < at(stick, BONE.wheel, top).x - 0.1);
});
test('a hand goes to the power when it changes, stays there on the ground, and comes back in one smooth move', () => {
  const c = new Captain(TYPES[0]), lever = () => at(c, BONE.handR).distanceTo(at(c, BONE.lever)); run(c, {}); assert.ok(lever() > 0.12); run(c, { power: 1 }, 1); assert.ok(lever() < 0.03, `${lever()}`); run(c, { power: 1 }, 4); assert.ok(lever() > 0.12); run(c, { power: 1, ground: true }, 6); assert.ok(lever() < 0.03);
  let last = at(c, BONE.handR), most = 0; for (let i = 0; i < 60; i++) { c.update(1 / 30, { ...still, power: 1 }); const now = at(c, BONE.handR); most = Math.max(most, now.distanceTo(last)); last = now; } assert.ok(most < 0.05, `jumps ${most.toFixed(3)} m in one picture`);
});
test('from the seat you do not see your own head, and from outside nobody sees the feet', () => {
  const c = new Captain(TYPES[0]), size = (b: number) => new THREE.Vector3().setFromMatrixScale(c.bones[b]).x; c.update(1 / 30, still); assert.equal(size(BONE.head), 0); assert.ok(size(BONE.shins) > 0.99); c.update(1 / 30, { ...still, inside: false }); assert.ok(size(BONE.head) > 0.99); assert.equal(size(BONE.shins), 0);
  const mate = new Captain(TYPES[4], true); mate.update(1 / 30, still); assert.ok(new THREE.Vector3().setFromMatrixScale(mate.bones[BONE.head]).x > 0.99, 'the second pilot has one'); assert.ok(mate.mesh.position.y > 0.4);
});
test('a pilot sits as low as the roof asks for, and no lower', () => {
  const T = TYPES[0], [x, y, z] = T.eye, roof = (up: number) => { const g = new THREE.PlaneGeometry(2, 2); g.translate(x, y, z - up); return [g]; }; assert.deepEqual(fit(T, []), { low: 0, size: 1 }); assert.deepEqual(fit(T, roof(0.5)), { low: 0, size: 1 }); assert.ok(Math.abs(fit(T, roof(0.1)).low - 0.18) < 1e-6);
  assert.ok(Math.abs(fit(T, roof(-0.05)).low - 0.33) < 1e-6, 'also when the eye is above the roof'); const tight = fit(T, [...roof(0.1), ...roof(-0.75)]); assert.ok(tight.size < 0.8 && tight.size >= 0.72, `${tight.size}`); assert.ok(Math.abs(tight.low - (0.25 * tight.size - 0.07)) < 1e-6);
});
