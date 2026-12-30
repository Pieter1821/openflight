/// <reference lib="webworker" />
import type { VectorTileFeature } from '@mapbox/vector-tile';
import { TERRAIN } from '../config.ts';
import { heightTile } from '../world/heights.ts';
import { EARTH_AROUND, latOf } from '../world/tiles.ts';
import { vectorTile } from '../world/vectorData.ts';
import { CELLS, EXTENT, hills, nameOf, sourceOf, type ChartAsk, type ChartName, type ChartReply } from './chartData.ts';

const WATER = '#a9cfe6', URBAN = new Set(['residential', 'commercial', 'industrial', 'retail', 'garages']);
const COVER: Record<string, string> = { wood: 'rgba(120,168,104,.42)', ice: 'rgba(250,253,255,.85)', sand: 'rgba(245,228,180,.6)', wetland: 'rgba(150,196,180,.35)', grass: 'rgba(176,206,140,.22)', farmland: 'rgba(238,234,190,.2)' };
/** Roads from small to large: first zoom, width at zoom 12, colour and edge. */
const ROADS: Record<string, [number, number, string, string]> = { service: [15, 0.35, '#ffffff', '#b9b7ae'], minor: [13, 0.6, '#ffffff', '#b9b7ae'], tertiary: [12, 1, '#ffffff', '#c9c5ba'], secondary: [11, 1.4, '#fffdf6', '#c8bd9f'], primary: [9, 1.8, '#fdf0cc', '#ccae74'], trunk: [7, 2.1, '#fbe0a4', '#c0964e'], motorway: [5, 2.6, '#f4bb86', '#b9753f'] };

async function paint(a: ChartAsk): Promise<ChartReply> {
  const s = sourceOf(a.z, a.x, a.y), up = Math.max(0, a.z - TERRAIN.heightMaxZoom), [t, h] = await Promise.all([vectorTile(s.z, s.x, s.y), heightTile(a.z - up, a.x >> up, a.y >> up, 24).catch(() => null)]);
  const c = new OffscreenCanvas(a.size, a.size), g = c.getContext('2d')!, k = a.size / 512, scale = (a.size * s.f) / EXTENT, metre = a.size / ((EARTH_AROUND * Math.cos(latOf((a.y + 0.5) / 2 ** a.z))) / 2 ** a.z);
  const relief = new OffscreenCanvas(CELLS, CELLS); relief.getContext('2d')!.putImageData(new ImageData(hills(h, a.z, a.x, a.y), CELLS, CELLS), 0, 0); g.imageSmoothingQuality = 'high'; g.drawImage(relief, 0, 0, a.size, a.size); g.lineJoin = g.lineCap = 'round';
  const names: ChartName[] = [], every = (layer: string, f: (q: VectorTileFeature) => void) => { const l = t?.layers[layer]; if (l) for (let i = 0; i < l.length; i++) f(l.feature(i)); };
  const trace = (q: VectorTileFeature) => { g.beginPath(); for (const ring of q.loadGeometry()) { ring.forEach((p, i) => { const x = p.x * scale - s.ox * a.size, y = p.y * scale - s.oy * a.size; if (i) g.lineTo(x, y); else g.moveTo(x, y); }); if (q.type === 3) g.closePath(); } };
  const fill = (q: VectorTileFeature, col: string) => { trace(q); g.fillStyle = col; g.fill(); }, stroke = (col: string, w: number, dash: number[] = []) => { g.setLineDash(dash.map((d) => d * k)); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
  if (!t) { g.fillStyle = WATER; if (!h) g.fillRect(0, 0, a.size, a.size); }
  every('landcover', (q) => { const col = COVER[String(q.properties.class)]; if (q.type === 3 && col) fill(q, col); });
  every('landuse', (q) => { if (q.type === 3 && URBAN.has(String(q.properties.class))) fill(q, 'rgba(218,209,192,.6)'); });
  every('water', (q) => { if (q.type !== 3 || q.properties.brunnel === 'tunnel') return; fill(q, WATER); if (q.properties.class === 'ocean') stroke('#5f93b3', 1.1 * k); });
  // The shore is stroked where the sea is cut off at the edge of a tile too, so those edges lie outside the picture.
  every('waterway', (q) => { if (q.type !== 2 || q.properties.brunnel === 'tunnel' || (q.properties.class !== 'river' && a.z < 12)) return; trace(q); stroke('#7fb2d2', (q.properties.class === 'river' ? 1.4 : 0.8) * k); });
  if (a.z >= 13) every('building', (q) => { if (q.type === 3) fill(q, 'rgba(150,138,122,.5)'); });
  every('aeroway', (q) => { const cls = q.properties.class, strip = cls === 'runway'; if (q.type === 3 && cls !== 'helipad') fill(q, strip ? '#59636d' : cls === 'aerodrome' ? 'rgba(196,200,214,.55)' : '#b4bac4'); else if (q.type === 2 && a.z >= 10) { trace(q); stroke(strip ? '#59636d' : '#98a0ac', Math.max((strip ? 45 : 18) * metre, (strip ? 2 : 0.7) * k)); } });
  const roads: { q: VectorTileFeature; w: number; col: string; edge: string; order: number }[] = [];
  every('transportation', (q) => {
    if (q.type !== 2) return; const cls = String(q.properties.class); if (cls === 'rail' && a.z >= 11 && !q.properties.service && q.properties.brunnel !== 'tunnel') { trace(q); stroke('#a5a19a', 1 * k); trace(q); stroke('#ebe8e0', 0.5 * k, [5, 5]); return; }
    const r = ROADS[cls]; if (!r || a.z < r[0] || (q.properties.brunnel === 'tunnel' && r[1] < 2)) return; roads.push({ q, w: Math.max(r[1] * 1.42 ** (a.z - 12), Math.min(r[1] * 0.42, 1)) * k, col: r[2], edge: r[3], order: r[1] + (q.properties.brunnel === 'bridge' ? 0.05 : 0) });
  });
  roads.sort((p, q) => p.order - q.order); for (const r of roads) { trace(r.q); stroke(r.edge, r.w + (a.z < 9 ? 0.6 : 1) * k); } for (const r of roads) { trace(r.q); stroke(r.col, r.w); }
  every('boundary', (q) => { const n = Number(q.properties.admin_level); if (q.type !== 2 || q.properties.maritime === 1 || n > 4) return; trace(q); if (n <= 2 && a.z < 4) stroke('rgba(123,79,142,.6)', 0.8 * k); else if (n <= 2) { stroke('rgba(255,255,255,.55)', 3.6 * k); stroke('#7b4f8e', 1.5 * k, [9, 4]); } else if (a.z >= 4) stroke('rgba(123,79,142,.55)', 0.9 * k, [4, 4]); });
  for (const layer of ['place', 'water_name', 'mountain_peak']) every(layer, (q) => { const line = q.loadGeometry()[0], p = line?.[line.length >> 1]; if (!p) return; const px = p.x * s.f - s.ox * EXTENT, py = p.y * s.f - s.oy * EXTENT, n = nameOf(layer, q.properties, px, py, a.z, a.x, a.y); if (n) names.push(n); });
  return { key: a.key, ok: true, bmp: c.transferToImageBitmap(), names };
}

self.onmessage = async (e: MessageEvent<ChartAsk>) => { try { const r = await paint(e.data); self.postMessage(r, [r.bmp!]); } catch { self.postMessage({ key: e.data.key, ok: false } satisfies ChartReply); } };
