import { DEG, add, clamp, dot, eulerFrom, len, lerp, qToMat, scale, smoothstep, sub, wrapPi, type V3 } from './geo.ts';
import { wheelTurn, type Aircraft, type Controls } from './physics.ts';

/** What the pilot asks for. Pitch is positive nose-up, roll positive right. */
export interface Stick { roll: number; pitch: number; yaw: number; throttle: number; flaps: number; brake: number; trim: number; /** Asks to go backwards. */ back?: boolean }

/**
 * A key is either up or fully down, and full stick stalls the aerobatic wing halfway round a loop. So without assistance, a held key pulls or pushes only
 * as hard as the wing can take, the way a hand would. With rudder held too it goes all the way, for snap rolls and spins.
 */
export function keyPull(pitch: number, yaw: number, ac: Aircraft): number {
  const S = ac.type; if (S.id !== 'aerobat' || ac.t.wheels || Math.abs(yaw) > 0.05 || !pitch) return pitch;
  const way = Math.sign(pitch), most = clamp(0.42 + (S.alphaMax - 2.5 - (way * ac.t.alpha) / DEG) * 0.05, 0.12, 1); return way * Math.min(Math.abs(pitch), most);
}

/** Taxiing: the fastest the assist lets you go, in m/s, the lever that asks for it, and as far as the lever is of any use there. */
const TAXI_SPEED = 20 * 0.5144, TAXI_LEVER = 0.25; export const TAXI_POWER = 0.35;
/** With the lever below this, close to the ground and slow, you are landing. */
const LAND_POWER = 0.3;
/** You can ask to go backwards below this speed, in m/s: 10 knots. */
export const BACK_BELOW = 10 * 0.5144;

/**
 * Assisted mode sits between the pilot and the control surfaces. It never touches the physics:
 * it flies the same aircraft everyone else does, with quicker hands.
 */
export class Assist {
  on = true; /** On the way to or from a runway. Set by the game. */ taxi = false;
  private bank = 0; private pitch = 0; private integ = 0; private live = false; private yawI = 0; private trim = 0; private sank = 0; private ease = 0; private flare = 0; private path = 0; private was = 0; private bend = 0; /** Landed and still fast enough to fly again. */ private down = false; private aloft = false; private line: { hdg: number; at: V3 } | null = null; /** Wheel angle that keeps it turning, or going straight, against the wind and the propeller. */ private press = 0;

  reset(trim = 0): void { this.line = null; this.press = 0; this.down = this.aloft = this.slow = false; this.ease = this.tug = 0; this.live = false; this.integ = 0; this.yawI = 0; this.trim = trim; this.rolling = this.rolled = this.levelling = false; }

  /** What it is holding, so a flight can go on later exactly as it was. */
  save() { const { on, bank, pitch, integ, live, yawI, trim, sank, ease, flare, path, was, bend, down, aloft, line, press } = this; return { on, bank, pitch, integ, live, yawI, trim, sank, ease, flare, path, was, bend, down, aloft, line, press }; }
  load(from: ReturnType<Assist['save']>): void { this.reset(); Object.assign(this, structuredClone(from)); }

  /** Holding the stick hard over at the steepest bank carries on into a full roll, in the aircraft built for it. */
  private rolling = false; private rolled = false; private levelling = false;
  private rollsOver(k: Stick, ac: Aircraft): boolean {
    const t = ac.t, S = ac.type; if (!(S.combat || S.id === 'aerobat') || t.wheels || Math.abs(k.roll) < 0.9) return false;
    return this.rolling || (t.agl > 60 && Math.abs(eulerFrom(ac.s.q, t.ned).roll) > (S.combat ? 72 : 55) * DEG);
  }

