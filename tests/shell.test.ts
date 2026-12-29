import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { readShell, type Piece } from '../src/render/shell.ts';
import { TYPES } from '../src/sim/types.ts';

const FILES: Record<string, string> = Object.fromEntries(TYPES.map((t) => [t.id, t.id]));
const open = (id: string) => { const b = readFileSync(new URL(`../public/models/${FILES[id]}.glb`, import.meta.url)); return readShell(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, id); };
const box = (list: Piece[]) => { const b = new THREE.Box3(); for (const { g } of list) { const p = new THREE.Vector3(); for (const i of g.index!.array) b.expandByPoint(p.fromBufferAttribute(g.attributes.position, i)); } return b; };

test('every aircraft from a file has its file, and it fits the shape that is flown', () => {
  for (const T of TYPES.filter((t) => t.shell)) {
    const s = open(T.id), body = box(s.still), gear = box(s.gear);
    assert.ok(Math.abs(gear.max.z - T.gear.z) < 0.03, `${T.id} wheels end at ${gear.max.z}, the runway is at ${T.gear.z}`); assert.ok(Math.abs(body.max.x - T.body[0][0]) < 0.6, `${T.id} nose at ${body.max.x}`); assert.ok(Math.abs(body.max.y - T.wing.half) < 0.3 && Math.abs(body.min.y + body.max.y) < 0.05, `${T.id} wing to ${body.max.y}`); assert.ok(body.min.z < -1, 'the fin points up');
  }
});

test('faces look outward after turning the file into our axes', () => {
  for (const id of Object.keys(FILES)) {
    let good = 0, all = 0; const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    for (const { g } of open(id).still) { const p = g.attributes.position, m = g.attributes.normal, x = g.index!; for (let i = 0; i < x.count; i += 3) { a.fromBufferAttribute(p, x.getX(i)); b.fromBufferAttribute(p, x.getX(i + 1)).sub(a); c.fromBufferAttribute(p, x.getX(i + 2)).sub(a); if (b.cross(c).lengthSq() < 1e-12) continue; all++; if (b.dot(n.fromBufferAttribute(m, x.getX(i))) > 0) good++; } }
    assert.ok(good / all > 0.98, `${id}: ${good} of ${all}`);
  }
});

test('the hinges run along the front edge, outward or upward', () => {
  const s = open('narrow'); assert.deepEqual(s.moving.map((m) => m.does).sort(), ['aileron', 'aileron', 'elevator', 'elevator', 'flap', 'flap', 'flap', 'flap', 'rudder']);
  for (const m of s.moving) { assert.ok(Math.abs(m.axis.length() - 1) < 1e-6); const b = box(m.pieces); assert.ok(m.at.x > b.min.x + (b.max.x - b.min.x) * 0.3, 'at the front'); assert.ok(m.does === 'rudder' ? m.axis.z < -0.6 : Math.sign(m.axis.y) === Math.sign(b.min.y + b.max.y), JSON.stringify(m.axis)); } assert.equal(new Set(s.moving.map((m) => Math.sign(Math.round(m.axis.y)))).size, 3, 'left, right and the rudder');
});

test('the Delta has its picture, its moving parts and a light version for far away', () => {
  const s = open('delta'), count = (l: Piece[]) => l.reduce((n, { g }) => n + g.index!.count / 3, 0); assert.equal(s.moving.filter((m) => m.does === 'elevon').length, 8); assert.equal(s.moving.filter((m) => m.does === 'rudder').length, 2);
  assert.ok(count(s.far) < 6000 && count(s.still) > 15000); for (const { g } of [...s.still, ...s.gear, ...s.far]) { const uv = g.attributes.skinUv; assert.equal(uv.count, g.attributes.position.count); for (const v of uv.array) assert.ok(v >= 0 && v <= 1); }
  assert.ok(readFileSync(new URL('../public/models/delta.webp', import.meta.url)).length > 20000);
});

test('a file that is not a model is refused', () => assert.throws(() => readShell(new ArrayBuffer(64), 'delta')));
