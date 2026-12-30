import { DEG, EARTH_A, wrapPi } from '../sim/geo.ts';
import type { AircraftType } from '../sim/types.ts';
import { approachLength, approachSpeed, before, linedUp, type Approach, type OnPath } from './landing.ts';
import { topBetween } from './highground.ts';

type Ground = (lat: number, lon: number) => number;
/** The way back round to the same runway after a missed landing: climb straight ahead, fly back beside the runway, then turn in again. */
export interface Round { leg: 'climb' | 'back' | 'in'; /** 1 to fly back on the right of the runway as you land on it, -1 on the left. */ side: 1 | -1; /** How far to that side, and how high above the sea, in metres. */ wide: number; high: number }

const beside = (p: Approach, out: number, side: number): { lat: number; lon: number } => { const b = before(p, out), s = side / EARTH_A; return { lat: b.lat - Math.sin(p.hdg) * s, lon: b.lon + (Math.cos(p.hdg) * s) / Math.cos(b.lat) }; };
/** Where the climb ends and where the last turn starts, in metres before the runway. That is closer in than a first approach, so another try never takes long. */
const past = (p: Approach, T: AircraftType): number => -(p.runway.length + approachSpeed(T) * 0.5144 * 35), start = (p: Approach, T: AircraftType): number => approachLength(T, p.airport) * 0.65;

export const isRound = (r: unknown): r is Round => { const q = r as Round | null; return !!q && ['climb', 'back', 'in'].includes(q.leg) && Math.abs(q.side) === 1 && Number.isFinite(q.wide) && Number.isFinite(q.high); };

/** Plans it from where the aircraft is. It goes round over the lower ground, and otherwise on the side it is already on. */
export function goRound(p: Approach, at: OnPath, T: AircraftType, ground: Ground): Round {
  // Room for a gentle half turn at the speed of a climb.
  const v = approachSpeed(T) * 0.5144 * 1.25, wide = Math.max(1500, (2 * v * v) / (9.81 * Math.tan(24 * DEG))), here = Math.sign(at.side) || -1;
  const top = (s: number) => Math.max(topBetween(before(p, past(p, T)), beside(p, past(p, T), wide * s), ground), topBetween(beside(p, past(p, T), wide * s), beside(p, start(p, T), wide * s), ground), topBetween(beside(p, start(p, T), wide * s), before(p, start(p, T)), ground));
  const base = p.elev + (T.deck || T.combat ? 450 : 300), mine = top(here), other = top(-here), side = (Math.max(mine + 200, base) > Math.max(other + 200, base) + 60 ? -here : here) as 1 | -1;
  return { leg: 'climb', side, wide, high: Math.max(base, (side === here ? mine : other) + 200) };
}

/** The place to fly to now. */
export function roundTo(p: Approach, r: Round, T: AircraftType): { lat: number; lon: number; h: number } {
  if (r.leg === 'climb') return { ...before(p, past(p, T)), h: r.high }; if (r.leg === 'back') return { ...beside(p, start(p, T), r.wide * r.side), h: r.high };
  return before(p, start(p, T));
}

/** Moves on to the next part once this one is flown. Says whether anything changed. */
export function roundOn(p: Approach, r: Round, at: OnPath, h: number, T: AircraftType): boolean {
  const was = r.leg, far = start(p, T);
  // High enough is high enough: there is no need to fly all the way out first, and a small aircraft may turn over a long runway.
  if (r.leg === 'climb' && at.out < -Math.min(p.runway.length, T.deck || T.combat ? Infinity : 1500) && (at.out < past(p, T) || h > p.elev + (r.high - p.elev) * 0.6)) r.leg = 'back';
  // Turning away early is fine too, as long as the runway is no longer straight below.
  else if (r.leg === 'climb' && Math.abs(at.side) > r.wide * 0.6) r.leg = 'back';
  if (r.leg === 'back' && at.out > far * 0.88) r.leg = 'in';
  return r.leg !== was;
}

/** Whether the aircraft is back on the way in. While it climbs away over the runway it is not, although it still points along it. */
export const roundDone = (p: Approach, r: Round, at: OnPath, hdg: number, T: AircraftType): boolean => at.out > (r.leg === 'in' ? 400 : 1200) && (r.leg !== 'climb' || at.out > 2500) && linedUp(p, at, hdg, T);

/** The pilot has given up this landing: full power and climbing, close to the runway and well above the way down. */
export const givenUp = (at: OnPath, throttle: number, vs: number): boolean => at.out < 1200 && at.up > 12 && at.high > 6 && throttle > 0.75 && vs > 1.2;

/** What to do now, in one line. Keys are in brackets. */
export function roundTip(p: Approach, r: Round, at: OnPath, T: AircraftType, hdg: number, h: number, touch: boolean, flaps: number): string {
  const place = `runway ${p.ident}`, turn = r.side > 0 ? 'right' : 'left';
  if (r.leg === 'climb') return h < r.high - 60 && at.up < 90 ? (touch ? 'Going around: full power, climb straight ahead' : 'Going around: hold [Shift] and climb straight ahead') : flaps > 1 ? (touch ? 'Going around: tap Flaps up and keep climbing' : 'Going around: flaps up with [V] and keep climbing') : `Going around: climb straight ahead, then turn ${turn}`;
  if (r.leg === 'back') { const off = wrapPi(p.hdg + Math.PI - hdg); return Math.abs(off) > 50 * DEG ? `Turn ${turn} and follow the marker back beside ${place}` : h < r.high - 90 ? `Climb to ${Math.round((r.high * 3.28084) / 100) * 100} ft and fly past ${place}` : `Fly past ${place} on your ${turn} and follow the marker`; }
  return `Turn in towards ${place} and follow the marker`;
}
