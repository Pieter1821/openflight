import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { TYPES } from '../src/sim/types.ts';
import { Lamps, lampShape, litBy, spotsOf } from '../src/render/lights.ts';
import { readShell } from '../src/render/shell.ts';
import { GLOW_LAYER } from '../src/render/shared.ts';

/** Just enough of a page for the paint: a canvas for the names and a picture that never arrives. */
const pen = new Proxy({}, { get: () => () => ({ width: 1 }), set: () => true }), el = () => ({ width: 0, height: 0, style: {}, getContext: () => pen, addEventListener() {}, removeEventListener() {} });
Object.assign(globalThis, { document: { createElement: el, createElementNS: el }, fetch: async (u: string) => new Response(readFileSync(`public${u}`)) });
const { AircraftModel, liteAircraft } = await import('../src/render/aircraftModel.ts');

test('the lights follow the flight by themselves', () => {
  const off = { beacon: false, strobe: false, landing: false, taxi: false }; assert.deepEqual(litBy({ engine: false, taxiing: true, height: 0 }), off); assert.deepEqual(litBy({ engine: true, taxiing: true, height: 0 }), { ...off, beacon: true, taxi: true });
  assert.deepEqual(litBy({ engine: true, taxiing: false, height: 100 }), { beacon: true, strobe: true, landing: true, taxi: false }); assert.deepEqual(litBy({ engine: true, taxiing: false, height: 6000 }), { beacon: true, strobe: true, landing: false, taxi: false }, 'landing lights go off above 10,000 ft');
});

/** Every point of the drawn shape, moving parts left out. */
const shape = (id: string): THREE.BufferAttribute => { const d = readFileSync(new URL(`../public/models/${id}.glb`, import.meta.url)), s = readShell(d.buffer.slice(d.byteOffset, d.byteOffset + d.length) as ArrayBuffer, id), all: number[] = []; for (const { g } of s.still) for (const v of g.attributes.position.array) all.push(v); return new THREE.BufferAttribute(new Float32Array(all), 3); };
for (const T of TYPES) test(`${T.id}: every light sits on the aircraft, red on the left and green on the right`, () => {
  const p = shape(T.id), s = spotsOf(T, p), box = new THREE.Box3().setFromBufferAttribute(p), far = (a: number[]) => { let d = Infinity; for (let i = 0; i < p.count; i++) d = Math.min(d, Math.hypot(p.getX(i) - a[0], p.getY(i) - a[1], p.getZ(i) - a[2])); return d; };
  assert.ok(s.left[1] < -T.wing.half * 0.85 && s.right[1] > T.wing.half * 0.85, 'on the wingtips'); assert.ok(Math.abs(s.left[1] + s.right[1]) < 0.3); assert.ok(s.tail[0] < box.min.x + T.size * 1.6 && Math.abs(s.tail[1]) < 0.5);
  for (const [name, at] of [['left', s.left], ['right', s.right], ['tail', s.tail], ...s.beacons.map((b, i) => [`beacon ${i}`, b]), ...s.landing.map((b, i) => [`landing light ${i}`, b])] as [string, number[]][]) assert.ok(far(at) < 0.08, `${name} floats ${far(at).toFixed(2)} m away`);
  assert.equal(s.beacons.length, T.deck || T.combat ? 2 : 1); assert.ok(s.landing[0][1] < -0.5 && s.landing[1][1] > 0.5, 'one landing light in each wing'); const g = lampShape(T, s), n = g.attributes.position.count; assert.equal(n, 3 + s.beacons.length + 2 + 2 + 1); for (const a of Object.values(g.attributes)) { assert.equal(a.count, n); for (const v of a.array) assert.ok(Number.isFinite(v)); }
});

test('near and far aircraft carry the same lights in one draw, and give their paint back', () => {
  for (let k = 0; k < TYPES.length; k++) {
    const m = new AircraftModel(k, 0), found: THREE.Points[] = []; m.group.traverse((o) => { if (o instanceof THREE.Points) found.push(o); }); assert.equal(found.length, 1, TYPES[k].id); assert.ok(found[0].layers.isEnabled(GLOW_LAYER) && !found[0].layers.isEnabled(0)); let gone = 0; (found[0].material as THREE.Material).addEventListener('dispose', () => gone++); m.dispose(); assert.equal(gone, 1);
    const lite = liteAircraft(k, 0); assert.equal(lite.children.filter((o) => o instanceof THREE.Points).length, 1); lite.lamps.dispose(); assert.equal(lite.children.length, 0);
  }
  const s = lampShape(TYPES[0], { left: [0, -5, 0], right: [0, 5, 0], tail: [-4, 0, 0], beacons: [[-4, 0, -1]], landing: [[1, -2, 0], [1, 2, 0]], taxi: [2, 0, 1] }), a = new Lamps(TYPES[0], s), b = new Lamps(TYPES[0], s), beat = (l: Lamps) => (l.mesh.material as THREE.RawShaderMaterial).uniforms.uSelf.value.x as number; assert.notEqual(beat(a), beat(b), 'a busy field must not blink as one');
});