  /**
   * Fighters fly by wire: the stick asks for a turn, not for a surface position, and the computer keeps the wing below its limits.
   * Past the speed of sound it allows less, because the air loads grow and the tail loses bite.
   */
  private wire(dt: number, k: Stick, ac: Aircraft, out: Controls): void {
    const t = ac.t, s = ac.s, S = ac.type, V = Math.max(t.tas, 40), stall = S.limits[1] * 0.5144, soft = clamp(((stall * 1.97) / Math.max(t.ias, stall * 0.83)) ** 2, 0.2, 2.6), heavy = smoothstep(1, 1.4, t.mach);
    const most = ((S.gMax * (1 - 0.35 * heavy) - 1) * 9.81) / V, room = (S.alphaMax * DEG - s.flaps * 0.05 - t.alpha) * 3.2, rate = Math.min(k.pitch > 0 ? k.pitch * most : k.pitch * 0.42 * most, room);
    this.integ = clamp(this.integ + (rate - s.w[1]) * dt * 2.2 * soft, -0.8, 0.8); out.elevator = clamp((rate - s.w[1]) * 1.5 * soft + this.integ, -1, 1);
    const spin = k.roll * 230 * DEG * smoothstep(stall * 0.8, stall * 2.4, t.ias) * (1 - 0.45 * heavy) + k.roll * 40 * DEG; out.aileron = clamp((spin - s.w[0]) * 0.6 * soft + k.roll * 0.3, -1, 1);
    out.rudder = clamp(k.yaw * 0.7 + (Math.abs(k.yaw) < 0.05 ? t.beta * 2.4 : 0) - s.w[2] * 0.3 + s.w[0] * Math.sin(t.alpha) * 0.5, -1, 1); out.trim = this.trim; this.live = false;
  }

  update(dt: number, k: Stick, ac: Aircraft, out: Controls): void {
    out.throttle = k.throttle; out.flaps = k.flaps; out.brake = k.brake;
    this.rolling = this.on && this.rollsOver(k, ac);
    if (this.rolling) { this.rolled = true; this.live = false; if (ac.type.combat) this.wire(dt, k, ac, out); else { out.aileron = k.roll; out.elevator = k.pitch; out.trim = this.trim; out.rudder = clamp(k.yaw + ac.t.beta * 1.8 - ac.s.w[2] * 0.15, -1, 1); } }
    else if (this.on) this.fly(dt, k, ac, out);
    else if (ac.type.combat && !ac.t.wheels) this.wire(dt, k, ac, out);
    else { this.integ = 0; out.aileron = k.roll; out.elevator = k.pitch; out.trim = k.trim; out.rudder = clamp(k.yaw + (Math.abs(k.yaw) < 0.05 ? ac.t.beta * 1.8 - ac.s.w[2] * 0.15 : 0), -1, 1); this.live = false; }
    // Parked with the power off, it stays put. Speed over the ground counts here: in a strong wind the airspeed is high even when standing still.
    if (ac.t.wheels && k.throttle < 0.03 && len(ac.s.vel) < 1.5) out.brake = 1;
    if (this.on && this.taxi) this.amble(k, ac, out);
    this.reverse(dt, k, ac, out);
    this.runway(dt, k, ac, out);
  }

  /** An aircraft rolls so easily that a little power would take it past 40 knots. On a taxiway the lever asks for a speed instead: up to 20 knots, and half of that in a turn. */
  private amble(k: Stick, ac: Aircraft, out: Controls): void {
    const v = len(ac.s.vel); if (!ac.t.wheels || v > 2.2 * TAXI_SPEED) return; const turn = smoothstep(0.2, 0.8, Math.max(Math.abs(k.yaw), Math.abs(k.roll) * 0.5)), most = TAXI_SPEED * clamp(k.throttle / TAXI_LEVER, 0.4, 1) * (1 - 0.5 * turn);
    out.throttle *= clamp((most - v) / 1.5, 0, 1); out.brake = Math.max(out.brake, clamp((v - most - 0.3) * 0.14, 0, 0.35));
  }

