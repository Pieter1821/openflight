import { DEG, clamp, wrapPi } from '../sim/geo.ts';
import { TYPES, type AircraftType } from '../sim/types.ts';
import { runwayAt, runwayHeading, runwayPos, type Airport, type Runway } from '../world/airports.ts';
import { homeOf, specOf, stand, type Exit, type Spec } from '../world/airfield.ts';

/** Metres from the middle of an aircraft to its nose and its tail. */
export const noseOf = (T: AircraftType): number => T.body[0][0];
export const tailOf = (T: AircraftType): number => -T.body[T.body.length - 1][0] + 1;

/** A parking place at the back of the apron, nose towards the building. `y` counts from the runway towards the apron. */
export interface Gate { s: number; /** Where the nose stops. */ nose: number; who: number | null }
/** Everything the aircraft of one apron share: the gates, the lane past them, and the short ways between lane and runway. */
export interface Pad { x: Spec; /** Middle of the lane, metres from the runway towards the apron. */ lane: number; /** Aircraft that fit here. */ fleet: AircraftType[]; /** Half the wingspan of the largest one. */ wide: number; gates: Gate[]; /** Who is on the way between the lane and the runway, by exit. */ spurs: Map<string, number>; /** Parts of the lane in use, and in which direction. */ claims: Map<number, { lo: number; hi: number; dir: 1 | -1 }> }

/** A runway in use for landing: where they leave it, and the runway they cross to get to the gates. */
export interface Way { runway: Runway; pad: Pad | null; cross: Runway | null }

/** Aircraft that can use this runway and turn round on this apron without touching anything. */
export function fleetOf(x: Spec): AircraftType[] {
  const t = x.taxi, all = TYPES.filter((T) => !T.combat && !T.mmo && T.id !== 'aerobat' && T.run * 1.35 < x.runway.length); if (!t?.apron) return all; const lane = laneOf(x), back = t.apron.y + t.apron.depth - 4;
  let list = all; for (let i = 0; i < 4; i++) { const wide = Math.max(...list.map((T) => T.wing.half)); const fit = list.filter((T) => back - noseOf(T) - tailOf(T) >= lane + wide + 3); if (fit.length === list.length) return fit; list = fit.length ? fit : list.filter((T) => T.wing.half < wide); if (!list.length) return []; } return list;
}
const laneOf = (x: Spec): number => (x.taxi!.kind === 'full' ? x.taxi!.at : x.taxi!.at + 10);

const MOST = { strip: 3, regional: 6, major: 9 };
export function padOf(x: Spec): Pad | null {
  const t = x.taxi; if (!t?.apron || !t.exits.length || t.kind === 'link') return null; const A = t.apron, fleet = fleetOf(x); if (!fleet.length) return null; const wide = Math.max(...fleet.map((T) => T.wing.half)), home = homeOf(x.field) === x, own = home ? stand(x.field, 6)!.s : Infinity, back = A.y + A.depth, gates: Gate[] = [];
  // At a large terminal every gate has a walkway. The door is on the left, just behind the nose.
  const big = home && x.grade === 'major' && wide > 15, half = Math.min(A.half * 0.52, 210), step = big ? 52 : wide * 2 + (x.grade === 'strip' ? 5 : 9), spots: number[] = [];
  const row = (from: number, to: number, by: number) => { for (let s = from; s <= to; s += by) spots.push(s); };
  if (big) { row(A.s - half + 22 - t.side * 5.5, A.s + half - 10 - t.side * 5.5, step); row(A.s + half + wide + 12, A.s + A.half - wide - 4, wide * 2 + 9); row(A.s - A.half + wide + 4, A.s - half - wide - 12, wide * 2 + 9); } else row(A.s - A.half + wide + 4, A.s + A.half - wide - 4, step);
  // The player's own parking place stays free, and the way out of it.
  for (const s of spots.sort((a, b) => Math.abs(a - A.s) - Math.abs(b - A.s))) if (Math.abs(s - own) > wide + 18 + 6 && gates.length < MOST[x.grade]) gates.push({ s, nose: back - 4, who: null });
  return { x, lane: laneOf(x), fleet, wide, gates, spurs: new Map(), claims: new Map() };
}

/** Two runways that cannot be used at the same moment: the same one, or two that cross. */
export function tied(a: Runway, b: Runway): boolean {
  if (a === b) return true; const p = runwayPos(a, b.a.lat, b.a.lon), q = runwayPos(a, b.b.lat, b.b.lon), k = p.across / (p.across - q.across || 1e-9); if (k < -0.02 || k > 1.02) return false; const s = p.along + (q.along - p.along) * k; return s > -80 && s < a.length + 80;
}
const parallel = (a: Runway, b: Runway): boolean => Math.abs(Math.sin(runwayHeading(a) - runwayHeading(b))) < 0.09 && !tied(a, b);

