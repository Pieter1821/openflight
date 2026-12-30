/// <reference lib="webworker" />
import { TERRAIN } from '../config.ts';
import { flatten } from './airfield.ts';
import { CITIES, CITY_Z, TALL, blocksOf, cityAt, eased, outside, raise, realAt, siteBlocks, type CityAsk, type CityReply, type Outline, type RealSite } from './cityData.ts';
import { heightTile, sample, type HeightTile } from './heights.ts';
import { latOf, lonOf, mercX, mercY } from './tiles.ts';
import { vectorTile } from './vectorData.ts';

/** Colours of the land from above, one for about every 30 metres. Without them the roofs are grey. */
const DOTS = 128, seen = new Map<string, Promise<Uint8ClampedArray | null>>();
function photo(z: number, x: number, y: number): Promise<Uint8ClampedArray | null> {
  const key = `${z}/${x}/${y}`; let p = seen.get(key); if (p) return p;
  p = fetch(TERRAIN.imageryUrl.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)).then(async (r) => { if (!r.ok) return null; const b = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none' }), g = new OffscreenCanvas(DOTS, DOTS).getContext('2d', { willReadFrequently: true })!; g.imageSmoothingQuality = 'high'; g.drawImage(b, 0, 0, DOTS, DOTS); b.close(); return g.getImageData(0, 0, DOTS, DOTS).data; }).catch(() => null);
  seen.set(key, p); if (seen.size > 12) seen.delete(seen.keys().next().value!); return p;
}

const sites = new Map<string, Promise<RealSite>>();
const siteOf = (field: string): Promise<RealSite> => { let p = sites.get(field); if (!p) sites.set(field, (p = import('./heathrow.json').then((m) => m.default as RealSite))); return p; };

async function build(a: CityAsk): Promise<CityReply> {
  const field = realAt(a.x, a.y), site = field ? siteBlocks(await siteOf(field), a.x, a.y) : null, up = CITY_Z - TERRAIN.heightMaxZoom, over = CITY_Z - TERRAIN.imageryMaxZoom, n = 2 ** CITY_Z, [t, h, col] = await Promise.all([a.bare ? null : vectorTile(CITY_Z, a.x, a.y, 24).catch((e: unknown) => { if (site) return null; throw e; }), heightTile(TERRAIN.heightMaxZoom, a.x >> up, a.y >> up, 12), photo(TERRAIN.imageryMaxZoom, a.x >> over, a.y >> over)]);
  const layer = t?.layers.building; if (!layer && !site?.list.length) return { key: a.key, tall: a.tall, ok: true, mesh: null };
  const list: Outline[] = site ? [...site.list] : []; for (let i = 0; i < (layer?.length ?? 0); i++) { const f = layer!.feature(i); if (f.type !== 3) continue; const all = f.loadGeometry(), rings = site ? outside(all, site.inside) : all; if (rings.length) list.push({ rings, props: f.properties }); }
  const land = (q: HeightTile | null, lat: number, lon: number): number => { if (!q) return flatten(lat, lon, 0); const s = 2 ** q.z; return flatten(lat, lon, sample(q, mercX(lon) * s - q.x, mercY(lat) * s - q.y)); }, s = 2 ** TERRAIN.imageryMaxZoom, ix = a.x >> over, iy = a.y >> over;
  const above = (lat: number, lon: number): [number, number, number] | null => { if (!col) return null; const i = Math.min(Math.max(Math.floor((mercX(lon) * s - ix) * DOTS), 0), DOTS - 1), j = Math.min(Math.max(Math.floor((mercY(lat) * s - iy) * DOTS), 0), DOTS - 1), k = (j * DOTS + i) * 4; return eased(col[k], col[k + 1], col[k + 2]); };
  const c = cityAt(latOf((a.y + 0.5) / n), lonOf((a.x + 0.5) / n), 5) ?? CITIES[0]; return { key: a.key, tall: a.tall, ok: true, mesh: raise(blocksOf(list, a.x, a.y, a.tall ? TALL : a.low), a.x, a.y, (lat, lon) => land(h, lat, lon), above, c.walls) };
}

self.onmessage = async (e: MessageEvent<CityAsk>) => {
  try { const r = await build(e.data), m = r.ok ? r.mesh : null; self.postMessage(r, m ? [m.pos.buffer, m.face.buffer, m.tint.buffer, m.uv.buffer, m.index.buffer] : []); } catch { self.postMessage({ key: e.data.key, tall: e.data.tall, ok: false } satisfies CityReply); }
};
