/// <reference lib="webworker" />
import { TERRAIN } from '../config.ts';
import { EARTH_A, llaToEcef } from '../sim/geo.ts';
import { flatten } from './airfield.ts';
import { EARTH_AROUND, GRID, SLOPE_SIZE, latOf, lonOf, type TileRequest, type TileResult } from './tiles.ts';

const PX = 512;
interface HeightTile { z: number; x: number; y: number; data: Float32Array; slopeSent: boolean }
const cache = new Map<string, Promise<HeightTile | null>>();

async function decode(z: number, x: number, y: number): Promise<HeightTile | null> {
  const url = TERRAIN.heightUrl.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
  const res = await fetch(url);
  if (res.status === 404 || res.status === 204) return null;
  if (!res.ok) throw new Error(`height ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const cv = new OffscreenCanvas(PX, PX), cx = cv.getContext('2d', { willReadFrequently: true })!;
  cx.drawImage(bmp, 0, 0, PX, PX); bmp.close();
  const px = cx.getImageData(0, 0, PX, PX).data, data = new Float32Array(PX * PX);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = px[j] * 256 + px[j + 1] + px[j + 2] / 256 - 32768;
  return { z, x, y, data, slopeSent: false };
}

/** Finest available height tile covering z/x/y, walking up when a tile does not exist. */
async function heightTile(z: number, x: number, y: number): Promise<HeightTile | null> {
  for (; z >= 0; z--, x >>= 1, y >>= 1) {
    const key = `${z}/${x}/${y}`;
    let p = cache.get(key);
    if (p) { cache.delete(key); cache.set(key, p); }
    else {
      p = decode(z, x, y);
      cache.set(key, p);
      p.catch(() => cache.delete(key));
      if (cache.size > 60) cache.delete(cache.keys().next().value!);
    }
    const t = await p;
    if (t) return t;
  }
  return null;
}

function sample(t: HeightTile, u: number, v: number): number {
  const fx = Math.min(Math.max(u * PX - 0.5, 0), PX - 1.001), fy = Math.min(Math.max(v * PX - 0.5, 0), PX - 1.001);
  const x = fx | 0, y = fy | 0, a = fx - x, b = fy - y, i = y * PX + x, d = t.data;
  return (d[i] * (1 - a) + d[i + 1] * a) * (1 - b) + (d[i + PX] * (1 - a) + d[i + PX + 1] * a) * b;
}

/** Slope map: east and north slope in RG, sea mask in A. */
function slopeMap(t: HeightTile): Uint8Array {
  const S = SLOPE_SIZE, out = new Uint8Array(S * S * 4), d = t.data, n = 1 << t.z;
  for (let j = 0; j < S; j++) {
    const m = (EARTH_AROUND * Math.cos(latOf((t.y + (j + 0.5) / S) / n))) / n / PX;
    const y = j * 2, y0 = Math.max(y - 1, 0), y1 = Math.min(y + 2, PX - 1);
    for (let i = 0; i < S; i++) {
      const x = i * 2, x0 = Math.max(x - 1, 0), x1 = Math.min(x + 2, PX - 1);
      const sx = (d[y * PX + x1] - d[y * PX + x0]) / ((x1 - x0) * m), sy = (d[y0 * PX + x] - d[y1 * PX + x]) / ((y1 - y0) * m);
      const inv = 1 / Math.hypot(sx, sy, 1), k = (j * S + i) * 4;
      out[k] = 127.5 - sx * inv * 127.5; out[k + 1] = 127.5 - sy * inv * 127.5; out[k + 2] = 255;
      const h = d[y * PX + x];
      out[k + 3] = h <= 0.05 && Math.abs(sx) + Math.abs(sy) < 0.002 ? 255 : 0;
    }
  }
  return out;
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
  let slope: Uint8Array | null = null;
  if (t && !t.slopeSent) { slope = slopeMap(t); t.slopeSent = true; }
  return { id: r.id, ok: true, positions: pos, heights, center: c, radius: Math.sqrt(radius), minH, maxH, hz: t?.z ?? 0, hx: t?.x ?? 0, hy: t?.y ?? 0, slope };
}

/** The main thread asks again for a slope map it has dropped. */
interface SlopeAsk { slopeOf: [number, number, number] }

self.onmessage = async (e: MessageEvent<TileRequest | SlopeAsk>) => {
  if ('slopeOf' in e.data) {
    const [z, x, y] = e.data.slopeOf, t = await heightTile(z, x, y).catch(() => null);
    if (t) { const slope = slopeMap(t); self.postMessage({ slopeOf: `${t.z}/${t.x}/${t.y}`, slope }, [slope.buffer]); }
    return;
  }
  try {
    const r = await build(e.data);
    self.postMessage(r, [r.positions.buffer, r.heights.buffer, ...(r.slope ? [r.slope.buffer] : [])] as Transferable[]);
  } catch {
    self.postMessage({ id: e.data.id, ok: false });
  }
};
