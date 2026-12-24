import type { Aircraft } from '../sim/physics.ts';
import { DEG, EARTH_A, clamp, wrapPi } from '../sim/geo.ts';
import type { AircraftType } from '../sim/types.ts';
import { runwayHeading, runwayPos, type Airport, type Runway } from '../world/airports.ts';
import { specOf } from '../world/airfield.ts';

/** One runway, seen from the end you land on. */
export interface Approach { airport: Airport; runway: Runway; ident: string; hdg: number; lat: number; lon: number; elev: number; aim: number; flip: boolean }
export const GLIDE = Math.tan(3 * DEG);
const end = (airport: Airport, runway: Runway, flip: boolean): Approach => { const e = flip ? runway.b : runway.a, hdg = runwayHeading(runway) + (flip ? Math.PI : 0), m = specOf(runway).marks.ends[flip ? 1 : 0]; return { airport, runway, ident: e.ident, hdg: wrapPi(hdg), lat: e.lat, lon: e.lon, elev: e.elev, aim: m.shift + m.aim, flip }; };

/** Picks the longest runway and lands into the wind, unless the airfield can only be used one way. `windFrom` is in radians. */
export function approachTo(a: Airport, windFrom: number): Approach {
  const long = a.runways.reduce((x, r) => (r.length > x.length + 30 ? r : x)); if (a.land) { const r = a.runways.find((x) => x.a.ident === a.land || x.b.ident === a.land) ?? long; return end(a, r, r.b.ident === a.land); }
  return end(a, long, Math.cos(wrapPi(windFrom - runwayHeading(long))) < 0);
}

/** The runway as it was actually used, for landings made from either end. */
export function usedEnd(a: Airport, r: Runway, hdg: number): Approach { return end(a, r, Math.cos(wrapPi(hdg - runwayHeading(r))) < 0); }

export interface OnPath { /** Metres still to go before the runway starts; negative once over it. */ out: number; /** Metres right of the centreline, as the pilot sees it. */ side: number; /** Metres above the runway. */ up: number; /** Metres above the ideal path down. */ high: number }
export function onPath(p: Approach, lat: number, lon: number, h: number): OnPath {
  const r = runwayPos(p.runway, lat, lon), out = p.flip ? r.along - p.runway.length : -r.along, up = h - p.elev; return { out, side: p.flip ? -r.across : r.across, up, high: up - Math.max(0, out + p.aim) * GLIDE };
}
/** A point on the centreline, `out` metres before the runway. */
export function before(p: Approach, out: number): { lat: number; lon: number; h: number } {
  return { lat: p.lat - (Math.cos(p.hdg) * out) / EARTH_A, lon: p.lon - (Math.sin(p.hdg) * out) / (EARTH_A * Math.cos(p.lat)), h: p.elev + Math.max(0, out + p.aim) * GLIDE };
}
/** Approach speed in knots, and how far out the approach starts: at least 3 nautical miles, 5 for the airliner. */
export const approachSpeed = (T: AircraftType) => Math.round(T.limits[0] * 1.3);
export const approachLength = (T: AircraftType, a?: Airport) => Math.min(Math.max(5600, approachSpeed(T) * 0.5144 * 118), a?.final ?? Infinity);

/** Lined up and pointing at the runway, close enough to follow the frames down. */
export function linedUp(p: Approach, at: OnPath, hdg: number, T: AircraftType): boolean {
  return at.out > -p.runway.length && at.out < approachLength(T) * 1.4 && Math.abs(at.side) < Math.max(120, at.out * 0.25) && Math.abs(wrapPi(hdg - p.hdg)) < 70 * DEG;
}

/** Watches how calmly the approach is flown, from two miles out down to the runway. */
export class Steady {
  private bad = 0; private n = 0;
  reset(): void { this.bad = this.n = 0; }
  /** Call a few times a second. `bank` is in radians. */
  watch(at: OnPath, kt: number, bank: number, T: AircraftType): void {
    if (at.out > 3700 || at.out < 60 || at.up < 12) return; const v = approachSpeed(T), over = (x: number, ok: number, far: number) => clamp((Math.abs(x) - ok) / (far - ok), 0, 1), wide = at.out + 300; this.n++;
    this.bad += Math.min(1, 0.7 * over(at.side, wide * 0.02, wide * 0.09) + 0.7 * over(at.high, 8 + wide * 0.012, 20 + wide * 0.045) + 0.6 * over(kt - v * 1.02, v * 0.07, v * 0.24) + 0.4 * over(bank, 0.3, 0.7));
  }
  /** 0 to 1, or null when there was no approach to speak of. */
  get share(): number | null { return this.n < 40 ? null : clamp(1 - this.bad / this.n, 0, 1); }
}

