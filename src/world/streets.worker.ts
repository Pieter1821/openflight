/// <reference lib="webworker" />
import { DEG, llaToEcef } from '../sim/geo.ts';
import { flatten } from './airfield.ts';
import { inTheWay } from './cityData.ts';
import { heightTile, limit, sample, type HeightTile } from './heights.ts';
import { FAR_Z, NEAR_Z, UNITS, builtAt, builtUp, carsOf, flatMap, keepsLeft, lightsOf, pack, roadsOf, streetsNear, townsOf, whiteAt, wideOf, type Built, type Road } from './streetData.ts';
import type { StreetAsk, StreetReply } from './streets.ts';
import { latOf, lonOf, mercX, mercY } from './tiles.ts';
import { vectorTile } from './vectorData.ts';

interface Town { z: number; x: number; y: number; roads: Road[]; built: Built }
const towns = new Map<string, Promise<Town | null>>(); let most = 40;
/** The roads of one piece and how built up it is. Lamps and the light on the ground come from the same ones. */
function townOf(z: number, x: number, y: number): Promise<Town | null> {
  const key = `${z}/${x}/${y}`; let p = towns.get(key); if (p) { towns.delete(key); towns.set(key, p); return p; }
  p = vectorTile(z, x, y, 2).then((t) => { if (!t) return null; const roads = roadsOf(t.layers.transportation); if (!roads.length) return null; return { z, x, y, roads, built: builtUp(roads, townsOf(t.layers.landuse), z, wideOf(z, y)) }; });
  towns.set(key, p); p.catch(() => towns.delete(key)); if (towns.size > most) towns.delete(towns.keys().next().value!); return p;
}

async function lamps(a: Extract<StreetAsk, { kind: 'lamps' }>): Promise<StreetReply> {
  const [t, h] = await Promise.all([townOf(a.z, a.x, a.y), heightTile(a.z, a.x, a.y, 14)]); if (!t) return { kind: 'lamps', key: a.key, ok: true, mesh: null };
  const s = h ? 2 ** h.z : 1, land = (q: HeightTile | null, lat: number, lon: number): number => (q ? flatten(lat, lon, sample(q, mercX(lon) * s - q.x, mercY(lat) * s - q.y)) : flatten(lat, lon, 0)), n = 2 ** a.z, left = keepsLeft(latOf((a.y + 0.5) / n) / DEG, lonOf((a.x + 0.5) / n) / DEG), near = a.z >= NEAR_Z;
  return { kind: 'lamps', key: a.key, ok: true, mesh: pack(lightsOf(t.roads, t.built, a.z, a.x, a.y, a.most), near ? carsOf(t.roads, t.built, a.z, a.x, a.y, left) : [], a.z, a.x, a.y, (lat, lon) => land(h, lat, lon), (lat, lon, top) => !inTheWay(lat, lon, top, 45)) };
}

/** The light that lies on the ground, seen from above: red for the orange lamps, green for the white ones. */
async function map(a: Extract<StreetAsk, { kind: 'map' }>): Promise<StreetReply> {
  const z = a.far ? FAR_Z : NEAR_Z, S = a.size, all = await Promise.all(streetsNear(a.lat, a.lon, z, a.wide * (a.far ? 0.5 : 0.6)).map((k) => townOf(k.z, k.x, k.y).catch(() => undefined))), F = flatMap(a.lat, a.lon, a.wide), g = new OffscreenCanvas(S, S).getContext('2d', { willReadFrequently: true })!, whole = all.every((t) => t !== undefined);
  g.fillStyle = '#000'; g.fillRect(0, 0, S, S); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round'; g.imageSmoothingQuality = 'high';
  for (const t of all) {
    if (!t) continue; const n = 2 ** z, on = (x: number, y: number): [number, number] => { const [e, k] = F.on(latOf((t.y + y / UNITS) / n), lonOf((t.x + x / UNITS) / n)); return [e * S, k * S]; }, N = t.built.n, o = on(0, 0), r = on(UNITS, 0), d = on(0, UNITS);
    // The town as a whole glows a little, also where the map leaves out the smallest streets.
    const c = new OffscreenCanvas(N, N), cg = c.getContext('2d')!, px = cg.createImageData(N, N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const B = t.built.data[j * N + i], w = whiteAt(t.x + (i + 0.5) / N, t.y + (j + 0.5) / N, z), k = (j * N + i) * 4, v = (a.far ? 62 : 15) * B * B; px.data[k] = v * (1 - w); px.data[k + 1] = v * w; px.data[k + 3] = 255; } cg.putImageData(px, 0, 0);
    g.setTransform((r[0] - o[0]) / N, (r[1] - o[1]) / N, (d[0] - o[0]) / N, (d[1] - o[1]) / N, o[0], o[1]); g.drawImage(c, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0);
    const paths = new Map<string, Path2D>();
    for (const { line, kind } of t.roads) { let p = on(line[0].x, line[0].y); for (let i = 1; i < line.length; i++) { const A = line[i - 1], B = line[i], q = on(B.x, B.y), mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2; if (mx >= 0 && my >= 0 && mx < UNITS && my < UNITS && Math.max(p[0], q[0]) > 0 && Math.max(p[1], q[1]) > 0 && Math.min(p[0], q[0]) < S && Math.min(p[1], q[1]) < S) { const b = Math.ceil(builtAt(t.built, mx, my) * 5 - 0.15); if (b > 0) { const key = `${b}/${Math.round(whiteAt(t.x + mx / UNITS, t.y + my / UNITS, z) * 4)}/${kind < 2 ? 0 : kind < 4 ? 1 : 2}`; let path = paths.get(key); if (!path) paths.set(key, (path = new Path2D())); path.moveTo(...p); path.lineTo(...q); } } p = q; } }
    for (const [key, path] of paths) { const [b, w4, k] = key.split('/').map(Number), w = w4 / 4, v = (a.far ? [90, 70, 50] : [165, 140, 82])[k] * (b / 5), m = a.wide / S; g.lineWidth = Math.max((a.far ? [150, 120, 100] : [30, 24, 16])[k] / m, 1.1); g.strokeStyle = `rgb(${Math.round(v * (1 - w))},${Math.round(v * w)},0)`; g.stroke(path); }
  }
  const px = g.getImageData(0, 0, S, S).data, data = new Uint8Array(S * S * 2); for (let i = 0, j = 0; i < px.length; i += 4, j += 2) { data[j] = px[i]; data[j + 1] = px[i + 1]; }
  return { kind: 'map', far: a.far, ok: true, whole, lat: a.lat, lon: a.lon, wide: a.wide, size: S, center: llaToEcef(a.lat, a.lon, 0), e: F.e, n: F.n, data };
}

self.onmessage = async (e: MessageEvent<StreetAsk | { keep: number }>) => {
  const a = e.data; if ('keep' in a) { most = a.keep; limit(4); return; }
  try { const r = a.kind === 'map' ? await map(a) : await lamps(a), move: Transferable[] = []; if (r.ok && r.kind === 'map') move.push(r.data.buffer as ArrayBuffer); else if (r.ok && r.kind === 'lamps' && r.mesh) { move.push(r.mesh.at.buffer, r.mesh.how.buffer); if (r.mesh.cars) move.push(r.mesh.cars.a.buffer, r.mesh.cars.b.buffer); } self.postMessage(r, move); }
  catch { self.postMessage((a.kind === 'map' ? { kind: 'map', far: a.far, ok: false } : { kind: 'lamps', key: a.key, ok: false }) satisfies StreetReply); }
};
