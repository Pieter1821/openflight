import { DEG, EARTH_A, attitude, clamp, lerp, llaToEcef, nedBasis, smoothstep, wrapPi, type Q4, type V3 } from '../sim/geo.ts';
import { restOf } from '../sim/physics.ts';
import { TYPES, typeAt, type AircraftType } from '../sim/types.ts';
import type { Other } from '../net/client.ts';
import { runwayAt, type Airport } from '../world/airports.ts';
import { exitAhead, homeOf, route, stand, type Spec } from '../world/airfield.ts';
import { departure } from './atc.ts';
import { GLIDE, approachSpeed, approachTo, before, onPath, type Approach } from './landing.ts';

/** Where the player is, so other traffic can keep out of the way. */
export interface Me { lat: number; lon: number; h: number; ground: boolean; /** On or lined up with the runway the traffic uses, or cleared onto it. */ claim: boolean }
type Phase = 'final' | 'landed' | 'taxi' | 'park' | 'hold' | 'line' | 'run' | 'climb' | 'away';
interface Bot { o: Other; T: AircraftType; p: Approach; phase: Phase; /** Metres before the runway starts, and height above it. */ out: number; up: number; side: number; v: number; pitch: number; hdg: number; roll: number; since: number; way: { lat: number; lon: number }[]; lat: number; lon: number; /** What the tower has told it: 0 nothing, 1 to continue, 2 to land. */ told: number }

const KT = 0.514444, NAMES = ['Heron', 'Kestrel', 'Swift', 'Plover', 'Egret', 'Falcon', 'Tern', 'Martin'];
const dist = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot(a.lat - b.lat, wrapPi(a.lon - b.lon) * Math.cos(a.lat)) * EARTH_A;

/**
 * Computer pilots around the nearest airfield. They land, clear the runway, wait their turn and leave.
 * They follow lines instead of the full flight model, which keeps them cheap, and they always give way to the player.
 */
export class Bots {
  on = true; readonly others = new Map<number, Other>(); /** The tower talks to one of them. */ onCall: (name: string, text: string) => void = () => {};
  private list: Bot[] = []; private field: Airport | null = null; private next = 0; private id = -1; private now = 0; private roll: () => number;
  constructor(roll: () => number = Math.random) { this.roll = roll; }

  /** The airfield they use. */ get home(): Airport | null { return this.field; }
  clear(): void { this.list = []; this.others.clear(); this.field = null; this.next = this.now + 12; }
  /** What each one is doing, for the tower and the tests. */
  get state(): { id: number; phase: Phase; out: number; up: number; side: number; v: number }[] { return this.list.map((b) => ({ id: b.o.id, phase: b.phase, out: b.out, up: b.up, side: b.side, v: b.v })); }

  private make(p: Approach, phase: Phase): Bot | null {
    const fit = TYPES.map((T, i) => ({ T, i })).filter(({ T }) => !T.combat && !T.mmo && T.run * 1.35 < p.runway.length && T.id !== 'aerobat'); if (!fit.length) return null; const heavy = fit.filter((x) => x.T.deck), from = heavy.length && this.roll() < 0.55 ? heavy : fit, { T, i } = from[Math.floor(this.roll() * from.length)];
    const id = this.id--, name = `${NAMES[-id % NAMES.length]} ${10 + ((-id * 37) % 89)}`, o: Other = { id, name, livery: Math.floor(this.roll() * 8), kind: i, a: null, b: null, gap: 0.1, pos: [0, 0, 0], q: [1, 0, 0, 0], s: null, tier: 0 };
    const b: Bot = { o, T, p, phase, out: 0, up: 0, side: 0, v: 0, pitch: 0, hdg: p.hdg, roll: 0, since: this.now, way: [], lat: p.lat, lon: p.lon, told: 0 }; this.list.push(b); this.others.set(id, o); return b;
  }

