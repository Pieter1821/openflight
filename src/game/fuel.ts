import { clamp } from '../sim/geo.ts';
import type { AircraftType } from '../sim/types.ts';

/** How much is in the tanks at the start, when they are filled again, and what happens when they are empty. */
export const TANKS = ['full', 'most', 'half', 'little', 'route'] as const, REFILLS = ['stop', 'field', 'never'] as const, EMPTIES = ['stop', 'limp'] as const;
export type Tanks = (typeof TANKS)[number]; export type Refill = (typeof REFILLS)[number]; export type Empty = (typeof EMPTIES)[number];
export const BURNS = ['half', 'real', 'x2', 'x5', 'x10', 'x20'] as const; export type Burn = (typeof BURNS)[number]; export const RATE: Record<Burn, number> = { half: 0.5, real: 1, x2: 2, x5: 5, x10: 10, x20: 20 };
const KT = 0.514444, SHARE = { full: 1, most: 0.75, half: 0.5, little: 0.25 } as const;

/** Kilograms a second in easy cruise. `burn` is how many times faster than real the player wants it. */
export const sip = (T: AircraftType, burn = 1): number => ((T.fuel ?? 0) / (T.hours * 3600)) * burn;
/** Kilograms for a trip of so many kilometres: the way itself, a tenth for wind and detours, the climb, and half an hour of normal flying in hand. */
export const needFor = (T: AircraftType, km: number, burn = 1): number => sip(T, burn) * ((km * 1100) / (T.cruise * 0.9 * KT) + 240) + sip(T) * 1800;
/** What the tanks hold when a flight starts. A free flight has no route to count, so it gets full tanks. */
export const startFuel = (T: AircraftType, tanks: Tanks, km: number | null, burn = 1): number => { const full = T.fuel ?? 0; return tanks !== 'route' ? full * SHARE[tanks] : km === null ? full : clamp(needFor(T, km, burn), full * 0.2, full); };
/** The furthest you could get with this fuel, flying as easily as you can. */
export const reach = (T: AircraftType, fuel: number, burn = 1): number => (fuel / Math.max(1e-9, sip(T, burn)) * T.cruise * 0.9 * KT) / 1000;

/** Watches what the engine really uses, the way a flow meter does. */
export class Gauge {
  /** Kilograms a second, smoothed. */ flow = 0; /** Burnt since the flight began. */ used = 0; private had = -1;
  reset(fuel: number, used = 0): void { this.had = fuel; this.used = used; this.flow = 0; }
  /** `lost` is what went overboard and never reached the engine. */
  update(dt: number, fuel: number, T: AircraftType, burn: number, flying: boolean, lost = 0): void {
    const went = this.had < 0 ? 0 : Math.max(0, this.had - fuel - lost); this.had = fuel; this.used += went; if (dt <= 0) return;
    // An engine at rest sips so little that the time left would mean nothing. On the ground it counts on cruise, and in a glide on slow flight.
    const now = flying ? Math.max(went / dt, sip(T, burn) * 0.6) : sip(T, burn); this.flow = this.flow && flying ? this.flow + (now - this.flow) * Math.min(1, dt / 12) : now;
  }
  /** Seconds left at the power you use now. */
  secs(fuel: number): number { return this.flow > 0 ? fuel / this.flow : Infinity; }
}

/** 0 is plenty, 1 a quarter left, 2 nearly gone, 3 empty. */
export const levelOf = (share: number): 0 | 1 | 2 | 3 => (share <= 0 ? 3 : share < 0.12 ? 2 : share < 0.25 ? 1 : 0);
export const weightText = (kg: number): string => (kg >= 1000 ? `${(kg / 1000).toFixed(1)} t` : `${Math.round(kg)} kg`);
/** Time on the gauge: short, and never more exact than it can be. */
export function timeText(secs: number): string { if (!Number.isFinite(secs)) return '9 h +'; const m = Math.floor(secs / 60); return m >= 600 ? '9 h +' : m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.floor((m % 60) / 5) * 5).padStart(2, '0')}` : m >= 1 ? `${m} min` : secs > 0 ? '1 min' : 'Empty'; }
