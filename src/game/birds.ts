import { add, clamp, cross, dot, ecefToLla, len, llaToEcef, nedBasis, norm, qToMat, scale, smoothstep, sub, wrapPi, type Q4, type V3 } from '../sim/geo.ts';
import type { Spot } from '../sim/health.ts';
import type { AircraftType } from '../sim/types.ts';
import { reachOf, strikes } from './clash.ts';

export type BirdKind = 'gull' | 'goose' | 'crow' | 'starling';
interface Species { name: string; /** Kilograms, and metres from wingtip to wingtip. */ mass: number; span: number; /** Metres per second. */ speed: number; /** Wing beats per second, and the share of the time it only glides. */ flap: number; glide: number; count: [number, number]; /** Size of the flock in metres: along, across and up. */ wide: V3; /** Metres above the ground. */ high: [number, number]; /** How quickly it gets out of the way, in m/s². */ agile: number; /** Radians per second a flock turns. */ turn: number }
export const SPECIES: Record<BirdKind, Species> = {
  gull: { name: 'gulls', mass: 1, span: 1.35, speed: 11, flap: 2.6, glide: 0.55, count: [5, 16], wide: [26, 26, 9], high: [15, 130], agile: 7, turn: 0.2 }, goose: { name: 'geese', mass: 4, span: 1.7, speed: 17, flap: 4, glide: 0, count: [7, 15], wide: [2.4, 1.9, 0.4], high: [70, 320], agile: 3.5, turn: 0.02 },
  crow: { name: 'crows', mass: 0.5, span: 0.95, speed: 10, flap: 3.8, glide: 0.2, count: [3, 9], wide: [22, 22, 7], high: [10, 80], agile: 8, turn: 0.12 }, starling: { name: 'starlings', mass: 0.08, span: 0.39, speed: 15, flap: 9, glide: 0.15, count: [35, 70], wide: [16, 16, 8], high: [18, 110], agile: 11, turn: 0.45 },
};
export const KINDS = Object.keys(SPECIES) as BirdKind[];
/** What lies below a place, and how far the closest airfield is in kilometres. */ export interface Place { water: boolean; field: number }

/** How many birds are up at this hour, against the middle of the day. Most fly around dawn and dusk, hardly any at night, and few in rain, storm or fog. */
export function activity(hour: number, dawn: number, sunset: number, rain: number, storm: number, fog: number): number {
  const near = (h: number) => Math.exp(-(((hour - h) / 1.1) ** 2)), day = smoothstep(dawn - 1.4, dawn - 0.4, hour) * (1 - smoothstep(sunset + 0.4, sunset + 1.4, hour)); return (0.08 + 0.72 * day + 0.95 * Math.max(near(dawn), near(sunset))) * (1 - 0.7 * rain) * (1 - 0.75 * storm) * (1 - 0.5 * fog);
}
/** How well a place suits each kind. Coasts, lakes and airfields draw the most. `dusk` is 0 to 1. */
export function habitat(p: Place, dusk: number): Record<BirdKind, number> {
  const field = 1 - smoothstep(1.5, 5, p.field); return { gull: p.water ? 1 : 0.35 * field, goose: p.water ? 0.4 : 0.12 + 0.15 * field, crow: p.water ? 0 : 0.14 + 0.5 * field, starling: p.water ? 0.02 : (0.05 + 0.25 * field) * (0.25 + 1.5 * dusk) };
}

export interface Bird { pos: V3; vel: V3; /** Place in the flock: along, across, up. */ off: V3; phase: number; /** How far it has moved out of the way, and how fast it is doing that. */ gone: V3; run: V3; was: V3 }
export interface Flock { id: number; kind: BirdKind; at: V3; hdg: number; high: number; bend: number; age: number; birds: Bird[]; /** These hardly get out of the way: a flock made for practice. */ bold: boolean; ground: number; looked: number; /** Hits so far, and whether you have flown past it. */ hits: number; past: boolean }
/** The aircraft now and a moment ago. */
export interface Flyer { T: AircraftType; pos: V3; was: V3; q: Q4; vel: V3; agl: number }
export interface Hit { kind: BirdKind; spot: Spot; side: 0 | 1; /** Where, seen from the aircraft, and in the world. */ body: V3; at: V3; /** 1 is a gull at 150 knots. */ force: number }
export interface Land { ground(lat: number, lon: number): number; place(lat: number, lon: number): Place }