  /** Call every frame with the seconds flown since the last one. */
  update(dt: number, near: Airport, windFrom: number, me: Me, ground: (lat: number, lon: number) => number): void {
    if (!this.on) { if (this.list.length) this.clear(); return; } if (dt <= 0) return; this.now += dt;
    if (near !== this.field) { const mid = near.runways[0].a, far = this.field && dist(me, this.field.runways[0].a) > 25000; if (!this.field || far || (dist(me, mid) < 9000 && this.field !== near)) { this.list = []; this.others.clear(); this.field = near; this.next = this.now + 8; } }
    const f = this.field; if (!f) return; if (this.now > this.next && dist(me, f.runways[0].a) < 30000) { this.next = this.now + 45 + 50 * this.roll(); this.spawn(f, windFrom, me); }
    for (const b of [...this.list]) { this.fly(b, dt, me); if (b.phase === 'away') { this.list.splice(this.list.indexOf(b), 1); this.others.delete(b.o.id); } else this.place(b, ground); }
  }

  private spawn(f: Airport, windFrom: number, me: Me): void {
    if (this.list.length >= 3) return; const p = approachTo(f, windFrom), mine = onPath(p, me.lat, me.lon, me.h), arriving = this.list.some((b) => b.phase === 'final'), waiting = this.list.some((b) => b.phase === 'hold' || b.phase === 'line');
    if (!arriving && !(me.ground && me.claim) && this.roll() < 0.6) {
      // Joins behind the player, never in front, and out of sight of where they are.
      const L = 9000, ahead = !me.ground && mine.out > 0 && mine.out < L + 3000 && Math.abs(mine.side) < 2500, b = !(ahead && mine.out > L - 4500) && dist(me, before(p, L)) > 3500 ? this.make(p, 'final') : null; if (!b) return; b.out = L; b.v = approachSpeed(b.T) * KT * 1.15; return;
    }
    if (waiting) return; const home = homeOf(f), go = departure(f, windFrom); if (!home.taxi?.exits.length || arriving && go.ident !== p.ident) return; const s = stand(f, 8), way = s && route(home, s, go.flip); if (!way) return; const q = way.points[way.points.length - 1]; if (dist(me, q) < 160) return; const b = this.make(go, 'hold'); if (!b) return; b.lat = q.lat; b.lon = q.lon; b.hdg = q.hdg;
  }

  /** Nobody else, and not the player, on the runway or about to use it. */
  private free(b: Bot, me: Me, landing: boolean): boolean {
    const L = b.p.runway.length, m = onPath(b.p, me.lat, me.lon, me.h), over = m.out < 120 && m.out > -L - 120 && Math.abs(m.side) < b.p.runway.width && m.up < 80; if (over || (me.claim && !landing)) return false; if (!landing && !me.ground && m.out > 0 && m.out < 6000 && Math.abs(m.side) < Math.max(300, m.out * 0.25) && m.up < 700) return false;
    return !this.list.some((x) => x !== b && ((['landed', 'line', 'run'].includes(x.phase) && x.p.runway === b.p.runway) || (!landing && x.phase === 'final' && x.out < 4200)));
  }

  /** Someone else has the runway: the player with a clearance, unless they are behind this one, or an aircraft still on it. */
  private taken(b: Bot, me: Me): boolean { return (me.claim && (me.ground || onPath(b.p, me.lat, me.lon, me.h).out < b.out + 200)) || !this.free(b, me, true); }

