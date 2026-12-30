import { DEG, EARTH_A, attitude, clamp, lerp, llaToEcef, nedBasis, smoothstep, wrapPi, type Q4, type V3 } from '../sim/geo.ts';
import { restOf } from '../sim/physics.ts';
import { TYPES, typeAt, type AircraftType } from '../sim/types.ts';
import type { Other } from '../net/client.ts';
import { runwayPos, type Airport, type Runway } from '../world/airports.ts';
import { specOf, type Exit } from '../world/airfield.ts';
import { along, busyness, claim, inward, layout, noseOf, padsOf, placeOf, spotAt, tailOf, tied, waitAt, wayOut, waysOff, type Gate, type Pad, type Way } from './apron.ts';
import { departure, taxiway } from './atc.ts';
import { GLIDE, approachSpeed, approachTo, before, onPath, usedEnd, type Approach } from './landing.ts';

/** Where the player is, so other traffic can keep out of the way. */
export interface Me { lat: number; lon: number; h: number; ground: boolean; /** On or lined up with a runway, or cleared onto it. */ claim: boolean; /** Which runway that is. Without it, it counts for all of them. */ runway?: Runway | null; /** Standing at the holding point, waiting for a turn. */ waits?: boolean; hdg?: number; T?: AircraftType }
type Phase = 'final' | 'landed' | 'wait' | 'taxi' | 'park' | 'push' | 'hold' | 'line' | 'run' | 'climb' | 'stuck' | 'wreck' | 'fall' | 'away';
/** A point on the airfield: metres along the runway, and metres towards the apron. */
interface Point { s: number; y: number }
interface Bot { o: Other; T: AircraftType; p: Approach; phase: Phase; /** Metres before the runway starts, and height above it. */ out: number; up: number; side: number; v: number; pitch: number; hdg: number; roll: number; since: number; lat: number; lon: number; /** What the tower has told it: 0 nothing, 1 to continue, 2 to land. */ told: number;
  pad: Pad | null; gate: Gate | null; exit: Exit | null; /** Where it is taxiing to. */ goal: 'gate' | 'hold' | 'cross'; /** The runway between where it landed and the gates. */ cross: Runway | null; at: Point; from: Point; way: Point[]; dir: 1 | -1; /** Seconds without moving. */ still: number; /** What it was doing before it was hit. */ was: Phase; seen: number; /** Not going anywhere today, so the apron never looks empty. */ stays: boolean }

const KT = 0.514444, NAMES = ['Heron', 'Kestrel', 'Swift', 'Plover', 'Egret', 'Falcon', 'Tern', 'Martin'], COUNT = ['one', 'two', 'three', 'four', 'five'];
const dist = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot(a.lat - b.lat, wrapPi(a.lon - b.lon) * Math.cos(a.lat)) * EARTH_A;
const flying = (b: Bot) => b.phase === 'final' || b.phase === 'climb' || b.phase === 'fall';
/** Speed that still stops within this many metres. */
const within = (gap: number) => (gap <= 0 ? 0 : Math.sqrt(2.4 * gap));

/**
 * Computer pilots around the nearest airfield. They land, clear the runway, taxi to a gate, stand there for a while and leave again.
 * They follow lines instead of the full flight model, which keeps them cheap. One aircraft at a time uses a runway, they keep apart on the taxiways, and they always give way to the player.
 */
export class Bots {
  on = true; /** Only a few at a time, or as many as the airfield can handle. */ crowd: 'quiet' | 'busy' = 'busy'; readonly others = new Map<number, Other>(); /** A controller talks to one of them, and what they read back. The last one is true for ground control. */ onCall: (name: string, text: string, back: string, desk?: boolean) => void = () => {}; /** One that was hit in the air reaches the ground. */ onFell: (o: Other) => void = () => {};
  private list: Bot[] = []; private field: Airport | null = null; private pads: Pad[] = []; private next = 0; private id = -1; private now = 0; private roll: () => number; private turnOf = 0; /** Departures since the last arrival, and when that was. */ private outs = 0; private came = 0;
  constructor(roll: () => number = Math.random) { this.roll = roll; }

  /** The airfield they use. */ get home(): Airport | null { return this.field; }
  clear(): void { this.list = []; this.others.clear(); this.field = null; this.pads = []; this.next = this.now + 5; }
  /** What each one is doing, for the tower and the tests. Parked aircraft are left out. */
  get state(): { id: number; phase: Phase; out: number; up: number; side: number; v: number; runway: Runway; goal: string }[] { return this.list.filter((b) => b.phase !== 'park').map((b) => ({ id: b.o.id, phase: b.phase, out: b.out, up: b.up, side: b.side, v: b.v, runway: b.p.runway, goal: b.goal })); }
  private guests(phase: Phase): { id: number; o: Other; T: AircraftType; lat: number; lon: number; hdg: number; pad: Pad; since: number }[] { return this.list.flatMap((b) => (b.phase === phase && b.pad ? [{ id: b.o.id, o: b.o, T: b.T, lat: b.lat, lon: b.lon, hdg: b.hdg, pad: b.pad, since: this.now - b.since }] : [])); }
  /** Aircraft at a gate, and the ones being pushed back, for the people and vehicles around them. */ get gates() { return this.guests('park'); } get pushed() { return this.guests('push'); }
  /** The first one that crashed on the ground. */ get wreck(): { lat: number; lon: number } | null { return this.list.find((b) => b.phase === 'wreck') ?? null; }
  /** How many are on the move here. */ get moving(): number { return this.list.filter((b) => b.phase !== 'park' && !(b.phase === 'climb' && b.out < -b.p.runway.length - 3000)).length; }
  private get cap(): number { const n = this.field ? busyness(this.field) : 0; return this.crowd === 'quiet' ? Math.min(3, n) : n; }

