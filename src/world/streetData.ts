import { clamp, lerp, llaToEcef, nedBasis, smoothstep, type V3 } from '../sim/geo.ts';
import { EARTH_AROUND, latOf, lonOf, mercX, mercY } from './tiles.ts';

/** The lights of towns, worked out from the roads on the map. Nothing in here needs a canvas or a graphics chip. */
export const UNITS = 4096;
/** Close by every street has its lamps. Far away, and from high up, the main roads and the outline of the town are enough. */
export const NEAR_Z = 12, FAR_Z = 9;
interface P { x: number; y: number }
/** `kind` is 0 for a motorway up to 5 for a small street. */
export interface Road { line: P[]; kind: number }
const KINDS: Record<string, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, minor: 5, busway: 5 };
/** What is needed of a piece of the map, so tests can bring their own. */
export interface Layer { length: number; feature(i: number): { type: number; properties: Record<string, unknown>; loadGeometry(): P[][] } }
export function roadsOf(layer: Layer | undefined): Road[] {
  const out: Road[] = []; for (let i = 0; i < (layer?.length ?? 0); i++) { const f = layer!.feature(i), kind = KINDS[String(f.properties.class)]; if (f.type !== 2 || kind === undefined || f.properties.brunnel === 'tunnel') continue; for (const line of f.loadGeometry()) if (line.length > 1) out.push({ line, kind }); } return out;
}
const BUILT = new Set(['residential', 'suburb', 'neighbourhood', 'quarter', 'commercial', 'retail', 'industrial', 'university', 'hospital', 'stadium']);
export function townsOf(layer: Layer | undefined): P[][][] { const out: P[][][] = []; for (let i = 0; i < (layer?.length ?? 0); i++) { const f = layer!.feature(i); if (f.type === 3 && BUILT.has(String(f.properties.class))) out.push(f.loadGeometry()); } return out; }

/** What colour the player wants them: as in most cities, or mostly one of the two. */
export const HUE_NAMES = ['real', 'warm', 'white'] as const;
export type Hue = (typeof HUE_NAMES)[number];
export const noise = (a: number, b: number): number => { let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Kilometres that one piece of the map is wide. */
export const wideOf = (z: number, y: number): number => (EARTH_AROUND * Math.cos(latOf((y + 0.5) / 2 ** z))) / 2 ** z / 1000;

/** How built up each square of a piece is, 0 to 1. Streets close together make a town, whatever the map calls the land. Areas that are marked as one count as well. */
export interface Built { n: number; data: Float32Array }
export function builtUp(roads: Road[], towns: P[][][], z: number, wide: number): Built {
  const n = z >= NEAR_Z ? 64 : 128, cell = UNITS / n, km = wide / UNITS, raw = new Float32Array(n * n), data = new Float32Array(n * n), area = (wide / n) ** 2, [from, to] = z >= NEAR_Z ? [3.2, 9] : [0.75, 2.1];
  for (const { line } of roads) for (let i = 1; i < line.length; i++) { const a = line[i - 1], b = line[i], l = Math.hypot(b.x - a.x, b.y - a.y), m = Math.max(1, Math.ceil(l / (cell / 2))); for (let k = 0; k < m; k++) { const t = (k + 0.5) / m, x = Math.floor(lerp(a.x, b.x, t) / cell), y = Math.floor(lerp(a.y, b.y, t) / cell); if (x >= 0 && y >= 0 && x < n && y < n) raw[y * n + x] += (l * km) / m / area; } }
  const mask = new Float32Array(n * n); for (const rings of towns) fill(rings, n, cell, mask);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let s = 0, w = 0; for (let j = Math.max(0, y - 1); j <= Math.min(n - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(n - 1, x + 1); i++) { const k = i === x && j === y ? 2 : 1; s += raw[j * n + i] * k; w += k; } data[y * n + x] = Math.max(smoothstep(from, to, s / w), mask[y * n + x] * (z >= NEAR_Z ? 0.35 : 0.7)); }
  return { n, data };
}
/** Marks the squares whose middle lies inside a shape. Holes stay empty. */
export function fill(rings: P[][], n: number, cell: number, mask: Float32Array): void {
  for (let j = 0; j < n; j++) { const y = (j + 0.5) * cell, cuts: number[] = []; for (const r of rings) for (let i = 0, k = r.length - 1; i < r.length; k = i++) { const a = r[i], b = r[k]; if (a.y > y !== b.y > y) cuts.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)); } cuts.sort((a, b) => a - b); for (let c = 0; c + 1 < cuts.length; c += 2) for (let i = Math.max(0, Math.ceil(cuts[c] / cell - 0.5)); i < n && (i + 0.5) * cell < cuts[c + 1]; i++) mask[j * n + i] = 1; }
}
/** Smooth between the squares. */
export function builtAt(b: Built, x: number, y: number): number {
  const u = clamp((x / UNITS) * b.n - 0.5, 0, b.n - 1.001), v = clamp((y / UNITS) * b.n - 0.5, 0, b.n - 1.001), i = u | 0, j = v | 0, s = u - i, t = v - j, k = j * b.n + i, d = b.data; return lerp(lerp(d[k], d[k + 1], s), lerp(d[k + b.n], d[k + b.n + 1], s), t);
}
/** Each part of a town has its own kind of lamps: the old orange ones or the new white ones. Same answer for the lamp and for its light on the ground. */
export function whiteAt(X: number, Y: number, z: number): number { const k = 2 ** (14 - z), x = Math.floor(X * k), y = Math.floor(Y * k); return 0.2 + 0.6 * noise(x, y); }

