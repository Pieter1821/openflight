/// <reference lib="webworker" />
import { TERRAIN } from '../config.ts';
import { EARTH_A, llaToEcef } from '../sim/geo.ts';
import { flatten } from './airfield.ts';
import { inTheWay } from './cityData.ts';
import { GROVE_Z, plant, type GroveAsk, type GroveReply } from './grove.ts';
import { PX, heightTile, limit, sample, seaOf, type HeightTile } from './heights.ts';
import { NEAR, FAR, ridges, type RidgeAsk } from './ridge.ts';
import { EARTH_AROUND, latOf, lonOf, mercX, mercY } from './tiles.ts';

/** Heights over a wide area, coarse enough to need only a few tiles. */
async function landAround(lat: number, lon: number, wide: number, z: number): Promise<(lat: number, lon: number) => number> {
  const s = 2 ** z, r = (wide * 0.71) / EARTH_A, k = r / Math.cos(lat), x0 = Math.floor(mercX(lon - k) * s), x1 = Math.floor(mercX(lon + k) * s), y0 = Math.floor(mercY(lat + r) * s), y1 = Math.floor(mercY(lat - r) * s), W = x1 - x0 + 1, all: Promise<HeightTile | null>[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) all.push(heightTile(z, ((x % s) + s) % s, y, 40)); const t = await Promise.all(all);
  return (a, o) => { const u = mercX(o) * s, v = mercY(a) * s, x = Math.min(Math.max(Math.floor(u), x0), x1), y = Math.min(Math.max(Math.floor(v), y0), y1), q = t[(y - y0) * W + x - x0]; if (!q) return 0; const f = 2 ** (z - q.z); return sample(q, u / f - q.x, v / f - q.y); };
}
const seen = new Map<string, Promise<ImageData | null>>();
function photo(z: number, x: number, y: number): Promise<ImageData | null> {
  const key = `${z}/${x}/${y}`; let p = seen.get(key); if (p) return p; p = fetch(TERRAIN.imageryUrl.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)).then(async (r) => { if (!r.ok) return null; const b = await createImageBitmap(await r.blob()), g = new OffscreenCanvas(b.width, b.height).getContext('2d', { willReadFrequently: true })!; g.drawImage(b, 0, 0); const d = g.getImageData(0, 0, b.width, b.height); b.close(); return d; });
  p.catch(() => seen.delete(key)); seen.set(key, p); if (seen.size > 6) seen.delete(seen.keys().next().value!); return p;
}
async function grove(a: GroveAsk): Promise<GroveReply> {
  const n = 2 ** GROVE_Z, pz = TERRAIN.imageryMaxZoom, hz = TERRAIN.heightMaxZoom, po = 2 ** (GROVE_Z - pz), ho = 2 ** (GROVE_Z - hz), lat = latOf((a.y + 0.5) / n), lon = lonOf((a.x + 0.5) / n), wide = (EARTH_AROUND * Math.cos(lat)) / n;
  const [img, t] = await Promise.all([photo(pz, Math.floor(a.x / po), Math.floor(a.y / po)), heightTile(hz, Math.floor(a.x / ho), Math.floor(a.y / ho), 40)]); if (!img || !t) return { grove: a.key, ok: true, trees: null };
  /* The shore the sea is drawn with, half a step wider. */ const sea = await seaOf(t), wet = (u: number, v: number) => [-0.5, 0.5].some((i) => [-0.5, 0.5].some((j) => sea[Math.min(Math.max(Math.floor(v * PX + j), 0), PX - 1) * PX + Math.min(Math.max(Math.floor(u * PX + i), 0), PX - 1)] === 1));
  const f = 2 ** (GROVE_Z - t.z), ox = a.x / f - t.x, oy = a.y / f - t.y, px = (a.x / po) % 1, py = (a.y / po) % 1, la = (v: number) => latOf((a.y + v) / n), lo = (u: number) => lonOf((a.x + u) / n);
  const made = plant(a.x, a.y, wide, lat, (u, v) => { const i = (Math.min(Math.floor((py + v / po) * img.height), img.height - 1) * img.width + Math.min(Math.floor((px + u / po) * img.width), img.width - 1)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; }, (u, v) => sample(t, ox + u / f, oy + v / f), (u, v, top) => !wet(ox + u / f, oy + v / f) && !inTheWay(la(v), lo(u), top));
  if (!made) return { grove: a.key, ok: true, trees: null }; const { base, ...trees } = made; for (let i = 0; i < trees.count; i++) { const h = trees.at[i * 3 + 2] + base; trees.at[i * 3 + 2] = flatten(la(0.5 - trees.at[i * 3 + 1] / wide), lo(trees.at[i * 3] / wide + 0.5), h) - base; }
  return { grove: a.key, ok: true, trees: { ...trees, center: llaToEcef(lat, lon, base) } };
}
self.onmessage = async (e: MessageEvent<RidgeAsk | GroveAsk | { keep: number }>) => {
  const a = e.data; if ('keep' in a) { limit(a.keep); return; } if ('key' in a) { try { const r = await grove(a), g = r.trees; self.postMessage(r, (g ? [g.at.buffer, g.form.buffer, g.tint.buffer, g.lean.buffer] : []) as Transferable[]); } catch { self.postMessage({ grove: a.key, ok: false, trees: null } satisfies GroveReply); } return; } try {
    const [fine, coarse] = await Promise.all([landAround(a.lat, a.lon, NEAR, 11), landAround(a.lat, a.lon, FAR, 9)]), k = 1 / (EARTH_A * Math.cos(a.lat));
    const r = ridges(a, (e, n, f) => (f ? fine : coarse)(a.lat + n / EARTH_A, a.lon + e * k)); self.postMessage(r, [r.data.buffer] as Transferable[]);
  } catch { self.postMessage(null); }
};