  private make(T: AircraftType, p: Approach, phase: Phase, pad: Pad | null, gate: Gate | null): Bot {
    const id = this.id--, name = `${NAMES[-id % NAMES.length]} ${10 + ((-id * 37) % 89)}`, o: Other = { id, name, livery: Math.floor(this.roll() * 8), kind: TYPES.indexOf(T), a: null, b: null, gap: 0.1, pos: [0, 0, 0], q: [1, 0, 0, 0], s: null, tier: 0 };
    const b: Bot = { o, T, p, phase, out: 0, up: 0, side: 0, v: 0, pitch: 0, hdg: p.hdg, roll: 0, since: this.now, lat: p.lat, lon: p.lon, told: 0, pad, gate, exit: null, goal: 'gate', cross: null, at: { s: 0, y: 0 }, from: { s: 0, y: 0 }, way: [], dir: 1, still: 0, was: phase, seen: -9, stays: false }; if (gate) gate.who = id; this.list.push(b); this.others.set(id, o); return b;
  }
  private pick(fleet: AircraftType[]): AircraftType { const heavy = fleet.filter((T) => T.deck), from = heavy.length && this.roll() < 0.68 ? heavy : fleet; return from[Math.floor(this.roll() * from.length)]; }

  /** Call every frame with the seconds flown since the last one. */
  update(dt: number, near: Airport, windFrom: number, me: Me, ground: (lat: number, lon: number) => number): void {
    if (!this.on) { if (this.list.length) this.clear(); return; } if (dt <= 0) return; this.now += dt;
    if (near !== this.field) { const mid = near.runways[0].a, far = this.field && dist(me, this.field.runways[0].a) > 25000; if (!this.field || far || (dist(me, mid) < 9000 && this.field !== near)) { this.list = []; this.others.clear(); this.field = near; this.pads = padsOf(near); this.fill(near, windFrom, me); this.next = this.now + 5; } }
    const f = this.field; if (!f) return; if (this.now > this.next && dist(me, f.runways[0].a) < 30000) { const n = this.cap; this.next = this.now + (n >= 8 ? 10 + 12 * this.roll() : n >= 5 ? 14 + 16 * this.roll() : 40 + 45 * this.roll()); this.spawn(f, windFrom, me); this.refill(f, windFrom, me); }
    for (const b of [...this.list]) { this.fly(b, dt, me); if (b.phase === 'away') this.drop(b); else if (b.phase !== 'park' || this.now - b.seen > 1) { this.place(b, ground); b.seen = this.now; } }
  }
  private drop(b: Bot): void { this.free_(b); this.list.splice(this.list.indexOf(b), 1); this.others.delete(b.o.id); }
  /** Gives back its gate and its place on the taxiways. */
  private free_(b: Bot): void { if (b.gate?.who === b.o.id) b.gate.who = null; b.gate = null; this.clearLane(b); }
  private clearLane(b: Bot): void { const p = b.pad; if (!p) return; p.claims.delete(b.o.id); for (const [k, id] of p.spurs) if (id === b.o.id) p.spurs.delete(k); }

  /** Aircraft that already stood here when you came. */
  private fill(f: Airport, windFrom: number, me: Me): void {
    const go = departure(f, windFrom); for (const pad of this.pads) { const share = this.crowd === 'quiet' ? 0.35 : 0.65; pad.gates.forEach((g, i) => { if (i === pad.gates.length - 1 && pad.gates.every((x) => x === g || x.who !== null)) return; const stays = pad.gates.length > 2 && i % 3 === 1; if (this.roll() > share && i > 0 && !stays) return; const T = this.pick(pad.fleet), b = this.make(T, usedEnd(f, pad.x.runway, go.hdg), 'park', pad, g); this.seat(b); b.stays = stays; b.since = this.now - 60 * this.roll(); if (dist(b, me) < T.wing.half + 40) this.drop(b); }); }
    // One is already on its way down, so there is something to see at once.
    if (me.ground && this.arrive(f, windFrom, me)) { const b = this.list[this.list.length - 1]; b.out = Math.min(b.out, 5200); }
  }
  /** Keeps the apron from running empty. Only while nobody is close enough to see an aircraft appear. */
  private refill(f: Airport, windFrom: number, me: Me): void {
    const go = departure(f, windFrom); for (const pad of this.pads) { const open = pad.gates.filter((g) => g.who === null); if (open.length < Math.max(2, pad.gates.length * (this.crowd === 'quiet' ? 0.6 : 0.4)) || dist(me, spotAt(pad.x, open[0].s, pad.lane)) < 3500 || this.roll() > 0.4) continue; const g = open[Math.floor(this.roll() * open.length)], b = this.make(this.pick(pad.fleet), usedEnd(f, pad.x.runway, go.hdg), 'park', pad, g); this.seat(b); }
  }
  /** Stands at its gate, nose to the building. */
  private seat(b: Bot): void { b.at = { s: b.gate!.s, y: b.gate!.nose - noseOf(b.T) }; Object.assign(b, spotAt(b.pad!.x, b.at.s, b.at.y)); b.hdg = inward(b.pad!.x); b.v = 0; b.o.parked = true; }

  private spawn(f: Airport, windFrom: number, me: Me): void {
    if (this.moving >= this.cap) return; const out = this.list.filter((b) => b.phase !== 'park' && b.goal === 'hold').length, inn = this.list.filter((b) => b.phase !== 'park' && b.goal !== 'hold').length, first = out === inn ? (this.turnOf ^= 1) : out < inn;
    if (first) { if (!this.depart(f, windFrom, me)) this.arrive(f, windFrom, me); } else if (!this.arrive(f, windFrom, me)) this.depart(f, windFrom, me);
  }

