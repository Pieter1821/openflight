import { Earcut } from 'three/src/extras/Earcut.js';
import { DEG, EARTH_A, clamp, lerp, llaToEcef, smoothstep, wrapPi } from '../sim/geo.ts';
import { SPECS, toPavement } from './airfield.ts';
import { runwayPos } from './airports.ts';
import { EARTH_AROUND, latOf, lonOf, mercX, mercY } from './tiles.ts';

/** The buildings of a city, worked out from their outlines on the map. Nothing in here needs a canvas or a graphics chip. */
export const CITY_Z = 14, UNITS = 4096;
type P = [number, number];
type RGB = [number, number, number];
/** `cores` are the parts with a skyline: latitude, longitude and how far around, in km. Their tall buildings show from far away. */
export interface CityPlace { name: string; lat: number; lon: number; /** km */ reach: number; cores: [number, number, number][]; walls: RGB[] }
const city = (name: string, lat: number, lon: number, reach: number, cores: [number, number, number][], walls: RGB[]): CityPlace => ({ name, lat: lat * DEG, lon: lon * DEG, reach, cores: cores.map(([a, b, r]) => [a * DEG, b * DEG, r]), walls });
/** Real wall colours are hardly ever in the data, so each city has its usual ones. */
export const CITIES: CityPlace[] = [
  city('Cape Town', -33.95, 18.52, 25, [[-33.92, 18.424, 2.2], [-33.893, 18.51, 1.2]], [[0.72, 0.7, 0.64], [0.62, 0.57, 0.48], [0.5, 0.5, 0.49], [0.68, 0.6, 0.47], [0.46, 0.33, 0.26], [0.76, 0.75, 0.73]]),
  city('San Francisco', 37.75, -122.42, 25, [[37.79, -122.402, 2.2], [37.805, -122.27, 1.3]], [[0.66, 0.64, 0.6], [0.57, 0.53, 0.47], [0.48, 0.49, 0.5], [0.7, 0.68, 0.63], [0.5, 0.4, 0.33], [0.6, 0.62, 0.6]]),
  city('London', 51.49, -0.2, 31, [[51.513, -0.084, 1.8], [51.504, -0.018, 1.3], [51.503, -0.115, 1.8], [51.482, -0.135, 1.2], [51.492, -0.1, 1]], [[0.42, 0.31, 0.24], [0.56, 0.46, 0.35], [0.7, 0.67, 0.61], [0.5, 0.5, 0.5], [0.36, 0.25, 0.19], [0.62, 0.6, 0.56]]),
  city('Rio de Janeiro', -22.93, -43.25, 25, [[-22.907, -43.178, 2], [-22.97, -43.186, 2], [-22.948, -43.182, 1.3], [-22.985, -43.2, 1.6], [-23.003, -43.33, 2.4]], [[0.74, 0.73, 0.7], [0.64, 0.6, 0.53], [0.54, 0.54, 0.53], [0.7, 0.64, 0.54], [0.58, 0.44, 0.35], [0.67, 0.68, 0.68]]),
];
const km = (aLat: number, aLon: number, bLat: number, bLon: number) => Math.hypot(bLat - aLat, wrapPi(bLon - aLon) * Math.cos(aLat)) * EARTH_A / 1000;
export const cityAt = (lat: number, lon: number, more = 0): CityPlace | null => CITIES.find((c) => km(c.lat, c.lon, lat, lon) < c.reach + more) ?? null;

/** Airports whose real buildings come with the game, as pieces of the map from x0, y0 to x1, y1. They stand there even when city buildings are switched off, or there would be no terminal. */
export const REAL = [{ field: 'EGLL', x0: 8169, y0: 5449, x1: 8173, y1: 5451 }];
export const realAt = (x: number, y: number): string | null => REAL.find((r) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1)?.field ?? null;
/** What is in such a file: see tools/site.ts. */
export interface RealSite { fine: number; fence: number[][]; buildings: number[][][] }
/** The buildings of one piece, in its own units, and whether a point is inside the fence. */
export function siteBlocks(s: RealSite, x: number, y: number): { list: Outline[]; inside: (u: number, v: number) => boolean } {
  const ox = x * UNITS, oy = y * UNITS, list: Outline[] = []; for (const [[h, low], ...rings] of s.buildings) { const out = rings.map((r) => { let u = 0, v = 0; const p: { x: number; y: number }[] = []; for (let i = 0; i < r.length; i += 2) { u += r[i]; v += r[i + 1]; p.push({ x: u / s.fine - ox, y: v / s.fine - oy }); } return p; }); const q = out[0]; let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const p of q) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); d = Math.max(d, p.y); } if (c <= 0 || d <= 0 || a >= UNITS || b >= UNITS) continue; list.push({ rings: out, props: { render_height: h, render_min_height: low ?? 0, real: true } }); }
  return { list, inside: (u, v) => { const X = u + ox, Y = v + oy; let is = false; for (let i = 0, j = s.fence.length - 1; i < s.fence.length; j = i++) { const a = s.fence[i], b = s.fence[j]; if (a[1] > Y !== b[1] > Y && X < ((b[0] - a[0]) * (Y - a[1])) / (b[1] - a[1]) + a[0]) is = !is; } return is; } };
}

