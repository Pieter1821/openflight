import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';

/** Just enough of a page for the paint: a canvas for the names and a picture that never arrives. */
const pen = new Proxy({}, { get: () => () => ({ width: 1 }), set: () => true }), el = () => ({ width: 0, height: 0, style: {}, getContext: () => pen, addEventListener() {}, removeEventListener() {} });
Object.assign(globalThis, { document: { createElement: el, createElementNS: el }, fetch: async (u: string) => new Response(await readFile(`public${u}`)) });
const { AircraftModel } = await import('../src/render/aircraftModel.ts'), { Traffic } = await import('../src/net/traffic.ts'), { TYPES } = await import('../src/sim/types.ts'), { shellFor } = await import('../src/render/shell.ts');

/** Everything on the graphics chip that hangs below this object, and which of it has been freed. */
function watch(o: THREE.Object3D) { const mats = new Set<THREE.Material>(), geos = new Set<THREE.BufferGeometry>(), freed = new Set<unknown>(); o.traverse((m) => { if (!(m instanceof THREE.Mesh)) return; mats.add(m.material as THREE.Material); geos.add(m.geometry); }); for (const x of [...mats, ...geos]) (x as THREE.EventDispatcher<{ dispose: object }>).addEventListener('dispose', () => freed.add(x)); return { mats, geos, freed }; }

for (const [kind, T] of TYPES.entries()) test(`${T.name}: swapping it for another aircraft frees its paint and its own shapes`, async () => {
  await shellFor(T.id); const a = new AircraftModel(kind, 0, true), b = new AircraftModel(kind, 1, true); a.addPanel(new THREE.Texture()); await new Promise((r) => setTimeout(r, 0)); const w = watch(a.group), other = watch(b.group), scene = new THREE.Group().add(a.group);
  a.dispose(); a.dispose(); assert.equal(scene.children.length, 0); assert.equal(a.group.children.length, 0); const kept = [...w.mats].filter((m) => !w.freed.has(m)); assert.ok(kept.every((m) => other.mats.has(m)), `${kept.length} materials left behind`);
  for (const g of w.geos) assert.equal(w.freed.has(g), !other.geos.has(g), 'a shape of its own stays, or a shared one went'); assert.equal(other.freed.size, [...other.mats, ...other.geos].filter((x) => w.freed.has(x)).length); assert.ok([...other.mats].every((m) => !other.freed.has(m)), 'the other aircraft lost its paint');
});
test('an aircraft that is gone before its file arrives stays gone', async () => { const m = new AircraftModel(0, 0, true); m.dispose(); await shellFor('tourer'); await new Promise((r) => setTimeout(r, 0)); assert.equal(m.group.children.length, 0); });
test('a pilot who leaves takes their paint along, unless someone else wears it', () => {
  Object.assign(globalThis, { innerWidth: 800, innerHeight: 600 }); const t = new Traffic(), cam = new THREE.PerspectiveCamera(), s = { vel: [60, 0, 0], flaps: 0, aileron: 0, elevator: 0, rudder: 0, throttle: 0.5, ground: false }, pilot = (id: number, far: number) => ({ id, name: 'P', livery: 16 + 0x123456, kind: 1, pos: [6.4e6 + far, 0, 0], q: [1, 0, 0, 0], s, tier: 0 }), others = new Map<number, unknown>([[1, pilot(1, 300)], [2, pilot(2, 9000)]]), go = () => t.update({ others } as never, [6.4e6 - 500, 0, 0], 5, [6.4e6, 0, 0], cam, 0.016);
  go(); assert.equal(t.group.children.length, 2); const lite = t.group.children.find((o) => o instanceof THREE.Mesh) as THREE.Mesh, paint = lite.material as THREE.Material; let freed = 0; paint.addEventListener('dispose', () => freed++);
  others.delete(1); go(); assert.equal(t.group.children.length, 1); assert.equal(freed, 0, 'still worn by the other pilot'); others.delete(2); go(); assert.equal(t.group.children.length, 0); assert.equal(freed, 1);
});
