import type { ChartAsk, ChartName, ChartReply } from './chartData.ts';

export interface ChartTile { bmp: ImageBitmap; names: ChartName[] }
type Helper = Pick<Worker, 'postMessage' | 'terminate'> & { onmessage: ((e: MessageEvent<ChartReply>) => void) | null; onerror: ((e: ErrorEvent) => void) | null };
const BUSY = 4;

/** The painted pieces of the chart. They are made next to the game, a few at a time, and only those in view are asked for. */
export class Chart {
  /** Nothing arrives, so the map should show photos instead. */ broken = false;
  private helper: Helper | null = null; private tiles = new Map<string, ChartTile>(); private busy = new Set<string>(); private later = new Map<string, number>(); private wanted: (ChartAsk & { near: number })[] = []; private missed = 0; private spawn: () => Helper;
  constructor(spawn: () => Helper = () => new Worker(new URL('./chart.worker.ts', import.meta.url), { type: 'module' })) { this.spawn = spawn; }

  /** A piece, or null while it is still being painted. `near` says how much it matters: the lowest is painted first. */
  get(z: number, x: number, y: number, size: number, near: number): ChartTile | null {
    const t = this.held(z, x, y, true); if (t) return t; const n = 2 ** z, col = ((x % n) + n) % n; this.wanted.push({ key: `${z}/${col}/${y}`, z, x: col, y, size, near }); return null;
  }
  held(z: number, x: number, y: number, used = false): ChartTile | null { const n = 2 ** z, k = `${z}/${((x % n) + n) % n}/${y}`, t = this.tiles.get(k); if (t && used) { this.tiles.delete(k); this.tiles.set(k, t); } return t ?? null; }

  /** Call once a picture, after asking for everything in view. `most` is how many pieces may stay in memory. */
  work(now: number, most: number): void {
    const list = this.wanted.sort((a, b) => a.near - b.near); this.wanted = [];
    for (const { key, z, x, y, size } of list) { if (this.busy.size >= BUSY || this.broken) break; if (this.busy.has(key) || (this.later.get(key) ?? 0) > now) continue; this.later.delete(key); this.busy.add(key); this.hire().postMessage({ key, z, x, y, size } satisfies ChartAsk); }
    for (const [k, t] of this.tiles) { if (this.tiles.size <= most) break; this.tiles.delete(k); t.bmp.close(); }
  }
  private hire(): Helper {
    if (this.helper) return this.helper; const h = this.helper = this.spawn();
    h.onmessage = ({ data: r }) => { this.busy.delete(r.key); if (r.ok) { this.missed = 0; this.tiles.get(r.key)?.bmp.close(); this.tiles.set(r.key, { bmp: r.bmp!, names: r.names! }); return; } this.later.set(r.key, performance.now() + 4000); if (++this.missed >= (this.tiles.size ? 12 : BUSY)) this.broken = true; };
    // A helper that can't even start will never answer.
    h.onerror = () => { this.broken = true; this.busy.clear(); }; return h;
  }
  /** The map was opened again: worth another try. */
  retry(): void { if (!this.broken) return; this.broken = false; this.missed = 0; this.later.clear(); this.busy.clear(); this.helper?.terminate(); this.helper = null; }
}
