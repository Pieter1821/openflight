import { DEG, eulerFrom, wrapPi } from '../sim/geo.ts';
import type { Aircraft } from '../sim/physics.ts';
import type { AircraftType } from '../sim/types.ts';

/** Aerobatic figures the game can recognise and score. */
export type FigureId = 'roll' | 'loop' | 'immelmann' | 'splits';
export const FIGURES: Record<FigureId, { name: string; how: string }> = {
  roll: { name: 'Roll', how: 'All the way round, holding height and heading' },
  loop: { name: 'Loop', how: 'Pull right over the top, back to the height you started at' },
  immelmann: { name: 'Immelmann', how: 'Half a loop up, then half a roll to fly level the other way' },
  splits: { name: 'Split-S', how: 'Half a roll, then pull down and out the other way. Start high' },
};
/** Only the two aircraft built for it are scored. The others can be made to do some of this, but it is not their job. */
export const figuresOf = (T: AircraftType): FigureId[] => (T.combat || T.id === 'aerobat' ? ['roll', 'loop', 'immelmann', 'splits'] : []);

export interface Figure { id: FigureId; /** Out of 100. */ points: number; /** What could be better, worst first. */ notes: string[] }

/**
 * Watches the flight from one moment of level flight to the next, and adds up how far the aircraft turned around its own axes in between.
 * A steep turn never goes upside down, so it is never taken for a loop.
 */
export class Figures {
  private busy = false; private level = 0; private roll = 0; private pull = 0; private secs = 0; private over = false; private steep = 0; private g = 0;
  private from = { h: 0, hdg: 0, tas: 0 }; private top = 0; private low = 0;
  reset(): void { this.busy = false; this.level = 0; }

  watch(dt: number, ac: Aircraft): Figure | null {
    const t = ac.t, e = eulerFrom(ac.s.q, t.ned); if (!figuresOf(ac.type).length || t.wheels) { this.reset(); return null; }
    const even = Math.abs(e.roll) < 22 * DEG && Math.abs(e.pitch) < 28 * DEG;
    if (!this.busy) { if (even) { this.from = { h: t.lla.h, hdg: e.hdg, tas: t.tas }; return null; } this.busy = true; this.level = this.roll = this.pull = this.secs = this.steep = this.g = 0; this.over = false; this.top = this.low = t.lla.h; }
    this.secs += dt; this.roll += ac.s.w[0] * dt; this.pull += ac.s.w[1] * dt; this.over ||= Math.abs(e.roll) > 150 * DEG && Math.abs(e.pitch) < 60 * DEG; this.steep = Math.max(this.steep, Math.abs(e.pitch)); this.g = Math.max(this.g, t.g); this.top = Math.max(this.top, t.lla.h); this.low = Math.min(this.low, t.lla.h);
    this.level = even ? this.level + dt : 0; if (this.level < 0.35) { if (this.secs > 90) this.reset(); return null; }
    this.busy = false; const id = this.kind(e.hdg, t.lla.h); return id && this.judge(id, e.hdg, t.lla.h, ac.type);
  }

  private kind(hdg: number, h: number): FigureId | null {
    if (!this.over) return null; const r = Math.abs(this.roll) / DEG, p = this.pull / DEG, back = Math.abs(wrapPi(hdg - this.from.hdg)) > 125 * DEG;
    if (r > 320 && r < 420 && Math.abs(p) < 110 && !back) return 'roll';
    if (p > 300 && p < 430 && r < 90 && this.steep > 60 * DEG && !back) return 'loop';
    if (r > 120 && r < 240 && p > 110 && p < 260 && back && this.steep > 50 * DEG) return h > this.from.h ? 'immelmann' : 'splits';
    return null;
  }

  private judge(id: FigureId, hdg: number, h: number, T: AircraftType): Figure {
    // A fast aircraft draws bigger figures, so height is measured against the size of its turns.
    const size = Math.max(80, (this.from.tas * this.from.tas) / 9.81 / 4), reverse = id === 'immelmann' || id === 'splits', off = Math.abs(wrapPi(hdg - this.from.hdg - (reverse ? Math.PI : 0))) / DEG, miss = h - this.from.h, faults: [number, string][] = [];
    faults.push([Math.min(40, Math.max(0, off - 3) * 1.6), `${Math.round(off)}° off your line`]);
    if (!reverse) { const d = id === 'roll' ? Math.max(this.top - this.from.h, this.from.h - this.low) : Math.abs(miss); faults.push([Math.min(45, Math.max(0, d / size - 0.08) * (id === 'roll' ? 70 : 60)), id === 'roll' ? `height moved ${Math.round(d)} m` : `ended ${Math.round(d)} m ${miss < 0 ? 'lower' : 'higher'}`]); }
    if (this.g > T.gMax * 1.03) faults.push([25, `${this.g.toFixed(1)} g is too much for this aircraft`]);
    const lost = faults.filter(([n]) => n >= 2).sort((a, b) => b[0] - a[0]); return { id, points: Math.max(0, Math.round(100 - faults.reduce((s, [n]) => s + n, 0))), notes: lost.map(([, s]) => s) };
  }
}

const KEY = 'openflight-figures';
type Bests = Record<string, number>;
/** Best scores, by aircraft and figure. */
export function readBests(text: string | null): Bests { try { const o = JSON.parse(text ?? '{}') as unknown; return o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).filter(([, v]) => Number.isFinite(v))) : {}; } catch { return {}; } }
export function bestOf(T: AircraftType, id: FigureId): number | null { try { return readBests(localStorage.getItem(KEY))[`${T.id} ${id}`] ?? null; } catch { return null; } }
/** Keeps a score when it is the best so far, and says whether it was. */
export function keepBest(T: AircraftType, f: Figure): boolean { try { const all = readBests(localStorage.getItem(KEY)), k = `${T.id} ${f.id}`; if (f.points <= (all[k] ?? -1)) return false; localStorage.setItem(KEY, JSON.stringify({ ...all, [k]: f.points })); return true; } catch { return false; } }
