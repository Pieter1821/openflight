import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { CHART } from '../config.ts';

/** OpenStreetMap data in square pieces, for the map and for the cities. Each helper keeps its own few in memory. */
let edition: Promise<string> | null = null;
/** Where the newest data is. The address changes with every edition, so it is asked for once and again after a failure. */
const address = (): Promise<string> => (edition ??= fetch(CHART.indexUrl).then(async (r) => { if (!r.ok) throw new Error(`chart ${r.status}`); const u = ((await r.json()) as { tiles?: unknown[] }).tiles?.[0]; if (typeof u !== 'string' || !u.startsWith('https://')) throw new Error('chart address'); return u; }).catch((e: unknown) => { edition = null; throw e; }));
const held = new Map<string, Promise<VectorTile | null>>();
/** One piece, or null where there is none. Keeps the last `most` of them. */
export async function vectorTile(z: number, x: number, y: number, most = 12): Promise<VectorTile | null> {
  const key = `${z}/${x}/${y}`; let p = held.get(key); if (p) return p;
  p = address().then(async (u) => { const r = await fetch(u.replace('{z}/{x}/{y}', key)); if (r.status === 404 || r.status === 204) return null; if (!r.ok) { if (r.status === 410 || r.status === 403) edition = null; throw new Error(`chart ${r.status}`); } const b = await r.arrayBuffer(); return b.byteLength ? new VectorTile(new PbfReader(new Uint8Array(b))) : null; });
  held.set(key, p); p.catch(() => held.delete(key)); if (held.size > most) held.delete(held.keys().next().value!); return p;
}