  /** The field only works one way, so nobody can come in while somebody goes out. */
  private opposed(f: Airport, windFrom: number): boolean { return Math.cos(approachTo(f, windFrom).hdg - departure(f, windFrom).hdg) < 0; }
  private claimed(r: Runway, me: Me): boolean { return me.claim && (!me.runway || tied(me.runway, r)); }

  private arrive(f: Airport, windFrom: number, me: Me): boolean {
    const to = approachTo(f, windFrom), one = this.opposed(f, windFrom) || this.pads.some((p) => p.x.taxi!.exits.length < 2); if (one && this.list.some((b) => b.goal === 'hold' && b.phase !== 'park' && !(b.phase === 'climb' && b.out < -b.p.runway.length - 2500))) return false;
    const finals = (r: Runway) => this.list.filter((b) => b.phase === 'final' && tied(b.p.runway, r)), ways: Way[] = layout(f, to.runway, this.pads).arrive.sort((a, b) => finals(a.runway).length - finals(b.runway).length);
    for (const w of ways) {
      const p = usedEnd(f, w.runway, to.hdg), queue = finals(w.runway); if (queue.length > 1 || (me.ground && this.claimed(p.runway, me)) || (me.waits && (!me.runway || tied(me.runway, p.runway)))) continue;
      // Someone who has waited long at the holding point goes first.
      const waiting = this.list.filter((b) => b.goal === 'hold' && (b.phase === 'hold' || b.phase === 'taxi') && tied(b.p.runway, p.runway)); if (waiting.some((b) => this.now - b.since > (b.phase === 'hold' ? 110 : 420)) || (waiting.length && !queue.length && w.pad && this.takes(w.pad, p.flip) > 100) || this.list.some((b) => b.phase === 'wait' && b.cross === p.runway && this.now - b.since > 25)) continue;
      // Room for everybody who has landed to get off the runway, next to the one waiting to leave.
      const exits = specOf(w.runway).taxi?.exits.length ?? 0; if (w.pad && this.list.filter((b) => ['final', 'landed', 'wait'].includes(b.phase) && b.p.runway === w.runway).length >= Math.max(1, Math.min(3, exits - 1))) continue;
      const gates = w.pad?.gates.filter((g) => g.who === null) ?? []; if (w.pad && !gates.length) continue; const fleet = (w.pad?.fleet ?? TYPES.filter((T) => !T.combat && !T.mmo && T.id !== 'aerobat')).filter((T) => T.run * 1.35 < p.runway.length); if (!fleet.length) continue;
      const T = this.pick(fleet), v = approachSpeed(T) * KT * 1.15, L = clamp(v * 180, 6000, 14000), mine = onPath(p, me.lat, me.lon, me.h);
      // Far enough behind whoever is in front, so that one has left the runway in time.
      if (queue.some((x) => L / (v * 0.92) < x.out / (approachSpeed(x.T) * KT) + 66 + (waiting.length && w.pad ? this.takes(w.pad, p.flip) : 24) || L - x.out < 3600)) continue;
      if (w.pad && this.list.some((b) => b.phase === 'line' && tied(b.p.runway, p.runway) && L / (v * 0.92) < this.takes(b.pad!, b.p.flip) + 12 - (this.now - b.since))) continue;
      // Joins behind the player, never in front, and out of sight of where they are.
      const ahead = !me.ground && mine.out > 0 && mine.out < L + 3000 && Math.abs(mine.side) < 2500; if ((ahead && mine.out > L - 4500) || dist(me, before(p, L)) < 3500) continue;
      const g = gates.length ? gates[Math.floor(this.roll() * gates.length)] : null, b = this.make(T, p, 'final', w.pad, g); b.out = L; b.v = v; b.cross = w.cross; this.outs = 0; this.came = this.now; return true;
    }
    return false;
  }