export interface Touchdown { fpm: number; side: number; past: number; knocked: boolean; stoppedOn: boolean; /** Airspeed at touchdown and the approach speed it is compared with, in knots. */ kt?: number; want?: number; /** From `Steady`. */ steady?: number | null; /** Metres from touchdown to a stop, and the state of the runway. */ roll?: number; surface?: string; /** Name of the exit, when the runway was left while still rolling. */ exit?: string }
export type Verdict = 'Excellent' | 'Very good' | 'Good' | 'Fair' | 'Poor';
export interface Row { label: string; value: string; verdict: Verdict; /** 0 to 1. */ share: number }
export interface Score { points: number; title: string; rows: Row[] }
const verdict = (k: number): Verdict => (k >= 0.95 ? 'Excellent' : k >= 0.82 ? 'Very good' : k >= 0.6 ? 'Good' : k >= 0.3 ? 'Fair' : 'Poor');
/** Out of 100: 30 for a soft touch, 20 for the centreline, 20 for the right place, 15 for a steady approach, 10 for the speed and 5 for stopping on the runway. Parts that were not flown are left out and the rest counts for more. */
export function rate(t: Touchdown, p: Approach): Score {
  const L = p.runway.length, soft = clamp(1 - (t.fpm - 130) / 520, 0, 1), line = clamp(1 - (Math.abs(t.side) - 1.5) / (p.runway.width * 0.45), 0, 1), miss = Math.max(0, Math.abs(t.past - p.aim) - 120), spot = t.past < 0 ? 0 : clamp(1 - miss / (L * 0.35), 0, 1), side = Math.round(Math.abs(t.side));
  const parts: [number, string, string, number][] = [[30, 'Touchdown', `${Math.round(t.fpm / 10) * 10} ft/min`, soft], [20, 'Centreline', side < 1 ? 'On the line' : `${side} m ${t.side < 0 ? 'left' : 'right'}`, line], [20, 'Position', t.past < 0 ? 'Before the runway' : `${Math.round(t.past / 10) * 10} m along`, spot]];
  if (t.steady !== undefined && t.steady !== null) parts.push([15, 'Approach', t.steady > 0.82 ? 'Steady' : t.steady > 0.5 ? 'A little uneven' : 'Unsteady', t.steady]);
  if (t.kt !== undefined && t.want) { const off = t.kt / t.want - 0.93; parts.push([10, 'Speed', `${Math.round(t.kt)} kt`, clamp(1 - (Math.abs(off) - 0.1) / 0.2, 0, 1)]); }
  const left = L - Math.max(0, t.past) - (t.roll ?? 0), stop = !t.stoppedOn ? 0 : t.exit || left > L * 0.12 ? 1 : 0.55; parts.push([5, 'Braking', !t.stoppedOn ? 'Off the runway' : t.exit ? `Left at ${t.exit}` : t.roll === undefined ? 'On the runway' : `${Math.round(t.roll / 10) * 10} m${t.surface && t.surface !== 'dry' ? `, ${t.surface}` : ''}`, stop]);
  const sum = parts.reduce((a, [w]) => a + w, 0); let points = Math.round((parts.reduce((a, [w, , , k]) => a + w * k, 0) / sum) * 100); if (t.knocked) points = Math.min(points, 25);
  const title = points >= 97 ? 'Perfect landing' : points >= 90 ? 'Excellent landing' : points >= 83 ? 'Very good landing' : points >= 62 ? 'Good landing' : points >= 38 ? 'You got it down' : 'Rough landing';
  return { points, title, rows: parts.map(([, label, value, share]) => ({ label, value, share, verdict: verdict(share) })) };
}

/** Why this approach can no longer end in a safe landing, or null while it still can. `over` is the height of the wheels and `length` the length of the runway, in metres. */
export function spoiled(at: OnPath, kt: number, over: number, T: AircraftType, length: number): string | null {
  if (at.out > 900 || over < 3 + T.size * 4) return null; const far = Math.max(at.out, 0);
  if (-at.out > length * 0.4) return 'Too little runway left'; if (at.high > Math.max(30, far * 0.06)) return 'Too high to land now';
  if (Math.abs(at.side) > Math.max(35, far * 0.1)) return 'Too far to one side'; return kt > approachSpeed(T) * 1.35 ? 'Too fast to land now' : null;
}

/** One instruction at a time on the way down. Keys are in brackets. */
export function advise(at: OnPath, kt: number, agl: number, T: AircraftType, flaps: number, joined: boolean, touch: boolean, length = Infinity, frames = true): string {
  const key = (k: string, t: string) => (touch ? t : k), v = approachSpeed(T), far = Math.max(at.out, 200);
  if (!joined) return 'Follow the marker to the start of the approach';
  const why = spoiled(at, kt, agl - T.gear.z, T, length); if (why) return key(`${why}. Go around: hold [Shift], climb and try again`, `${why}. Go around: full power, climb and try again`);
  if (agl < T.gear.z + T.size * 5) return key('Power off with [Z], then gently hold [S]', 'Power off, then gently pull back');
  if (Math.abs(at.side) > Math.max(25, far * 0.05)) return `Line up with the ${frames ? 'frames' : 'runway'}: turn ${at.side > 0 ? 'left' : 'right'}`;
  if (T.flapSteps[3] && flaps < 3 && kt < T.limits[2] - 4 && at.out < approachLength(T) * 0.8) return key('Lower the flaps with [F]', 'Tap Flaps down');
  if (at.high > Math.max(12, far * 0.02)) return key('Too high: less power [Z] and nose down [W]', 'Too high: less power, nose down');
  if (at.high < -Math.max(8, far * 0.013)) return key('Too low: add power with [Shift]', 'Too low: add power');
  if (kt > v * 1.16) return key(`Slow to ${v} kt: less power [Z]`, `Slow to ${v} kt: less power`);
  if (kt < v * 0.93) return key('Too slow: add power with [Shift]', 'Too slow: add power');
  return `On the path. Keep ${v} kt and ${frames ? 'fly through the frames' : 'aim for the start of the runway'}`;
}

/** Standing still on its wheels. Measured over the ground, because wind keeps blowing past a parked aircraft. */
export function stopped(ac: Aircraft): boolean { return ac.t.wheels === 3 && Math.hypot(...ac.s.vel) < 1.5; }
