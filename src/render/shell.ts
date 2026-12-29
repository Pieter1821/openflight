import * as THREE from 'three';

/** Which paint a material of the file gets. The names are those of our own aircraft, so liveries, night and haze work the same. */
export type Coat = 'body' | 'fin' | 'dark' | 'grey' | 'tyre';
interface Source { file: string; /** Metres to move the file forward, so its balance point is ours. */ ahead: number; coats: Coat[]; /** Parts that move, by their name in the file: what they answer to. */ hinged?: Record<string, 'aileron' | 'elevator' | 'rudder'> }
/** Aircraft drawn from a model file. Both files are by Zuujis, under CC0: see public/models/LICENSE.txt. */
const SOURCES: Record<string, Source> = {
  delta: { file: '/models/concorde.glb', ahead: 3.2, coats: ['body', 'fin', 'dark', 'grey', 'dark', 'tyre'] },
  narrow: { file: '/models/a320.glb', ahead: 2.7, coats: ['body', 'fin', 'grey', 'dark', 'dark', 'tyre'], hinged: { tailplane_control: 'elevator', fin_control: 'rudder' } },
};
export interface Piece { coat: Coat; g: THREE.BufferGeometry }
export interface Shell { still: Piece[]; gear: Piece[]; moving: { does: 'aileron' | 'elevator' | 'rudder'; at: THREE.Vector3; axis: THREE.Vector3; pieces: Piece[] }[] }

interface Gltf { nodes: { name: string; mesh?: number }[]; meshes: { primitives: { material: number; indices?: number; attributes: Record<string, number> }[] }[]; accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[]; bufferViews: { byteOffset?: number }[] }
/** Reads the simple files we ship: one buffer, no stretched or turned parts, no pictures. The file has x right, y up and its nose towards -z; ours has x forward, y right and z down. */
export function readShell(data: ArrayBuffer, id: string): Shell {
  const { ahead, coats, hinged = {} } = SOURCES[id], view = new DataView(data); if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) throw new Error('Not a model file');
  const size = view.getUint32(12, true), j = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, size))) as Gltf, base = 28 + size;
  const list = (i: number): ArrayLike<number> => { const a = j.accessors[i], from = base + (j.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0), n = a.count * (a.type === 'VEC3' ? 3 : 1); return a.componentType === 5126 ? new Float32Array(data.slice(from, from + n * 4)) : a.componentType === 5125 ? new Uint32Array(data.slice(from, from + n * 4)) : new Uint16Array(data.slice(from, from + n * 2)); };
  const turn = (v: ArrayLike<number>, by: number) => { const o = new Float32Array(v.length); for (let i = 0; i < v.length; i += 3) { o[i] = by - v[i + 2]; o[i + 1] = v[i]; o[i + 2] = -v[i + 1]; } return new THREE.BufferAttribute(o, 3); };
  const out: Shell = { still: [], gear: [], moving: [] };
  for (const node of j.nodes) {
    if (node.mesh === undefined) continue;
    const pieces = j.meshes[node.mesh].primitives.map((p): Piece => { const g = new THREE.BufferGeometry(); g.setAttribute('position', turn(list(p.attributes.POSITION), ahead)); g.setAttribute('normal', turn(list(p.attributes.NORMAL), 0)); if (p.indices !== undefined) g.setIndex(Array.from(list(p.indices))); return { coat: coats[p.material], g }; });
    const does = hinged[node.name]; if (node.name === 'gear') out.gear.push(...pieces); else if (!does) out.still.push(...pieces); else for (const side of does === 'rudder' ? [0] : [-1, 1]) out.moving.push(hinge(does, side, pieces));
  }
  return out;
}
/** Cuts out one side of a control surface and finds its hinge: the line along its front edge. */
function hinge(does: 'aileron' | 'elevator' | 'rudder', side: number, pieces: Piece[]): Shell['moving'][number] {
  const cut = pieces.map(({ coat, g }) => { const p = g.attributes.position, idx = g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i), keep: number[] = []; for (let i = 0; i < idx.length; i += 3) if (!side || Math.sign(p.getY(idx[i]) + p.getY(idx[i + 1]) + p.getY(idx[i + 2])) === side) keep.push(idx[i], idx[i + 1], idx[i + 2]); const c = g.clone(); c.setIndex(keep); return { coat, g: c }; });
  const points = cut.flatMap(({ g }) => Array.from(g.index!.array, (i) => new THREE.Vector3().fromBufferAttribute(g.attributes.position, i))), along = (v: THREE.Vector3) => (side ? Math.abs(v.y) : -v.z), span = points.map(along), lo = Math.min(...span), hi = Math.max(...span);
  const front = (near: number) => points.filter((v) => Math.abs(along(v) - near) < (hi - lo) * 0.08).reduce((a, b) => (b.x > a.x ? b : a)).clone(), at = front(lo), end = front(hi); if (!side) at.y = end.y = 0; const axis = end.sub(at).normalize(); return { does, at, axis, pieces: cut };
}

const held = new Map<string, Promise<Shell | null>>();
/** The drawn aircraft for a type, fetched once. Null when the type is built in code, or when the file does not arrive: then the built one stays. */
export function shellFor(id: string): Promise<Shell | null> {
  let p = held.get(id); if (!p) held.set(id, (p = SOURCES[id] ? fetch(SOURCES[id].file).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`)))).then((d) => readShell(d, id)).catch(() => { held.delete(id); return null; }) : Promise.resolve(null))); return p;
}