  /**
   * Backwards, with the power off: it slows down, stops and is pushed back at walking pace. Asking has to start at taxi speed, so holding the
   * power down all through a landing never ends in going backwards. Letting go, power or the brakes stop it gently, because hard braking would tip it onto its tail.
   */
  private slow = false; private tug = 0;
  private reverse(dt: number, k: Stick, ac: Aircraft, out: Controls): void {
    const wheels = ac.t.wheels > 0, v = dot(ac.s.vel, qToMat(ac.s.q)[0]); if (!k.back) this.slow = wheels && Math.abs(v) < BACK_BELOW; const go = !!k.back && this.slow && wheels && k.throttle === 0 && k.brake < 0.1;
    this.tug = !wheels ? 0 : go ? Math.min(1, this.tug + dt) : Math.max(this.tug && v < -0.15 ? 0.01 : 0, this.tug - dt * 0.8); out.push = this.tug; if (!this.tug) return;
    out.throttle = out.brake = 0; out.rudder = clamp(k.yaw + (this.on ? k.roll * 0.25 : 0) + ac.s.w[2] * 0.9, -1, 1); // Rolling backwards, the wheel turns the nose the other way.
  }

  /** Help near the ground in both modes: no tail taps, no rearing up after lift-off, and it stays on the line you started on until you steer. */
  private runway(dt: number, k: Stick, ac: Aircraft, out: Controls): void {
    const t = ac.t, s = ac.s, S = ac.type, G = S.gear, dragger = G.nose < G.main; if (t.agl > G.z + 14) { this.line = null; this.press = 0; return; }
    const e = eulerFrom(s.q, t.ned), most = (dragger ? ac.tailAngle : Math.min(ac.tailAngle - 4.5 * DEG, 11 * DEG)) + (t.wheels ? 0 : 1.5 * DEG);
    if (!dragger || !t.wheels || t.ias > S.rotate * 0.41) out.elevator = Math.min(out.elevator, clamp((most - e.pitch) * 5 - s.w[1] * 1.8, -0.6, 1));
    const v = dot(s.vel, qToMat(s.q)[0]), foot = clamp(k.yaw + (this.on ? k.roll * 0.25 : 0), -1, 1), steers = Math.abs(k.yaw) > 0.05 || (this.on && Math.abs(k.roll) > 0.05);
    if (t.wheels < 1 || t.tas < 0.5 || (steers && (this.tug || v < 1))) { this.line = null; this.press = 0; return; }
    if (!this.tug && v >= 1) { this.track(dt, v, foot, steers, ac, out, e.hdg); return; }
    this.press = 0;
    // Aim back at the line, not just along it, so a crosswind cannot push the aircraft off to one side.
    this.line ??= { hdg: e.hdg, at: s.pos }; const L = this.line, right = add(scale(t.ned.e, Math.cos(L.hdg)), t.ned.n, -Math.sin(L.hdg)), off = dot(sub(s.pos, L.at), right), drift = dot(s.vel, right) / Math.max(t.tas, 8);
    const way = this.tug ? -1 : 1; out.rudder = clamp(way * ((wrapPi(L.hdg - e.hdg) - way * clamp(off * 0.012 + drift * 0.8, -0.09, 0.09)) * 5 - s.w[2] * 1.2), -1, 1);
  }

