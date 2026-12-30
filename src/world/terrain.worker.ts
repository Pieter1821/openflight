/// <reference lib="webworker" />
import { TERRAIN } from '../config.ts';
import { EARTH_A, llaToEcef } from '../sim/geo.ts';
import { flatten } from './airfield.ts';
import { PX, heightTile, limit, photoOf, sample, type HeightTile } from './heights.ts';
import { SHORE, coast, framed, level, offshore, settle } from './water.ts';
import { EARTH_AROUND, GRID, SLOPE_SIZE, latOf, lonOf, type TileRequest, type TileResult } from './tiles.ts';

/** Slope map: east and north slope in RG, how far the shore is in B, water in A. */
function slopeMap(t: HeightTile, wet: Uint8Array, off: Float32Array, P = 0, bank: ((u: number, v: number) => number) | null = null): Uint8Array {
  const S = SLOPE_SIZE, out = new Uint8Array(S * S * 4), d = t.data, n = 1 << t.z, wide = (EARTH_AROUND * Math.cos(latOf((t.y + 0.5) / n))) / n / PX, R = PX + 2 * P;
  for (let j = 0; j < S; j++) {
    const m = (EARTH_AROUND * Math.cos(latOf((t.y + (j + 0.5) / S) / n))) / n / PX;
    const y = j * 2, y0 = Math.max(y - 1, 0), y1 = Math.min(y + 2, PX - 1);
    for (let i = 0; i < S; i++) {
      const x = i * 2, x0 = Math.max(x - 1, 0), x1 = Math.min(x + 2, PX - 1);
      const sx = (d[y * PX + x1] - d[y * PX + x0]) / ((x1 - x0) * m), sy = (d[y0 * PX + x] - d[y1 * PX + x]) / ((y1 - y0) * m);
      const inv = 1 / Math.hypot(sx, sy, 1), k = (j * S + i) * 4;
      out[k] = 127.5 - sx * inv * 127.5; out[k + 1] = 127.5 - sy * inv * 127.5; const a = y * PX + x, b = a + 1, c = a + PX, e = c + 1, o = (y + P) * R + x + P; out[k + 3] = ((wet[a] & 1) + (wet[b] & 1) + (wet[c] & 1) + (wet[e] & 1)) * 63.75;
      out[k + 2] = 255 * Math.sqrt(Math.min(1, ((off[o] + off[o + 1] + off[o + R] + off[o + R + 1]) * 0.25 * wide) / SHORE));
      if (bank && out[k + 3] > 60) out[k + 1] = Math.max(out[k + 3] > 250 ? 0 : out[k + 1], 127.5 + 127.5 * bank((i + 0.5) / S, (j + 0.5) / S));
    }
  }
  return out;
}