/** Birds live only around the player, low over the ground. They mind their own business and get out of the way if you leave them the time: a slow aircraft seldom hits one, a fast one has to go round. */
export class Birds {
  readonly flocks: Flock[] = []; /** How many, 0 to 1. */ amount = 0.4; /** Phones show fewer and smaller flocks. */ light = false; private wait = 0; private next = 1; private roll: () => number;
  constructor(roll: () => number = Math.random) { this.roll = roll; }
  clear(): void { this.flocks.length = 0; this.wait = 0; }
  private between(a: number, b: number): number { return a + (b - a) * this.roll(); }

  /** Moves everything on and gives what was hit. `busy` comes from `activity`. */
  update(dt: number, me: Flyer, land: Land, busy: number, dusk: number): Hit[] {
    if (dt <= 0) return []; const most = this.amount < 0.03 ? 0 : Math.min(this.light ? 4 : 8, Math.round(this.amount * 9 * busy)); if ((this.wait -= dt) < 0) { this.wait = 0.8; if (me.agl < 900 && this.flocks.filter((f) => !f.bold).length < most) this.settle(me, land, dusk); }
    for (let i = this.flocks.length - 1; i >= 0; i--) if (!this.flocks[i].birds.length || len(sub(this.flocks[i].at, me.pos)) > 3400 || (this.amount < 0.03 && !this.flocks[i].bold)) this.flocks.splice(i, 1);
    const hits: Hit[] = []; for (const f of this.flocks) { this.fly(f, dt, me, land); this.meet(f, me, hits); } return hits;
  }
  /** Finds a place for a new flock: out of sight or far off, never right in front of you. */
  private settle(me: Flyer, land: Land, dusk: number): void {
    const l = ecefToLla(me.pos), b = nedBasis(l.lat, l.lon), v = len(me.vel), front = v > 25 && this.roll() < 0.7, a = front ? Math.atan2(dot(me.vel, b.e), dot(me.vel, b.n)) + this.between(-0.7, 0.7) : this.between(0, 6.283), d = front ? this.between(1300, 2600) : this.between(700, 2300), p = ecefToLla(add(add(me.pos, b.n, Math.cos(a) * d), b.e, Math.sin(a) * d)), w = habitat(land.place(p.lat, p.lon), dusk), all = KINDS.reduce((s, k) => s + w[k], 0);
    if (this.roll() > all * 1.3) return; let r = this.roll() * all; const kind = KINDS.find((k) => (r -= w[k]) <= 0) ?? 'gull';
    // Now and then a flock is on its way across yours, if birds fly that high. You see it coming, and are warned.
    if (front && this.roll() < 0.12 + 0.24 * this.amount) { const at = ecefToLla(add(me.pos, me.vel, d / v)), h = at.h - land.ground(at.lat, at.lon), [low, top] = SPECIES[kind].high; if (h > low * 0.5 && h < top * 1.4) { this.across(me, land, d / v, kind, false); return; } }
    this.make(kind, p.lat, p.lon, land.ground(p.lat, p.lon), this.between(...SPECIES[kind].high));
  }
  private make(kind: BirdKind, lat: number, lon: number, ground: number, high: number, bold = false, hdg = this.between(-Math.PI, Math.PI)): Flock {
    const S = SPECIES[kind], n = Math.round(this.between(...S.count) * (this.light && kind === 'starling' ? 0.45 : 1)), at = llaToEcef(lat, lon, ground + high), f: Flock = { id: this.next++, kind, at, hdg, high, bend: S.turn * this.between(0.5, 1) * (this.roll() < 0.5 ? -1 : 1), age: this.between(0, 60), birds: [], bold, ground, looked: 0, hits: 0, past: false };
    // Geese fly in a V. The others keep their distance somewhere in the flock, thickest in the middle.
    for (let i = 0; i < n; i++) { const row = Math.ceil(i / 2), ball = (w: number) => (this.roll() + this.roll() - 1) * w, off: V3 = kind === 'goose' ? [-row * S.wide[0] + ball(0.5), (i & 1 ? 1 : -1) * row * S.wide[1], ball(S.wide[2])] : [ball(S.wide[0]), ball(S.wide[1]), ball(S.wide[2])]; f.birds.push({ pos: at, vel: [0, 0, 0], off, phase: this.roll() * 6.283, gone: [0, 0, 0], run: [0, 0, 0], was: at }); }
    this.flocks.push(f); this.place(f, 0); for (const b of f.birds) b.was = b.pos; return f;
  }
  /** Sends a flock across your way, so that you meet in so many seconds. For practice. */
  ahead(me: Flyer, land: Land, secs = 7): Flock {
    const l = ecefToLla(add(me.pos, me.vel, secs)), g = land.place(l.lat, l.lon).water || this.roll() < 0.6, f = this.across(me, land, secs, g ? 'gull' : 'goose', true); for (const q of f.birds) q.off = scale(q.off, 0.4); return f;
  }
  /** A flock from the side that will be where you are in so many seconds, if you fly straight on. */
  private across(me: Flyer, land: Land, secs: number, kind: BirdKind, bold: boolean): Flock {
    const l = ecefToLla(add(me.pos, me.vel, secs)), b = nedBasis(l.lat, l.lon), hdg = Math.atan2(dot(me.vel, b.e), dot(me.vel, b.n)) + (this.roll() < 0.5 ? 1 : -1) * (bold ? 1.57 : this.between(0.8, 2.3)), from = ecefToLla(add(add(me.pos, me.vel, secs), add(scale(b.n, Math.cos(hdg)), b.e, Math.sin(hdg)), -SPECIES[kind].speed * secs)), ground = land.ground(from.lat, from.lon), f = this.make(kind, from.lat, from.lon, ground, Math.max(12, l.h - ground), bold, hdg); f.bend *= 0.05; return f;
  }

