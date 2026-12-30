import { DEG, EARTH_A, airDensity, clamp, eulerFrom, wrapPi } from '../sim/geo.ts';
import type { Aircraft } from '../sim/physics.ts';
import type { Stick } from '../sim/assist.ts';
import type { AircraftType } from '../sim/types.ts';
import type { Orders } from './atc.ts';
import { GLIDE, approachLength, approachSpeed, before, onPath, type Approach } from './landing.ts';
import { circleBank, circleHere, floorFor, safeWay, topBetween, turnBank, type Ground, type Plan, type Safe } from './highground.ts';

/** What each cockpit offers. A simple aircraft has a simple autopilot, and the Aerobat has none. */
export interface Skills { /** Follows the route, not only a heading. */ route: boolean; speed: boolean; /** Follows the approach down to 60 m, or all the way to a stop. */ land: 'no' | 'low' | 'full'; /** Steepest bank in degrees and steepest climb in m/s. */ bank: number; climb: number; /** Climb and descent on a long way, in m/s, when there is speed to spare. */ up: number; /** One press on the height buttons, in feet. */ step: number; /** Metres it keeps above the ground on the way. */ gap: number }
const SKILLS: Record<string, Skills | null> = {
  tourer: { route: true, speed: false, land: 'low', bank: 22, climb: 3.6, up: 3.6, step: 500, gap: 170 }, bush: { route: true, speed: false, land: 'low', bank: 20, climb: 3.6, up: 3.6, step: 500, gap: 170 }, swift: { route: true, speed: false, land: 'low', bank: 25, climb: 6, up: 6, step: 500, gap: 200 }, aerobat: null,
  jet: { route: true, speed: true, land: 'low', bank: 45, climb: 45, up: 45, step: 1000, gap: 330 }, narrow: { route: true, speed: true, land: 'full', bank: 25, climb: 11, up: 17, step: 1000, gap: 330 }, delta: { route: true, speed: true, land: 'full', bank: 25, climb: 16, up: 24, step: 1000, gap: 330 }, airliner: { route: true, speed: true, land: 'full', bank: 25, climb: 11, up: 17, step: 1000, gap: 330 },
};
export const skillsOf = (T: AircraftType): Skills | null => SKILLS[T.id] ?? null;
/** Slowest speed in knots it will hold with the flaps up, with room left to climb and turn. */
export const slowest = (T: AircraftType): number => Math.ceil((T.limits[1] * 1.35) / 10) * 10;
const FT = 3.28084, KT = 0.514444;
const toward = (p: { lat: number; lon: number }, q: { lat: number; lon: number }) => { const n = (q.lat - p.lat) * EARTH_A, e = wrapPi(q.lon - p.lon) * EARTH_A * Math.cos((p.lat + q.lat) / 2); return { d: Math.hypot(n, e), b: Math.atan2(e, n) }; };

/** The height for a trip, in feet: clear of the land on the way, and high up when it is far enough. `low` and `top` are in metres: the lowest that will do, and the land with room above it. */
export function levelFor(T: AircraftType, from: { lat: number; lon: number }, to: { lat: number; lon: number }, ground: Ground, base = 0): { alt: number; low: number; top: number } {
  const S = SKILLS[T.id] ?? SKILLS.tourer!, top = topBetween(from, to, ground) + S.gap, alt = Math.max(base, Math.min(Math.ceil(((top + S.gap * 0.25) * FT) / S.step), Math.floor((T.ceiling * 0.94 * FT) / S.step)) * S.step), low = alt / FT;
  // A long way is flown high, where the same reading on the dial is a much higher speed over the ground.
  return { top, low, alt: S.speed ? Math.max(alt, Math.floor((Math.min(low + Math.max(0, toward(from, to).d - 22000) * (S.up / 400), T.ceiling * 0.9, 10700) * FT) / S.step) * S.step) : alt };
}

/** Where the flight goes: a place on the way, or the runway at the end of it. */
export interface Course { goal: { lat: number; lon: number } | null; /** The runway, once no sight comes before it. */ runway: Approach | null }

/**
 * Flies by moving the same stick the player has, so it obeys the same physics, the same wind and the same broken parts.
 * Touching the stick takes over at once.
 */
