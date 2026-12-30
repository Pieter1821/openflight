/**
 * Makes src/world/heathrow.json, the real buildings of Heathrow, from "London heathrow [LHR] 3D Model" by L2lilboy- (CC BY 4.0).
 * Only the shapes and heights of the buildings inside the airport are used, not the ground picture in the file.
 * Get https://sketchfab.com/3d-models/london-heathrow-lhr-3d-model-1fed3793e2f94d6c9b22805b568119d1 as GLB, then: node tools/site.ts <file.glb>
 */
import { readFileSync, writeFileSync } from 'node:fs';

type P = [number, number];
/** Where the middle of the model lies, found by laying it over OpenStreetMap: 216 large buildings match within 2.3 m. In metres on the web map. */
const ORIGIN: P = [19985674.4, 13332474.3], AROUND = 40075016.686, UNITS = 2 ** 14 * 4096, FINE = 2;
/** The fence, roughly: latitude and longitude. What stands outside comes from the map, like in every other city. */
const FENCE: P[] = [[51.4814, -0.4945], [51.4814, -0.42], [51.4735, -0.4155], [51.466, -0.425], [51.4595, -0.4375], [51.4563, -0.445], [51.4563, -0.452], [51.4588, -0.4765], [51.4622, -0.482], [51.4625, -0.4935], [51.469, -0.496], [51.477, -0.495]];
const web = (lat: number, lon: number): P => [(lon / 360 + 0.5) * AROUND, (0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * AROUND], fence = FENCE.map(([a, o]) => web(a, o)), real = Math.cos((51.471 * Math.PI) / 180);
const inside = ([x, y]: P): boolean => { let is = false; for (let i = 0, j = fence.length - 1; i < fence.length; j = i++) { const a = fence[i], b = fence[j]; if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) is = !is; } return is; };
const area = (r: P[]): number => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };

const file = readFileSync(process.argv[2]), length = file.readUInt32LE(12), bin = file.subarray(28 + length);
interface Gltf { scenes: { nodes: number[] }[]; nodes: { mesh?: number; children?: number[]; matrix?: number[]; rotation?: number[]; scale?: number[]; translation?: number[] }[]; meshes: { primitives: { attributes: { POSITION: number }; indices: number; material: number }[] }[]; accessors: { bufferView: number; byteOffset?: number; count: number; type: string; componentType: number }[]; bufferViews: { byteOffset?: number; byteStride?: number }[]; materials: { pbrMetallicRoughness?: { baseColorTexture?: unknown } }[] }
const g = JSON.parse(file.toString('utf8', 20, 20 + length)) as Gltf;
const times = (a: number[], b: number[]): number[] => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[(i >> 2) * 4 + k], 0));
const local = (n: Gltf['nodes'][number]): number[] => { if (n.matrix) return n.matrix; const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], s = n.scale ?? [1, 1, 1], t = n.translation ?? [0, 0, 0]; return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, ...t, 1]; };
const read = (i: number): number[] => { const a = g.accessors[i], v = g.bufferViews[a.bufferView], k = a.type === 'VEC3' ? 3 : 1, size = a.componentType === 5123 ? 2 : 4, step = v.byteStride ?? k * size, from = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), out: number[] = []; for (let j = 0; j < a.count; j++) for (let c = 0; c < k; c++) { const at = from + j * step + c * size; out.push(a.componentType === 5126 ? bin.readFloatLE(at) : size === 2 ? bin.readUInt16LE(at) : bin.readUInt32LE(at)); } return out; };

