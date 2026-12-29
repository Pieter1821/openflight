import { DEG, EARTH_A, clamp, eulerFrom, lerp, wrapPi } from '../sim/geo.ts';
import type { Aircraft } from '../sim/physics.ts';
import type { Stick } from '../sim/assist.ts';
import type { AircraftType } from '../sim/types.ts';
import { GLIDE, approachLength, approachSpeed, onPath, spoiled, type Approach } from './landing.ts';

/** How much of the flying is done for you. */
export type Help = 'easy' | 'assist' | 'full';
export const HELPS: Help[] = ['easy', 'assist', 'full'];

/** Steepest bank in degrees, climb and descent in m/s, and the height in metres it climbs to by itself after take-off. */
const manner = (T: AircraftType) => (T.combat ? { bank: 55, up: 35, down: 40, first: 350 } : T.deck ? { bank: 27, up: 10, down: 11, first: 350 } : { bank: T.id === 'aerobat' ? 45 : 35, up: 4.5, down: 5.5, first: 170 });

/**
 * Easy flying: the stick only says left, right, up and down. Let go and it flies level. Power, flaps, lift-off, the way down to
 * the runway and the brakes are worked for you. It moves the same stick the player has, so the aircraft and the air stay the same.
 */
export class Easy {
  readonly stick: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 };
  /** Something worth telling the pilot. */ onNote: (text: string) => void = () => {};
  /** Rolling out after a landing. */ down = false; /** Going down the last stretch by itself. */ guiding = false;
  private live = false; private hold = 0; private held = false; private turn = 0; private power = 0; private last = 0; private accel = 0; private vs = 0; private rise = 0; private float = 0; private up = 0; private away: Approach | null = null; private settling = false; private look = 0; private need = -1e4; private told = -1e9; private clock = 0; /** Most height since the wheels left the ground, so a skip during take-off is not taken for a landing. */ private top = 0;

  /** Forgets what it was holding, so it starts from what the aircraft is doing now. */
  reset(): void { this.live = this.down = this.guiding = this.settling = false; this.away = null; this.up = 0; }

  /** Works the stick for one step. `p` is the runway you are lined up with, `strip` says the wheels are on a runway. In the air the power lever chooses a speed. */
  update(dt: number, ac: Aircraft, k: Stick, p: Approach | null, strip: boolean, ground: (lat: number, lon: number) => number): void {
    const T = ac.type, t = ac.t, out = this.stick, kt = t.ias / 0.5144; out.yaw = k.yaw; out.brake = k.brake; out.trim = k.trim; out.flaps = k.flaps; this.clock += dt;
    if (t.wheels) this.roll(ac, k, p, strip, kt); else this.fly(dt, ac, k, p, ground, kt);
    if (T.flapSteps[3]) k.flaps = out.flaps;
  }

  private roll(ac: Aircraft, k: Stick, p: Approach | null, strip: boolean, kt: number): void {
    const T = ac.type, t = ac.t, out = this.stick, e = eulerFrom(ac.s.q, t.ned), V = Math.hypot(...ac.s.vel);
    if (this.live && this.top < 8 && !this.settling) this.live = false; if (this.live && t.wheels > 1) { this.live = this.settling = this.guiding = false; this.down = true; this.away = null; k.throttle = 0; } if (this.live) { out.throttle = 0; out.pitch = 0; out.roll = clamp(-e.roll * 2, -0.25, 0.25); return; }
    if (k.throttle > 0.2 || V < 1.5) this.down = false; const go = strip && k.throttle > 0.2; out.throttle = go ? 1 : k.throttle; out.roll = 0; out.pitch = k.throttle > 0.2 && kt > T.rotate + 3 ? 0.5 : 0;
    // Left and right steer the nose wheel: a lot at walking pace, a little at speed.
    out.yaw = clamp(k.yaw + k.roll * lerp(0.7, 0.12, clamp(V / 25, 0, 1)), -1, 1);
    if (this.down) { out.throttle = 0; out.brake = Math.max(k.brake, t.wheels > 1 ? 0.7 : 0); const at = p && onPath(p, t.lla.lat, t.lla.lon, 0); if (p && at && Math.abs(out.yaw) < 0.05) out.yaw = clamp(wrapPi(p.hdg - clamp(at.side * 0.012, -0.08, 0.08) - e.hdg) * 5 - ac.s.w[2] * 1.2, -1, 1); }
  }

  private fly(dt: number, ac: Aircraft, k: Stick, p: Approach | null, ground: (lat: number, lon: number) => number, kt: number): void {
    const T = ac.type, M = manner(T), t = ac.t, out = this.stick, e = eulerFrom(ac.s.q, t.ned), V = Math.max(t.tas, 25), over = t.agl - ac.rest.height, flare = 3 + T.size * 4, /** The same away from a runway, where a fighter starts to round out higher up. */ field = T.combat ? 17 : flare, heavy = T.agile < 1, b = t.ned, dotv = (a: readonly number[]) => ac.s.vel[0] * a[0] + ac.s.vel[1] * a[1] + ac.s.vel[2] * a[2], north = dotv(b.n), east = dotv(b.e), Vg = Math.max(Math.hypot(north, east), 25);
    // A small bounce after touching down is still the same landing.
    if (this.down && over < flare && k.pitch < 0.3 && k.throttle < 0.2) { out.pitch = out.throttle = 0; out.roll = clamp(-e.roll * 2, -0.25, 0.25); return; }
    if (!this.live) { this.live = true; this.top = 0; this.settling = this.down && k.throttle < 0.2; this.down = false; this.hold = over < 40 && t.vs > -0.5 ? t.lla.h - over + M.first : t.lla.h; this.held = false; this.turn = e.roll; this.power = over < 40 && k.throttle > 0.2 ? 1 : ac.s.rpm > 900 ? clamp(k.throttle, 0.1, 1) : 0.5; this.last = kt; this.accel = this.rise = this.float = 0; this.vs = t.vs; this.look = 0; this.need = -1e4; }
    this.top = Math.max(this.top, over); this.accel += ((kt - this.last) / dt - this.accel) * Math.min(1, dt * 2); this.last = kt; this.rise += ((t.vs - this.vs) / dt - this.rise) * Math.min(1, dt * 3); this.vs = t.vs;
    const at = p && onPath(p, t.lla.lat, t.lla.lon, t.lla.h), steer = Math.abs(k.roll) > 0.05, tilt = Math.abs(k.pitch) > 0.05, L = approachLength(T, p?.airport), v = approachSpeed(T);
    // Pulling up for a while on the way down means you would rather not land. So does being too high, too fast or beside the runway at the end.
    if (p !== this.away) this.away = null; this.up = p && k.pitch > 0.3 ? this.up + dt : 0; const lost = p && at && !this.away && over > flare ? spoiled(at, kt, over, T, p.runway.length) : null;
    if (p && !this.away && (lost || this.up > 1.5)) { this.away = p; this.hold = p.elev + M.first; if (lost) this.onNote(`${lost}, so it is climbing away for another try.`); }
    const final = !!p && !!at && !this.away && at.out > -p.runway.length, last = final && at!.out < 1800; this.guiding = final && !steer && !tilt;
    // Pushing down close to the ground, away from a runway, means landing right here.
    if (final || k.pitch > 0.05 || over > 70) this.settling = false; else if (k.pitch < -0.05 && over < 60) this.settling = true; if (this.settling && !tilt && over > field * 2) this.settling = false; const skim = this.settling && kt > v * 1.12;

    // Left and right.
    const course = Math.atan2(east, north), low = clamp(over * 1.6 + 4, 5, 90) * DEG, most = Math.min(M.bank * DEG, low), line = final ? wrapPi(p!.hdg - clamp(at!.side / (Vg * (heavy ? 15 : 10)), -0.55, 0.55) - course) : 0;
    const bank = steer ? k.roll * most : final ? clamp(line * (heavy ? 1.7 : 3.2), -Math.min(most, 25 * DEG), Math.min(most, 25 * DEG)) * (over < 25 ? 0.35 : 1) : 0, quick = (heavy ? 12 : T.combat ? 60 : 40) * DEG * dt; this.turn += clamp(bank - this.turn, -quick, quick);
    out.roll = clamp((this.turn - e.roll) * (heavy ? 1.5 : 2.6) - ac.s.w[0] * (heavy ? 1.6 : 0.5), -0.8, 0.8);

    // Down on the runway, or on the grass: power off, and the wheels meet the ground gently.
    if ((final && at!.out < 200 && over < flare) || (this.settling && !skim && over < field)) { out.pitch = 0; out.throttle = this.power = 0; out.roll = clamp(-e.roll * 2 + (final ? wrapPi(p!.hdg - course) * 1.2 : 0), -0.25, 0.25); if (final && over < flare * 0.5) out.yaw = clamp(k.yaw + wrapPi(p!.hdg - e.hdg) * 2.5, -0.5, 0.5); return; }

    // High ground ahead: climb early.
    if (this.clock >= this.look) {
      this.look = this.clock + 0.25; this.need = -1e4; const gap = clamp(over * 0.6, 0, 90); if (!last && !this.settling) for (const s of [2, 4, 7, 11, 16, 23, 32, 45]) this.need = Math.max(this.need, (ground(t.lla.lat + (north * s) / EARTH_A, t.lla.lon + (east * s) / (EARTH_A * Math.cos(t.lla.lat))) + gap * Math.min(1, s / 8) - t.lla.h) / s);
      if (this.need > M.up * 1.15 && this.clock - this.told > 20) { this.told = this.clock; this.onNote('High ground ahead. Turn away from it.'); }
    }
    // Up and down: what you ask for, the way to the runway, or the height you left it at.
    const stall = lerp(T.limits[1], T.limits[0], clamp(ac.s.flaps / ((T.flapSteps[3] || 30) * DEG), 0, 1)), lazy = clamp((kt - stall * (final || heavy ? 1.15 : 1.25)) / 10, -0.6, 1); let climb: number;
    if (tilt) { climb = k.pitch * (k.pitch > 0 ? M.up : M.down); this.held = false; } else {
      if (!this.held) { this.held = true; if (this.up === 0 && !(this.hold > t.lla.h + 20 && over < M.first && this.clock < 1)) this.hold = this.first(t.lla.h + t.vs * 1.5, over); } climb = clamp((this.hold - t.lla.h) * (T.combat ? 0.13 : 0.1), -M.down, M.up);
      if (final) { const path = p!.elev + Math.max(0, at!.out + p!.aim) * GLIDE, high = t.lla.h - path; if (high > -40 || at!.out < 2500) { if (Math.abs(high) < 25) this.float = clamp(this.float - high * 0.0015 * dt, -1, 1); climb = -(Vg * GLIDE - this.float + clamp(high * 0.05, -M.up * 0.7, heavy ? 4 : 3.2)); } this.hold = Math.min(this.hold, Math.max(path, p!.elev + 30)); }
    }
    // The lower it is, the slower it may sink, so the ground is never met hard.
    if (!final || tilt) climb = Math.max(climb, -(0.5 + Math.max(0, over - 1) * (T.combat ? 0.16 : 0.11))); if (skim) { climb = Math.max(climb, clamp((field + (T.combat ? 8 : 1) - over) * 0.4, -M.down, 2)); if (T.combat && kt > v * 1.4) out.brake = 1; } const rising = this.need > climb && this.need > 0; if (this.need > -M.down) climb = Math.max(climb, Math.min(this.need, M.up * 1.3)); climb = Math.min(climb, lazy * M.up * (rising ? 1.3 : 1));
    out.pitch = clamp((climb - t.vs - (heavy ? this.rise * 1.6 : T.combat ? this.rise * 0.35 : 0)) * (5.4 / V) * (heavy ? 0.95 : T.combat ? 0.4 : 1), -0.5, 0.6);

    // Speed: the lever chooses, and near the runway it slows down by itself.
    const slow = T.limits[1] * 1.45, fast = Math.max(slow + 10, Math.min(T.combat ? 380 : T.deck ? 270 : T.cruise, T.limits[3] * 0.93)); let speed = lerp(slow, fast, k.throttle); if (final) speed = Math.min(speed, at!.out > L * 0.75 ? v + 25 : v); else if (this.settling) speed = v; else if (over < 40) speed = Math.max(speed, slow);
    this.power = clamp(this.power + ((speed - kt) * 0.02 - this.accel * 0.12) * (T.deck ? 1 : 0.6) * dt, T.deck && over > 300 ? 0 : 0.05, T.combat ? 0.9 : 1); if (rising || (climb > 1 && kt < slow)) this.power = Math.min(1, this.power + dt * 0.5); out.throttle = this.power;
    if (T.flapSteps[3]) out.flaps = (final || this.settling) && kt < T.limits[2] - 4 && (this.settling || at!.out < L * 0.85) ? 3 : final && kt < T.limits[2] - 2 && at!.out < L * 1.9 ? 2 : over > 60 && kt > T.limits[1] * 1.3 ? 0 : Math.min(k.flaps, 2);
  }
  /** Letting go low down after take-off still climbs to a safe height. */
  private first(h: number, over: number): number { return this.hold > h && over < 60 && !this.settling ? this.hold : h; }
}