/** The outlines that stand outside the fence. One item of the map can hold many buildings, so each is looked at by itself. */
export const outside = <T extends { x: number; y: number }>(rings: T[][], inside: (u: number, v: number) => boolean): T[][] => rings.filter((r) => r.length && !inside(r.reduce((s, p) => s + p.x, 0) / r.length, r.reduce((s, p) => s + p.y, 0) / r.length));

/** Buildings at least this tall make the skyline, and those below `LOW` are left out where there is little power to spare. */
export const TALL = 25, LOW = 15;
/** Share of the full distance at which a building of this height is still worth drawing. A house is one dot on the screen long before a tower is. The shader does the same sum. */
export const worth = (h: number): number => lerp(0.3, 1, smoothstep(3, TALL, h));
export interface CityAsk { key: string; x: number; y: number; /** Only the skyline. */ tall: boolean; /** Leave out what is lower than this, in metres. */ low: number; /** Only the real buildings of an airport. */ bare?: boolean }
export interface CityMesh {
  /** Metres from `center`. */ pos: Float32Array<ArrayBuffer>; /** Which way it faces, and what it is made of. */ face: Int8Array<ArrayBuffer>; /** Colour as a square root, then half the height of its building in metres. */ tint: Uint8Array<ArrayBuffer>;
  /** Along the wall, up from the street, and how far east and north the middle of its building is, in steps of 5 cm. */ uv: Int16Array<ArrayBuffer>; index: Uint32Array<ArrayBuffer>; /** How much of `index` is needed for everything of at least this many metres, for 0 up to TALL. */ upTo: number[]; center: [number, number, number]; radius: number; count: number; /** The tops of the tallest buildings, and how high each is above the street: red lamps stand there. */ tops?: Float32Array<ArrayBuffer>;
}
export type CityReply = { key: string; tall: boolean; ok: false } | { key: string; tall: boolean; ok: true; mesh: CityMesh | null };

/** Every piece of the map that is wanted from here, the closest first. `all` and `far` are how far to draw everything and the skyline, in metres. */
export function piecesNear(lat: number, lon: number, all: number, far: number): { key: string; x: number; y: number; d: number; tall: boolean; core: boolean }[] {
  const c = cityAt(lat, lon, far / 1000); if (!c) return []; const n = 2 ** CITY_Z, wide = (EARTH_AROUND * Math.cos(lat)) / n, fx = mercX(lon) * n, fy = mercY(lat) * n, r = Math.ceil(far / wide) + 1, out: ReturnType<typeof piecesNear> = [];
  for (let y = Math.floor(fy) - r; y <= fy + r; y++) for (let x = Math.floor(fx) - r; x <= fx + r; x++) {
    const d = Math.hypot(Math.max(x - fx, fx - x - 1, 0), Math.max(y - fy, fy - y - 1, 0)) * wide; if (d > far) continue; const a = latOf((y + 0.5) / n), o = lonOf((x + 0.5) / n); if (km(c.lat, c.lon, a, o) > c.reach) continue;
    const core = c.cores.some(([p, q, k]) => km(p, q, a, o) < k + wide / 1400); if (d <= all || core) out.push({ key: `${x}/${y}`, x, y, d, tall: d > all, core });
  }
  return out.sort((a, b) => a.d - b.d);
}

export interface Outline { rings: { x: number; y: number }[][]; props: Record<string, unknown> }
/** One building, in units of its piece of the map. */
export interface Block { rings: P[][]; h: number; /** Where it starts, for towers that stand on something else. */ low: number; area: number; colour: RGB | null; seed: number; mid: P; /** One of the real buildings of an airport. */ real?: boolean }