  private place(f: Flock, dt: number): void {
    const l = ecefToLla(f.at), b = nedBasis(l.lat, l.lon), up = scale(b.d, -1), ch = Math.cos(f.hdg), sh = Math.sin(f.hdg), F = add(scale(b.n, ch), b.e, sh), R = add(scale(b.e, ch), b.n, -sh), t = f.age, k = f.kind === 'goose' ? 0.12 : 1, W = SPECIES[f.kind].wide;
    for (const q of f.birds) { const p = q.phase, x = q.off[0] + k * 0.22 * W[0] * Math.sin(t * 0.5 + p), y = q.off[1] + k * 0.22 * W[1] * Math.sin(t * 0.61 + p * 2.3), z = q.off[2] + k * 0.3 * W[2] * Math.sin(t * 0.73 + p * 1.7), was = q.pos; q.pos = add(add(add(add(f.at, F, x), R, y), up, z), q.gone); if (dt) q.vel = scale(sub(q.pos, was), 1 / dt); else q.vel = scale(F, SPECIES[f.kind].speed); }
  }
  private fly(f: Flock, dt: number, me: Flyer, land: Land): void {
    const S = SPECIES[f.kind], l = ecefToLla(f.at), b = nedBasis(l.lat, l.lon), up = scale(b.d, -1); f.age += dt; if ((f.looked -= dt) < 0) { f.looked = 0.5; f.ground = land.ground(l.lat, l.lon); }
    // Flocks wander in wide curves. Starlings twist and turn.
    f.hdg = wrapPi(f.hdg + f.bend * (f.kind === 'goose' ? Math.sin(f.age * 0.1) : 0.6 + 0.8 * Math.sin(f.age * (f.kind === 'starling' ? 0.9 : 0.23))) * dt); const rise = clamp((f.ground + f.high * (1 + (f.bold ? 0 : 0.12) * Math.sin(f.age * 0.17)) - l.h) * 0.4, -5, 5); f.at = add(add(add(f.at, b.n, Math.cos(f.hdg) * S.speed * dt), b.e, Math.sin(f.hdg) * S.speed * dt), up, rise * dt);
    const near = len(sub(f.at, me.pos)) < 340, v2 = dot(me.vel, me.vel), v = Math.sqrt(v2), sees = 90 + 0.35 * v; for (const q of f.birds) {
      q.was = q.pos; let away: V3 | null = null; if (near && v > 12) { const rel = sub(q.pos, me.pos), t = -dot(rel, me.vel) / v2; if (t < 0 && len(rel) < sees + reachOf(me.T)) { const miss = add(rel, me.vel, t), d = len(miss); if (d < reachOf(me.T) + 14) away = norm(add(d > 0.5 ? scale(miss, 1 / d) : cross(up, scale(me.vel, 1 / v)), up, -0.35)); } }
      // It dives and turns out of the way, and drifts back to its place later.
      if (away) q.run = add(q.run, away, S.agile * (f.bold ? 0.25 : 1) * dt); else q.run = add(scale(q.run, Math.exp(-0.8 * dt)), q.gone, -0.12 * dt); const r = len(q.run); if (r > 12) q.run = scale(q.run, 12 / r); q.gone = add(q.gone, q.run, dt);
    }
    this.place(f, dt); const low = f.ground + 2; if (l.h - f.ground < 40) for (const q of f.birds) { const h = l.h + dot(sub(q.pos, f.at), up); if (h < low) { q.gone = add(q.gone, up, low - h); q.pos = add(q.pos, up, low - h); } } if (!f.past && dot(sub(f.at, me.pos), me.vel) < -40 * Math.max(v, 1)) f.past = true;
  }
  /** Checks every bird on the whole way both have come since the last look, so nothing slips through at speed. */
  private meet(f: Flock, me: Flyer, hits: Hit[]): void {
    const moved = len(sub(me.pos, me.was)), reach = reachOf(me.T) + 60 + moved; if (len(sub(f.at, me.pos)) > reach + 60) return; const m = qToMat(me.q), body = (v: V3): V3 => [dot(v, m[0]), dot(v, m[1]), dot(v, m[2])], S = SPECIES[f.kind];
    f.birds = f.birds.filter((q) => { const a = sub(q.was, me.was), b = sub(q.pos, me.pos); if (Math.min(len(a), len(b)) > reach) return true; const A = body(a), hit = strikes(me.T, A, body(b), S.span * 0.28); if (!hit) return true; const v = len(sub(me.vel, q.vel)); f.hits++; hits.push({ kind: f.kind, spot: hit.spot, side: hit.side, body: hit.at, at: add(add(add(me.pos, m[0], hit.at[0]), m[1], hit.at[1]), m[2], hit.at[2]), force: S.mass * (v / 77) ** 2 }); return false; });
  }

