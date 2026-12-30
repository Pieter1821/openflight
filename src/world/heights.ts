import { TERRAIN } from '../config.ts';
import { coast, level, settle, type Photo } from './water.ts';

/** Height tiles as the ground and the map read them. Each worker keeps its own few in memory. */
export const PX = 512;
export interface HeightTile { z: number; x: number; y: number; data: Float32Array; slopeSent: boolean }
const cache = new Map<string, Promise<HeightTile | null>>(); let room = Infinity;
/** Each one takes a megabyte, so a phone asks its workers to keep fewer. */
export const limit = (n: number): void => { room = n; };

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
      if (cache.size > Math.min(most, room)) cache.delete(cache.keys().next().value!);
    }
    const t = await p;
    if (t) return t;
  }
  return null;
}

/** The photo of the same square, to tell a lake from a level field. */
export async function photoOf(t: HeightTile): Promise<Photo | null> {
  if (t.z > TERRAIN.imageryMaxZoom || t.z < 10) return null; const res = await fetch(TERRAIN.imageryUrl.replace('{z}', `${t.z}`).replace('{x}', `${t.x}`).replace('{y}', `${t.y}`)); if (!res.ok) return null;
  const bmp = await createImageBitmap(await res.blob()), size = PX, cx = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })!; cx.drawImage(bmp, 0, 0, size, size); bmp.close(); return { size, px: cx.getImageData(0, 0, size, size).data };
}
/** Where there is water in this square, once the photo has had its say: 1 for water, for every height in it. */
const seas = new Map<HeightTile, Promise<Uint8Array>>();
export function seaOf(t: HeightTile): Promise<Uint8Array> {
  let p = seas.get(t); if (p) return p; p = (async () => { const { map, lakes } = level(t.data, PX); if (!lakes.length && !map.includes(1)) return map; const photo = await photoOf(t).catch(() => null); settle(map, lakes, PX, photo); if (photo && map.includes(1)) coast(map, t.data, PX, photo); return map; })();
  seas.set(t, p); if (seas.size > 6) seas.delete(seas.keys().next().value!); return p;
}

/** Height in metres at a place in the tile, from 0 to 1 to the right and down. */
export function sample(t: HeightTile, u: number, v: number): number {
  const fx = Math.min(Math.max(u * PX - 0.5, 0), PX - 1.001), fy = Math.min(Math.max(v * PX - 0.5, 0), PX - 1.001);
  const x = fx | 0, y = fy | 0, a = fx - x, b = fy - y, i = y * PX + x, d = t.data;
  return (d[i] * (1 - a) + d[i + 1] * a) * (1 - b) + (d[i + PX] * (1 - a) + d[i + PX + 1] * a) * b;
}
