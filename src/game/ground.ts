import { EARTH_A, clamp, lerp, smoothstep, wrapPi } from '../sim/geo.ts';
import type { AircraftType } from '../sim/types.ts';
import { homeOf, stand } from '../world/airfield.ts';
import type { Airport } from '../world/airports.ts';
import { inward, noseOf, padsOf, spotAt, type Pad } from './apron.ts';

/** Someone or something on the apron. `walk` is how far along they are in their stride, 0 when they stand still. */
export interface Item { kind: string; lat: number; lon: number; /** Above the ground. */ up: number; hdg: number; walk: number; vest: boolean; flash: boolean; size: number }
/** An aircraft at a gate, or one that is being pushed back. */
export interface Guest { id: number; T: AircraftType; lat: number; lon: number; hdg: number; /** Seconds since it got here. */ since: number; pad: Pad }
export interface View { gates: Guest[]; pushed: Guest[]; field: Airport | null; me: { lat: number; lon: number; hdg: number; T: AircraftType; ground: boolean; speed: number }; /** Where something went wrong. */ trouble: { lat: number; lon: number } | null }
interface Place { lat: number; lon: number }
interface Scene { g: Guest; /** 0 while everybody is still inside, 1 once they are at work. */ k: number; here: boolean; seed: number; own: boolean }
interface Truck { kind: string; home: Place; hdg0: number; lat: number; lon: number; hdg: number; v: number; /** How far from the scene it stops. */ stop: number }

export const PEOPLE = ['p2', 'p3', 'p4', 'p5', 'p7', 'p9', 'p10', 'p11', 'p12', 'p13', 'p16', 'p17'], STEP = 1.3;
const WORKERS = ['p3', 'p5', 'p7', 'p9'], isMan = (kind: string) => kind === 'pilot' || kind === 'steward' || /^p\d/.test(kind);
/** `f` metres in front of a place that faces `h`, and `r` to its right. */
const off = (o: Place, h: number, f: number, r: number): Place => ({ lat: o.lat + (Math.cos(h) * f - Math.sin(h) * r) / EARTH_A, lon: o.lon + (Math.sin(h) * f + Math.cos(h) * r) / (EARTH_A * Math.cos(o.lat)) });
const apart = (a: Place, b: Place) => Math.hypot(a.lat - b.lat, wrapPi(a.lon - b.lon) * Math.cos(a.lat)) * EARTH_A, bearing = (a: Place, b: Place) => Math.atan2(wrapPi(b.lon - a.lon) * Math.cos(a.lat), b.lat - a.lat);
/** Between two ends and back, with a rest at each. Gives the place from 0 to 1, the direction, and whether they walk. */
function pace(t: number, len: number, rest: number): [number, number, boolean] { const go = len / STEP, q = ((t % (2 * (go + rest))) + 2 * (go + rest)) % (2 * (go + rest)); return q < go ? [q / go, 1, true] : q < go + rest ? [1, 1, false] : q < 2 * go + rest ? [1 - (q - go - rest) / go, -1, true] : [0, -1, false]; }

/** The people and vehicles around parked aircraft. Nothing here touches the flight: where everybody is follows from the time and the gates. */
export class GroundCrew {
  on = true; private scenes = new Map<number, Scene>(); private now = 0; private field: Airport | null = null; private fresh = true; private trucks: Truck[] = []; private heli: { at: Place; hdg: number } | null = null; private tugs: { g: Guest; t: number; lat: number; lon: number; hdg: number }[] = []; private pushing = new Map<number, Guest>();
  clear(): void { this.scenes.clear(); this.trucks = []; this.tugs = []; this.pushing.clear(); this.heli = null; this.field = null; this.fresh = true; }