  /**
   * Rolling forwards, the pedals ask for a turn, not for an angle of the wheel. At 40 knots a wheel turned right over asks for many times the grip a tyre has,
   * and the aircraft skids. So full pedal is the tightest turn that still feels calm, and letting go stops the turn first and then holds the new line.
   */
  private track(dt: number, v: number, foot: number, steers: boolean, ac: Aircraft, out: Controls, hdg: number): void {
    const t = ac.t, s = ac.s, G = ac.type.gear, base = Math.abs(G.nose - G.main), firm = G.nose < G.main ? 4 : 10, turn = wheelTurn(t.tas), most = Math.min(0.5, (9.81 * lerp(0.3, 0.16, smoothstep(8, 40, v))) / v, (v * Math.tan(turn)) / base); let want = foot * most;
    if (steers) this.line = null;
    else if (!this.line && Math.abs(s.w[2]) > 0.02) want = 0;
    else {
      // Aim back at the line, not just along it, so a crosswind cannot push the aircraft off to one side.
      this.line ??= { hdg, at: s.pos }; const L = this.line, right = add(scale(t.ned.e, Math.cos(L.hdg)), t.ned.n, -Math.sin(L.hdg)), off = dot(sub(s.pos, L.at), right), drift = dot(s.vel, right) / Math.max(v, 8);
      want = clamp((wrapPi(L.hdg - hdg) - clamp(off * 0.012 + drift * 0.8, -0.09, 0.09)) * 1.6, -most, most);
    }
    // The fin, the propeller and the wind all push back, so the pedals press on until the nose really turns that fast.
    const err = want - s.w[2], reach = base / Math.max(v, 6); this.press = clamp(this.press + err * reach * 25 * dt, -turn, turn);
    out.rudder = clamp((Math.atan((base * want) / v) + err * reach * firm + this.press) / turn, -1, 1);
  }

  /**
   * Holds the flight path of a fighter instead of its nose. The nose of a heavy, swept-wing aircraft moves seconds before its path does,
   * so this looks at both how far off the path is and how fast it is already bending back. Returns the pitch rate it wants.
   */
  private steer(dt: number, k: Stick, ac: Aircraft, round: boolean, over: number, slow: number, quick: number, dive: number, rise: number, tug: number, soften: number): number {
    const V = Math.max(len(ac.s.vel), 30), now = Math.asin(clamp(ac.t.vs / V, -1, 1)); this.bend += ((now - this.was) / dt - this.bend) * Math.min(1, dt * 10); this.was = now;
    this.path = clamp(this.path + (k.pitch * 16 * quick - (round ? 0 : slow * 8)) * DEG * dt, dive, rise); this.path = clamp(this.path, now - 10 * DEG, now + 10 * DEG); if (round) this.path = ((-0.4 - over * 0.18) * soften) / V + tug * 2 * DEG;
    const lag = clamp(150 / V, 0.3, 2.5), gain = 3; return (this.path - now) * gain - this.bend * (1.8 * Math.sqrt(gain * lag) - 1);
  }

  /**
   * Just landed, with speed to spare. The wing would lift it off again if the nose came up, so the push that held the nose in the air stays on
   * and the nose comes down gently. Only power takes it back up: the stick is often still held back from the landing.
   */
  private settle(dt: number, k: Stick, ac: Aircraft, out: Controls, soft: number): void {
    const s = ac.s, e = eulerFrom(s.q, ac.t.ned), G = ac.type.gear, want = G.nose < G.main ? 1 * DEG : ac.rest.pitch - 0.5 * DEG, rate = clamp((want - e.pitch) * 2.5, -6 * DEG, 6 * DEG);
    this.integ = clamp(this.integ + (rate - s.w[1]) * dt * 2.2 * soft, -0.8, 0.8); out.elevator = clamp((rate - s.w[1]) * (ac.type.agile < 1 ? 3.5 : 1.5) * soft + this.integ, -1, 1); out.throttle = 0; out.flaps = 0; // Folding the flaps puts the weight on the wheels.
    out.aileron = clamp(k.roll * 0.6 - e.roll * 1.5 - s.w[0] * 0.4, -1, 1); out.rudder = clamp(k.yaw + k.roll * 0.25 - s.w[2] * 0.9, -1, 1); this.bank = e.roll; this.pitch = this.flare = e.pitch; this.live = true;
  }