/** How shallow the water looks, from a photo so coarse that the lines between single pictures are gone. Softened over about a kilometre. */
const WIDE = 128, soft = new Map<string, Promise<Uint8ClampedArray | null>>();
async function banks(t: HeightTile): Promise<((u: number, v: number) => number) | null> {
  const Z = 9, over = 2 ** (t.z - Z), n = 2 ** Z, x0 = t.x / over, y0 = t.y / over, G = 33, m = 3 / WIDE, tiles = new Map<string, Uint8ClampedArray | null>(); if (t.z < Z) return null;
  const load = (x: number, y: number): Promise<Uint8ClampedArray | null> => { const key = `${x}/${y}`; let p = soft.get(key); if (p) return p; p = fetch(TERRAIN.imageryUrl.replace('{z}', `${Z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)).then(async (r) => { if (!r.ok) return null; const b = await createImageBitmap(await r.blob()), g = new OffscreenCanvas(WIDE, WIDE).getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, WIDE, WIDE); b.close(); return g.getImageData(0, 0, WIDE, WIDE).data; }).catch(() => null); soft.set(key, p); if (soft.size > 9) soft.delete(soft.keys().next().value!); return p; };
  const jobs: Promise<void>[] = []; for (let y = Math.floor(y0 - m); y <= Math.floor(y0 + 1 / over + m); y++) for (let x = Math.floor(x0 - m); x <= Math.floor(x0 + 1 / over + m); x++) if (y >= 0 && y < n) jobs.push(load((x + n) % n, y).then((d) => void tiles.set(`${x}/${y}`, d))); await Promise.all(jobs);
  const lin = (v: number) => (v / 255) ** 2.2, at = (X: number, Y: number) => { const x = Math.floor(X / WIDE), y = Math.floor(Y / WIDE), d = tiles.get(`${x}/${y}`); if (!d) return 0; const i = ((Y - y * WIDE) * WIDE + X - x * WIDE) * 4; return Math.min(Math.max((lin(d[i + 1]) - 0.3 * lin(d[i]) - 0.045) / 0.13, 0), 1); };
  const g = new Float32Array(G * G); for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const X = (x0 + i / (G - 1) / over) * WIDE - 0.5, Y = (y0 + j / (G - 1) / over) * WIDE - 0.5; let s = 0, w = 0; for (let b = Math.floor(Y) - 1; b <= Math.floor(Y) + 2; b++) for (let a = Math.floor(X) - 1; a <= Math.floor(X) + 2; a++) { const k = Math.max(0, 1 - Math.hypot(a - X, b - Y) / 2) ** 2; s += k * at(a, b); w += k; } g[j * G + i] = s / w; }
  return (u, v) => { const x = u * (G - 1), y = v * (G - 1), i = x | 0, j = y | 0, a = x - i, b = y - j, k = j * G + i; return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + G] * (1 - a) + g[k + G + 1] * a) * b; };
}
/** Sends the slope map at once, and again when the photo has shown which places are really water and the neighbours have shown where their shores are. */
async function sendSlope(t: HeightTile): Promise<void> {
  const d = t.data, { map, lakes } = level(d, PX), most = SHORE / ((EARTH_AROUND * Math.cos(latOf((t.y + 0.5) / 2 ** t.z))) / 2 ** t.z / PX) + 1, post = (off: Float32Array, P = 0, bank: ((u: number, v: number) => number) | null = null) => { const slope = slopeMap(t, map, off, P, bank); self.postMessage({ slopeOf: `${t.z}/${t.x}/${t.y}`, slope }, [slope.buffer]); };
  const sea = map.includes(1); post(offshore(map, PX, most)); if (!lakes.length && !sea) return;
  const [photo, bank] = await Promise.all([lakes.length || map.some((v) => v !== 1) ? photoOf(t).catch(() => null) : null, sea ? banks(t).catch(() => null) : null]); settle(map, lakes, PX, photo); if (photo && sea) coast(map, d, PX, photo); if (!map.includes(1)) return;
  if (t.z < 12) { post(offshore(map, PX, most), 0, bank); return; }
  const P = Math.ceil(most), n = 2 ** t.z, near = new Map<string, Float32Array | null>(); await Promise.all([-1, 0, 1].flatMap((dy) => [-1, 0, 1].map(async (dx) => { if ((!dx && !dy) || t.y + dy < 0 || t.y + dy >= n) return; const q = await heightTile(t.z, (t.x + dx + n) % n, t.y + dy).catch(() => null); near.set(`${dx},${dy}`, q && q.z === t.z ? q.data : null); })));
  post(offshore(framed(map, d, PX, P, (dx, dy) => near.get(`${dx},${dy}`) ?? null), PX + 2 * P, most), P, bank);
}

async function build(r: TileRequest): Promise<TileResult> {
  const over = Math.max(r.z - TERRAIN.heightMaxZoom, 0);
  const t = await heightTile(r.z - over, r.x >> over, r.y >> over);
  const N = GRID + 1, n = 2 ** r.z, count = N * N + 4 * N;
  const pos = new Float32Array(count * 3), heights = new Float32Array(N * N);
  const c = llaToEcef(latOf((r.y + 0.5) / n), lonOf((r.x + 0.5) / n), 0);
  const f = t ? 2 ** (r.z - t.z) : 1, ox = t ? r.x / f - t.x : 0, oy = t ? r.y / f - t.y : 0;
  let minH = Infinity, maxH = -Infinity, radius = 0;
  const lons = new Float64Array(N);
  for (let i = 0; i < N; i++) lons[i] = lonOf((r.x + i / GRID) / n);
  const near = r.z >= 9;
  for (let j = 0, k = 0; j < N; j++) {
    const lat = latOf((r.y + j / GRID) / n);
    for (let i = 0; i < N; i++, k++) {
      let h = t ? sample(t, ox + i / GRID / f, oy + j / GRID / f) : 0;
      if (near) h = flatten(lat, lons[i], h);
      heights[k] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
      const p = llaToEcef(lat, lons[i], h), dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
      pos[k * 3] = dx; pos[k * 3 + 1] = dy; pos[k * 3 + 2] = dz;
      radius = Math.max(radius, dx * dx + dy * dy + dz * dz);
    }
  }
  // Skirts hang below each edge and hide the hairline gaps between detail levels.
  const drop = Math.max(6, (EARTH_AROUND / n / GRID) * 0.9), up = 1 / EARTH_A;
  for (let s = 0, k = N * N; s < 4; s++) for (let i = 0; i < N; i++, k++) {
    const src = s === 0 ? i : s === 1 ? GRID * N + i : s === 2 ? i * N : i * N + GRID;
    for (let a = 0; a < 3; a++) pos[k * 3 + a] = pos[src * 3 + a] - (c[a] + pos[src * 3 + a]) * up * drop;
  }
  if (t && !t.slopeSent) { t.slopeSent = true; void sendSlope(t); }
  return { id: r.id, ok: true, positions: pos, heights, center: c, radius: Math.sqrt(radius), minH, maxH, hz: t?.z ?? 0, hx: t?.x ?? 0, hy: t?.y ?? 0 };
}

/** The main thread asks again for a slope map it has dropped. */
interface SlopeAsk { slopeOf: [number, number, number] }

self.onmessage = async (e: MessageEvent<TileRequest | SlopeAsk | { keep: number }>) => {
  if ('keep' in e.data) { limit(e.data.keep); return; }
  if ('slopeOf' in e.data) {
    const [z, x, y] = e.data.slopeOf, t = await heightTile(z, x, y).catch(() => null);
    if (t) await sendSlope(t);
    return;
  }
  try {
    const r = await build(e.data);
    self.postMessage(r, [r.positions.buffer, r.heights.buffer] as Transferable[]);
  } catch {
    self.postMessage({ id: e.data.id, ok: false });
  }
};