  /** Where the fire engine, the ambulance and the helicopter stand: at the back of the apron, clear of every gate. */
  private settle(f: Airport): void {
    this.field = f; this.trucks = []; this.heli = null; const pad = padsOf(f).find((p) => p.x === homeOf(f)); if (!pad) return; const x = pad.x, A = x.taxi!.apron!, own = stand(f, 6)?.s ?? 1e9, back = A.y + A.depth, free = (s: number, room: number) => pad.gates.every((g) => Math.abs(g.s - s) > pad.wide + room) && Math.abs(own - s) > pad.wide * 0.5 + room + 8;
    const look = (dir: number, room: number): number => { for (let s = A.s - dir * (A.half - room); Math.abs(s - A.s) <= A.half - room + 0.1; s += dir * 3) if (free(s, room)) return s; return A.s - dir * (A.half + room + 5); };
    const s = look(1, 7), h = wrapPi(inward(x) + Math.PI); [['tender', -3.2, 26], ['ambulance', 2.6, 19]].forEach(([kind, d, stop]) => { const at = spotAt(x, s + (d as number), back - 9); this.trucks.push({ kind: kind as string, home: at, hdg0: h, ...at, hdg: h, v: 0, stop: stop as number }); });
    if (x.grade !== 'strip') this.heli = { at: spotAt(x, look(-1, 8), back - 11), hdg: h };
  }

  update(dt: number, v: View): Item[] {
    if (!this.on || !v.field) { if (this.field) this.clear(); return []; } this.now += dt; if (v.field !== this.field) { this.clear(); this.settle(v.field); }
    const out: Item[] = [], me = v.me, put = (kind: string, at: Place, hdg: number, o: Partial<Item> = {}) => { out.push({ kind, ...at, up: 0, hdg, walk: 0, vest: false, flash: false, size: 1, ...o }); };
    for (const s of this.scenes.values()) s.here = false;
    for (const g of v.gates) { const s = this.scenes.get(g.id); if (s) { s.here = true; s.g = g; } else if (apart(g, me) < 1500) this.scenes.set(g.id, { g, k: this.fresh || g.since > 20 ? 1 : 0, here: true, seed: Math.abs(g.id * 7919) % 97, own: false }); }
    // Your own aircraft gets a hand as well, until you roll away.
    if (this.fresh && me.ground && me.speed < 1) { const pad = padsOf(v.field).find((p) => apart(spotAt(p.x, stand(v.field!, 6)?.s ?? 0, p.lane), me) < 160); if (pad) this.scenes.set(0, { g: { id: 0, T: me.T, lat: me.lat, lon: me.lon, hdg: me.hdg, since: 0, pad }, k: 1, here: true, seed: 5, own: true }); }
    const mine = this.scenes.get(0); if (mine) mine.here = me.ground && apart(mine.g, me) < 6; this.fresh = false;
    for (const [id, s] of this.scenes) { s.k = clamp(s.k + (s.here && (s.own || s.g.since > 6) ? dt : -dt) / 11, 0, 1); s.g.since += s.here ? 0 : dt; if (s.k <= 0 && !s.here) this.scenes.delete(id); else if (s.k > 0) this.scene(s, put); }
    this.push(dt, v, put); this.help(dt, v, put); if (this.heli) put('heli', this.heli.at, this.heli.hdg);
    // Nobody stands in the way of the player: they step aside.
    const room = me.T.wing.half * 0.95 + 2.5; if (me.ground) for (const i of out) if (isMan(i.kind) || i.kind === 'cone') { const d = apart(me, i); if (d < room) { const b = d > 0.1 ? bearing(me, i) : 0, q = off(me, b, room, 0); i.lat = q.lat; i.lon = q.lon; if (isMan(i.kind)) i.hdg = wrapPi(b + Math.PI); } } return out;
  }

