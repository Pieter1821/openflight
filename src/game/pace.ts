import { clamp } from '../sim/geo.ts';

/** Milliseconds between two pictures: as fast as an ordinary screen, or half of that to stay cool and save the battery. */
export const FULL = 1000 / 60, STEADY = 1000 / 30;

/** Decides which refreshes of the screen get a new picture, so that 30 a second come evenly on a screen of 60, 90, 120 or 144 Hz. */
export class Pacer {
  private step = FULL; private before = 0; private shown = -1e9;
  /** `now` is the time of this refresh and `every` the time wanted between pictures, or 0 for every refresh. */
  due(now: number, every: number): boolean {
    const gap = now - this.before; this.before = now; if (gap > 0 && gap < 60) this.step += (gap - this.step) * (gap < this.step ? 0.3 : 0.02);
    // Half a refresh early is still the right one: the next would be half a refresh late.
    if (every && now - this.shown < every - Math.min(this.step, every) * 0.5) return false; this.shown = now; return true;
  }
}

/** What the player's phone can keep up with. `sharp` counts down the resolution, `less` the scenery, then the other aircraft, then the clouds. */
export interface Load { sharp: number; less: number }
export interface Cut { /** Share of trees and buildings. */ scenery: number; /** Share of the detail of the ground. */ ground: number; /** Other aircraft drawn in full. */ models: number; /** One flat sheet of cloud. */ flat: boolean }
export const CUTS: Cut[] = [{ scenery: 1, ground: 1, models: 2, flat: false }, { scenery: 0.7, ground: 0.85, models: 2, flat: false }, { scenery: 0.45, ground: 0.7, models: 2, flat: false }, { scenery: 0.45, ground: 0.7, models: 1, flat: false }, { scenery: 0.45, ground: 0.6, models: 0, flat: false }, { scenery: 0.45, ground: 0.6, models: 0, flat: true }];
/** One measurement: the usual time between pictures, on the processor and on the graphics chip, in milliseconds. The last is 0 where the browser hides it, as most phones do. */
export interface Took { gap: number; cpu: number; gpu: number }

/** The one place that cuts back when a phone falls behind. It acts within a second, and takes back a cut only after a long calm time. A step that turned out too much is tried again later and later, so the picture never swings to and fro. */
export class Keeper {
  readonly load: Load; private steps: number; private late = 0; private calm = 0; private wait = 12; private since = 1e9; private last: 'sharp' | 'less' | null = null;
  /** `steps` is how many resolutions there are. */
  constructor(steps: number, load: Partial<Load> | null = null) { this.steps = steps; const whole = (v: unknown, most: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), 0, most) : 0); this.load = { sharp: whole(load?.sharp, steps - 1), less: whole(load?.less, CUTS.length - 1) }; }
  get cut(): Cut { return CUTS[this.load.less]; }
  /** Takes in one measurement over `dt` seconds. True when something has to change. */
  judge(t: Took, every: number, dt: number): boolean {
    const L = this.load, { gap, cpu, gpu } = t, over = Math.max(gap / every, (gpu / every) * 1.15, (cpu / every) * 1.2); this.since += dt;
    if (over > 1.2) {
      this.calm = 0; this.late += over > 1.6 ? 2 : 1; if (this.late < 2) return false; this.late = 0;
      if (this.since < 20 && this.last) { L[this.last]++; this.wait = Math.min(this.wait * 2, 240); this.since = 1e9; this.last = null; return true; }
      // Fewer pixels do not help a processor that is behind, so then the scenery goes first.
      const busy = cpu > gap * 0.7, sharp = L.sharp < this.steps - 1, less = L.less < CUTS.length - 1; if (!sharp && !less) return false; if (sharp && (!busy || !less)) L.sharp++; else L.less++; return true;
    }
    this.late = 0; if (over > 1.08 || cpu > every * 0.6 || gpu > every * 0.6) { this.calm = 0; return false; }
    this.calm += dt; if (this.calm < this.wait || (!L.sharp && !L.less)) return false; this.calm = 0; this.since = 0; this.last = L.less ? 'less' : 'sharp'; L[this.last]--; return true;
  }
}
const KEY = 'openflight-pace-2';
export function loadPace(picture: string): Partial<Load> | null { try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Partial<Load> & { picture?: string }) | null; return v && v.picture === picture ? v : null; } catch { return null; } }
export function savePace(picture: string, load: Load): void { try { localStorage.setItem(KEY, JSON.stringify({ picture, ...load })); } catch { /* Private windows may refuse storage. */ } }