/** One light, in units of its piece of the map. `tone` is 0 for orange up to 1 for white. */
export interface Light { x: number; y: number; h: number; tone: number; k: number; /** 0 a street lamp, 1 a light at a house, 2 a coloured sign. */ kind: number; seed: number }
/* Metres between lamps, how far beside the road they stand, how bright they are, and how high. */
const LAMPS = [[44, 13, 1.25, 11], [44, 11, 1.2, 11], [36, 8, 1.1, 9], [36, 7, 1, 9], [38, 6, 0.85, 8], [44, 5, 0.65, 6]];
/** All lights of a piece, in an order without pattern: whoever draws only the first half gets half of them everywhere. */
export function lightsOf(roads: Road[], built: Built, z: number, x: number, y: number, most = 70000): Light[] {
  const near = z >= NEAR_Z, wide = wideOf(z, y) * 1000, unit = wide / UNITS, out: Light[] = []; let n = 0;
  const put = (u: number, v: number, h: number, tone: number, k: number, kind: number, seed: number) => { if (u >= 0 && v >= 0 && u < UNITS && v < UNITS) out.push({ x: u, y: v, h, tone, k, kind, seed }); };
  const tone = (u: number, v: number, s: number, more: number) => (s < whiteAt(x + u / UNITS, y + v / UNITS, z) + more ? 0.78 + 0.22 * noise(n, 7) : 0.2 * noise(n, 8));
  for (const { line, kind } of roads) {
    const [gap0, out0, power, high] = LAMPS[kind], gap = (near ? gap0 : 170 + 25 * kind) / unit; let left = gap * (0.2 + 0.6 * noise(line[0].x + x * 31, line[0].y + y * 17)), side = 1;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], l = Math.hypot(b.x - a.x, b.y - a.y); if (!l) continue; const dx = (b.x - a.x) / l, dy = (b.y - a.y) / l; let at = left;
      for (; at < l; at += gap) {
        n++; const u = a.x + dx * at, v = a.y + dy * at, B = builtAt(built, u, v), s1 = noise(Math.round(u * 4) + x * UNITS, Math.round(v * 4) + y * UNITS), s2 = (s1 * 7919) % 1, s3 = (s1 * 104729) % 1; side = -side;
        if (s1 < smoothstep(0.05, 0.6, B)) put(u - dy * side * (near ? out0 / unit : 0), v + dx * side * (near ? out0 / unit : 0), near ? high : 14, tone(u, v, s2, kind < 4 ? 0.12 : 0), (near ? power : power * 1.15) * (0.75 + 0.5 * s3), 0, s2);
        if (near && kind > 3 && s2 < 0.62 * B) { const o = ((12 + 34 * s3) / unit) * (s1 * 97 % 1 < 0.5 ? -1 : 1); put(u - dy * o, v + dx * o, 3.5, 0.35 + 0.5 * s1, 0.16 + 0.34 * s3, 1, s3); }
        if (near && kind > 1 && kind < 5 && B > 0.6 && s3 < 0.06) { const o = (14 / unit) * side; put(u - dy * o, v + dx * o, 7, s1, 0.75, 2, s2); }
      }
      left = at - l;
    }
  }
  if (!near) { // The streets in between are too small for this map, so their light is sown over the town.
    const { n: N, data } = built, cell = UNITS / N, each = ((wide / N) ** 2 / 1e6) * 17; for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const B = data[j * N + i]; if (B < 0.08) continue; const many = each * B, c = Math.floor(many + noise(i + x * N, j + y * N)); for (let q = 0; q < c; q++) { n++; const a = noise(i + x * N + q * 7331, j + y * N), b = noise(i + x * N, j + y * N + q * 9173), s = noise(q * 77 + i, j * 131 + x); const u = (i + a) * cell, v = (j + b) * cell; put(u, v, 10, tone(u, v, s, 0), 0.4 + 0.5 * s, q % 5 < 2 ? 1 : 0, (s * 7919) % 1); } }
  }
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(noise(i, out.length) * (i + 1)), t = out[i]; out[i] = out[j]; out[j] = t; } return out.length > most ? out.slice(0, most) : out;
}

