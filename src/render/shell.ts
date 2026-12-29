import * as THREE from 'three';

/** Which paint a material of the file gets. The names are those of our own aircraft, so liveries, night and haze work the same. */
export type Coat = 'body' | 'fin' | 'dark' | 'grey' | 'tyre' | `skin-${'fuselage' | 'fin' | 'wing' | 'paint' | 'metal' | 'rough' | 'glass' | 'pod'}`;
type Control = 'aileron' | 'elevator' | 'rudder' | 'elevon' | 'flap' | 'tailplane';
const SKIN: Coat[] = ['skin-fuselage', 'skin-fin', 'skin-wing', 'skin-paint', 'skin-metal', 'skin-rough', 'skin-glass', 'skin-pod'];
interface Source { file: string; /** Metres to move the file forward, so its balance point is ours. */ ahead: number; coats: Coat[]; /** Parts that move, by their name in the file: what they answer to. */ hinged?: Record<string, Control>; /** Metres to move it down, so its wheels stand where ours do. */ down?: number; /** Its own picture, for a detailed aircraft. */ picture?: string; /** The propeller: distance forward, distance down and radius, in metres. */ hub?: [number, number, number] }
/** A file that was already turned into our measurements. */
const fitted = (id: string, hinged: Record<string, Control>, hub?: Source['hub']): Source => ({ file: `/models/${id}.glb`, picture: `/models/${id}.webp`, ahead: 0, coats: SKIN, hinged, hub });
/** Aircraft drawn from a model file. Who made them, and under which licence, is in public/models/LICENSE.txt. */
const SOURCES: Record<string, Source> = {
  tourer: fitted('tourer', { aileron: 'aileron', flap_0: 'flap', elevator: 'tailplane', rudder: 'rudder' }, [2.22, 0.162, 0.8]),
  bush: fitted('bush', { aileron: 'aileron', flap_0: 'flap', elevator: 'elevator', rudder: 'rudder' }, [2.16, -0.1, 0.92]),
  aerobat: fitted('aerobat', { aileron: 'aileron', elevator: 'elevator', rudder: 'rudder' }, [1.92, -0.134, 1.03]),
  jet: fitted('jet', { aileron: 'aileron', elevator: 'tailplane', rudder: 'rudder' }),
  airliner: fitted('airliner', { aileron: 'aileron', flap_0: 'flap', flap_1: 'flap', elevator: 'elevator', rudder: 'rudder' }),
  swift: fitted('swift', { aileron: 'aileron', flap_0: 'flap', elevator: 'elevator', rudder: 'rudder' }, [4.446, 0.118, 1.18]),
  delta: { file: '/models/delta.glb', picture: '/models/delta.webp', ahead: 4.85, down: 5.5, coats: SKIN, hinged: { elevon_0: 'elevon', elevon_1: 'elevon', elevon_2: 'elevon', elevon_3: 'elevon', rudder_0: 'rudder', rudder_1: 'rudder' } },
  narrow: { file: '/models/narrow.glb', picture: '/models/narrow.webp', ahead: -2.87, down: 3.6, coats: SKIN, hinged: { aileron: 'aileron', elevator: 'elevator', rudder: 'rudder', flap_0: 'flap', flap_1: 'flap' } },
};
export interface Piece { coat: Coat; g: THREE.BufferGeometry }
export interface Shell { still: Piece[]; gear: Piece[]; prop: Piece[]; glass: Piece[]; hub?: [number, number, number]; /** The whole aircraft with few triangles, to show from far away. */ far: Piece[]; moving: { does: Control; at: THREE.Vector3; axis: THREE.Vector3; pieces: Piece[] }[] }

