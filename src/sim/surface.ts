import { clamp, lerp, smoothstep } from './geo.ts';

/** What the tyres stand on. */
export interface Skin { paved: boolean; /** Depth of water on top, in millimetres. */ water: number; /** Height of the small bumps, in metres. */ rough: number; /** Open water, too deep to roll on. */ deep?: boolean }
export const DRY: Skin = { paved: true, water: 0, rough: 0 }, GRASS: Skin = { paved: false, water: 0, rough: 0 }, SEA: Skin = { paved: false, water: 0, rough: 0, deep: true };

/** Speed in knots above which a tyre can ride up on deep water: nine times the square root of its pressure in psi. */
export const planing = (psi: number): number => 9 * Math.sqrt(psi);

/** Grip of a tyre as a share of the weight on it. Water matters more the faster you go, because it has less time to get out of the way. */
export function grip(k: Skin, speed: number, psi: number): number {
  if (!k.paved) return lerp(0.5, 0.28, smoothstep(0.2, 2, k.water));
  if (k.water <= 0) return 0.75;
  const kt = speed / 0.5144, wet = smoothstep(0.05, 0.6, k.water), V = planing(psi);
  // Deep water already carries part of the weight well below the speed where the tyre lifts off completely.
  return 0.75 * lerp(1, lerp(0.8, 0.46, clamp(kt / 140, 0, 1)), wet) * (1 - smoothstep(1.7, 2.9, k.water) * (0.45 * clamp(kt / V, 0, 1) + 0.45 * smoothstep(0.88 * V, 1.04 * V, kt)));
}
/** True while a tyre rides on the water instead of the runway. */
export const skims = (k: Skin, speed: number, psi: number): boolean => k.paved && k.water > 2.2 && speed / 0.5144 > planing(psi) * 0.96;

/** Drag from pushing water aside, in newtons for one wheel. `width` is the width of its tyres in metres. */
export const splash = (k: Skin, speed: number, width: number): number => (k.paved && k.water > 0.3 ? 0.2 * k.water * width * speed * speed : 0);

/** Height of the small bumps at a place, in metres. It depends only on the place, so everybody rolls over the same ones. */
export function bumpAt(x: number, y: number, rough: number): number {
  return rough ? rough * (0.45 * Math.sin(x * 0.71 + 1.7 * Math.sin(y * 0.23)) + 0.35 * Math.sin(y * 0.93 + x * 0.19) + 0.2 * Math.sin(x * 1.9 - y * 1.6)) : 0;
}

/** Depth of water that builds up on a runway in steady rain. `rain` runs from 0 to 1. */
export const filmFor = (rain: number): number => (rain < 0.02 ? 0 : 0.2 + 3.7 * rain ** 1.5);
/** Water on the ground. It gathers within seconds and takes a few minutes to dry. */
export class Film {
  mm = 0;
  settle(rain: number): void { this.mm = filmFor(rain); }
  update(dt: number, rain: number): void { const to = filmFor(rain); this.mm += (to - this.mm) * (1 - Math.exp(-dt / (to > this.mm ? 9 : 70))); if (!to && this.mm < 0.03) this.mm = 0; }
}

export type Wetness = 'dry' | 'damp' | 'wet' | 'flooded';
export const wetness = (mm: number): Wetness => (mm < 0.05 ? 'dry' : mm < 0.6 ? 'damp' : mm < 2.2 ? 'wet' : 'flooded');
/** The words pilots get before landing. */
export const CONDITION: Record<Wetness, { runway: string; braking: string }> = { dry: { runway: 'dry', braking: 'good' }, damp: { runway: 'damp', braking: 'good' }, wet: { runway: 'wet', braking: 'medium' }, flooded: { runway: 'standing water', braking: 'poor' } };