/** A car that runs along one straight bit of road, over and over. */
export interface Car { a: P; b: P; speed: number; seed: number }
/* Cars for each kilometre in a town, and metres a second. */
const TRAFFIC = [[15, 28], [13, 23], [9, 15], [6, 13]];
/** Where they keep left. Rough boxes: latitude from and to, longitude from and to, in degrees. */
const LEFT = [[-36, -8, 10, 41], [49.8, 61, -11, 1.9], [5, 30, 68, 92], [24, 46, 128, 146], [-48, -9, 95, 180], [-9, 20, 97, 141]];
export const keepsLeft = (lat: number, lon: number): boolean => LEFT.some(([a, b, c, d]) => lat > a && lat < b && lon > c && lon < d);
export function carsOf(roads: Road[], built: Built, z: number, x: number, y: number, left: boolean): Car[] {
  const unit = (wideOf(z, y) * 1000) / UNITS, out: Car[] = [], turn = Math.cos(0.3); let n = 0;
  for (const { line, kind } of roads) {
    if (kind > 3) continue; const [many, speed] = TRAFFIC[kind];
    // Bits that run nearly straight are taken together, so a car does not start and stop at every corner of the map.
    for (let i = 0; i < line.length - 1;) {
      const a = line[i]; let j = i + 1; const d0 = [line[j].x - a.x, line[j].y - a.y], l0 = Math.hypot(...d0) || 1; while (j < line.length - 1) { const e = [line[j + 1].x - line[j].x, line[j + 1].y - line[j].y], l = Math.hypot(...e) || 1; if ((d0[0] * e[0] + d0[1] * e[1]) / l0 / l < turn || Math.hypot(line[j + 1].x - a.x, line[j + 1].y - a.y) * unit > 1500) break; j++; }
      const b = line[j]; i = j; const l = Math.hypot(b.x - a.x, b.y - a.y); if (l * unit < 45 || Math.max(a.x, b.x) < 0 || Math.max(a.y, b.y) < 0 || Math.min(a.x, b.x) >= UNITS || Math.min(a.y, b.y) >= UNITS || a.x < 0 || a.y < 0 || a.x >= UNITS || a.y >= UNITS) continue;
      const B = builtAt(built, (a.x + b.x) / 2, (a.y + b.y) / 2), want = ((l * unit) / 1000) * many * (0.3 + 0.7 * B), c = Math.floor(want + noise(n++, a.x + x)); const dx = (b.x - a.x) / l, dy = (b.y - a.y) / l, off = (kind < 2 ? 7 : 2.6) / unit;
      for (let q = 0; q < c; q++) { const s = noise(q * 31 + a.x, a.y + n), back = q % 2 === 1, o = (off + (kind < 3 && s > 0.5 ? 3.4 / unit : 0)) * (back ? -1 : 1) * (left ? 1 : -1), A = { x: a.x + dy * o, y: a.y - dx * o }, Z = { x: b.x + dy * o, y: b.y - dx * o }; out.push({ a: back ? Z : A, b: back ? A : Z, speed: speed * (0.85 + 0.3 * ((s * 7919) % 1)), seed: s }); }
    }
  }
  return out;
}

