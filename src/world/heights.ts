import { TERRAIN } from '../config.ts';

/** Height tiles as the ground and the map read them. Each worker keeps its own few in memory. */
export const PX = 512;
export interface HeightTile { z: number; x: number; y: number; data: Float32Array; slopeSent: boolean }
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

/** Finest available height tile covering z/x/y, walking up when a tile does not exist. Keeps the last `most` of them. */
export async function heightTile(z: number, x: number, y: number, most = 60): Promise<HeightTile | null> {
  for (; z >= 0; z--, x >>= 1, y >>= 1) {
    const key = `${z}/${x}/${y}`;
    let p = cache.get(key);
    if (p) { cache.delete(key); cache.set(key, p); }
    else {
      p = decode(z, x, y);
      cache.set(key, p);
      p.catch(() => cache.delete(key));
      if (cache.size > most) cache.delete(cache.keys().next().value!);
    }
    const t = await p;
    if (t) return t;
  }
  return null;
}

/** Height in metres at a place in the tile, from 0 to 1 to the right and down. */
export function sample(t: HeightTile, u: number, v: number): number {
  const fx = Math.min(Math.max(u * PX - 0.5, 0), PX - 1.001), fy = Math.min(Math.max(v * PX - 0.5, 0), PX - 1.001);
  const x = fx | 0, y = fy | 0, a = fx - x, b = fy - y, i = y * PX + x, d = t.data;
  return (d[i] * (1 - a) + d[i + 1] * a) * (1 - b) + (d[i + PX] * (1 - a) + d[i + PX + 1] * a) * b;
}
