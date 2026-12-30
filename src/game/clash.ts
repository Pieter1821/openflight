import { add, clamp, cross, dot, len, qToMat, scale, sub, wrapPi, type Q4, type V3 } from '../sim/geo.ts';
import type { AircraftType } from '../sim/types.ts';
import type { Spot } from '../sim/health.ts';
import { overlaps } from '../net/overlap.ts';

/** Two aircraft touching. What happens then is up to the caller. */
export interface Solid { T: AircraftType; pos: V3; q: Q4; vel: V3; ground: boolean }
export interface Clash { /** Where they touch, and the way from the other aircraft to this one. */ at: V3; away: V3; /** How far they are into each other, in metres. */ deep: number; /** How fast they came together, in m/s, and how much of that was straight at each other. */ speed: number; closing: number }
/** A thick line: part of an aircraft. */
interface Bar { a: V3; b: V3; r: number }

const made = new Map<AircraftType, Bar[]>();
/** The body, both wings, the tail fin and engines under the wings. Thin enough that passing close by is not a hit. */
function barsOf(T: AircraftType): Bar[] {
  const had = made.get(T); if (had) return had; const { wing: W, fin: F, body } = T, wide = Math.max(...body.map((s) => s[1])), tip: V3 = [W.x - W.sweep, W.half - 0.2, W.z - Math.tan((W.dihedral * Math.PI) / 180) * W.half], thick = Math.max(0.25, (W.root + W.tip) * 0.12);
  const out: Bar[] = [{ a: [body[0][0] - wide, 0, 0], b: [body[body.length - 1][0] + wide * 0.5, 0, 0], r: wide }, { a: [W.x, 0, W.z], b: tip, r: thick }, { a: [W.x, 0, W.z], b: [tip[0], -tip[1], tip[2]], r: thick }, { a: [F.x, 0, F.z], b: [F.x - F.sweep * F.h, 0, F.z - F.h], r: 0.25 }];
  const E = T.engine; if (E.kind === 'jet' && E.pods) for (const k of [1, -1]) out.push({ a: [E.x - 0.6, k * E.pods.y, E.pods.z], b: [E.x - 3, k * E.pods.y, E.pods.z], r: E.diameter / 2 }); made.set(T, out); return out;
}
/** What something small hits that comes from `from` to `to`, both seen from the aircraft: x ahead, y right, z down. `r` is how big it is. */
export function strikes(T: AircraftType, from: V3, to: V3, r: number): { spot: Spot; side: 0 | 1; at: V3 } | null {
  const E = T.engine, nose = T.body[0][0]; if (E.kind !== 'jet' && from[0] > nose && to[0] <= nose) { const k = (from[0] - nose) / (from[0] - to[0]), at = add(scale(from, 1 - k), to, k); if (Math.hypot(at[1], at[2]) < E.diameter / 2) return { spot: 'engine', side: 0, at }; }
  // An engine counts before the body, and the body before the wing that runs through it.
  let best: { i: number; at: V3; deep: number; first: number } | null = null; const bars = barsOf(T); for (const [i, b] of bars.entries()) { const [p, q] = closest(from, to, b.a, b.b), deep = b.r + r - len(sub(p, q)), first = i > 3 ? 2 : i && Math.abs(p[1]) < bars[0].r && i < 3 ? 0 : 1; if (deep > 0 && (!best || first > best.first || (first === best.first && deep > best.deep))) best = { i, at: p, deep, first }; } if (!best) return null;
  const { i, at } = best, side = at[1] < 0 ? 0 : 1, wide = bars[0].r; if (i > 3) return { spot: 'engine', side, at }; if (i === 1 || i === 2) return { spot: 'wing', side, at }; if (i === 3) return { spot: 'tail', side, at };
  // The body: the windscreen is the upper part in front of the pilot, and a fighter breathes in from below.
  return { spot: at[2] < -0.25 * wide && Math.abs(at[1]) < wide * 0.8 ? 'glass' : T.combat && at[2] > 0 && Math.abs(at[1]) < wide * 0.6 ? 'engine' : 'body', side, at };
}
/** Metres from the middle to the furthest part. */
export const reachOf = (T: AircraftType): number => Math.max(T.wing.half, T.body[0][0], -T.body[T.body.length - 1][0]);

/** The two closest points of two lines. */
function closest(p: V3, q: V3, r: V3, s: V3): [V3, V3] {
  const u = sub(q, p), v = sub(s, r), w = sub(p, r), a = dot(u, u), e = dot(v, v), f = dot(v, w), c = dot(u, w), b = dot(u, v), det = a * e - b * b; let k = det > 1e-6 ? clamp((b * f - c * e) / det, 0, 1) : 0, m = (b * k + f) / (e || 1);
  if (m < 0) { m = 0; k = clamp(-c / (a || 1), 0, 1); } else if (m > 1) { m = 1; k = clamp((b - c) / (a || 1), 0, 1); } return [add(p, u, k), add(r, v, m)];
}
const placed = (x: Solid, pos: V3): Bar[] => { const m = qToMat(x.q), w = (p: V3): V3 => add(add(add(pos, m[0], p[0]), m[1], p[1]), m[2], p[2]); return barsOf(x.T).map((b) => ({ a: w(b.a), b: w(b.b), r: b.r })); };