export const padsOf = (a: Airport): Pad[] => a.runways.map(specOf).map(padOf).filter((p): p is Pad => !!p);
/** Where aircraft land and leave here. Large fields use both of their parallel runways. */
export function layout(a: Airport, land: Runway, pads: Pad[] = padsOf(a)): { pads: Pad[]; arrive: Way[]; leave: Pad[] } {
  const padFor = (r: Runway) => pads.find((p) => p.x.runway === r) ?? null;
  const way = (r: Runway): Way => { const own = padFor(r); if (own) return { runway: r, pad: own, cross: null }; const x = specOf(r); if (x.taxi?.kind === 'link' && x.taxi.exits.length) { const next = a.runways.filter((o) => parallel(o, r) && padFor(o)).sort((u, v) => Math.abs(runwayPos(r, u.a.lat, u.a.lon).across) - Math.abs(runwayPos(r, v.a.lat, v.a.lon).across))[0]; if (next) return { runway: r, pad: padFor(next), cross: next }; } return { runway: r, pad: null, cross: null }; };
  const arrive = [way(land), ...a.runways.filter((r) => parallel(r, land) && r.length > 1500).map(way).filter((w) => w.pad)], home = padFor(homeOf(a).runway); return { pads, arrive, leave: pads.filter((p) => p === home || (home && parallel(p.x.runway, home.x.runway))) };
}

/** How many computer aircraft move at once. Parked ones come on top. */
export function busyness(a: Airport): number { const x = homeOf(a), two = a.runways.some((r) => r !== x.runway && parallel(r, x.runway) && r.length > 1500); return x.grade === 'strip' ? (x.taxi?.apron && x.taxi.apron.half > 50 ? 3 : 2) : two ? 8 : x.grade === 'major' ? 6 : 5; }

/** A piece of the lane is free when nobody comes the other way on it. Two aircraft in the same direction are fine: the second one keeps its distance. */
export function claim(p: Pad, id: number, from: number, to: number): boolean {
  const dir: 1 | -1 = to >= from ? 1 : -1, lo = Math.min(from, to), hi = Math.max(from, to); for (const [k, c] of p.claims) if (k !== id && c.dir !== dir && lo < c.hi + p.wide * 2 + 12 && hi > c.lo - p.wide * 2 - 12) return false; p.claims.set(id, { lo, hi, dir }); return true;
}
/** The exit to hold at for a take-off, and the exits an aircraft that has just landed can still take, best first. */
export const wayOut = (p: Pad, flip: boolean): Exit => [...p.x.taxi!.exits].sort((u, v) => (flip ? v.s - u.s : u.s - v.s))[0];
export function waysOff(x: Spec, s: number, flip: boolean, v: number, /** The one departures wait at. */ not = ''): Exit[] { const dir = flip ? -1 : 1, need = Math.max(20, (v * v - 36) / 4.4), every = x.taxi?.exits ?? [], rest = every.filter((e) => e.name !== not), all = rest.length ? rest : every, ahead = all.filter((e) => (e.s - s) * dir > need).sort((a, b) => (a.s - b.s) * dir); return ahead.length ? ahead : [...all].sort((a, b) => Math.abs(a.s - s) - Math.abs(b.s - s)); }

/** A place on this airfield, from metres along the runway and metres towards the apron. */
export const spotAt = (x: Spec, s: number, y: number): { lat: number; lon: number } => runwayAt(x.runway, s, y * x.taxi!.side);
export function placeOf(x: Spec, lat: number, lon: number): { s: number; y: number } { const p = runwayPos(x.runway, lat, lon); return { s: p.along, y: p.across * (x.taxi?.side ?? 1) }; }
/** Headings: along the lane, and from the runway into the apron. */
export const along = (x: Spec, dir: number): number => wrapPi(runwayHeading(x.runway) + (dir > 0 ? 0 : Math.PI));
export const inward = (x: Spec): number => wrapPi(runwayHeading(x.runway) + x.taxi!.side * 90 * DEG);
/** Where an aircraft waits between runway and lane: behind the holding line, with its nose clear of the lane. */
export const waitAt = (p: Pad, T: AircraftType): number => clamp(p.lane - p.wide - noseOf(T) - 5, p.x.taxi!.hold * 0.72, p.x.taxi!.hold + 8);
