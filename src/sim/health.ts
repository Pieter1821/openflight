import { clamp } from './geo.ts';
import type { AircraftType } from './types.ts';

/** What can go wrong. `frame` is damage from flying too fast or pulling too hard. */
export type Part = 'engine' | 'rough' | 'birds' | 'hydraulics' | 'electrics' | 'gear' | 'flaps' | 'tyre' | 'brakes' | 'leak' | 'frame';

/** The state of the machine. Nothing here ever ends a flight: damage makes the aircraft harder to fly, never impossible. */
export interface Health {
  /** Share of its power each engine can still give, left then right. With one engine only the first counts. */ power: [number, number];
  /** Share of control travel left, and how fast the controls move. */ controls: number; quick: number;
  /** Share of lift lost on the left and right wing, and extra drag as a share of the body's own. */ torn: [number, number]; drag: number;
  electrics: boolean; hydraulics: boolean; /** False when they are stuck where they are. */ flaps: boolean; gear: boolean;
  /** Burst tyres: nose or tail, left, right. */ burst: [boolean, boolean, boolean]; /** Share of brake force left. */ brakes: number; /** Fuel runs out of a hole. */ leak: boolean;
  /** How close the airframe is to breaking, 0 to 1. */ strain: number;
  /** Heat in the brakes and in a piston engine. 1 is the limit. */ hot: number; cyl: number; cooked: number;
  /** Ice on the wings and in the carburettor, 0 to 1, and whether the heating is on. */ ice: number; carb: number; heating: boolean;
  /** What broke since somebody last looked. */ news: Part[];
}
export const sound = (): Health => ({ power: [1, 1], controls: 1, quick: 1, torn: [0, 0], drag: 0, electrics: true, hydraulics: true, flaps: true, gear: true, burst: [false, false, false], brakes: 1, leak: false, strain: 0, hot: 0, cyl: 0.3, cooked: 0, ice: 0, carb: 0, heating: false, news: [] });
export const damaged = (h: Health): boolean => h.power[0] < 1 || h.power[1] < 1 || h.controls < 1 || h.torn[0] + h.torn[1] + h.drag > 0 || !h.electrics || !h.hydraulics || !h.flaps || !h.gear || h.burst.some(Boolean) || h.brakes < 1 || h.leak;

/** The faults that make sense on this aircraft. */
export const partsOf = (S: AircraftType): Part[] => ['engine', ...(S.engine.kind === 'jet' ? [] : ['rough' as const]), 'birds', ...(S.gear.folds ? ['hydraulics' as const, 'gear' as const] : []), 'electrics', ...(S.flapSteps[3] ? ['flaps' as const] : []), 'tyre', 'brakes', ...(S.fuel ? ['leak' as const] : [])];

/** Breaks something. `pick` is a number from 0 to 1 that settles which side or how bad. */
export function fail(h: Health, S: AircraftType, part: Part, pick: number): void {
  const side = pick < 0.5 ? 0 : 1, twin = S.engine.kind === 'jet' && !!S.engine.pods;
  if (part === 'engine') h.power[twin ? side : 0] = 0; else if (part === 'rough') h.power[0] = Math.min(h.power[0], 0.55);
  else if (part === 'birds') { if (pick < 0.3 || pick > 0.7) { const i = twin ? side : 0; h.power[i] = Math.min(h.power[i], twin ? 0.25 : 0.6); } else { h.torn[side] = Math.max(h.torn[side], 0.07); h.drag = Math.max(h.drag, 0.35); } }
  else if (part === 'hydraulics') { h.hydraulics = h.flaps = false; h.controls = Math.min(h.controls, 0.6); h.quick = 0.45; h.brakes = Math.min(h.brakes, 0.4); }
  else if (part === 'electrics') h.electrics = false; else if (part === 'gear') h.gear = false; else if (part === 'flaps') h.flaps = false;
  else if (part === 'tyre') h.burst[1 + side] = true; else if (part === 'brakes') h.brakes = Math.min(h.brakes, 0.15); else if (part === 'leak') h.leak = true;
  else { h.torn[side] = Math.min(0.16, h.torn[side] + 0.06); h.drag = Math.min(1.2, h.drag + 0.4); h.controls = Math.max(0.45, h.controls * 0.78); }
  h.news.push(part);
}