  private fly(b: Bot, dt: number, me: Me): void {
    const T = b.T, L = b.p.runway.length, v = approachSpeed(T) * KT, turn = (to: number, rate: number) => { const d = wrapPi(to - b.hdg); b.hdg = wrapPi(b.hdg + clamp(d, -rate * dt, rate * dt)); };
    if (b.phase === 'final') {
      b.v += clamp(v * 1.02 - b.v, -1.2 * dt, 1.2 * dt); b.out -= b.v * dt; const path = Math.max(0, b.out + b.p.aim) * GLIDE, round = 2.4 * T.size ** 0.5; b.up = path > round ? path : Math.max(0, Math.min(b.up, path) - 0.45 * dt); b.pitch += ((path > round * 1.5 ? 2.5 : 5.5) * DEG - b.pitch) * dt;
      if (b.told < 2 && b.out < 6500) { if (!this.taken(b, me)) { b.told = 2; this.onCall(b.o.name, `runway ${b.p.ident}, cleared to land.`); } else if (!b.told) { b.told = 1; this.onCall(b.o.name, `runway ${b.p.ident}, continue approach. You are number two.`); } }
      if (b.out < 750 && b.up > 12 && this.taken(b, me)) { this.set(b, 'climb'); this.onCall(b.o.name, 'go around. Traffic on the runway.'); return; } if (b.up <= 0) this.set(b, 'landed'); return;
    }
    if (b.phase === 'landed') {
      b.pitch += (restOf(T).pitch - b.pitch) * dt * 1.5; b.out -= b.v * dt; const s = b.p.flip ? L + b.out : -b.out, x = homeOf(b.p.airport), own = x.runway === b.p.runway && !!x.taxi?.exits.length, e = own ? exitAhead(x, s, b.p.flip, b.v) : null, room = e ? Math.abs(e.s - s) : L + b.out - 60, ahead = !e || (e.s - s) * (b.p.flip ? -1 : 1) > 0;
      const slow = Math.min(3.2, Math.max(1.6, (b.v * b.v - 64) / (2 * Math.max(room - 15, 10)))); b.v = ahead ? Math.max(own ? 8 : 0, b.v - slow * dt) : Math.max(0, b.v - 3 * dt);
      if (e && room < 9 && b.v < 14) { this.leave(b, x, e.s); return; } if (b.v < 0.2) { if (own && e) this.leave(b, x, e.s); else if (this.now - b.since > 45) this.set(b, 'away'); } return;
    }
    if (b.phase === 'taxi') {
      const q = b.way[0]; if (!q) { this.set(b, 'park'); return; } const d = dist(b, q), to = Math.atan2(wrapPi(q.lon - b.lon) * Math.cos(b.lat), q.lat - b.lat), off = Math.abs(wrapPi(to - b.hdg)), stop = dist(b, me) < 45 && me.ground && Math.abs(wrapPi(Math.atan2(wrapPi(me.lon - b.lon) * Math.cos(b.lat), me.lat - b.lat) - b.hdg)) < 1;
      b.v += clamp((stop ? 0 : off > 0.5 ? 3 : 8) - b.v, -3 * dt, 1.2 * dt); turn(to, 0.55); b.lat += (Math.cos(b.hdg) * b.v * dt) / EARTH_A; b.lon += (Math.sin(b.hdg) * b.v * dt) / (EARTH_A * Math.cos(b.lat)); if (d < Math.max(7, b.v * 0.9)) b.way.shift(); return;
    }
    if (b.phase === 'park') { b.v = 0; if (this.now - b.since > 25) this.set(b, 'away'); return; }
    if (b.phase === 'hold') { b.v = 0; b.pitch = restOf(T).pitch; if (this.now - b.since > 12 && this.free(b, me, false)) { this.onCall(b.o.name, `runway ${b.p.ident}, cleared for take-off.`); const q = before(b.p, -45); b.way = [{ lat: q.lat, lon: q.lon }, before(b.p, -90)]; this.set(b, 'line'); } return; }
    if (b.phase === 'line') {
      const q = b.way[0], to = Math.atan2(wrapPi(q.lon - b.lon) * Math.cos(b.lat), q.lat - b.lat); b.v += clamp(6 - b.v, -2 * dt, 1.2 * dt); turn(to, 0.6); b.lat += (Math.cos(b.hdg) * b.v * dt) / EARTH_A; b.lon += (Math.sin(b.hdg) * b.v * dt) / (EARTH_A * Math.cos(b.lat));
      if (dist(b, q) < 9) { b.way.shift(); if (!b.way.length) { const at = onPath(b.p, b.lat, b.lon, 0); b.out = at.out; b.side = at.side; b.up = 0; this.set(b, 'run'); } } return;
    }
    const off = T.rotate * KT; b.side *= Math.exp(-dt * 0.6);
    if (b.phase === 'run') { turn(b.p.hdg, 0.4); b.v += Math.min(4, (off * off) / (2 * T.run * 0.85)) * dt; b.out -= b.v * dt; b.pitch += ((b.v > off * 0.97 ? 8 : restOf(T).pitch / DEG) * DEG - b.pitch) * dt * 1.4; if (b.v > off * 1.06) this.set(b, 'climb'); return; }
    // Climbs straight out, then turns away and is gone.
    b.v += clamp(Math.min(T.cruise * KT, v * 1.5) - b.v, -2 * dt, 1.4 * dt); b.up += Math.min(T.deck ? 11 : 4.5, 1 + (this.now - b.since) * 1.6) * dt; b.pitch += (8 * DEG - b.pitch) * dt; b.out -= b.v * dt; if (b.out < -L - 9000) this.set(b, 'away');
  }
  private set(b: Bot, phase: Phase): void { b.phase = phase; b.since = this.now; }
  private leave(b: Bot, x: Spec, s: number): void {
    const t = x.taxi!, q = this.spot(b); b.lat = q.lat; b.lon = q.lon; b.way = [runwayAt(x.runway, s, t.side * (t.hold + 8))]; const p = stand(b.p.airport, b.T.wing.half); if (p) { if (t.kind === 'full') { const n = onPath({ ...b.p, flip: false }, p.lat, p.lon, 0); b.way.push(runwayAt(x.runway, s, t.side * t.at), runwayAt(x.runway, -n.out, t.side * t.at)); } b.way.push(p); } this.set(b, 'taxi');
  }
  private spot(b: Bot): { lat: number; lon: number } { const p = b.p, q = before(p, b.out), s = b.side / EARTH_A; return { lat: q.lat - Math.sin(p.hdg) * s, lon: q.lon + (Math.cos(p.hdg) * s) / Math.cos(q.lat) }; }