const area = (r: P[]): number => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; };
/** Leaves out corners that hardly change the shape. */
export function simple(r: P[], by: number): P[] {
  const out = r.slice(); for (let i = 0; i < out.length && out.length > 3;) { const a = out[(i + out.length - 1) % out.length], b = out[i], c = out[(i + 1) % out.length], dx = c[0] - a[0], dy = c[1] - a[1], l = Math.hypot(dx, dy); if ((l > 0 ? Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) / l : Math.hypot(b[0] - a[0], b[1] - a[1])) < by) out.splice(i, 1); else i++; } return out;
}
/** Cuts a shape off at the edges of its piece. The other part comes with the piece next to it. */
export function clip(r: P[]): P[] {
  for (const [k, edge, more] of [[0, 0, true], [0, UNITS, false], [1, 0, true], [1, UNITS, false]] as const) {
    if (r.every((p) => (more ? p[k] >= edge : p[k] <= edge))) continue; const out: P[] = [];
    for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length], A = more ? a[k] >= edge : a[k] <= edge, B = more ? b[k] >= edge : b[k] <= edge; if (A) out.push(a); if (A !== B) { const t = (edge - a[k]) / (b[k] - a[k]), p: P = [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]; p[k] = edge; out.push(p); } }
    r = out; if (r.length < 3) return [];
  }
  return r;
}
const noise = (a: number, b: number): number => { let h = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Colours from the map, calmed down so no building shouts. */
export function paint(c: unknown): RGB | null { const m = /^#([0-9a-f]{6})$/i.exec(String(c ?? '')); if (!m) return null; const v = parseInt(m[1], 16), rgb = [v >> 16, (v >> 8) & 255, v & 255].map((q) => (q / 255) ** 2.2), g = rgb[0] * 0.3 + rgb[1] * 0.55 + rgb[2] * 0.15, to = clamp(g, 0.07, 0.62); return rgb.map((q) => clamp(to + (q - g) * 0.6, 0.03, 0.75)) as RGB; }

/** Sheds and small houses would cost far more than they add, so only larger or taller buildings are kept: 300 square metres, or 12 metres. */
export function blocksOf(list: Iterable<Outline>, x: number, y: number, least = 0): Block[] {
  const n = 2 ** CITY_Z, unit = (EARTH_AROUND * Math.cos(latOf((y + 0.5) / n))) / n / UNITS, out: Block[] = [];
  for (const { rings, props } of list) {
    if (props.hide_3d) continue; const h = Math.min(Number(props.render_height ?? 5) || 5, 600), low = Math.min(Math.max(Number(props.render_min_height ?? 0) || 0, 0), h - 1); if (h < least) continue; const colour = paint(props.colour); let last: Block | null = null, skip = false;
    for (const ring of rings) {
      const r = ring.map((p): P => [p.x, p.y]); if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop(); if (r.length < 3) continue; const a = area(r) * unit * unit;
      if (a < 0) { if (last && !skip && a < -25) { const q = clip(simple(r, 1.6 / unit)); if (q.length > 2) last.rings.push(q); } continue; }
      skip = a < 300 && h < 12 && !props.real; if (skip) continue; const q = clip(simple(r, (h < TALL ? 1.6 : 0.9) / unit)); if (q.length < 3 || Math.abs(area(q)) * unit * unit < 4) { skip = true; continue; }
      // Both halves of a building on the edge of two pieces must get the same colour, so it depends on where the whole one is.
      let ax = Infinity, ay = Infinity, bx = -Infinity, by = -Infinity; for (const p of r) { ax = Math.min(ax, p[0]); ay = Math.min(ay, p[1]); bx = Math.max(bx, p[0]); by = Math.max(by, p[1]); } out.push((last = { rings: [q], h, low, area: a, colour, seed: noise(ax + x * UNITS, ay + y * UNITS), mid: [(ax + bx) / 2, (ay + by) / 2], ...(props.real ? { real: true } : {}) }));
    }
  }
  return out;
}

/** True closer than `room` metres to an airfield's pavement, because the game has its own buildings there, or where a building of this height would stick up into the way to a runway. */
export function inTheWay(lat: number, lon: number, top: number, room = 115): boolean {
  for (const x of SPECS) {
    const r = x.runway; if (Math.abs(lat - r.a.lat) > 0.0014 || Math.abs(wrapPi(lon - r.a.lon)) > 0.002) continue; const { along, across } = runwayPos(r, lat, lon); if (toPavement(x, along, across) < room) return true;
    const out = Math.max(-along, along - r.length); if (out > 0 && out < 3500 && Math.abs(across) < 70 + out * 0.09 && top > (along < 0 ? r.a.elev : r.b.elev) + Math.max(0, out - 60) * 0.032) return true;
  }
  return false;
}

/** Metres from which a building carries a red lamp for aircraft. */
export const BEACON = 90;
/** What the shader knows them by: a flat roof, walls with windows, a glass front, and plain walls. */
export const MADE = { roof: 0, windows: 1, glass: 2, plain: 3 } as const;
/** Terminals, hangars and walkways: white, grey and light metal. */
const FIELD_WALLS: RGB[] = [[0.62, 0.63, 0.63], [0.5, 0.52, 0.53], [0.7, 0.7, 0.68], [0.42, 0.45, 0.48]];
const GLASS: RGB[] = [[0.13, 0.17, 0.2], [0.2, 0.22, 0.23], [0.09, 0.13, 0.17], [0.24, 0.22, 0.19]];

/** Walls and flat roofs for all buildings of one piece, tallest first. `ground` is the height of the land and `photo` its colour from above. */
export function raise(blocks: Block[], x: number, y: number, ground: (lat: number, lon: number) => number, photo: (lat: number, lon: number) => RGB | null, walls: RGB[]): CityMesh | null {
  const n = 2 ** CITY_Z, lats = (v: number) => latOf((y + v / UNITS) / n), lons = (u: number) => lonOf((x + u / UNITS) / n), center = llaToEcef(lats(UNITS / 2), lons(UNITS / 2), 0), unit = (EARTH_AROUND * Math.cos(lats(UNITS / 2))) / n / UNITS;
  const list = blocks.filter((b) => { const la = lats(b.mid[1]), lo = lons(b.mid[0]), top = ground(la, lo) + b.h, room = b.real ? 5 : 115; return !inTheWay(la, lo, top, room) && !b.rings[0].some((p) => inTheWay(lats(p[1]), lons(p[0]), top, room)); }).sort((a, b) => b.h - a.h); if (!list.length) return null;
  let corners = 0, count = 0; for (const b of list) for (const r of b.rings) corners += r.length; const pos = new Float32Array(corners * 6 * 3), face = new Int8Array(corners * 6 * 4), tint = new Uint8Array(corners * 6 * 4), uv = new Int16Array(corners * 6 * 4), tops: number[] = [], index: number[] = [], upTo = new Array<number>(TALL + 1).fill(0); let k = 0, radius = 0, east = 0, north = 0; const step = (v: number) => clamp(Math.round(v * 20), -32768, 32767);
  const put = (p: number[], up: number[], h: number, f: number[], kind: number, c: RGB, size: number, u: number, v: number): number => {
    const X = p[0] + up[0] * h, Y = p[1] + up[1] * h, Z = p[2] + up[2] * h; pos[k * 3] = X; pos[k * 3 + 1] = Y; pos[k * 3 + 2] = Z; radius = Math.max(radius, X * X + Y * Y + Z * Z);
    for (let i = 0; i < 3; i++) { face[k * 4 + i] = Math.round(f[i] * 127); tint[k * 4 + i] = Math.round(Math.sqrt(clamp(c[i], 0, 1)) * 255); } face[k * 4 + 3] = kind; tint[k * 4 + 3] = Math.min(255, Math.round(size / 2)); uv[k * 4] = step(u); uv[k * 4 + 1] = step(v); uv[k * 4 + 2] = east; uv[k * 4 + 3] = north; return k++;
  };
  for (const b of list) {
    const la = lats(b.mid[1]), lo = lons(b.mid[0]), at = b.rings.map((r) => r.map((p) => { const lat = lats(p[1]), lon = lons(p[0]), e = llaToEcef(lat, lon, 0); return { p: [e[0] - center[0], e[1] - center[1], e[2] - center[2]], up: [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)], g: ground(lat, lon) }; }));
    // In some countries the height data was measured from above, so buildings already show up in it as lumps. The lowest corner is the closest to the real street, unless the roof would end up below the ground.
    let street = ground(la, lo), most = street; for (const q of at[0]) { street = Math.min(street, q.g); most = Math.max(most, q.g); } if (b.h > 30 && most < 0.5) continue; /* Towers of a bridge that is not there. */ const top = Math.max(street + b.h, most + Math.min(b.h, 3)), foot = b.low > 0 ? top - b.h + b.low : street - 4, tall = top - street; east = step((b.mid[0] - UNITS / 2) * unit); north = step((UNITS / 2 - b.mid[1]) * unit); count++; if (b.h >= BEACON && !b.real) { const e = llaToEcef(la, lo, top + 2.5); tops.push(e[0] - center[0], e[1] - center[1], e[2] - center[2], tall); } const s = b.seed, s2 = (s * 7919) % 1, s3 = (s * 104729) % 1;
    const glass = b.real ? b.h >= 14 && b.area > 11000 && s2 < 0.75 : b.h > 40 && s2 < clamp((b.h - 30) / 160, 0.12, 0.7), shed = b.h < (b.real ? 20 : 14) && b.area > 1600, kind = glass ? MADE.glass : shed && s2 < 0.7 ? MADE.plain : MADE.windows, some = glass ? GLASS : b.real ? FIELD_WALLS : walls, own = b.colour && !glass ? b.colour : some[Math.floor(s3 * some.length)], w = own.map((c) => c * (0.82 + 0.3 * s)) as RGB;
    const seen = photo(la, lo), grey = 0.2 + 0.14 * s, shade = 0.66 + 0.34 * s2, roof: RGB = seen ? (seen.map((c) => c * shade) as RGB) : [grey, grey, grey];
    for (let i = 0; i < b.rings.length; i++) { const r = b.rings[i], A = at[i]; for (let a = 0; a < r.length; a++) {
      const c = (a + 1) % r.length, p = r[a], q = r[c]; if ((p[0] === q[0] && (p[0] === 0 || p[0] === UNITS)) || (p[1] === q[1] && (p[1] === 0 || p[1] === UNITS))) continue; // Where it was cut, the other half goes on.
      const P0 = A[a], Q = A[c], d = [0, 1, 2].map((j) => Q.p[j] - P0.p[j]), l = Math.hypot(...d); if (l < 0.05) continue; const U = P0.up, f = [U[1] * d[2] - U[2] * d[1], U[2] * d[0] - U[0] * d[2], U[0] * d[1] - U[1] * d[0]].map((q2) => q2 / l), cell = kind === MADE.glass ? 2.6 : 3.4, len = Math.round(l / cell) * cell; // Whole windows only.
      const v0 = foot - street, o = put(P0.p, U, foot, f, kind, w, b.h, 0, v0); put(P0.p, U, top, f, kind, w, b.h, 0, tall); put(Q.p, Q.up, top, f, kind, w, b.h, len, tall); put(Q.p, Q.up, foot, f, kind, w, b.h, len, v0); index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    } }
    const flat: number[] = [], holes: number[] = []; b.rings.forEach((r, i) => { if (i) holes.push(flat.length / 2); for (const p of r) flat.push(p[0], p[1]); }); const tri = Earcut.triangulate(flat, holes, 2);
    for (const under of b.low > 2 ? [false, true] : [false]) {
      const o = k; for (const A of at) for (const q of A) put(q.p, q.up, under ? foot : top, under ? q.up.map((v) => -v) : q.up, MADE.roof, under ? w : roof, b.h, 0, under ? foot - street : tall);
      for (let i = 0; i < tri.length; i += 3) { const [A, B, C] = [tri[i], tri[i + 1], tri[i + 2]], turn = (flat[B * 2] - flat[A * 2]) * (flat[C * 2 + 1] - flat[A * 2 + 1]) - (flat[C * 2] - flat[A * 2]) * (flat[B * 2 + 1] - flat[A * 2 + 1]) > 0; if (turn !== under) index.push(o + A, o + C, o + B); else index.push(o + A, o + B, o + C); }
    }
    for (let h = Math.min(Math.floor(b.h), TALL); h >= 0; h--) upTo[h] = index.length;
  }
  if (!count) return null; return { pos: pos.slice(0, k * 3), face: face.slice(0, k * 4), tint: tint.slice(0, k * 4), uv: uv.slice(0, k * 4), index: new Uint32Array(index), upTo, center, radius: Math.sqrt(radius), count, tops: new Float32Array(tops) };
}

/** The land shader eases bright satellite pictures down. Roofs take their colour from the same pictures, so they need the same treatment. */
export function eased(r: number, g: number, b: number): RGB { const lin = [r, g, b].map((c) => { const v = c / 255, l = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; return (l + ((l * l) / (l + 0.12) - l) * 0.35) * 0.8; }), bright = lin[0] * 0.3 + lin[1] * 0.55 + lin[2] * 0.15, over = Math.max(0, bright - 0.16), k = (bright - over + over / (1 + over * 4.5)) / Math.max(bright, 1e-3); return lin.map((c) => c * k) as RGB; }