/** Where a bird hit. */ export type Spot = 'engine' | 'wing' | 'tail' | 'glass' | 'body';
/** What a bird breaks. `force` is 1 for a gull at 150 knots, and side 0 is left. Many hits add up, but there is always enough left to fly home with. True when it did any harm. */
export function peck(h: Health, S: AircraftType, spot: Spot, side: 0 | 1, force: number): boolean {
  const twin = S.engine.kind === 'jet' && !!S.engine.pods;
  if (spot === 'engine') { const loss = Math.min(0.7, 0.28 * force); if (loss < 0.03) return false; const i = twin ? side : 0, least = !twin ? 0.4 : h.power[1 - i] < 0.5 ? 0.45 : 0.15; if (h.power[i] <= least) return false; h.power[i] = Math.max(least, h.power[i] * (1 - loss * (twin ? 1 : 0.6))); return true; }
  if (force < 0.15 || spot === 'glass') return false; if (spot === 'tail') { h.controls = Math.min(h.controls, Math.max(0.7, h.controls - 0.08 * force)); return true; }
  if (spot === 'wing') { h.torn[side] = Math.max(h.torn[side], Math.min(0.1, h.torn[side] + 0.035 * force)); h.drag = Math.max(h.drag, Math.min(0.5, h.drag + 0.12 * force)); return true; } if (force < 0.5) return false; h.drag = Math.max(h.drag, Math.min(0.5, h.drag + 0.05 * force)); return true;
}

export interface Loads { /** Dial speed in knots. */ kt: number; mach: number; g: number; /** Radians of flap out. */ flaps: number; wheels: number; /** Engine power as a share of full, on piston engines. */ work: number }
/** Highest Mach number for an airliner. */ const MMO = 0.86;
/** How far past the never-exceed speed it is: 1 is exactly on it. */
export const over = (S: AircraftType, kt: number, mach: number): number => Math.max(kt / S.limits[4], S.deck ? mach / ((S.mmo ?? MMO) + 0.04) : 0);

/** Flying too fast, or pulling too hard uses up the margin the airframe has. Easing off gives it back. */
export function wear(h: Health, S: AircraftType, l: Loads, dt: number, pick: number): void {
  const r = over(S, l.kt, l.mach), g = l.wheels ? 0 : Math.max(l.g / S.gMax, -l.g / (S.gMax * 0.5));
  // A little too fast gives you half a minute. A fifth too fast gives you a second or two. Past one and a half times the load limit, almost nothing.
  const rate = (r > 1 ? 0.02 + 9 * (r - 1) ** 1.6 : 0) + (g > 1.05 ? 0.8 * (g - 1.05) + (g > 1.5 ? 1.5 : 0) : 0);
  h.strain = rate ? h.strain + rate * dt : Math.max(0, h.strain - dt / 25); if (h.strain >= 1) { h.strain = 0.3; fail(h, S, 'frame', pick); }
  if (S.engine.kind !== 'jet') {
    // Cylinders are cooled by the air going past, so a slow climb at full power is what overheats them.
    const cool = clamp(l.kt / (S.limits[1] * 1.55), 0.5, 1.6); h.cyl += (0.3 + (0.6 * l.work) / cool ** 0.6 - h.cyl) * (dt / 70); h.cooked = Math.max(0, h.cooked + (h.cyl > 1 ? (h.cyl - 1) * 0.6 : -0.01) * dt);
    if (h.cooked >= 1 && h.power[0] > 0.55) { h.cooked = 0; fail(h, S, 'rough', pick); }
  }
}
/** Ice builds in cold cloud and rain, and melts with the heating on or in warm air. `wet` is how much water the air holds, `temp` is in degrees. */
export function freeze(h: Health, S: AircraftType, temp: number, wet: number, throttle: number, dt: number): void {
  const cold = temp < 0 && temp > -25 ? wet : 0; h.ice = clamp(h.ice + (cold && !h.heating ? cold / 150 : h.heating ? -1 / 25 : temp > 2 ? -1 / 60 : 0) * dt, 0, 1);
  if (S.engine.kind !== 'fixed') return; // Only the engine with a carburettor can choke on its own ice, on damp days with little power.
  h.carb = clamp(h.carb + (h.heating ? -1 / 12 : temp > -8 && temp < 24 && wet > 0.3 && throttle < 0.5 ? wet / 110 : -1 / 90) * dt, 0, 1);
}