  /** Turns its own simple numbers into the state every other pilot in the sky has. */
  private place(b: Bot, ground: (lat: number, lon: number) => number): void {
    const wild = ['final', 'landed', 'run', 'climb'].includes(b.phase); if (wild) { const q = this.spot(b); b.lat = q.lat; b.lon = q.lon; if (b.phase !== 'run') b.hdg = b.p.hdg; } else b.pitch = restOf(b.T).pitch;
    const flying = b.phase === 'final' || b.phase === 'climb', rest = restOf(b.T).height, r = b.p.runway, k = clamp(-b.out / r.length, 0, 1), under = ground(b.lat, b.lon), line = lerp(b.p.elev, b.p.flip ? r.a.elev : r.b.elev, k), base = flying ? lerp(under, line, smoothstep(6, 60, b.up)) : under, h = Math.max(base + b.up, under + Math.min(b.up, 60)) + rest, n = nedBasis(b.lat, b.lon), o = b.o, up = b.phase === 'climb' ? b.v * 0.08 : b.phase === 'final' && b.up > 3 ? -b.v * GLIDE : 0;
    const vel = [0, 1, 2].map((i) => (n.n[i] * Math.cos(b.hdg) + n.e[i] * Math.sin(b.hdg)) * b.v - n.d[i] * up) as V3, q: Q4 = attitude(b.lat, b.lon, b.hdg, b.pitch, b.roll); o.pos = llaToEcef(b.lat, b.lon, h); o.q = q;
    const throttle = b.phase === 'run' ? 1 : b.phase === 'climb' ? 0.9 : b.phase === 'final' ? 0.4 : 0.15; o.s = { lat: b.lat, lon: b.lon, h, vel, q, w: [0, 0, 0], aileron: 0, elevator: 0, rudder: 0, throttle, flaps: typeAt(o.kind).flapSteps[3] && (b.phase === 'final' || b.phase === 'landed') ? 0.8 : 0.15, ground: !flying };
  }
}
