import { EARTH_AROUND, latOf } from '../world/tiles.ts';
import { sample, type HeightTile } from '../world/heights.ts';

/** Everything about a chart tile that needs no canvas: where its data comes from, how its hills are shaded and which names are on it. */
export const CELLS = 256, EXTENT = 4096, MAX_DATA = 14;

export type NameKind = 'country' | 'sea' | 'city' | 'town' | 'village' | 'suburb' | 'island' | 'lake' | 'peak';
/** `x` and `y` are places on the world map, from 0 to 1. A lower `rank` matters more. */
export interface ChartName { name: string; kind: NameKind; rank: number; x: number; y: number; /** Metres, for a peak. */ h: number }
export interface ChartAsk { key: string; z: number; x: number; y: number; size: number }
export interface ChartReply { key: string; ok: boolean; bmp?: ImageBitmap; names?: ChartName[] }

/** The data tile that covers a chart tile. Past the deepest data only a part of it is needed: `f` times enlarged, starting `ox`, `oy` parts in. */
export function sourceOf(z: number, x: number, y: number): { z: number; x: number; y: number; f: number; ox: number; oy: number } {
  const over = Math.max(0, z - MAX_DATA), f = 2 ** over; return { z: z - over, x: x >> over, y: y >> over, f, ox: x - ((x >> over) << over), oy: y - ((y >> over) << over) };
}

/** Land colours by height in metres, as on a paper chart: green lowland, sand, brown, then nearly white. */
const LAND: [number, number, number, number][] = [[0, 234, 238, 224], [250, 235, 237, 217], [700, 239, 233, 210], [1400, 234, 218, 186], [2400, 216, 186, 150], [3600, 212, 196, 184], [4800, 244, 242, 240]];
function land(h: number, out: number[]): void { let i = 1; while (i < LAND.length - 1 && LAND[i][0] < h) i++; const a = LAND[i - 1], b = LAND[i], t = Math.min(Math.max((h - a[0]) / (b[0] - a[0]), 0), 1); for (let k = 0; k < 3; k++) out[k] = a[k + 1] + (b[k + 1] - a[k + 1]) * t; }

/** Shaded land for one chart tile, lit from the north-west. Zoomed out, slopes are drawn steeper than they are, or continents would look flat. */
export function hills(t: HeightTile | null, z: number, x: number, y: number): Uint8ClampedArray<ArrayBuffer> {
  const S = CELLS, out = new Uint8ClampedArray(S * S * 4), H = new Float32Array(S * S), n = 2 ** z, rgb = [0, 0, 0];
  if (t) { const f = 2 ** (z - t.z), ox = x / f - t.x, oy = y / f - t.y; for (let j = 0, k = 0; j < S; j++) for (let i = 0; i < S; i++, k++) H[k] = sample(t, ox + (i + 0.5) / S / f, oy + (j + 0.5) / S / f); }
  const cell = (EARTH_AROUND * Math.cos(latOf((y + 0.5) / n))) / n / S, steep = 1.3 * 1.3 ** Math.max(0, 12 - z);
  for (let j = 0, k = 0; j < S; j++) for (let i = 0; i < S; i++, k++) {
    const i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, S - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, S - 1), e = ((H[j * S + i1] - H[j * S + i0]) / ((i1 - i0) * cell)) * steep, s = ((H[j1 * S + i] - H[j0 * S + i]) / ((j1 - j0) * cell)) * steep;
    // 1 on level ground, more on slopes facing the light, less on those turned away.
    const lit = (0.7 + 0.5 * e + 0.5 * s) / (0.7 * Math.sqrt(1 + e * e + s * s)), g = Math.min(Math.max(1 + (lit - 1) * 0.7, 0.5), 1.1); land(H[k], rgb);
    out[k * 4] = rgb[0] * g; out[k * 4 + 1] = rgb[1] * g; out[k * 4 + 2] = rgb[2] * g; out[k * 4 + 3] = 255;
  }
  return out;
}

const PLACES: Record<string, NameKind> = { country: 'country', city: 'city', town: 'town', village: 'village', suburb: 'suburb', island: 'island' };
const WATERS: Record<string, NameKind> = { ocean: 'sea', sea: 'sea', bay: 'sea', strait: 'sea', lake: 'lake' };
type Props = Record<string, unknown>;
/** The name of one thing on the chart, or null when it has none we show. `px`, `py` are where it is in its data tile. */
export function nameOf(layer: string, p: Props, px: number, py: number, z: number, x: number, y: number): ChartName | null {
  if (px < 0 || py < 0 || px >= EXTENT || py >= EXTENT) return null; const cls = String(p.class), kind = layer === 'place' ? PLACES[cls] : layer === 'water_name' ? WATERS[cls] : layer === 'mountain_peak' && cls === 'peak' ? 'peak' : undefined, name = p['name:en'] ?? p['name:latin'] ?? p.name; if (!kind || typeof name !== 'string' || !name) return null;
  const n = 2 ** z; return { name, kind, rank: typeof p.rank === 'number' ? p.rank : cls === 'ocean' ? 1 : cls === 'sea' ? 3 : 6, x: (x + px / EXTENT) / n, y: (y + py / EXTENT) / n, h: typeof p.ele === 'number' ? p.ele : 0 };
}

const ORDER: Record<NameKind, number> = { country: 0, city: 20, sea: 30, island: 60, town: 70, lake: 90, peak: 100, village: 120, suburb: 140 };
/** Lower is drawn first, so it wins when two names want the same spot. */
export const weight = (n: ChartName): number => ORDER[n.kind] + Math.min(n.rank, 19);
/** From here on a name gives way to the wonders and sights of the game. */
export const MINOR = 60;
/** Whether a name belongs on the map at this zoom. */
export function shows(n: ChartName, z: number): boolean {
  switch (n.kind) {
    case 'country': return z >= 1.8 && z < 7 && n.rank <= Math.max(2, z);
    case 'sea': return z >= (n.rank <= 1 ? 1 : n.rank <= 3 ? 3.5 : 9.5) && z < 13;
    case 'city': return z >= 4 && n.rank <= z;
    case 'town': return z >= 8;
    case 'island': return z >= 8.5 && z < 14; case 'peak': return z >= 9 && n.rank <= Math.max(1, z - 9);
    case 'lake': return z >= 11; case 'village': return z >= 11; case 'suburb': return z >= 12;
    default: { const none: never = n.kind; return !!none; }
  }
}