/** Do they touch now, or did they since the last look `dt` seconds ago? Fast aircraft could otherwise jump through each other between two pictures. */
export function clash(me: Solid, it: Solid, dt: number): Clash | null {
  const v = sub(me.vel, it.vel), speed = len(v), far = speed * dt, gap = len(sub(me.pos, it.pos)); if (!overlaps(gap - far, false, reachOf(me.T) + reachOf(it.T) + 0.5)) return null;
  const steps = clamp(Math.ceil(far), 1, 24), theirs = placed(it, it.pos), mine = placed(me, me.pos);
  for (let i = 0; i < steps; i++) {
    const back = scale(v, -dt * (1 - (i + 1) / steps)); let best: Clash | null = null;
    for (const x of mine) for (const y of theirs) { const [p, q] = closest(add(x.a, back), add(x.b, back), y.a, y.b), d = sub(p, q), l = len(d), deep = x.r + y.r - l; if (deep > 0 && (!best || deep > best.deep)) { const away = l > 0.01 ? scale(d, 1 / l) : scale(sub(me.pos, it.pos), 1 / (gap || 1)); best = { at: add(q, d, 0.5), away, deep, speed, closing: Math.max(0, -dot(v, away)) }; } }
    if (best) return best;
  }
  return null;
}

/** Below this speed two aircraft on the ground scrape and stop. Faster, or in the air, it is a crash. In m/s. */
export const SCRAPE = 22;
export const hard = (me: Solid, it: Solid, c: Clash): boolean => !me.ground || !it.ground ? c.speed > 3 || !me.ground : c.speed > SCRAPE;

/** Seconds until they pass, when that is close enough to be dangerous. Null when there is nothing to worry about. */
export function threat(me: Solid, it: Solid): number | null {
  const r = sub(it.pos, me.pos), v = sub(it.vel, me.vel), vv = dot(v, v), taxi = me.ground && it.ground; if (vv < (taxi ? 6 : 200)) return null; const t = -dot(r, v) / vv; if (t <= 0 || t > (taxi ? 4.5 : 16)) return null;
  return len(add(r, v, t)) < (reachOf(me.T) + reachOf(it.T)) * (taxi ? 0.75 : 1.2) + (taxi ? 0 : 75) ? t : null;
}
/** The aircraft against something round on the apron, such as a parked vehicle. */
export function touch(me: Solid, at: V3, r: number): Clash | null {
  let best: Clash | null = null; for (const b of placed(me, me.pos)) { const [p] = closest(b.a, b.b, at, at), d = sub(p, at), l = len(d), deep = b.r + r - l; if (deep > 0 && (!best || deep > best.deep)) { const away = scale(d, 1 / (l || 1)); best = { at: add(at, d, 0.5), away, deep, speed: len(me.vel), closing: Math.max(0, -dot(me.vel, away)) }; } } return best;
}
/** Somebody else, as the lookout needs to see them. */
export interface Seen { id: number; name: string; solid: Solid; /** A person, not the computer. */ real: boolean }
/** What the lookout has to say about one of them. */
export interface Notice { it: Seen; hit: Clash | null; /** Seconds until a hit, when it is close. */ soon: number | null }

/** Where it is on a clock face, with twelve straight ahead. */
export const HOURS = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
export function hourOf(me: Solid, at: V3, up: V3): string { const d = sub(at, me.pos), ahead = qToMat(me.q)[0], right = cross(ahead, up); return HOURS[Math.round((((wrapPi(Math.atan2(dot(d, right), dot(d, ahead))) * 180) / Math.PI + 360) % 360) / 30) % 12]; }

/** Real pilots who keep close to each other on purpose. They fly through each other, so nobody ruins a formation by a slip. */
export class Company {
  private since = new Map<number, number>();
  /** Somebody you chose to join. */ join(id: number): void { this.since.set(id, 99); }
  clear(): void { this.since.clear(); }
  look(id: number, me: Solid, it: Solid, dt: number): boolean {
    const d = len(sub(me.pos, it.pos)), was = this.since.get(id) ?? 0, close = !me.ground && !it.ground && d < 450 && len(sub(me.vel, it.vel)) < 22; let now = close ? Math.min(99, was + dt) : was;
    if (d > 2500 || (me.ground && it.ground)) now = 0; if (now) this.since.set(id, now); else this.since.delete(id); return now > 6;
  }
}

/** Watches everybody around the player: who they touch, and who is about to be too close. */
export class Lookout {
  readonly company = new Company(); private apart = new Map<number, number>(); private told = new Map<number, number>(); private now = 0;
  clear(): void { this.company.clear(); this.apart.clear(); this.told.clear(); }
  /** `open` is true far away from airfields and the ground, where real pilots fly through each other. */
  look(me: Solid, all: Iterable<Seen>, dt: number, open: boolean): { news: Notice[]; mates: Set<number> } {
    this.now += dt; const news: Notice[] = [], mates = new Set<number>(), near = new Set<number>();
    for (const it of all) {
      const far = len(sub(me.pos, it.solid.pos)); if (far > 3500) continue; near.add(it.id); const friend = it.real && this.company.look(it.id, me, it.solid, dt); if (it.real && (friend || open)) { mates.add(it.id); this.apart.delete(it.id); continue; }
      // Two that start in the same place are no accident. They have to be apart for a moment first.
      const c = clash(me, it.solid, dt), free = this.apart.get(it.id) ?? 0; if (!c) this.apart.set(it.id, Math.min(9, free + dt)); if (c && free > 0.8) { news.push({ it, hit: c, soon: null }); continue; } if (c || free <= 0.8) continue;
      const soon = threat(me, it.solid); if (soon !== null && this.now - (this.told.get(it.id) ?? -99) > 14) { this.told.set(it.id, this.now); news.push({ it, hit: null, soon }); }
    }
    for (const id of this.apart.keys()) if (!near.has(id)) this.apart.delete(id); return { news, mates };
  }
  /** Passes through this one from now on, until they are apart again. */ forgive(id: number): void { this.apart.delete(id); }
}
