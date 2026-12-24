import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Rig, type View } from '../src/render/camera.ts';
import { Aircraft } from '../src/sim/physics.ts';
import { TYPES } from '../src/sim/types.ts';
import { sound, wear } from '../src/sim/health.ts';
import { DEG, add, scale, sub } from '../src/sim/geo.ts';

/** Where the aircraft appears: degrees off the middle of the picture, and its length as a share of the picture's height. */
function seen(rig: Rig, cam: THREE.PerspectiveCamera, ac: Aircraft): { off: number; tall: number } { const d = sub(ac.s.pos, rig.pos), v = new THREE.Vector3(...d).applyMatrix4(cam.matrixWorldInverse), long = ac.type.body[0][0] - ac.type.body[ac.type.body.length - 1][0]; return { off: Math.atan2(Math.hypot(v.x, v.y), -v.z) / DEG, tall: long / v.length() / (cam.fov * DEG) }; }

for (const T of TYPES) for (const view of ['chase', 'free', 'flyby'] as View[]) test(`${T.name}: ${view} always shows your aircraft, however hard it is shaken or far you scroll`, () => {
  const ac = new Aircraft(-0.59, 0.32, 2300, 1, T.cruise * 0.5144, 2 * DEG, T), rig = new Rig(), cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.12, 9e5); rig.view = view; rig.size = T.size; let moved = 0, was = '', p = ac.s.pos;
  for (let i = 0; i < 60 * 20; i++) {
    p = add(p, scale(ac.s.vel, 1 / 60)); ac.s.pos = p; rig.update(1 / 60, cam, p, ac.s.q, ac.s.vel, { x: 0, y: 0, zoom: 8, held: false }, () => 0, i < 600 ? 0 : i < 900 ? 1e4 : NaN);
    const s = seen(rig, cam, ac); assert.ok(s.off < 5, `${s.off.toFixed(1)} degrees off at ${i}`); assert.ok(s.tall > 0.03, `only ${(s.tall * 100).toFixed(1)}% of the picture at ${i}`); if (view === 'flyby') { const k = rig.pos.map(Math.round).join(); if (k !== was) moved++; was = k; }
  }
  if (view === 'flyby') assert.ok(moved < 14, `the camera moved ${moved} times in 20 seconds`);
});
test('jammed flaps stop adding stress, however long you fly', () => {
  const T = TYPES[3], h = sound(); for (let i = 0; i < 600 * 120; i++) { wear(h, T, { kt: 367, mach: 0.6, g: 1, flaps: 0.17, wheels: 0, work: 0 }, 1 / 120, 0.3); assert.ok(h.flapStrain <= 1 && h.strain <= 1); } assert.ok(!h.flaps); assert.equal(h.flapStrain, 0);
});