  /** The flock you should know about, if there is one: ahead of you, close to the height you will have by then. `secs` is how far to look ahead. */
  watch(me: Flyer, secs: number): { flock: Flock; /** Seconds until you are there. */ in: number; km: number; /** Clockwise from your nose, in radians. */ bearing: number; /** Metres above you. */ over: number } | null {
    if (len(me.vel) < 15 || !this.flocks.length) return null; const l = ecefToLla(me.pos), b = nedBasis(l.lat, l.lon), up = scale(b.d, -1), way = Math.atan2(dot(me.vel, b.e), dot(me.vel, b.n)); let best: ReturnType<Birds['watch']> = null;
    for (const f of this.flocks) { const S = SPECIES[f.kind].speed, by = add(add(me.vel, b.n, -Math.cos(f.hdg) * S), b.e, -Math.sin(f.hdg) * S), d = sub(f.at, me.pos), km = len(d) / 1000, t = dot(d, by) / dot(by, by); if (t <= 0 || t > secs) continue; const miss = sub(d, scale(by, t)), over = dot(miss, up), side = len(add(miss, up, -over)); if (Math.abs(over) > 70 || side > 60 + 0.12 * km * 1000) continue; if (!best || t < best.in) best = { flock: f, in: t, km, bearing: wrapPi(Math.atan2(dot(d, b.e), dot(d, b.n)) - way), over: dot(d, up) }; } return best;
  }
}
/** What was hit and what it means, in one line. */
export function strikeText(h: Hit, harm: boolean, twin: boolean): string {
  const side = h.side ? 'right' : 'left', what = h.spot === 'engine' ? (twin ? `the ${side} engine` : 'the engine') : h.spot === 'wing' ? `the ${side} wing` : h.spot === 'glass' ? 'the windscreen' : h.spot === 'tail' ? 'the tail' : 'the nose', who = SPECIES[h.kind].name.replace(/^./, (c) => c.toUpperCase());
  return `${who} hit ${what}. ${!harm ? 'No damage.' : h.spot === 'engine' ? 'It has lost power, so turn back and land.' : h.spot === 'wing' ? 'It pulls a little to that side, so fly gently and land soon.' : h.spot === 'tail' ? 'The controls feel weaker, so fly gently and land soon.' : 'It is dented and slower now, so land soon.'}`;
}
/** How to get out of the way: birds dive, so up is best. */
export const dodgeText = (kind: BirdKind, over: number): string => `Birds ahead: ${SPECIES[kind].name}, ${over > 25 ? 'above you. Stay below them' : over < -25 ? 'below you. Stay above them' : 'at your height. Climb gently or turn away'}.`;