export class Autopilot {
  on = false; /** Follow the route, or hold `hdg`. */ follow = true; hdg = 0; /** Height in feet and speed in knots. */ alt = 0; kt = 0; /** Going down to the runway. */ landing = false;
  readonly stick: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 };
  /** Called when it lets go by itself, with the reason. */ onOff: (why: string) => void = () => {}; /** Something worth telling the pilot. */ onNote: (text: string) => void = () => {};
  /** It needs more power than the player gave, to stay above the ground or fast enough to fly. */ lifting = false;
  private safe: Safe | null = null; private room = 0; private looks = 0; /** Metres above the chosen height, gained while the way is blocked. */ private extra = 0; /** Circling down to the height of the approach. */ private spin: Plan | null = null; /** Start of the approach, and the height that clears every ridge on the way to it. */ private gate: { lat: number; lon: number } | null = null; private ridge = -1e4; private look = 0; private own = false; private aim: { lat: number; lon: number } | null = null; private base = 0; private told = -1e9; private clock = 0; private lever = 0;
  /** What wind and gusts still leave over on the way down: how much slower it sinks, in m/s. */ private float = 0;
  private power = 0; private last = 0; private accel = 0; private vs = 0; private rise = 0; private entry = 0; private down = false; private turn = 0; private again = false; /** After a missed try it flies back out before it turns in again. */ private missed = false; /** And then it turns in closer, so another try does not take long. */ private close = false;
  /** Speed follows the height by itself until the player picks one. */ brisk = true; /** Metres above sea level it may come down to on the way, and the runway it was last sent to. */ private low = 0; private field: Approach | null = null; /** The player switched the approach off, or the runway is too short. */ private kept = false;

  /** From the controller: a heading in degrees, the highest speed in knots, and whether there is a clearance to land, or nobody to ask. */ vector: number | null = null; private most: number | null = null; private may: boolean | null = null;
  /** The last orders acted on, whether the height is the controller's, and a full turn that is being flown. */ private heard = -1; private given = false; /** The height it comes down from, in metres, once it has been told to. */ private from = 0; private loop: { side: 1 | -1; left: number; last: number; h: number } | null = null; private asked = false;
  /**
   * Takes the controller's orders. New ones are flown at once. The pilot can still set something else afterwards, and then answers to the controller for it.
   * Orders from before it was switched on still count, except for a turn or a go-around.
   */
  obey(o: Orders | null, may: boolean | null, ac: Aircraft, p: Approach | null): void {
    this.may = may; if (!this.on || (o?.n ?? 0) === this.heard) return; const late = this.heard < 0, T = ac.type, S = skillsOf(T)!; this.heard = o?.n ?? 0; this.vector = o?.hdg ?? null; this.most = o?.kt ?? null;
    if (o && o.alt !== null) { this.from = Math.min(this.alt / FT, Math.max(ac.t.lla.h, o.alt / FT)); this.alt = Math.min(o.alt, T.ceiling * 0.94 * FT); this.own = this.given = true; } else if (this.given) this.own = this.given = false;
    if (late || !o || !this.landing || this.again) return; if (o.turn) this.loop = { side: o.turn, left: 2 * Math.PI, last: eulerFrom(ac.s.q, ac.t.ned).hdg, h: ac.t.lla.h };
    if (o.around && p && !ac.t.wheels) { this.retry(p, T, S); this.onNote('The tower said to go around. The autopilot climbs away and comes back for another try.'); }
  }

  /** Starts by holding what the aircraft is doing now. */
  engage(ac: Aircraft, k: Stick, c: Course): string | null {
    const S = skillsOf(ac.type), t = ac.t; if (!S) return `The ${ac.type.name.replace(/^\S+ /, '')} has no autopilot. It is made to be flown by hand.`; if (t.wheels) return 'Take off first, then switch the autopilot on.'; if (t.agl < 60) return 'Climb a little higher first.'; if (!ac.h.electrics) return 'The autopilot needs electrics.';
    const e = eulerFrom(ac.s.q, t.ned); this.on = true; this.follow = S.route && !!(c.goal || c.runway); this.hdg = Math.round(((e.hdg / DEG + 360) % 360) / 5) * 5 % 360; this.alt = Math.max(500, Math.round((t.lla.h * FT + t.vs * 20) / S.step * 2) * S.step / 2);
    this.kt = Math.round(clamp(Math.max(t.ias / KT, this.follow ? ac.type.cruise * (ac.type.combat ? 0.75 : 1) : 0), slowest(ac.type), ac.type.limits[3] * 0.97) / 10) * 10; this.landing = this.down = this.again = this.missed = this.close = this.kept = false; this.brisk = true; this.field = null; this.low = 0; this.entry = 0; Object.assign(this.stick, k, { roll: 0, pitch: 0, yaw: 0, brake: 0 }); this.power = k.throttle; this.last = t.ias / KT; this.accel = this.rise = 0; this.vs = t.vs; this.turn = e.roll; this.safe = null; this.look = this.room = this.extra = 0; this.spin = null; this.gate = null; this.ridge = -1e4; this.own = this.lifting = false; this.aim = null; this.base = this.alt; this.told = -1e9; this.clock = 0; this.heard = -1; this.vector = this.most = this.may = null; this.loop = null; this.given = this.asked = false; return null;
  }
  /** Switches the approach on or off. It says no to a runway the aircraft cannot stop on. */
  land(on: boolean, T?: AircraftType, p?: Approach | null): string | null {
    if (on && T?.deck && p && p.runway.length < 1300) return `Runway ${p.ident} is ${Math.round(p.runway.length / 10) * 10} m long. That is too short for this aircraft.`; this.landing = on; this.kept = !on; this.again = this.missed = this.close = false; this.spin = null; this.entry = 0; if (on) this.follow = true; return null;
  }
  /** What it was told to do, so a flight can go on later. */
  save() { const { follow, hdg, alt, kt, landing, brisk, own, base, low, kept } = this; return { follow, hdg, alt, kt, landing, brisk, own, base, low, kept }; }
  /** Takes over again with the same orders. Like `engage`, it says why when it can't. */
  load(from: ReturnType<Autopilot['save']>, ac: Aircraft, k: Stick, c: Course): string | null { const no = this.engage(ac, k, c); if (no) return no; Object.assign(this, from); this.aim = c.goal; this.field = c.runway; return null; }
  /** Let go. The player's levers carry on from where they are. */
  off(why = ''): void { if (!this.on) return; this.on = this.landing = false; if (why) this.onOff(why); }
  change(what: 'hdg' | 'alt' | 'kt', by: 1 | -1, T: AircraftType): void {
    const S = skillsOf(T)!; if (what === 'hdg') { this.vector = null; this.follow = false; this.landing = false; this.hdg = (this.hdg + by * 10 + 360) % 360; } else if (what === 'alt') { this.own = true; this.given = false; this.alt = clamp(Math.round(this.alt / S.step + by) * S.step, 500, T.combat ? 50000 : T.deck ? T.mmo ? 60000 : 39000 : 14000); } else { this.brisk = false; this.kt = clamp(this.kt + by * 10, slowest(T), Math.floor((T.limits[3] * 0.97) / 10) * 10); }
  }

  /** Works the stick for one step. `ground` is the height of the land below a place. */
  update(dt: number, ac: Aircraft, k: Stick, c: Course, ground: Ground = () => -1e4): void {
    if (!this.on) return; const T = ac.type, S = skillsOf(T)!, t = ac.t, out = this.stick, V = Math.max(t.tas, 25), kt = t.ias / KT, e = eulerFrom(ac.s.q, t.ned), p = c.runway, over = t.agl - ac.rest.height;
    if (!ac.h.electrics) { this.off('Autopilot off: the electrics have failed. You have control.'); return; } if (t.stall > 0.12 && over > 20) { this.off('Autopilot off: too slow. You have control.'); return; } if (Math.abs(e.roll) > 65 * DEG && !T.combat) { this.off('Autopilot off: banked too far. You have control.'); return; }
    this.clock += dt; this.route(ac, c, S, ground); this.arrive(ac, p, S); if (!S.speed) { out.throttle = k.throttle; out.flaps = k.flaps; } else if (!this.landing) out.flaps = k.flaps; out.yaw = 0; out.brake = 0;
    this.accel += ((kt - this.last) / dt - this.accel) * Math.min(1, dt * 2); this.last = kt; const at = p && onPath(p, t.lla.lat, t.lla.lon, t.lla.h), Vg = Math.max(Math.hypot(...ac.s.vel), 25);
    if (t.wheels && this.down) { this.roll(ac, p!, at!); return; }
    // Which way: along the route, into the approach, or a heading.
    let track = this.hdg * DEG, final = false, want = Math.max(this.alt / FT, this.given && this.landing ? this.from : 0), sink = 0, speed = this.pace(ac, S); const radius = (Vg * Vg) / (9.81 * Math.tan(S.bank * DEG));
    if (this.again && p && t.lla.h > p.elev + (T.deck || T.combat ? 420 : 260)) { this.again = false; this.entry = 0; }
    if (this.again && p) { track = p.hdg; want = p.elev + 700; speed = approachSpeed(T) + 30; } else if (this.follow && p && at && this.landing) {
      const L = approachLength(T, p.airport), gate = L * (this.close ? 0.95 : 1.35), side = at.side; if (this.missed && at.out > gate * 0.75) this.missed = false; final = !this.missed && at.out > -p.runway.length && at.out < gate + radius * 3 && Math.abs(side) < Math.max(radius * 1.4, at.out * 0.2) && Math.abs(wrapPi(e.hdg - p.hdg)) < 110 * DEG;
      if (final) this.entry = 2;
      else {
        // Too close, or on the wrong side: pass beside the start of the approach first, so the last turn ends on the line.
        const s = Math.sign(side) || 1, wide = at.out > gate + radius ? 0 : 2 * radius * s, q = this.at(p, gate + (this.entry === 1 ? 0 : radius * 0.6), wide), w = toward(t.lla, q); if (this.entry !== 1 && wide && w.d < radius * 0.9) this.entry = 1;
        track = this.entry === 1 || (at.out > gate && Math.abs(side) < radius * 2.4) ? p.hdg - clamp(side / (radius * 0.9), -1, 1) * 75 * DEG : w.b; want = Math.min(want, before(p, gate).h + Math.max(0, w.d - radius) * GLIDE * 0.9); this.gate = this.entry === 1 ? null : q; if (this.gate) want = Math.max(want, Math.min(this.ridge, T.ceiling * 0.94));
      }
      if (final) { track = p.hdg - clamp(side / (Vg * 10), -0.55, 0.55); const line = p.elev + Math.max(0, at.out + p.aim) * GLIDE; if (t.lla.h > line - 40 || at.out < 2500) { const high = t.lla.h - line; if (Math.abs(high) < 25) this.float = clamp(this.float - high * 0.0015 * dt, -1, 1); sink = Vg * GLIDE - this.float + clamp(high * 0.05, -S.climb * 0.6, 3.2); } want = Math.min(want, Math.max(line, p.elev + 30)); }
      const left = Math.hypot(Math.max(0, at.out), at.side) + Math.max(0, -at.out); speed = Math.min(speed, left < L * 1.8 || final ? approachSpeed(T) + (at.out > L * 0.75 || at.out < 0 ? 25 : 0) : left < 28000 ? Math.max(slowest(T), T.limits[2] - 12) : speed);
    } else if (this.follow && c.goal) { const w = toward(t.lla, c.goal); track = w.b; if (!this.own && this.low) want = Math.min(want, this.low + Math.max(0, w.d - 6000) * (S.up / 340)); } else if (this.follow) { this.follow = false; this.hdg = Math.round(((e.hdg / DEG + 360) % 360) / 10) * 10 % 360; track = this.hdg * DEG; }
    // The controller's orders: one full turn, a heading, a height to wait at, and a speed.
    const L = this.loop; if (L) { L.left -= wrapPi(e.hdg - L.last) * L.side; L.last = e.hdg; if (L.left < 0.35 || !this.landing || this.again) this.loop = null; else { final = false; sink = 0; want = L.h; track = e.hdg + L.side * 1.2; } }
    if (!final && !this.again && !this.loop) { if (this.vector !== null) track = this.vector * DEG; if (this.given) want = Math.max(want, this.alt / FT); if (this.most !== null) speed = Math.min(speed, this.most); }
    if (!final) this.float = 0;
    // The ground always comes first: climb early for a ridge, or go round it when there is no room to climb.
    if (this.clock >= this.look) {
      this.look = this.clock + 0.25; if (this.landing && this.gate && this.looks % 6 === 0) this.ridge = topBetween(t.lla, this.gate, ground) + S.gap * 1.15; const low = this.landing && p && at && at.out < 16000, room = S.gap * (low ? 0.6 : 1), set = final && Math.abs(at!.side) < 500 && Math.abs(wrapPi(e.hdg - p!.hdg)) < 40 * DEG, rate = S.climb * clamp(1 - t.lla.h / (T.ceiling * 1.12), 0.06, 1) * 0.8, aim = this.landing ? null : this.follow ? c.goal : null, far = clamp(aim ? toward(t.lla, aim).d + 1500 : 25000, 5000, low ? 6000 : 25000);
      const line = (s: number) => clamp((at!.out - s) * GLIDE * 0.4, 0, room), full = set ? line : low ? (s: number, la: number, lo: number) => { const q = onPath(p!, la, lo, 0); return Math.abs(q.side) < 900 && q.out < 9000 ? clamp(q.out * GLIDE * 0.5, 15, room) : room; } : () => room, have = (this.room = Math.max(Math.min(this.room, room), Math.min(room, over * 0.85))), gap = have >= room ? full : (s: number, la: number, lo: number) => Math.min(full(s, la, lo), have + s * 0.06);
      const way = { lat: t.lla.lat, lon: t.lla.lon, h: t.lla.h, hdg: e.hdg, bank: e.roll, speed: V, wind: this.wind(ac, e.hdg, V), climb: rate, most: S.bank * DEG * 0.94, roll: (T.combat ? 30 : 10.5) * DEG, gap };
      // On final only the line to the runway counts. Anywhere else it needs a way out as well.
      // Too high to come down on the way in: lose the height in a circle over clear ground first.
      // Coming round for another try, the way out to the last turn counts too.
      const more = this.close && !final && at ? 2 * Math.max(0, approachLength(T, p!.airport) * 0.95 - at.out) : 0, high = this.landing && p && at && !this.again ? t.lla.h - p.elev - Math.max(0, at.out + more + p.aim) * GLIDE : 0, steep = (2.4 / Vg) * Math.max(0, at?.out ?? 0), level = { ...way, climb: 0 }; if (!high || this.again) this.spin = null;
      if (!this.spin && !this.loop && high > 70 + steep && at!.out > Vg * 32 + radius && at!.out < 9000 + radius * 2 && Math.abs(at!.side) < 2500 + radius) { let low = 90; for (const s of at!.side > 0 ? ([-1, 1] as const) : ([1, -1] as const)) { const o = circleHere(way, s), f = floorFor(level, o, 1e9, ground, t.lla.h - 60) - this.slope(p!, o); if (f < low && f + this.slope(p!, o) < t.lla.h - 60 && onPath(p!, o.mid!.lat, o.mid!.lon, 0).out > Vg * 26 + o.r * 1.8) { low = f; this.spin = o; } } if (this.spin) this.onNote('Too high for the approach, so the autopilot is circling down first.'); }
      const under = this.spin ? floorFor(level, this.spin, 1e9, ground) : 0; if (this.spin && at!.out > Vg * 26 + this.spin.r && (high < 20 + steep * 0.5 || t.lla.h < under + 25) && Math.abs(wrapPi(this.course(ac) - toward(t.lla, before(p!, 0)).b)) < 35 * DEG) { this.spin = null; this.missed = false; }
      if (this.spin) this.safe = { plan: this.spin, round: this.spin.round, floor: under, around: true, tight: false };
      else if (set) { const plan = { to: track, side: 0, hold: 0, round: 0, mid: null, r: 0 } as const; this.safe = over < 25 ? null : { plan, round: 0, floor: floorFor(way, plan, Math.max(300, at!.out), ground), around: false, tight: false }; }
      else this.safe = safeWay(way, track, far, room * (this.safe?.around ? 0.04 : 0.15), ground, this.safe, 0.25, this.looks++);
    }
    const safe = this.safe, short = safe ? safe.floor - t.lla.h : -1e4; if (safe) {
      if (safe.around) { track = safe.plan.to; final = false; } if (short > (final ? 0 : -S.gap * 0.12)) sink = 0; this.extra = clamp(this.extra + (safe.around && !this.spin ? (this.landing && at && at.out < 14000 ? 0.35 : 1.6) : -4) * dt, 0, Math.max(0, T.ceiling * 0.94 - want)); if (this.spin) want = this.slope(p!, this.spin); else if (!final) want += this.extra; want = Math.max(want, safe.floor + (final ? 0 : S.gap * 0.15)); if (safe.tight && !final) speed = Math.min(speed, slowest(T));
      if (!this.spin && (safe.around || (short > 0 && want > this.alt / FT + 60)) && this.clock - this.told > 90 && over > 60) { this.told = this.clock; this.onNote(safe.around ? 'High ground ahead. The autopilot is going round it.' : 'High ground ahead. The autopilot is climbing over it.'); }
    }
    // The nose points a little into the wind so the path over the ground is the one asked for. A heavy aircraft rolls slowly: large corrections are gentle, or it would swing from side to side across the line.
    const off = final || this.loop || safe?.around || (this.vector === null && (this.follow || this.landing)) ? wrapPi(track - this.course(ac)) : wrapPi(track - e.hdg), most = S.bank * DEG * (safe?.around && safe.tight && kt > T.limits[1] * 1.45 ? 1.3 : 1), mid = safe?.round ? safe.plan.mid : null, G = mid || safe?.around ? this.over(ac) : [0, 0], bank = mid ? circleBank((t.lla.lat - mid.lat) * EARTH_A, wrapPi(t.lla.lon - mid.lon) * EARTH_A * Math.cos(mid.lat), G[0], G[1], safe!.plan.r, safe!.round, S.bank * DEG * 1.15) : safe?.around ? turnBank(track, Math.atan2(G[1], G[0]), safe.plan.side, most) : clamp(final && T.agile < 1 ? off * 2 + clamp(off, -3 * DEG, 3 * DEG) * 1.2 : off * (final ? 3.2 : 1.5), -most, most) * (over < 25 && final ? 0.35 : 1); this.turn += clamp(bank - this.turn, -12 * DEG * dt * (T.combat ? 3 : 1), 12 * DEG * dt * (T.combat ? 3 : 1));
    out.roll = clamp((this.turn - e.roll) * (T.agile < 1 ? 1.5 : 2.6) - ac.s.w[0] * (T.agile < 1 ? 1.6 : 0.5), -0.8, 0.8);
    // Up and down: gently to the height, down the slope, or round out over the runway.
    // Nobody lands without a clearance, so without one it climbs away in good time.
    if (final && this.may === false && !this.again) {
      if (at!.out < 3500 && !this.asked) { this.asked = true; this.onNote('No landing clearance yet. Without one the autopilot goes around.'); }
      if (over > 25 && (over < 75 || at!.out < 1000)) { this.asked = false; this.retry(p!, T, S); this.onNote('No landing clearance, so the autopilot is going around for another try.'); }
    } else if (this.may) this.asked = false;
    if (S.land === 'low' && this.landing && final && !this.again && over < 62 && at!.out < 1600) { this.off('Autopilot off. The runway is ahead, so land by hand.'); return; }
    // Not lined up this close to the ground means climbing away for another try.
    if (final && !this.again && S.land === 'full' && over < 90 && over > 25 && (Math.abs(at!.side) > 22 || Math.abs(at!.high) > 20 || kt > approachSpeed(T) + 28)) { this.retry(p!, T, S); this.onNote('Not lined up or too fast, so the autopilot is going round for another try.'); }
    if (final && !this.again && S.land === 'low' && at!.out > 500 && at!.out < 1800 && (at!.high > 45 + at!.out * 0.07 || Math.abs(at!.side) > 60 + at!.out * 0.12)) { this.retry(p!, T, S); this.onNote(at!.high > 45 + at!.out * 0.07 ? 'Too high for this runway, so the autopilot is going round for another try.' : 'Not lined up, so the autopilot is going round for another try.'); }
    const flare = 3 + T.size * 4; if (final && S.land === 'full' && over < flare && at!.out < 200) { out.pitch = 0; out.throttle = 0; this.power = 0; this.down = true; out.roll = clamp(-e.roll * 2 + wrapPi(p!.hdg - this.course(ac)) * 1.2, -0.25, 0.25); return; } if (this.down && over > 40) this.down = false;
    const stall = T.limits[1] + (T.limits[0] - T.limits[1]) * clamp(ac.s.flaps / ((T.flapSteps[3] || 30) * DEG), 0, 1), lazy = clamp((kt - stall * (this.landing || S.speed ? 1.15 : 1.32)) / 10, 0, 1); speed = Math.max(speed, stall * 1.26); const spare = S.up * clamp((kt - speed + 45) / 25, S.speed ? 0.2 : 1, 1), climb = sink ? -sink : clamp((want - t.lla.h) * (T.combat ? 0.13 : 0.1), -S.up * 1.15 * (this.most !== null ? clamp(1 - (kt - speed - 3) / 8, 0.05, 1) : clamp(1 - (kt - speed - 10) / 30, 0.5, 1)), lazy * (short > 0 ? S.climb * (1 + clamp((kt - T.limits[1] * 1.5) / 25, 0, 1)) : spare)); // Told to slow down, it levels off first: going down it hardly loses speed. A heavy aircraft answers late, so it looks at where the climb is heading, not only at what it is now.
    this.rise += ((t.vs - this.vs) / dt - this.rise) * Math.min(1, dt * 3); this.vs = t.vs; out.pitch = clamp((climb - t.vs - (T.agile < 1 ? this.rise * 1.6 : T.combat ? this.rise * 0.35 : 0)) * (5.4 / V) * (T.agile < 1 ? 0.95 : T.combat ? 0.4 : 1), -0.5, short > 0 && !final ? 0.8 : 0.5);
    // Without automatic power your lever is yours, but it opens by itself when the ground or a slow speed calls for it.
    if (!S.speed) { const slow = kt < T.limits[1] * (this.landing ? 1.12 : 1.3), call = !(final && over < 90) && (slow || ((short > 0 || this.again || (this.extra > 40 && want > t.lla.h + 40)) && kt < T.cruise * 0.9)); if (call && !this.lifting) { this.lifting = true; this.lever = k.throttle; } if (this.lifting) { out.throttle = Math.min(1, k.throttle + dt * 0.4); if (!slow && short < -S.gap * 0.3 && want < t.lla.h + 20 && kt > T.limits[1] * 1.5) { this.lifting = false; out.throttle = Math.max(this.lever, 0.6); } } return; }
    // Below the safe height it never takes power away, whatever the speed was meant to be.
    const push = short > 0 && !final && kt < T.limits[3] * 0.85 ? 0.35 : -1e9; this.power = clamp(this.power + Math.max(push, ((speed - kt) * 0.02 - this.accel * 0.12) * (T.deck ? 1 : 0.6)) * dt, T.deck && over > 300 ? 0 : 0.05, T.combat ? 0.9 : 1); out.throttle = this.power;
    if (this.landing) { const L = approachLength(T, p?.airport), near = at ? at.out : Infinity; if (this.again) out.flaps = 1; else if (T.flapSteps[3]) out.flaps = near < L * 0.85 && final && kt < T.limits[2] - 4 ? 3 : near < L * 1.9 && kt < T.limits[2] - 2 ? 2 : Math.min(out.flaps, 2); }
  }

  /** Picks a height that clears the way to each new place, unless the player chose one. */
  private route(ac: Aircraft, c: Course, S: Skills, ground: Ground): void {
    const g = this.follow ? c.goal : null; if (!g || g === this.aim) return; this.aim = g; if (this.own) return;
    const { alt, low, top } = levelFor(ac.type, ac.t.lla, g, ground, this.base); if (top > ac.type.ceiling * 0.94) this.onNote(`The mountains on this route are higher than the ${ac.type.name.replace(/^\S+ /, '')} can climb. The autopilot will look for a way round them.`); this.alt = alt; this.low = low;
  }
  /** Climbs away for another try, and stays high enough to come round: it may have been switched on close to the ground. */
  private retry(p: Approach, T: AircraftType, S: Skills): void { this.again = this.missed = this.close = true; this.base = this.alt = Math.max(this.alt, Math.ceil((before(p, approachLength(T, p.airport) * 1.1).h * FT) / S.step) * S.step); }
  /** Starts the approach by itself when the runway is close enough, unless the player said no. */
  private arrive(ac: Aircraft, p: Approach | null, S: Skills): void {
    if (p !== this.field) { this.field = p; this.kept = false; } if (!p || this.kept || this.landing || !this.follow || S.land === 'no') return; const t = ac.t; if (toward(t.lla, p).d > 26000 + Math.max(0, t.lla.h - p.elev) / (GLIDE * 0.85)) return;
    const no = this.land(true, ac.type, p), at = onPath(p, t.lla.lat, t.lla.lon, t.lla.h), low = at.out < 600 && at.out > -p.runway.length - 6000 && Math.abs(at.side) < 1200 && t.agl < 250 && Math.abs(wrapPi(eulerFrom(ac.s.q, t.ned).hdg - p.hdg)) < 60 * DEG; this.kept = !!no;
    // Switched on right after a missed landing: climb straight ahead first, then come round to the same runway.
    if (!no && low) { this.retry(p, ac.type, S); this.onNote(`Going around at ${p.airport.name}. The autopilot climbs first and comes back to runway ${p.ident}.`); return; }
    this.onNote(no ?? `Starting the approach to ${p.airport.name}. ${S.land === 'full' ? 'The autopilot will land by itself.' : 'You take over just before the runway.'}`);
  }
  /** Speed on the dial: gentle near the ground, fast up high, and never past 850 km/h over the ground, or 1 080 in a fighter. */
  private pace(ac: Aircraft, S: Skills): number {
    const T = ac.type; if (!S.speed) return this.kt; const calm = this.brisk && this.follow ? Math.min(this.kt, (T.combat ? 350 : 250) + clamp((ac.t.agl - 600) / 900, 0, 1) * 400) : this.kt; return Math.max(slowest(T), Math.min(calm, ((T.combat ? 300 : 236) * Math.sqrt(airDensity(ac.t.lla.h) / 1.225)) / KT));
  }
  /** Height of the approach beside the middle of a circle. */
  private slope(p: Approach, o: Plan): number { return p.elev + Math.max(0, onPath(p, o.mid!.lat, o.mid!.lon, 0).out + p.aim) * GLIDE; }
  /** On the runway: stay on the line, brake, and hand over at walking pace. */
  private roll(ac: Aircraft, p: Approach, at: { side: number }): void {
    const o = this.stick; o.pitch = o.roll = o.throttle = 0; o.yaw = clamp(wrapPi(p.hdg - clamp(at.side * 0.012, -0.08, 0.08) - eulerFrom(ac.s.q, ac.t.ned).hdg) * 4 - ac.s.w[2] * 1.5, -0.6, 0.6); o.brake = ac.t.wheels > 1 ? 0.7 : 0; if (Math.hypot(...ac.s.vel) < 8) { this.off('Landed and slowed down. You have control.'); }
  }
  private at(p: Approach, out: number, side: number): { lat: number; lon: number } { const b = before(p, out), s = side / EARTH_A; return { lat: b.lat - Math.sin(p.hdg) * s, lon: b.lon + (Math.cos(p.hdg) * s) / Math.cos(b.lat) }; }
  /** Speed over the ground towards the north and east. */
  private over(ac: Aircraft): [number, number] { const n = ac.t.ned, v = ac.s.vel; return [v[0] * n.n[0] + v[1] * n.n[1] + v[2] * n.n[2], v[0] * n.e[0] + v[1] * n.e[1] + v[2] * n.e[2]]; }
  /** What the air is doing, from how the flight drifts. */
  private wind(ac: Aircraft, hdg: number, V: number): [number, number] { const [f, e] = this.over(ac); return [clamp(f - V * Math.cos(hdg), -25, 25), clamp(e - V * Math.sin(hdg), -25, 25)]; }
  /** Direction of travel over the ground. */
  private course(ac: Aircraft): number { const [f, e] = this.over(ac); return Math.atan2(e, f); }
}