export interface StreetMesh { center: V3; /** Metres that the largest number in `at` stands for. */ size: number; count: number; /** Place, and a number that differs for each. */ at: Int16Array<ArrayBuffer>; /** Tone, strength, kind and another such number. */ how: Uint8Array<ArrayBuffer>; cars: { count: number; a: Int16Array<ArrayBuffer>; b: Int16Array<ArrayBuffer> } | null }
/** Packs lights and cars into twelve and sixteen bytes each. `ground` is the height of the land there, `free` false where no lamp may stand. */
export function pack(lights: Light[], cars: Car[], z: number, x: number, y: number, ground: (lat: number, lon: number) => number, free: (lat: number, lon: number, top: number) => boolean): StreetMesh | null {
  const n = 2 ** z, center = llaToEcef(latOf((y + 0.5) / n), lonOf((x + 0.5) / n), 0), size = wideOf(z, y) * 1000 * 0.76 + 3000, at = new Int16Array(lights.length * 4), how = new Uint8Array(lights.length * 4), step = (v: number) => clamp(Math.round((v / size) * 32767), -32767, 32767); let k = 0;
  const place = (p: P, h: number, into: Int16Array, i: number): boolean => { const lat = latOf((y + p.y / UNITS) / n), lon = lonOf((x + p.x / UNITS) / n), g = ground(lat, lon); if (!free(lat, lon, g + h)) return false; const e = llaToEcef(lat, lon, g + h); for (let j = 0; j < 3; j++) into[i + j] = step(e[j] - center[j]); return true; };
  for (const l of lights) { if (!place(l, l.h, at, k * 4)) continue; at[k * 4 + 3] = Math.round(l.seed * 32767); how[k * 4] = Math.round(clamp(l.tone, 0, 1) * 255); how[k * 4 + 1] = Math.round(clamp(l.k / 2, 0, 1) * 255); how[k * 4 + 2] = l.kind; how[k * 4 + 3] = Math.round(((l.seed * 5501) % 1) * 255); k++; }
  const a = new Int16Array(cars.length * 4), b = new Int16Array(cars.length * 4); let c = 0; for (const q of cars) { if (!place(q.a, 1.2, a, c * 4) || !place(q.b, 1.2, b, c * 4)) continue; a[c * 4 + 3] = Math.round(q.seed * 32767); b[c * 4 + 3] = Math.round((q.speed / 50) * 32767); c++; }
  if (!k && !c) return null; return { center, size, count: k, at: at.slice(0, k * 4), how: how.slice(0, k * 4), cars: c ? { count: c, a: a.slice(0, c * 4), b: b.slice(0, c * 4) } : null };
}

/** A flat map around a place, `wide` metres from side to side. Gives where something lies on it, from 0 to 1 to the east and to the north. */
export function flatMap(lat: number, lon: number, wide: number): { center: V3; e: V3; n: V3; on: (lat: number, lon: number) => [number, number] } {
  const center = llaToEcef(lat, lon, 0), { e, n } = nedBasis(lat, lon); return { center, e, n, on: (a, o) => { const p = llaToEcef(a, o, 0), d = [p[0] - center[0], p[1] - center[1], p[2] - center[2]]; return [0.5 + (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / wide, 0.5 + (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / wide]; } };
}
/** The pieces of the map within `far` metres, the closest first, with how far away each one starts. */
export function streetsNear(lat: number, lon: number, z: number, far: number): { key: string; z: number; x: number; y: number; d: number }[] {
  const n = 2 ** z, wide = (EARTH_AROUND * Math.cos(lat)) / n, fx = mercX(lon) * n, fy = mercY(lat) * n, r = Math.ceil(far / wide) + 1, out: ReturnType<typeof streetsNear> = [];
  for (let y = Math.floor(fy) - r; y <= fy + r; y++) for (let x = Math.floor(fx) - r; x <= fx + r; x++) { if (y < 0 || y >= n) continue; const d = Math.hypot(Math.max(x - fx, fx - x - 1, 0), Math.max(y - fy, fy - y - 1, 0)) * wide; if (d < far) { const X = ((x % n) + n) % n; out.push({ key: `${z}/${X}/${y}`, z, x: X, y, d }); } } return out.sort((a, b) => a.d - b.d);
}

/** Share of the lights in houses that are still on, by the hour. Most people are asleep between one and five. */
export const lateShare = (hour: number): number => { const h = ((hour % 24) + 24) % 24; return h >= 12 ? 1 - 0.55 * smoothstep(21.75, 24, h) : h < 5 ? 0.45 - 0.27 * smoothstep(0, 1.5, h) : 0.18 + 0.5 * smoothstep(5, 7, h); };