  private fly(dt: number, k: Stick, ac: Aircraft, out: Controls): void {
    const t = ac.t, s = ac.s, e = eulerFrom(s.q, t.ned), S = ac.type, G = S.gear, flying = t.wheels === 0 && t.agl > G.z + 0.18, A = S.agile, stall = lerp(S.limits[1], S.limits[0], Math.sqrt(s.flaps / Math.max(S.flapSteps[3] * DEG, 0.01))) * 0.5144;
    const soft = clamp(((stall * 1.97) / Math.max(t.ias, stall * 0.83)) ** 2, 0.2, 2.6);
    out.trim = this.trim;
    // Heavy jets have more thrust than their airframe may use low down, so power eases off at the speed limit.
    if (S.deck) out.throttle = Math.min(out.throttle, clamp((S.limits[3] - t.ias / 0.5144) * 0.06 + 0.3, 0, 1));
    const quickly = t.ias > S.rotate * 0.5 * 0.5144; if (k.throttle >= LAND_POWER || !quickly || t.agl - ac.rest.height > 2) this.down = false; else if (!flying && this.aloft) this.down = true; this.aloft = flying;
    if (this.down) { this.settle(dt, k, ac, out, soft); return; }
    if (!flying) {
      // On the ground: direct pitch, wings kept level, pedals steer the nose wheel.
      out.elevator = clamp(k.pitch * 0.75 - s.w[1] * 0.35 + (t.wheels > 1 ? 0 : (0.1 - e.pitch) * 0.6), -1, 1);
      // Tail wheel: hold the tail down while slow, then raise it so you can see over the nose.
      if (G.nose < G.main) { const run = smoothstep(0.45, 0.85, t.ias / (S.rotate * 0.5144)), want = ac.tailAngle + (4 * DEG - ac.tailAngle) * run; out.elevator = clamp(k.pitch * 0.8 + (want - e.pitch) * 3 * run + 0.25 * (1 - run) - s.w[1] * 0.6, -1, 1); }
      out.aileron = clamp(k.roll * 0.25 - e.roll * 1.5 - s.w[0] * 0.4, -1, 1); // On a phone the same stick steers, and that should not tip it over on its wheels.
      out.rudder = clamp(k.yaw + k.roll * 0.25 - s.w[2] * 0.9, -1, 1);
      this.bank = e.roll; this.pitch = e.pitch; this.integ = 0; this.live = true; return;
    }
    if (!this.live) { this.bank = e.roll; this.pitch = e.pitch; this.integ = 0; this.live = true; this.sank = t.vs; this.path = this.was = Math.asin(clamp(t.vs / Math.max(len(s.vel), 1), -1, 1)); this.bend = 0;
      // Let go after a roll and it rolls level by the shorter way.
      this.levelling = this.rolled; this.rolled = false; }
    const slow = smoothstep(stall * 1.25, stall * 1.02, t.ias);
    const tilt = (S.combat ? 80 : A < 1 ? 45 : 62) * DEG, [dive, rise] = S.combat ? [-70 * DEG, 78 * DEG] : [-28 * DEG, 24 * DEG];
    const quick = S.combat ? lerp(1, A, smoothstep(stall * 1.4, stall * 2.3, t.ias)) : A; // A fighter calms down at landing speed.
    this.bank = clamp(this.bank + k.roll * 75 * quick * DEG * dt, -tilt, tilt);
    if (Math.abs(k.roll) < 0.05) this.bank *= Math.abs(this.bank) < 7 * DEG ? Math.exp(-2.2 * dt) : 1;
    if (Math.abs(this.bank - e.roll) > 25 * DEG) this.bank = e.roll + clamp(wrapPi(this.bank - e.roll), -25 * DEG, 25 * DEG);
    if (this.levelling) { this.bank = Math.abs(e.roll) > 25 * DEG ? e.roll - Math.sign(e.roll) * 25 * DEG : 0; this.levelling = Math.abs(e.roll) > 6 * DEG; }
    const over = t.agl - ac.rest.height, tall = S.combat ? 17 : 3 + S.size * 4, landing = over < tall && k.throttle < LAND_POWER && t.ias < Math.max(stall * 1.75, stall + 18), round = landing || (over < tall && t.vs < 0 && k.throttle < 0.45), tug = landing ? Math.min(0, k.pitch) : k.pitch;
    this.pitch = clamp(this.pitch + tug * 16 * quick * DEG * dt, dive, rise);
    if (Math.abs(this.pitch - e.pitch) > 9 * DEG) this.pitch = e.pitch + clamp(this.pitch - e.pitch, -9 * DEG, 9 * DEG);
    if (!round) this.pitch -= slow * 8 * DEG * dt;
    // Power off and close to the ground: round out for the landing. Holding [S] makes it softer still, but never climbs away: that takes power.
    // It aims for a gentler sink the lower it gets, and eases off as soon as the sink starts to slow, so it neither drops nor floats back up.
    // With the nose still low it waits just above the runway, so the main wheels touch before the nose wheel.
    const soften = landing ? 1 - 0.6 * Math.max(0, k.pitch) : 1, want = (over < 1 && G.nose > G.main && e.pitch < ac.rest.pitch + 1 * DEG ? 0.15 + over * 0.55 : 0.5 + over * 0.2) * soften;
    const slowing = (t.vs - this.sank) / dt; this.sank = t.vs; this.ease += (clamp(slowing, -12, 12) - this.ease) * Math.min(1, dt * 12);
    if (!round) this.flare = this.pitch;
    else if (A < 1) {
      // A heavy nose answers late, so its angle is set straight from how far the flight path is off, with a slow correction as speed bleeds away.
      const miss = (-(0.5 + over * 0.2) * soften - t.vs) / Math.max(t.tas, 30); this.flare += (miss + tug * 16 * A * DEG) * dt; this.pitch = clamp(this.flare + miss * 2, this.pitch - 3 * DEG * dt, this.pitch + 5 * DEG * dt);
    } else this.pitch += clamp((-t.vs - want) * 6 - this.ease * 4, -2, 7) * DEG * dt;
    const turn = ((9.81 * Math.tan(clamp(e.roll, -tilt, tilt))) / Math.max(t.tas, 25)) * Math.sin(e.roll) * Math.cos(e.pitch);
    // Stall guard: the closer the wing gets to its limit, the less nose-up rate it is allowed.
    const room = (S.alphaMax * DEG - s.flaps * (0.05 - (S.slats ?? 0)) - t.alpha) * 3.2, guard = smoothstep(0.1, -0.05, room);
    const err = S.combat ? 0 : this.pitch - e.pitch, most = Math.min(S.combat ? 0.6 : 0.35, (S.gMax * 9.81) / Math.max(t.tas, 25)), rate = Math.min(clamp(S.combat ? this.steer(dt, k, ac, round, over, slow, quick, dive, rise, tug, soften) : err * 2.6, -most, most) + turn, room);
    if (room < rate + 0.02) this.pitch = Math.min(this.pitch, e.pitch + 2 * DEG);
    this.integ = clamp(this.integ + (rate - s.w[1]) * dt * 2.2 * soft, -0.8, 0.8);
    out.elevator = clamp((rate - s.w[1]) * 1.5 * soft + this.integ - guard * 0.12, -1, 1);
    // A tilting tailplane takes over any steady push, so the elevator always has travel left.
    if (S.stab) this.trim = clamp(this.trim + out.elevator * dt * 0.35, -1, 1);
    out.aileron = clamp((clamp((this.bank - e.roll) * 3.2 * Math.sqrt(quick), -1.1 * quick, 1.1 * quick) - s.w[0]) * 0.75 * soft, -1, 1);
    this.yawI = clamp(this.yawI + t.beta * dt * 1.6, -0.5, 0.5);
    out.rudder = clamp(k.yaw * 0.8 + (Math.abs(k.yaw) < 0.05 ? t.beta * 2.2 + this.yawI : 0) - (s.w[2] - (9.81 / Math.max(t.tas, 25)) * Math.sin(e.roll)) * 0.5, -1, 1);
  }
}