  private scene(s: Scene, put: (kind: string, at: Place, hdg: number, o?: Partial<Item>) => void): void {
    const { g, k, seed } = s, T = g.T, h = g.hdg, nose = noseOf(T), half = T.wing.half, t = this.now + seed * 3.7, e = smoothstep(0, 1, k), big = half > 12, bridge = g.pad.x.grade === 'major' && g.pad.wide > 15 && big;
    // Everybody comes out of the building in front of the aircraft, and goes back in when it leaves.
    const go = (kind: string, f: number, r: number, face: number, o: Partial<Item> = {}, f0 = nose + 9, r0 = r * 1.15) => { const b = Math.atan2(r - r0, f - f0), moving = k < 1, man = isMan(kind); put(kind, off(g, h, lerp(f0, f, e), lerp(r0, r, e)), wrapPi(h + (!moving ? face : man ? b + (s.here ? 0 : Math.PI) : b + wrapPi(face - b) * smoothstep(0.55, 0.95, k))), { ...(moving && man ? { walk: 1 + ((t * STEP) % 1000) } : {}), size: smoothstep(0.02, 0.12, k), ...o }); };
    /** Somebody who walks up and down between two places. */
    const beat = (kind: string, a: [number, number], b: [number, number], rest: number, o: Partial<Item> = {}) => { const len = Math.hypot(b[0] - a[0], b[1] - a[1]), [q, d, moves] = pace(t + a[1] * 5, len, rest); go(kind, lerp(a[0], b[0], q), lerp(a[1], b[1], q), Math.atan2((b[1] - a[1]) * d, (b[0] - a[0]) * d), { ...(moves ? { walk: 1 + t * STEP } : {}), ...o }); };
    const worker = (n: number) => WORKERS[(seed + n) % WORKERS.length], guest = (n: number) => PEOPLE[(seed * 5 + n * 7) % PEOPLE.length];
    if (s.own) { go(worker(0), nose + 6, 4.5, Math.PI, { vest: true }); beat(worker(1), [nose * 0.4, half + 3.4], [-5, half + 4.6], 5, { vest: true }); for (const r of [-1, 1]) go('cone', T.wing.x, r * (half + 1.2), 0); return; }
    if (!big) {
      go('pilot', 1.4, -(half * 0.3 + 1.6), Math.PI / 2); if (seed % 3) go(guest(0), 0.2, -(half * 0.3 + 2.2), 0.6); if (seed % 2) go(guest(1), 1.2, -(half * 0.3 + 3.1), 1.9); for (const r of [-1, 1]) go('cone', T.wing.x, r * (half + 0.8), 0); if (seed % 4 === 1) go('tractor', nose - 0.5, half * 0.6 + 3, Math.PI); return;
    }
    // Bags on the right, in front of the wing: a train of carts, the belt up to the hold, and two people between them.
    const hold = nose - 8.5; go('loader', hold, 5.3, -Math.PI / 2, {}, nose + 10, 7.6); /* The train comes out in one line, the tractor first. */ for (const [kind, f] of [['tractor', nose - 9.4], ['cart', nose - 5.4], ['cart', nose - 1.8]] as [string, number][]) go(kind, f, 11.4, Math.PI, {}, f + 21, 11.4); beat(worker(0), [hold + 0.4, 9.4], [hold - 0.6, 7.6], 2.5, { vest: true }); beat(worker(1), [nose - 4, 9.6], [hold + 1.6, 6.6], 4, { vest: true });
    if (bridge) { go('pilot', nose + 1.6, 3.4, -2.2); go('steward', nose + 1.2, 4.6, -1.2); return; }
    // Without a walkway: stairs at the front door, and a bus.
    const door = nose - 4.6; go('stairs', door, -5.6, Math.PI / 2, {}, nose + 10, -8.5); go('bus', nose - 7, -17, 0); go('steward', door + 1.7, -9.4, 1.9); go('pilot', door - 1.8, -9.8, 1.2); if (k < 1) return;
    const N = 16, gap = 1.9, len = [6.4, 5.4], all = len[0] + len[1], round = (N * gap + all / STEP + 14) * 2, q = t % round, on = q > round / 2, u = q % (round / 2);
    for (let i = 0; i < N; i++) { let d = (u - i * gap) * STEP; if (d < 0 || d > all) continue; if (on) d = all - d; const down = clamp(d / len[0], 0, 1), r = -2.4 - d; put(guest(i + Math.floor(t / round) * 5), off(g, h, door + (d > len[0] ? -0.4 : Math.sin(i * 9) * 0.25), r), wrapPi(h + (on ? 1 : -1) * (Math.PI / 2)), { up: 2.93 * (1 - down), walk: 1 + t * STEP + i * 0.3 }); }
  }

