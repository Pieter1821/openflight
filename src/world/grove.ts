import { watery } from './water.ts';

/** Where trees and scrub stand, worked out from the photo, the slope and the height. The same place always gets the same trees. No graphics in here, so it can be tested. */
export const GROVE_Z = 16;
export interface GroveAsk { key: string; x: number; y: number }
/** Trees of one square, in random order, so the first part of the list is an even share of all of them. `at` holds metres from `center` east, north and up. `form` is height (up to 25.5 m), kind, a random number and width; `tint` the colour and its place in the list; `lean` the slope under it. */
export interface Grove { center: [number, number, number]; at: Float32Array; form: Uint8Array; tint: Uint8Array; lean: Int8Array; count: number; radius: number }
export type GroveReply = { grove: string; ok: boolean; trees: Grove | null };
export const KIND = { broad: 0, pine: 1, scrub: 2 } as const;
type Kind = (typeof KIND)[keyof typeof KIND];

/** What grows on ground of this colour: how full it stands, from 0 to 1, and with what. */
export function growth(r: number, g: number, b: number, slope: number, high: number, lat: number, level: boolean): { full: number; kind: Kind } {
  const no = { full: 0, kind: KIND.scrub as Kind }, lum = 0.3 * r + 0.55 * g + 0.15 * b, top = Math.max(r, g, b), sat = (top - Math.min(r, g, b)) / Math.max(top, 1), line = Math.min(4000, 8500 * Math.cos(lat) ** 2 - 1900);
  if (slope > 1.15 || high > line + 500 || lum > 150 || (level && watery(r, g, b))) return no; const thin = Math.min(1, Math.max(0, (line + 150 - high) / 400)) * (slope > 0.8 ? 0.5 : 1), cold = Math.abs(lat) > 1 || (Math.abs(lat) > 0.7 && high > 450) || high > line - 1300;
  // Dark and not brown is forest. Mountain shade is dark too, but there the photo has lost its green.
  if (lum < 78 && g >= r * 0.96 && g > b * 0.98 && sat > 0.12) return { full: 0.62 * thin * Math.min(1, (84 - lum) / 22), kind: cold && lum < 62 ? KIND.pine : KIND.broad };
  // Meadows and fields have a tree here and there, dry land has scrub, and grey is roads and roofs.
  if (g > r && g > b * 1.12 && sat > 0.14) return { full: 0.035 * thin, kind: KIND.broad }; if (sat > 0.16 && r >= g * 0.98 && g > b && lum < 128) return { full: 0.2 * Math.max(0.25, thin), kind: KIND.scrub }; return sat > 0.08 && lum < 120 ? { full: 0.03 * thin, kind: KIND.broad } : no;
}
const hash = (a: number, b: number, c: number): number => { let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2246822519); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Fills one square of `wide` metres. `photo` and `land` take shares of the square to the right and down, and `free` says whether something of this height may stand there. */
export function plant(x: number, y: number, wide: number, lat: number, photo: (u: number, v: number) => [number, number, number] | null, land: (u: number, v: number) => number, free: (u: number, v: number, top: number) => boolean): Omit<Grove, 'center'> & { base: number } | null {
  const STEP = 8.5, N = Math.max(1, Math.round(wide / STEP)), list: { e: number; n: number; h: number; tall: number; kind: Kind; w: number; rgb: [number, number, number]; sx: number; sy: number; r: number; s: number }[] = [], d = 6 / wide;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const X = x * 512 + i, Y = y * 512 + j, u = (i + 0.08 + 0.84 * hash(X, Y, 1)) / N, v = (j + 0.08 + 0.84 * hash(X, Y, 2)) / N, c = photo(u, v); if (!c) continue;
    const h = land(u, v), sx = (land(u + d, v) - land(u - d, v)) / 12, sy = (land(u, v - d) - land(u, v + d)) / 12, level = !sx && !sy; if (h <= 0.4) continue;
    const g = growth(...c, Math.hypot(sx, sy), h, lat, level), clump = g.full > 0.3 ? 1 : 0.35 + 1.9 * hash(X >> 3, Y >> 3, 7) ** 2; if (hash(X, Y, 3) > g.full * clump) continue;
    // At the edge of a wood and in dry land it is lower.
    const s = hash(X, Y, 4), kind: Kind = g.kind === KIND.broad && hash(X, Y, 5) < 0.14 ? KIND.scrub : g.kind, tall = kind === KIND.scrub ? 0.9 + 2.3 * s * s : kind === KIND.pine ? 9 + 10 * s : 6.5 + 8 * s; if (!free(u, v, h + tall)) continue;
    list.push({ e: (u - 0.5) * wide, n: (0.5 - v) * wide, h, tall, kind, w: hash(X, Y, 6), rgb: c, sx, sy, r: hash(X, Y, 8), s: hash(X, Y, 9) });
  }
  if (!list.length) return null; list.sort((a, b) => a.r - b.r); const n = list.length, at = new Float32Array(n * 3), form = new Uint8Array(n * 4), tint = new Uint8Array(n * 4), lean = new Int8Array(n * 4), base = list.reduce((s, t) => s + t.h, 0) / n; let radius = 0;
  list.forEach((t, i) => { at.set([t.e, t.n, t.h - base], i * 3); radius = Math.max(radius, Math.hypot(t.e, t.n, t.h - base) + 20); form.set([Math.min(255, t.tall * 10), t.kind * 100, t.s * 255, t.w * 255], i * 4); tint.set([...t.rgb, (i / n) * 255], i * 4); const k = 127 / Math.hypot(t.sx, t.sy, 1); lean.set([-t.sx * k, -t.sy * k, k, 0], i * 4); });
  return { at, form, tint, lean, count: n, radius, base };
}
