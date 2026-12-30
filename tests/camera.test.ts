import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Rig, type View } from '../src/render/camera.ts';
import { Aircraft } from '../src/sim/physics.ts';
import { TYPES } from '../src/sim/types.ts';
import { sound, wear } from '../src/sim/health.ts';
import { DEG, add, qToMat, scale, sub } from '../src/sim/geo.ts';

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
for (const T of TYPES) test(`${T.name}: an upright phone shows all of it with room on both sides, from behind and from beside, and knows what it covers`, () => {
  const ac = new Aircraft(-0.59, 0.32, 2300, 1, T.cruise * 0.5144, 2 * DEG, T), body = T.body, m = qToMat(ac.s.q); for (const [w, h] of [[360, 620], [390, 760], [400, 700]]) for (const view of ['chase', 'free'] as View[]) for (const turn of [0, 0.8, Math.PI / 2, 2.5]) {
    const rig = new Rig(), cam = new THREE.PerspectiveCamera(50, w / h, 0.12, 9e5); rig.view = view; rig.size = T.size; rig.shape = { nose: body[0][0], tail: body.at(-1)![0], half: T.wing.half, top: T.fin.z - T.fin.h }; for (let i = 0; i < 120; i++) rig.update(1 / 60, cam, ac.s.pos, ac.s.q, ac.s.vel, { x: turn, y: 0, zoom: 1, held: true }, () => 0, 0);
    const b = rig.box!; assert.ok(b.l > 0.03 && b.r < 0.97 && b.t > 0 && b.b < 1, `${view} ${w}x${h} turned ${turn}: ${Object.values(b).map((v) => v.toFixed(2))}`); for (const y of [-T.wing.half, T.wing.half]) { const d = sub(ac.s.pos, rig.pos), v = new THREE.Vector3(d[0] + m[0][1] * y, d[1] + m[1][1] * y, d[2] + m[2][1] * y).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix), x = v.x / 2 + 0.5; assert.ok(x > b.l - 1e-6 && x < b.r + 1e-6); }
  }
});
test('flaps never jam from speed, however long you fly too fast', () => {
  const T = TYPES[3], h = sound(); for (let i = 0; i < 600 * 120; i++) wear(h, T, { kt: 367, mach: 0.6, g: 1, flaps: 0.17, wheels: 0, work: 0 }, 1 / 120, 0.3); assert.ok(h.flaps); assert.deepEqual(h.torn, [0, 0]);
});


for (const view of ['chase', 'free', 'flyby', 'cockpit'] as View[]) test(`${view}: with the map open the view moves to the middle of what is left, and back`, () => {
  for (const T of [TYPES[0], TYPES[4]]) for (const [w, h] of [[1920, 1000], [1400, 850], [1024, 768]]) {
    const ac = new Aircraft(-0.59, 0.32, 2300, 1, T.cruise * 0.5144, 2 * DEG, T), rig = new Rig(), cam = new THREE.PerspectiveCamera(50, w / h, 0.12, 9e5), cover = 0.42 + 20 / w; rig.view = view; rig.size = T.size; rig.eye = T.eye;
    // In the cockpit there is no aircraft to see, so look at a point far ahead of it.
    const at = (v: [number, number, number]) => new THREE.Vector3(...v).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix).x, run = (beside: number) => { rig.beside = beside; for (let i = 0; i < 180; i++) rig.update(1 / 60, cam, ac.s.pos, ac.s.q, ac.s.vel, { x: 0, y: 0, zoom: 1, held: false }, () => 0, 0); return at(view === 'cockpit' ? scale(ac.s.vel, 1000) : sub(ac.s.pos, rig.pos)); };
    const before = run(0), open = run(cover), after = run(0); assert.ok(Math.abs(before) < 0.03, `${before}`); assert.ok(Math.abs(open + cover) < 0.05, `${T.id} ${w}x${h}: at ${open.toFixed(2)}, wanted ${(-cover).toFixed(2)}`); assert.ok(Math.abs(after) < 0.03, `${after}`);
    if (view !== 'chase' && view !== 'free') continue; run(cover); const side = qToMat(ac.s.q).map((r) => r[1]), tip = (k: number) => at(add(sub(ac.s.pos, rig.pos), scale(side as [number, number, number], k * T.wing.half)) as [number, number, number]); assert.ok(tip(1) < 1 - 2 * cover && tip(-1) > -1, `${T.id} ${w}x${h}: wingtips at ${tip(-1).toFixed(2)} and ${tip(1).toFixed(2)}, room from -1 to ${(1 - 2 * cover).toFixed(2)}`);
  }
});