interface Gltf { nodes: { name: string; mesh?: number; translation?: number[]; scale?: number[] }[]; meshes: { primitives: { material: number; indices?: number; attributes: Record<string, number> }[] }[]; accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[]; bufferViews: { byteOffset?: number; byteStride?: number }[] }
/** Reads the simple files we ship: one buffer, no turned parts. The file has x right, y up and its nose towards -z; ours has x forward, y right and z down. */
export function readShell(data: ArrayBuffer, id: string): Shell {
  const { ahead, down = 0, coats, hinged = {}, hub } = SOURCES[id], view = new DataView(data); if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) throw new Error('Not a model file');
  const size = view.getUint32(12, true), j = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, size))) as Gltf, base = 28 + size;
  const list = (i: number): ArrayLike<number> => { const a = j.accessors[i], from = base + (j.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0), n = a.count * (a.type === 'VEC3' ? 3 : 1); return a.componentType === 5126 ? new Float32Array(data.slice(from, from + n * 4)) : a.componentType === 5125 ? new Uint32Array(data.slice(from, from + n * 4)) : new Uint16Array(data.slice(from, from + n * 2)); };
  /** Detailed files keep their numbers small: whole numbers that stand for a part of the range. */
  const real = (i: number, k: number): ArrayLike<number> => { const a = j.accessors[i], v = j.bufferViews[a.bufferView]; if (a.componentType === 5126) return list(i); const from = base + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), byte = a.componentType === 5120, step = v.byteStride ?? k * (byte ? 1 : 2), o = new Float32Array(a.count * k); for (let n = 0; n < a.count; n++) for (let c = 0; c < k; c++) { const at = from + n * step + c * (byte ? 1 : 2); o[n * k + c] = byte ? view.getInt8(at) / 127 : view.getUint16(at, true) / 65535; } return o; };
  const turn = (v: ArrayLike<number>, by = 0, low = 0, [mx, my, mz]: number[] = [0, 0, 0], [sx, sy, sz]: number[] = [1, 1, 1]) => { const o = new Float32Array(v.length); for (let i = 0; i < v.length; i += 3) { o[i] = by - v[i + 2] * sz - mz; o[i + 1] = v[i] * sx + mx; o[i + 2] = low - v[i + 1] * sy - my; } return new THREE.BufferAttribute(o, 3); };
  const out: Shell = { still: [], gear: [], prop: [], glass: [], far: [], moving: [], hub };
  for (const node of j.nodes) {
    if (node.mesh === undefined) continue;
    const pieces = j.meshes[node.mesh].primitives.map((p): Piece => { const g = new THREE.BufferGeometry(); g.setAttribute('position', turn(real(p.attributes.POSITION, 3), ahead, down, node.translation, node.scale)); g.setAttribute('normal', turn(real(p.attributes.NORMAL, 3))); if (p.attributes.TEXCOORD_0 !== undefined) g.setAttribute('skinUv', new THREE.BufferAttribute(real(p.attributes.TEXCOORD_0, 2) as Float32Array<ArrayBuffer>, 2)); if (p.indices !== undefined) g.setIndex(Array.from(list(p.indices))); return { coat: coats[p.material], g }; });
    const does = hinged[node.name]; if (node.name === 'gear' || node.name === 'far' || node.name === 'prop' || node.name === 'glass') out[node.name].push(...pieces); else if (!does) out.still.push(...pieces); else for (const side of does === 'rudder' ? [0] : [-1, 1]) out.moving.push(hinge(does, side, pieces));
  }
  return out;
}
/** Cuts out one side of a control surface and finds its hinge: the line along its front edge. */
function hinge(does: Control, side: number, pieces: Piece[]): Shell['moving'][number] {
  const cut = pieces.map(({ coat, g }) => { const p = g.attributes.position, idx = g.index ? Array.from(g.index.array) : Array.from({ length: p.count }, (_, i) => i), keep: number[] = []; for (let i = 0; i < idx.length; i += 3) if (!side || Math.sign(p.getY(idx[i]) + p.getY(idx[i + 1]) + p.getY(idx[i + 2])) === side) keep.push(idx[i], idx[i + 1], idx[i + 2]); const c = g.clone(); c.setIndex(keep); return { coat, g: c }; });
  const points = cut.flatMap(({ g }) => Array.from(g.index!.array, (i) => new THREE.Vector3().fromBufferAttribute(g.attributes.position, i))), along = (v: THREE.Vector3) => (side ? Math.abs(v.y) : -v.z), span = points.map(along), lo = Math.min(...span), hi = Math.max(...span);
  const front = (near: number) => points.filter((v) => Math.abs(along(v) - near) < (hi - lo) * 0.08).reduce((a, b) => (b.x > a.x ? b : a)).clone(), at = front(lo), end = front(hi); if (!side) at.y = end.y = 0; if (does === 'tailplane') { const xs = points.map((v) => v.x); at.x = end.x = Math.min(...xs) * 0.45 + Math.max(...xs) * 0.55; end.z = at.z; } const axis = end.sub(at).normalize(); return { does, at, axis, pieces: cut };
}

const pictures = new Map<string, { value: THREE.Texture | null }>();
/** The picture that belongs to a detailed aircraft. Null for the others. It fills in once the picture is here. */
export function pictureFor(id: string): { value: THREE.Texture | null } | null {
  const url = SOURCES[id]?.picture; if (!url) return null; let p = pictures.get(id); if (p) return p; pictures.set(id, (p = { value: null })); const blank = new THREE.DataTexture(new Uint8Array([232, 232, 228, 255]), 1, 1); blank.colorSpace = THREE.SRGBColorSpace; blank.needsUpdate = true; p.value = blank;
  const to = p; new THREE.TextureLoader().load(url, (t) => { t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 8; to.value = t; }); return p;
}

const held = new Map<string, Promise<Shell | null>>();
/** The drawn aircraft for a type, fetched once. Null when the type is built in code, or when the file does not arrive: then the built one stays. */
export function shellFor(id: string): Promise<Shell | null> {
  let p = held.get(id); if (!p) held.set(id, (p = SOURCES[id] ? fetch(SOURCES[id].file).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`)))).then((d) => readShell(d, id)).catch(() => { held.delete(id); return null; }) : Promise.resolve(null))); return p;
}