  private depart(f: Airport, windFrom: number, me: Me): boolean {
    const go = departure(f, windFrom), home = this.pads.find((p) => p.x.runway === go.runway); /* Taking turns, so nobody waits in the air all day. */ const slow = !!home && this.takes(home, go.flip) > 105; if (home && this.outs >= (slow ? 2 : 3) && this.now - this.came < (slow ? 1500 : 700)) return false; if ((this.opposed(f, windFrom) || this.pads.some((p) => p.x.taxi!.exits.length < 2)) && this.list.some((b) => b.goal !== 'hold' && b.phase !== 'park')) return false;
    const pads = layout(f, go.runway, this.pads).leave.sort(() => this.roll() - 0.5);
    for (const pad of pads) {
      if (this.list.filter((b) => b.pad === pad && b.goal === 'hold' && ['push', 'taxi', 'hold'].includes(b.phase)).length >= (pad.x.grade === 'strip' ? 1 : 4)) continue;
      // Someone who has landed and cannot get to their gate goes first.
      if (this.list.some((b) => b.phase === 'wait' && !b.cross && b.pad === pad && this.now - b.since > 45)) continue;
      const p = usedEnd(f, pad.x.runway, go.hdg), ready = this.list.filter((b) => b.phase === 'park' && b.pad === pad && !b.stays && this.now - b.since > 40).sort(() => this.roll() - 0.5), exit = wayOut(pad, p.flip); if (!exit) continue;
      for (const b of ready) {
        const g = b.gate!, dir = exit.s >= g.s ? 1 : -1, end = Math.min(...(me.ground ? [dist(me, spotAt(pad.x, g.s, pad.lane)), dist(me, b)] : [1e9])); if (end < 70 || !this.laneFree(pad, b, g.s, 120) || !claim(pad, b.o.id, g.s - dir * this.arc(b), exit.s)) continue;
        Object.assign(b, { p, exit, dir, goal: 'hold', told: 0, still: 0 }); b.o.parked = false; this.set(b, 'push'); this.onCall(b.o.name, `push back approved, facing ${this.point(along(pad.x, dir))}.`, 'Pushing back', true); this.outs++; return true;
      }
    }
    return false;
  }
  private point(h: number): string { return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(((h / DEG + 360) % 360) / 45) % 8]; }
  private arc(b: Bot): number { return b.T.wing.half > 10 ? 15 : 8; }

  /** Nobody else in the lane near this place, or about to pass it. */
  private laneFree(p: Pad, b: Bot, s: number, ahead: number): boolean { return !this.list.some((x) => x !== b && x.pad === p && this.inLane(x) && (s - x.at.s) * x.dir > -(p.wide + tailOf(x.T) + 14) && (s - x.at.s) * x.dir < ahead); }
  private inLane(b: Bot): boolean { const p = b.pad; if (!p || !['taxi', 'push', 'stuck'].includes(b.phase) || b.goal === 'cross') return false; return b.phase === 'push' || (b.phase === 'stuck' && b.was === 'push') ? b.at.y - tailOf(b.T) < p.lane + p.wide + 6 : Math.abs(b.at.y - p.lane) < 15 || (b.goal === 'gate' && b.at.y < p.lane && b.at.y > waitAt(p, b.T) + 2); }

  /** On the runway itself, whatever it is doing there. */
  private stands(b: Bot, r: Runway): boolean { if (flying(b) || b.phase === 'park' || b.phase === 'push') return false; if (b.goal === 'cross' && b.cross === r && b.phase === 'taxi') return true; const q = runwayPos(r, b.lat, b.lon); return Math.abs(q.across) < r.width / 2 + 14 && q.along > -90 && q.along < r.length + 90; }
  /** Nobody else, and not the player, on the runway or about to use it. */
  private free(b: Bot, p: Approach, me: Me, landing: boolean, /** Seconds it needs the runway for. */ need = 0): boolean {
    const L = p.runway.length, m = onPath(p, me.lat, me.lon, me.h), over = m.out < 120 && m.out > -L - 120 && Math.abs(m.side) < p.runway.width && m.up < 80; if (over || (this.claimed(p.runway, me) && !landing)) return false; if (!landing && !me.ground && m.out > 0 && m.out < 6000 && Math.abs(m.side) < Math.max(300, m.out * 0.25) && m.up < 700) return false;
    return !this.list.some((x) => { if (x === b || !tied(x.p.runway, p.runway) && !this.stands(x, p.runway)) return false; if (['landed', 'line', 'run'].includes(x.phase) && tied(x.p.runway, p.runway)) return true; if (x.phase === 'final') return !landing && x.out < approachSpeed(x.T) * KT * need; if (x.phase === 'climb') return !landing && x.out > -x.p.runway.length - 900 && x.out < 1500; return this.stands(x, p.runway); });
  }

  /** Seconds a take-off keeps the runway busy: longer where they first have to taxi along it to reach the start. */
  private takes(pad: Pad, flip: boolean): number { const e = wayOut(pad, flip), far = Math.abs(e.s - (flip ? pad.x.runway.length : 0)); return 82 + (far > 260 ? far / 9 : 0); }

  /** Someone else has the runway: the player with a clearance, unless they are behind this one, or an aircraft still on it. */
  private taken(b: Bot, me: Me): boolean { return (this.claimed(b.p.runway, me) && (me.ground || onPath(b.p, me.lat, me.lon, me.h).out < b.out + 200)) || !this.free(b, b.p, me, true); }

  /** The fastest it may go with the player where they are now: slowing down behind them, standing still when they are in front. */
  private behind(b: Bot, me: Me): number {
    if (!me.ground || dist(b, me) > 170) return 99; const M = me.T ?? TYPES[0], h = me.hdg ?? b.hdg, c = Math.cos(b.hdg), s = Math.sin(b.hdg), n = wrapPi(me.lat - b.lat) * EARTH_A, e = wrapPi(me.lon - b.lon) * EARTH_A * Math.cos(b.lat), rel = wrapPi(h - b.hdg), x = n * c + e * s, y = e * c - n * s;
    const pts = [[noseOf(M), 0], [-tailOf(M), 0], [0, M.wing.half], [0, -M.wing.half]].map(([f, r]) => [x + f * Math.cos(rel) - r * Math.sin(rel), y + f * Math.sin(rel) + r * Math.cos(rel)]), w = b.T.wing.half + 2.5; if (Math.min(...pts.map((q) => q[1])) > w || Math.max(...pts.map((q) => q[1])) < -w || Math.max(...pts.map((q) => q[0])) < -2) return 99;
    return within(Math.min(...pts.map((q) => q[0])) - noseOf(b.T) - 9);
  }

  /** Follows its points at up to `top` m/s. True once it is at the last one. */
  private drive(b: Bot, dt: number, top: number, stop = true): boolean {
    const x = b.pad!.x, q = b.way[0]; if (!q) return true; const dx = q.s - b.from.s, dy = q.y - b.from.y, l = Math.hypot(dx, dy) || 1, k = clamp(((b.at.s - b.from.s) * dx + (b.at.y - b.from.y) * dy) / l, 0, l), left = Math.hypot(q.s - b.at.s, q.y - b.at.y), n = Math.min(l, k + Math.max(7, b.v * 1.7)) / l, last = b.way.length === 1, r = b.way[1];
    const aim = spotAt(x, b.from.s + dx * n, b.from.y + dy * n), far = dist(b, aim), to = far > 0.8 ? Math.atan2(wrapPi(aim.lon - b.lon) * Math.cos(b.lat), aim.lat - b.lat) : b.hdg, bend = r ? Math.abs(wrapPi(Math.atan2(r.y - q.y, r.s - q.s) - Math.atan2(dy, dx))) : 0; let v = top;
    if (last && stop) v = Math.min(v, Math.sqrt(1.5 * Math.max(0, left - 0.4)) + 0.2); else if (bend > 0.5) v = Math.min(v, Math.sqrt(9 + 2 * Math.max(0, left - 9))); const d = wrapPi(to - b.hdg); if (Math.abs(d) > 0.45) v = Math.min(v, 3);
    b.v = Math.max(0, b.v + clamp(v - b.v, -2.6 * dt, 1.1 * dt)); const rate = Math.min(0.55, 0.02 + b.v * 0.2) * dt; b.hdg = wrapPi(b.hdg + clamp(d, -rate, rate)); this.move(b, b.v * dt); b.still = b.v < 0.2 ? b.still + dt : 0;
    if (last ? left < (stop ? 0.8 : 8) || k > l - 0.6 : left < Math.max(6, b.v * 1.2) || k > l - 3) { b.way.shift(); b.from = { ...b.at }; } return !b.way.length;
  }
  private move(b: Bot, m: number): void { b.lat += (Math.cos(b.hdg) * m) / EARTH_A; b.lon += (Math.sin(b.hdg) * m) / (EARTH_A * Math.cos(b.lat)); if (b.pad) b.at = placeOf(b.pad.x, b.lat, b.lon); }
  private head(b: Bot, ...way: Point[]): void { b.from = { ...b.at }; b.way = way; }

  /** The fastest it may go behind the aircraft in front of it in the lane, before an exit that is still taken, and before a runway the player uses. */
  private spaced(b: Bot, me: Me): number {
    const p = b.pad!, t = p.x.taxi!; let v = this.behind(b, me); if (b.goal === 'cross' || b.at.y > p.lane + 16) return v; const goal = b.goal === 'hold' ? b.exit!.s : b.gate!.s, on = Math.abs(b.at.y - p.lane) < 16, left = (goal - b.at.s) * b.dir;
    if (on || b.goal === 'gate') for (const x of this.list) { if (x === b || x.pad !== p || !this.inLane(x)) continue; const d = (x.at.s - b.at.s) * b.dir; if (d <= 0 || d > left + p.wide + 30) continue; v = Math.min(v, within(d - noseOf(b.T) - (x.phase === 'push' ? Math.max(p.wide, tailOf(x.T)) + 6 : tailOf(x.T)) - 9)); }
    if (on) for (const c of t.crosses) { const d = (c.s - b.at.s) * b.dir - c.hold - noseOf(b.T); if (d > -8 && d < 200) { const m = runwayPos(c.runway, me.lat, me.lon), over = Math.abs(m.across) < 60 && m.along > -3000 && m.along < c.runway.length + 3000 && (me.ground ? m.along > 0 && m.along < c.runway.length : me.h - c.runway.a.elev < 300); if (over || (me.claim && me.runway === c.runway)) v = Math.min(v, within(d)); } }
    if (b.goal === 'hold' && on) { const k = b.exit!.name, who = p.spurs.get(k); if (who === undefined) { /* The first in the queue goes first. */ if (left < 130 && !this.list.some((x) => x !== b && x.pad === p && x.goal === 'hold' && x.exit === b.exit && this.inLane(x) && (b.exit!.s - x.at.s) * b.dir < left)) p.spurs.set(k, b.o.id); else v = Math.min(v, within(left - noseOf(b.T) - p.wide - 6)); } else if (who !== b.o.id) v = Math.min(v, within(left - noseOf(b.T) - p.wide - 6)); } return v;
  }

  private fly(b: Bot, dt: number, me: Me): void {
    const T = b.T, L = b.p.runway.length, v = approachSpeed(T) * KT, turn = (to: number, rate: number) => { const d = wrapPi(to - b.hdg); b.hdg = wrapPi(b.hdg + clamp(d, -rate * dt, rate * dt)); }, pad = b.pad, calm = b.pad && b.pad.x.grade === 'major' ? 10.5 : b.pad?.x.grade === 'regional' ? 8.5 : 6;
    // Something went wrong and it cannot get on. It is taken away once nobody sees it.
    if (['taxi', 'wait', 'landed', 'push', 'stuck'].includes(b.phase) && b.still > 420 && (dist(b, me) > 1500 || b.still > 900)) { this.set(b, 'away'); return; }
    if (b.phase === 'final') {
      const lead = this.list.filter((x) => x !== b && x.phase === 'final' && x.p.runway === b.p.runway && x.out < b.out).sort((x, y) => y.out - x.out)[0], gap = lead ? b.out - lead.out : 1e9, want = gap < 3600 ? Math.max(v * 0.95, Math.min(v * 1.02, lead.v * 0.96)) : v * 1.02;
      b.v += clamp(want - b.v, -1.2 * dt, 1.2 * dt); b.out -= b.v * dt; const path = Math.max(0, b.out + b.p.aim) * GLIDE, round = 2.4 * T.size ** 0.5; b.up = path > round ? path : Math.max(0, Math.min(b.up, path) - 0.45 * dt); b.pitch += ((path > round * 1.5 ? 2.5 : 5.5) * DEG - b.pitch) * dt;
      if (b.told < 2 && b.out < 6500) { if (!lead && !this.taken(b, me)) { b.told = 2; this.onCall(b.o.name, `runway ${b.p.ident}, cleared to land.`, `Cleared to land runway ${b.p.ident}`); } else if (!b.told) { b.told = 1; const m = onPath(b.p, me.lat, me.lon, me.h), n = this.list.filter((x) => x.phase === 'final' && x.p.runway === b.p.runway && x.out < b.out).length + (!me.ground && this.claimed(b.p.runway, me) && m.out > 0 && m.out < b.out ? 1 : 0); this.onCall(b.o.name, `runway ${b.p.ident}, continue approach. You are number ${COUNT[Math.max(1, Math.min(n, 4))]}.`, `Number ${COUNT[Math.max(1, Math.min(n, 4))]}, continuing`); } }
      if (b.out < 750 && b.up > 12 && (this.taken(b, me) || gap < 900)) { this.free_(b); this.set(b, 'climb'); this.onCall(b.o.name, 'go around. Traffic on the runway.', 'Going around'); return; } if (b.up <= 0) this.set(b, 'landed'); return;
    }
    if (b.phase === 'landed') {
      const s = b.p.flip ? L + b.out : -b.out, x = specOf(b.p.runway), d = b.p.flip ? -1 : 1; b.pitch += (restOf(T).pitch - b.pitch) * dt * 1.5; b.still = b.v < 0.3 ? b.still + dt : 0;
      if (!pad) { b.v = Math.max(0, b.v - 1.9 * dt); b.out -= b.v * dt; if (b.v < 0.2 && this.now - b.since > 45) this.set(b, 'away'); return; }
      const open = (e: Exit) => { const who = pad.spurs.get(e.name); return who === undefined || who === b.o.id; }, out = x === pad.x ? wayOut(pad, b.p.flip).name : '', ahead = b.exit ? [b.exit] : waysOff(x, s, b.p.flip, b.v, out), best = ahead.find((q) => open(q) && (b.cross !== null || this.flows(b, q, d)) && (q.s - ahead[0].s) * d < 800), e = (b.exit ? ahead[0] : best ?? ahead.find(open)) ?? null; if (e && !b.exit && this.now - b.since > 1.5) { b.exit = e; pad.spurs.set(e.name, b.o.id); if (!b.cross && !this.flows(b, e, d)) this.regate(b, e, d); }
      // Everything is taken: roll on to the last exit and wait for it to become free.
      const aim = e ?? ahead[ahead.length - 1], left = (aim.s - s) * d, room = left - (e ? 0 : noseOf(T) + 25), need = (b.v * b.v - 49) / (2 * Math.max(room - 12, 10)), slow = b.v > 24 || need > 1.5 ? clamp(need, 1.6, 3.4) : 0, end = L + b.out - noseOf(T) - 12;
      b.v = Math.max(e && left > -6 ? 7 : 0, b.v - (room < 0 && !e ? 3.4 : slow) * dt); if (end < 30) b.v = Math.min(b.v, within(end)); b.out -= b.v * dt; if (e && b.exit && (Math.abs(left) < 9 || (b.v < 7.2 && left < 0) || b.v < 0.3) && b.v < 14) this.leave(b, x, e, s); return;
    }
    if (b.phase === 'wait') {
      // Behind the holding line. First any runway in between, then the lane to the gates.
      if (b.way.length) { this.drive(b, dt, Math.min(8, this.behind(b, me))); return; } b.v = 0; b.still += dt; if (!pad || !b.gate) { this.set(b, 'away'); return; }
      if (b.cross) { const r = b.cross, p = usedEnd(b.p.airport, r, b.p.hdg), most = this.now - b.since > 120 ? 1e9 : 450, /* Straight across, not a long way down the runway. */ exits = [...pad.x.taxi!.exits].filter((q) => Math.abs(q.s - b.at.s) < most && !pad.spurs.has(q.name) && q.name !== wayOut(pad, p.flip).name).sort((u, w) => Math.abs(u.s - b.at.s) - Math.abs(w.s - b.at.s)), e = exits[0]; if (!e || !this.free(b, p, me, false, 48 + Math.abs(e.s - b.at.s) / 7)) return; if (!this.flows(b, e, p.flip ? -1 : 1)) this.regate(b, e, p.flip ? -1 : 1); pad.spurs.set(e.name, b.o.id); b.goal = 'cross'; b.exit = e; this.onCall(b.o.name, `cross runway ${p.ident}.`, `Crossing runway ${p.ident}`, true); this.head(b, ...(Math.abs(e.s - b.at.s) > 35 ? [{ s: b.at.s, y: 0 }] : []), { s: e.s, y: 0 }, { s: e.s, y: waitAt(pad, T) }); this.set(b, 'taxi'); return; }
      const e = b.exit!, g = b.gate, dir = g.s >= e.s ? 1 : -1; if (!this.laneFree(pad, b, e.s, 130) || !claim(pad, b.o.id, e.s, g.s)) return; b.dir = dir; b.goal = 'gate'; const seat = g.nose - noseOf(T); this.head(b, { s: e.s, y: pad.lane }, { s: g.s, y: pad.lane }, { s: g.s, y: Math.min(seat - 1, pad.lane + 30) }, { s: g.s, y: seat }); this.set(b, 'taxi'); return;
    }
    if (b.phase === 'taxi') {
      if (!pad) { this.set(b, 'away'); return; } /* The tug has to get out of the way first. */ if (b.was === 'push' && T.wing.half > 7 && this.now - b.since < 5) { b.v = 0; return; } const done = this.drive(b, dt, Math.min(b.goal === 'gate' && b.at.y > pad.lane + 16 ? 4 : calm, this.spaced(b, me)));
      if (b.goal === 'cross') { if (done) { b.cross = null; this.set(b, 'wait'); } return; }
      const c = pad.claims.get(b.o.id); if (c) { if (b.dir > 0) c.lo = Math.min(b.at.s, c.hi); else c.hi = Math.max(b.at.s, c.lo); }
      if (b.goal === 'gate') { if (b.exit && Math.abs(b.at.y - pad.lane) < 9 && Math.abs(b.at.s - b.exit.s) > 14) { pad.spurs.delete(b.exit.name); b.exit = null; } if (b.at.y > pad.lane + pad.wide + tailOf(T)) this.clearLane(b); if (done) { this.clearLane(b); b.exit = null; b.o.parked = true; this.set(b, 'park'); } }
      else { if (b.at.y < pad.lane - 16) pad.claims.delete(b.o.id); if (done) this.set(b, 'hold'); } return;
    }
    if (b.phase === 'park') { b.v = 0; const d = wrapPi(inward(pad!.x) - b.hdg); if (Math.abs(d) > 1e-3) { b.hdg = wrapPi(b.hdg + clamp(d, -0.06 * dt, 0.06 * dt)); b.seen = -9; } return; }
    if (b.phase === 'push') {
      // Straight back from the gate, and round the corner until the nose points down the lane.
      const R = this.arc(b), face = along(pad!.x, b.dir), turning = b.at.y < pad!.lane + R, near = b.at.y - tailOf(T) < pad!.lane + pad!.wide + 16 && b.at.y - tailOf(T) > pad!.lane + pad!.wide + 5, hold = (near && !this.laneFree(pad!, b, b.at.s, 110)) || (me.ground && dist(b, me) < T.wing.half + (me.T?.wing.half ?? 6) + 12); const u = this.now - b.since < 6 || hold ? 0 : turning ? 1.5 : 2.4;
      b.v += clamp(u - b.v, -0.8 * dt, 0.35 * dt); if (turning) { const d = wrapPi(face - b.hdg); b.hdg = wrapPi(b.hdg + clamp(d, (-b.v / R) * dt, (b.v / R) * dt)); } this.move(b, -b.v * dt); b.still = b.v < 0.1 ? b.still + dt : 0;
      if (turning && Math.abs(wrapPi(face - b.hdg)) < 0.02) { b.v = 0; const t = pad!.x.taxi!; this.head(b, { s: b.exit!.s, y: pad!.lane }, { s: b.exit!.s, y: t.hold + 6 }); if ((b.exit!.s - b.at.s) * b.dir < 12) b.way.shift(); this.set(b, 'taxi'); const by = t.kind === 'full' ? ` via ${taxiway(t.letter)}` : ''; this.onCall(b.o.name, `taxi to holding point runway ${b.p.ident}${by}.`, `Holding point runway ${b.p.ident}${by}`, true); } return;
    }
    if (b.phase === 'hold') { b.v = 0; b.still = 0; if (this.now - b.since > 6 && this.free(b, b.p, me, false, this.takes(pad!, b.p.flip)) && !this.list.some((x) => x.phase === 'wait' && x.cross === b.p.runway && this.now - x.since > 45) && !(me.waits && me.ground && dist(b, me) > 5 && this.nearer(b, me)) && this.behind(b, me) > 3) { this.onCall(b.o.name, `runway ${b.p.ident}, cleared for take-off.`, `Cleared for take-off runway ${b.p.ident}`); const at = (m: number): Point => ({ s: b.p.flip ? L - m : m, y: 0 }), far = Math.abs(b.exit!.s - (b.p.flip ? L : 0)) > 260; this.head(b, ...(far ? [{ s: b.exit!.s, y: 0 }, at(40), at(75)] : [at(45), at(90)])); this.set(b, 'line'); } return; }
    if (b.phase === 'line') { if (this.drive(b, dt, Math.min(b.way.length > 1 && Math.hypot(b.way[0].s - b.at.s, b.way[0].y - b.at.y) > 150 ? 12 : 6, this.behind(b, me)), false)) { this.clearLane(b); const at = onPath(b.p, b.lat, b.lon, 0); b.out = at.out; b.side = at.side; b.up = 0; this.set(b, 'run'); } return; }
    if (b.phase === 'stuck') { b.v = 0; b.still += dt; if (this.now - b.since > 10 && !(me.ground && dist(b, me) < T.wing.half + (me.T?.wing.half ?? 6) + 10)) this.set(b, b.was); return; }
    if (b.phase === 'wreck') { b.v = Math.max(0, b.v - 6 * dt); b.out -= b.v * dt; if (this.now - b.since > 45 && (dist(b, me) > 1200 || this.now - b.since > 240)) this.set(b, 'away'); return; }
    if (b.phase === 'fall') { const t = this.now - b.since; b.v *= Math.exp(-0.08 * dt); b.out -= b.v * dt; b.up -= Math.min(75, 9 * t) * dt; b.roll += 2.1 * dt; b.pitch += (-1.05 - b.pitch) * dt * 0.7; if (b.up <= 0) { this.onFell(b.o); this.set(b, 'away'); } return; }
    const off = T.rotate * KT; b.side *= Math.exp(-dt * 0.6);
    if (b.phase === 'run') { turn(b.p.hdg, 0.4); b.v += Math.min(4, (off * off) / (2 * T.run * 0.85)) * dt; b.out -= b.v * dt; b.pitch += ((b.v > off * 0.97 ? 8 : restOf(T).pitch / DEG) * DEG - b.pitch) * dt * 1.4; if (b.v > off * 1.06) { if (b.gate) { b.gate.who = null; b.gate = null; } this.set(b, 'climb'); } return; }
    // Climbs straight out, then turns away and is gone.
    b.v += clamp(Math.min(T.cruise * KT, v * 1.5) - b.v, -2 * dt, 1.4 * dt); b.up += Math.min(T.deck ? 11 : 4.5, 1 + (this.now - b.since) * 1.6) * dt; b.pitch += (8 * DEG - b.pitch) * dt; b.out -= b.v * dt; if (b.out < -L - 9000) this.set(b, 'away');
  }
  /** From this exit to its gate it taxis the same way as everybody who leaves, so nobody has to wait for the other. */
  private flows(b: Bot, e: Exit, d: number): boolean { return (e.s - (b.gate?.s ?? e.s)) * d > -5; }
  private regate(b: Bot, e: Exit, d: number): void { const g = b.pad!.gates.filter((q) => q.who === null && (e.s - q.s) * d > -5).sort((u, w) => Math.abs(u.s - e.s) - Math.abs(w.s - e.s))[0]; if (!g) return; b.gate!.who = null; g.who = b.o.id; b.gate = g; }
  /** The player stands closer to the runway, so they go first. */
  private nearer(b: Bot, me: Me): boolean { return Math.abs(runwayPos(b.p.runway, me.lat, me.lon).across) < Math.abs(runwayPos(b.p.runway, b.lat, b.lon).across) - 3; }
  private set(b: Bot, phase: Phase): void { if (phase === 'push' && b.gate) b.gate.who = b.o.id; b.was = b.phase; b.phase = phase; b.since = this.now; }

  /** Off the runway, up to a place clear of it. */
  private leave(b: Bot, x: ReturnType<typeof specOf>, e: Exit, s: number): void {
    const pad = b.pad!, q = this.spot(b); b.lat = q.lat; b.lon = q.lon; b.at = placeOf(pad.x, b.lat, b.lon); const t = x.taxi!, to = (m: Point): Point => { if (x === pad.x) return m; const l = spotAt(x, m.s, m.y); return placeOf(pad.x, l.lat, l.lon); };
    this.head(b, ...(Math.abs(e.s - s) > 30 ? [to({ s: e.s, y: 0 })] : []), to({ s: e.s, y: x === pad.x ? waitAt(pad, b.T) : t.hold + 8 })); b.still = 0; const by = pad.x.taxi!.kind === 'full' ? ` via ${taxiway(pad.x.taxi!.letter)}` : ''; this.onCall(b.o.name, `taxi to parking${by}.`, `Taxi to parking${by}`, true); this.set(b, 'wait');
  }
  private spot(b: Bot): { lat: number; lon: number } { const p = b.p, q = before(p, b.out), s = b.side / EARTH_A; return { lat: q.lat - Math.sin(p.hdg) * s, lon: q.lon + (Math.cos(p.hdg) * s) / Math.cos(q.lat) }; }

  /** The player touched this one. A slow knock stops it for a while. A hard one is the end of it. */
  hit(id: number, hard: boolean): void {
    const b = this.list.find((x) => x.o.id === id); if (!b || ['fall', 'wreck'].includes(b.phase)) return; if (flying(b)) { this.free_(b); this.set(b, 'fall'); return; }
    if (hard) { if (!['landed', 'run'].includes(b.phase)) { const q = onPath(b.p, b.lat, b.lon, 0); b.out = q.out; b.side = q.side; } b.o.parked = false; b.o.dead = true; this.free_(b); this.set(b, 'wreck'); return; } b.v = 0; if (['taxi', 'push', 'line', 'wait'].includes(b.phase)) this.set(b, 'stuck'); else if (b.phase === 'stuck') b.since = this.now;
  }

  /** Turns its own simple numbers into the state every other pilot in the sky has. */
  private place(b: Bot, ground: (lat: number, lon: number) => number): void {
    if (['final', 'landed', 'run', 'climb', 'fall'].includes(b.phase)) { const q = this.spot(b); b.lat = q.lat; b.lon = q.lon; if (b.phase !== 'run') b.hdg = b.p.hdg; } else b.pitch = restOf(b.T).pitch;
    const air = flying(b), rest = restOf(b.T).height, r = b.p.runway, k = clamp(-b.out / r.length, 0, 1), under = ground(b.lat, b.lon), line = lerp(b.p.elev, b.p.flip ? r.a.elev : r.b.elev, k), base = air ? lerp(under, line, smoothstep(6, 60, b.up)) : under, h = Math.max(base + b.up, under + Math.min(b.up, 60)) + rest, n = nedBasis(b.lat, b.lon), o = b.o, up = b.phase === 'climb' ? b.v * 0.08 : b.phase === 'final' && b.up > 3 ? -b.v * GLIDE : 0, go = b.phase === 'push' ? -b.v : b.v;
    const vel = [0, 1, 2].map((i) => (n.n[i] * Math.cos(b.hdg) + n.e[i] * Math.sin(b.hdg)) * go - n.d[i] * up) as V3, q: Q4 = attitude(b.lat, b.lon, b.hdg, b.pitch, b.roll); o.pos = llaToEcef(b.lat, b.lon, h); o.q = q;
    const throttle = b.phase === 'run' ? 1 : b.phase === 'climb' ? 0.9 : b.phase === 'final' ? 0.4 : 0.15; o.s = { lat: b.lat, lon: b.lon, h, vel, q, w: [0, 0, 0], aileron: 0, elevator: 0, rudder: 0, throttle, flaps: typeAt(o.kind).flapSteps[3] && (b.phase === 'final' || b.phase === 'landed') ? 0.8 : 0.15, ground: !air };
  }
}