const made: number[][][] = []; let count = 0;
const roofs = (pos: number[], index: number[]): void => {
  const key = (j: number) => `${Math.round(pos[j * 3] * 20)},${Math.round(pos[j * 3 + 2] * 20)},${Math.round(pos[j * 3 + 1] * 20)}`, tri: [number, number, number][] = [];
  for (let t = 0; t < index.length; t += 3) { const [a, b, c] = [index[t], index[t + 1], index[t + 2]], y = [a, b, c].map((j) => pos[j * 3 + 1]); if (Math.max(...y) - Math.min(...y) < 0.02 && y[0] > 0.05) { const s = (pos[b * 3] - pos[a * 3]) * (pos[c * 3 + 2] - pos[a * 3 + 2]) - (pos[c * 3] - pos[a * 3]) * (pos[b * 3 + 2] - pos[a * 3 + 2]); tri.push(s > 0 ? [a, b, c] : [a, c, b]); } }
  // Triangles that share an edge belong to one roof.
  const up = tri.map((_, i) => i), find = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, seen = new Map<string, number>(); tri.forEach((t, i) => { for (let e = 0; e < 3; e++) { const a = key(t[e]), b = key(t[(e + 1) % 3]), k = a < b ? `${a}|${b}` : `${b}|${a}`, o = seen.get(k); if (o === undefined) seen.set(k, i); else up[find(i)] = find(o); } });
  const groups = new Map<number, typeof tri>(); tri.forEach((t, i) => { const r = find(i); groups.set(r, [...(groups.get(r) ?? []), t]); });
  for (const G of groups.values()) {
    // Edges used once are the outline. Following them gives the outside, and any courtyard the other way round.
    const next = new Map<string, Set<string>>(); for (const t of G) for (let e = 0; e < 3; e++) { const a = key(t[e]), b = key(t[(e + 1) % 3]); if (next.get(b)?.has(a)) next.get(b)!.delete(a); else next.set(a, (next.get(a) ?? new Set()).add(b)); }
    const rings: P[][] = []; for (;;) { const s = [...next].find(([, v]) => v.size); if (!s) break; let at = s[0]; const ring: P[] = []; do { const v: Set<string> | undefined = next.get(at); if (!v?.size) break; const to: string = v.values().next().value!; v.delete(to); const [x, y] = at.split(','); ring.push([ORIGIN[0] + Number(x) / 20, ORIGIN[1] + Number(y) / 20]); at = to; } while (at !== s[0]); if (ring.length > 2) rings.push(ring); }
    rings.sort((p, q) => Math.abs(area(q)) - Math.abs(area(p))); if (!rings.length) continue; count++; const r = rings[0], mid = r.reduce<P>((s, p) => [s[0] + p[0] / r.length, s[1] + p[1] / r.length], [0, 0]); if (!inside(mid)) continue;
    // Twenty metres is what the model gives a building of unknown height. That suits a terminal, not a shed or the end of a walkway.
    const m2 = area(r) * real * real, h0 = pos[G[0][0] * 3 + 1], h = Math.abs(h0 - 20) > 0.01 ? h0 : m2 < 150 ? 5 : m2 < 600 ? 7 : m2 < 2500 ? 10 : m2 < 12000 ? 14 : 20; if (m2 < 12) continue;
    const put = (size: number, top: number, low: number) => made.push([low ? [top, low] : [top], ...rings.map((q) => { let x = 0, y = 0; return q.flatMap((w) => { const p = [mid[0] + (w[0] - mid[0]) * size, mid[1] + (w[1] - mid[1]) * size], u = Math.round((p[0] / AROUND) * UNITS * FINE), v = Math.round((p[1] / AROUND) * UNITS * FINE), d = [u - x, v - y]; x = u; y = v; return d; }); })]);
    // The control tower is one thick block in the model. In real life it is a slim mast with the cab on top.
    if (h > 80) { put(0.26, h - 12, 0); put(0.55, Math.round(h * 10) / 10, Math.round(h - 12)); } else put(1, Math.round(h * 10) / 10, 0);
  }
};
const walk = (i: number, m: number[]): void => { const n = g.nodes[i], M = times(m, local(n)); if (n.mesh !== undefined) for (const p of g.meshes[n.mesh].primitives) { if (g.materials[p.material]?.pbrMetallicRoughness?.baseColorTexture) continue; const q = read(p.attributes.POSITION), w = q.slice(); for (let j = 0; j < q.length; j += 3) for (let r = 0; r < 3; r++) w[j + r] = M[r] * q[j] + M[4 + r] * q[j + 1] + M[8 + r] * q[j + 2] + M[12 + r]; roofs(w, read(p.indices)); } for (const c of n.children ?? []) walk(c, M); };
for (const r of g.scenes[0].nodes) walk(r, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const text = JSON.stringify({ about: 'Buildings of Heathrow: height in metres, then the outline and any courtyards as steps on the web map. From "London heathrow [LHR] 3D Model" by L2lilboy- (CC BY 4.0). Shapes (c) OpenStreetMap contributors (ODbL).', fine: FINE, fence: fence.map((p) => p.map((v) => Math.round((v / AROUND) * UNITS))), buildings: made });
writeFileSync(new URL('../src/world/heathrow.json', import.meta.url), text); console.log(`${count} buildings in the model, ${made.length} inside the fence, ${(text.length / 1024).toFixed(0)} kB`);