  /** The tug in front of an aircraft that leaves, and its way back. */
  private push(dt: number, v: View, put: (kind: string, at: Place, hdg: number, o?: Partial<Item>) => void): void {
    const now = new Set(v.pushed.map((g) => g.id)); for (const g of v.pushed) if (g.T.wing.half > 7) { this.pushing.set(g.id, g); const at = off(g, g.hdg, bar(g.T) + 10 * (1 - smoothstep(0, 4.5, g.since)), 0); put('tug', at, wrapPi(g.hdg + Math.PI)); put(WORKERS[Math.abs(g.id) % 4], off(at, g.hdg, -1, 3), wrapPi(g.hdg + Math.PI), { vest: true, ...(g.since > 6 ? { walk: 1 + this.now * STEP } : {}) }); }
    for (const [id, g] of this.pushing) if (!now.has(id)) { this.pushing.delete(id); this.tugs.push({ g, t: 0, ...off(g, g.hdg, bar(g.T), 0), hdg: wrapPi(g.hdg + Math.PI) }); }
    for (const t of this.tugs) { t.t += dt; const to = inward(t.g.pad.x), sp = Math.min(6, t.t * 2.5); t.hdg = wrapPi(t.hdg + clamp(wrapPi(to - t.hdg), -1.3 * dt, 1.3 * dt)); /* Sideways out of the way first, then home. */ const q = off(t, to, sp * dt, 0); t.lat = q.lat; t.lon = q.lon; put('tug', t, t.hdg, { size: 1 - smoothstep(13, 15, t.t) }); } this.tugs = this.tugs.filter((t) => t.t < 15);
  }

  /** Fire engine and ambulance drive to a crash near the field and stay there, lights on. */
  private help(dt: number, v: View, put: (kind: string, at: Place, hdg: number, o?: Partial<Item>) => void): void {
    this.trucks.forEach((t, i) => {
      const to = v.trouble && apart(v.trouble, t.home) < 5500 ? v.trouble : null, d = to ? apart(t, to) - t.stop - v.me.T.wing.half : apart(t, t.home); let want = 0, face = t.hdg0;
      if (to) { want = d > 0 ? Math.min(24, Math.sqrt(5 * d)) : 0; face = d > 0 ? bearing(t, to) + (i ? 0.02 : -0.02) : t.hdg; } else if (d > 1.5) { want = Math.min(11, Math.sqrt(3 * d)); face = bearing(t, t.home); }
      t.v += clamp(want - t.v, -5 * dt, 2.6 * dt); const turn = wrapPi(face - t.hdg); t.hdg = wrapPi(t.hdg + clamp(turn, -0.9 * dt, 0.9 * dt)); const q = off(t, Math.abs(turn) > 0.7 ? t.hdg : bearingMix(t.hdg, face), t.v * dt * (Math.abs(turn) > 0.7 ? 0.35 : 1), 0); t.lat = q.lat; t.lon = q.lon; put(t.kind, t, t.hdg, { flash: !!to });
    });
  }
}
/** Where the middle of the tug is, so its bar reaches the nose wheel. */
const bar = (T: AircraftType) => T.gear.nose + 5.7;
const bearingMix = (a: number, b: number) => wrapPi(a + wrapPi(b - a) * 0.5);
/** Half the length of a vehicle, for bumping into it. People step aside. */
export const BULK: Record<string, [number, number]> = { tug: [2.4, 1.2], tractor: [1.3, 0.6], cart: [1.5, 0.8], loader: [2.8, 0.7], stairs: [2.8, 0.9], bus: [5.5, 1.35], tender: [5, 1.45], ambulance: [3, 1.1], heli: [2.6, 1] };
