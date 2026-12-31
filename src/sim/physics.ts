import { eulerFrom, DEG, add, airDensity, clamp, cross, dot, ecefToLla, len, lerp, llaToEcef, nedBasis, norm, attitude, qToMat, qnorm, qslerp, scale, soundSpeed, smoothstep, sub, type Lla, type Ned, type Q4, type V3 } from './geo.ts';
import { DRY, GRASS, bumpAt, grip, skims, splash, type Skin } from './surface.ts';
import { fail, sound, wear, type Health } from './health.ts';
import { TYPES, type AircraftType } from './types.ts';

/** Six-degree-of-freedom flight model. Body axes: x forward, y right, z down. SI units, radians. */
export interface Controls { aileron: number; elevator: number; rudder: number; throttle: number; flaps: number; brake: number; trim: number; /** Being pushed back over the ground, 0 to 1. */ push?: number }
export interface Air { wind: V3; gustRoll: number; /** Air density against a standard day: below 1 when it is hot. */ thin?: number }
export interface World { ground(lat: number, lon: number): number; paved(lat: number, lon: number): boolean; /** Water and bumps under the wheels. Without it the ground is dry and smooth. */ skin?(lat: number, lon: number): Skin; air(lla: Lla, agl: number, dt: number, tas: number): Air }

export interface State {
  pos: V3; vel: V3; q: Q4; w: V3; rpm: number;
  aileron: number; elevator: number; rudder: number; flaps: number;
  /** Fuel left in kilograms, on aircraft that count it. */ fuel: number; /** Airbrake, 0 to 1. */ airbrake: number;
}
export interface Telemetry {
  lla: Lla; ned: Ned; ias: number; tas: number; alpha: number; beta: number; g: number; agl: number; vs: number;
  /** How far the afterburner is lit, 0 to 1. */ burner: number; /** Speed as a share of the speed of sound. */ mach: number;
  /** Jet pipe temperature in degrees, and whether it is too hot for the afterburner. */ heat: number; hot: boolean;
  stall: number; wheels: number; gear: [number, number, number]; thrust: number; power: number; wind: V3; slip: number;
  /** Wheels folded away. They fold and unfold by themselves on aircraft that have retracting gear. */
  up: boolean;
  /** What the wheels are on, or null in the air. */ skin: Skin | null; /** The main wheels are riding on water. */ skim: boolean;
}

export const SPEC = TYPES[0];
const G = 9.80665;
/** Share of the propeller's left-turning pull that is kept. The full amount needs rudder pedals; this much suits a keyboard. */
const TWIST = 0.4;
/** How fast it is pushed back, in m/s: about 5 knots. */
export const BACK_SPEED = 2.6;

interface Strip { r: V3; c: V3; n: V3; s: number; chord: number; slope: number; a0: number; hi: number; lo: number; cd0: number; ail: number; flap: number; kind: 0 | 1 | 2; wash: number }
interface Wheel { r: V3; k: number; c: number }
interface Frame { tail: number; rest: Rest; strips: Strip[]; lastWing: Strip; wheels: Wheel[]; hull: V3[]; area: number; span: number; chord: number; aspect: number }

/** How it stands on its wheels: nose-up angle, and height of the centre above the runway. */
export interface Rest { pitch: number; height: number }

/** Cuts an aircraft into strips once, from the same measurements the 3D model uses. */
function frame(S: AircraftType): Frame {
  const W = S.wing, T = S.tail, N = S.fin, strips: Strip[] = [], prop = S.engine.kind === 'jet' ? 0 : 1, gam = W.dihedral * DEG, dy = W.half / 8, tan = Math.tan(gam);
  for (const side of [-1, 1]) for (let i = 0; i < 8; i++) {
    const y = (i + 0.5) * dy, inc = (W.inc - (W.twist * y) / W.half) * DEG, chord = W.root - ((W.root - W.tip) * y) / W.half;
    strips.push({ r: [W.x - (W.sweep * y) / W.half, side * y, W.z - y * tan], c: [Math.cos(inc), 0, -Math.sin(inc)], n: [-Math.sin(inc), -side * Math.sin(gam), -Math.cos(inc) * Math.cos(gam)],
      s: chord * dy, chord, slope: 6.05, a0: W.a0 * DEG, hi: W.hi * DEG, lo: W.lo * DEG, cd0: 0.0082, ail: y > W.ail[0] && y < W.ail[1] ? side : 0, flap: y > W.flap[0] - 0.04 && y < W.flap[1] + 0.02 ? W.flapGain : 0, kind: 0, wash: y < 0.95 ? 0.55 * prop : 0 });
  }
  const lastWing = strips[15], ds = (T.half - 0.05) / 3, inc = T.inc * DEG;
  for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
    const y = 0.05 + (i + 0.5) * ds, chord = T.root - T.taper * y;
    strips.push({ r: [T.x - T.sweep * y, side * y, T.z], c: [Math.cos(inc), 0, -Math.sin(inc)], n: [-Math.sin(inc), 0, -Math.cos(inc)], s: chord * ds, chord, slope: 3.9, a0: 0, hi: 17 * DEG, lo: -17 * DEG, cd0: 0.0085, ail: 0, flap: 0, kind: 1, wash: (y < 1.1 ? 0.8 : 0.1) * prop });
  }
  const dh = (N.h + 0.1) / 4;
  for (let i = 0; i < 4; i++) {
    const h = -0.1 + (i + 0.5) * dh, chord = N.root - N.taper * h;
    strips.push({ r: [N.x - N.sweep * h, 0, N.z - h], c: [1, 0, 0], n: [0, 1, 0], s: chord * dh, chord, slope: 2.7, a0: 0, hi: 20 * DEG, lo: -20 * DEG, cd0: 0.0085, ail: 0, flap: 0, kind: 2, wash: (h < 0.9 ? 0.8 : 0.35) * prop });
  }
  const m = S.mass / 1000, area = (W.root + W.tip) * W.half, span = 2 * W.half, g = S.gear, front = S.body[0], back = S.body[S.body.length - 1], tipZ = W.z - W.half * tan, tipX = W.x - W.sweep, low = Math.max(...S.body.map((b) => b[3])), top = Math.min(...S.body.map((b) => b[2]), ...S.glass.map((b) => b[2]));
  // A tail wheel makes the aircraft stand nose-high; it also protects the tail, so only nose-wheel types can tap it.
  const taildragger = g.nose < g.main, pitch = Math.atan((g.z - g.noseZ) / (g.main - g.nose)), aft = S.body.filter((b) => b[0] < g.main - 0.5), pods = S.engine.kind === 'jet' && S.engine.pods;
  const rest = { pitch, height: g.z * Math.cos(pitch) - g.main * Math.sin(pitch) - 0.057 };
  return {
    tail: taildragger ? pitch : Math.min(...aft.map((b) => Math.atan2(g.z - (b[3] + 0.04), g.main - b[0]))), rest, strips, lastWing, area, span, chord: area / span, aspect: (span * span) / area,
    wheels: [{ r: [g.nose, 0, g.noseZ], k: 30000 * m, c: 2600 * m }, { r: [g.main, -g.y, g.z], k: 56000 * m, c: 4800 * m }, { r: [g.main, g.y, g.z], k: 56000 * m, c: 4800 * m }],
    hull: [[tipX, -W.half, tipZ], [tipX, W.half, tipZ], [front[0] + 0.1, 0, prop ? S.engine.diameter / 2 : front[3] + 0.2], [0.2, 0, low + 0.02], [back[0], 0, back[3] + 0.04], [N.x - N.sweep * N.h, 0, N.z - N.h], [front[0] + 0.3 * prop, 0, 0], [S.eye[0] - 0.1, 0, Math.min(top, W.z)],
      ...(taildragger ? [] : aft.map((b): V3 => [b[0], 0, b[3]])), ...(pods ? [-1, 1].map((k): V3 => [S.engine.x, k * pods.y, pods.z + S.engine.diameter * 0.65]) : [])],
  };
}
/** How far full pedal turns the nose or tail wheel, in radians, at this speed through the air. */
export const wheelTurn = (tas: number): number => 0.42 * clamp(1.15 - tas / 45, 0.12, 1);
/** Where to place an aircraft so it stands still on its wheels. */
export const restOf = (S: AircraftType): Rest => frameOf(S).rest;
const frames = new Map<AircraftType, Frame>();
const frameOf = (S: AircraftType) => { let f = frames.get(S); if (!f) frames.set(S, (f = frame(S))); return f; };
export const STRIP_COUNT = frameOf(SPEC).strips.length;

/** How much of the wing's induced drag survives near the ground, by height over span. */
const GROUND_H = [0, 0.1, 0.2, 0.3, 0.5, 0.8, 1.2], GROUND_F = [0.3, 0.515, 0.7, 0.815, 0.92, 0.98, 1];
function groundEffect(x: number): number {
  for (let i = 1; i < GROUND_H.length; i++) if (x < GROUND_H[i]) return lerp(GROUND_F[i - 1], GROUND_F[i], (Math.max(x, 0) - GROUND_H[i - 1]) / (GROUND_H[i] - GROUND_H[i - 1]));
  return 1;
}

const toWorld = (m: [V3, V3, V3], v: V3): V3 => [m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2], m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2], m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2]];
const toBody = (m: [V3, V3, V3], v: V3): V3 => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];

/** What a knock was like. Tier 1 is a hard landing, 2 a wing strike or scrape, 3 a high-speed hit. */
export interface Impact { tier: 1 | 2 | 3; at: V3; vel: V3; up: V3; sink: number; ias: number; angle: number; bank: number; steep: boolean }

export class Aircraft {
  s: State;
  t: Telemetry;
  /** Nothing ends a flight. `hit` is the speed of the latest hard knock in m/s, `hits` counts them, and after a scrape the aircraft rights itself. */
  hit = 0; hits = 0;
  /** The latest impact, for effects and the crash card. Whoever shows it clears it. `scrape` is where the body drags along the ground right now. */
  impact: Impact | null = null; scrape: { at: V3; speed: number } | null = null;
  /** Seconds of tumbling left after a hard hit. Then it rolls upright and can fly again. */
  tumble = 0;
  /** Seconds left to get back on the wheels after a tumble. A big aircraft ends up propped high on a wingtip, so it is lowered as it turns: its own settling is never a new crash. */
  private getup = 0;
  private righting = 0; private f: Frame; private thrust = 0;
  /** What became of it after a hit too hard to fly away from: it lies where it fell, or goes down in the water. */ lost: 'land' | 'water' | null = null;
  /** Too slow on the water to ever fly again, and how full it is by now: 0 is dry, and at 1 it has gone under. */ afloat = false; flood = 0; private course = 0;
  /** The state of the machine, and whether flying past its limits damages it. */ h: Health = sound(); wears = false; private left = false;
  /** The engine is switched off. It winds down, and starts again when this is cleared. */ off = false;
  /** Fuel is used so many times faster than in real life. */ thirst = 1; /** The tanks fill up here once you stand still. */ fills = true; /** With empty tanks a little power stays, enough to reach a field. */ limp = false; /** The engine coughs on the last drops. */ coughs = false; /** Fuel is let go from the wings, down to a quarter. */ dump = false; /** Kilograms that went overboard and never reached the engine. */ spilt = 0; private gulp = 0;
  /** 1 while the engine is fed well, less in the middle of a cough. */ feed = 1;
  private stab = 0; private soak = 0; private core = 380;
  readonly type: AircraftType;
  /** Nose-up angle at which the tail would touch the runway, radians. */
  get tailAngle(): number { return this.f.tail; }
  get rest(): Rest { return this.f.rest; }
  constructor(lat: number, lon: number, height: number, hdg: number, speed = 0, pitch = 0, type: AircraftType = SPEC) {
    this.type = type; this.f = frameOf(type);
    const q = attitude(lat, lon, hdg, pitch, 0), ned = nedBasis(lat, lon);
    this.s = { pos: llaToEcef(lat, lon, height), vel: scale(add(scale(ned.n, Math.cos(hdg)), scale(ned.e, Math.sin(hdg))), speed), q, w: [0, 0, 0], rpm: speed > 0 ? 2300 : 750, aileron: 0, elevator: 0, rudder: 0, flaps: 0, fuel: type.fuel ?? 0, airbrake: 0 };
    this.t = { lla: { lat, lon, h: height }, ned, ias: speed, tas: speed, alpha: 0, beta: 0, g: 1, agl: 0, vs: 0, burner: 0, mach: speed / soundSpeed(height), heat: 380, hot: false, stall: 0, wheels: 0, gear: [0, 0, 0], thrust: 0, power: 0, wind: [0, 0, 0], slip: 0, up: type.gear.folds && speed > 30, skin: null, skim: false };
  }

  /** Everything needed to fly on from here later. Never taken in the middle of a tumble. */
  save() { const { s, t, h, hit, hits, getup, righting, thrust, stab, soak, core, left } = this; return { s, t: { ...t, skin: null as Skin | null }, h, hit, hits, getup, righting, thrust, stab, soak, core, left }; }
  load(from: ReturnType<Aircraft['save']>): void { Object.assign(this, structuredClone(from)); }

  /** Weight right now, in kilograms. Burning fuel makes it lighter. */
  get mass(): number { return this.type.mass * (1 + 0.03 * this.h.ice) - (this.type.fuel ?? 0) + this.s.fuel; }

  /**
   * Balances the aircraft for a start in the air: finds the pitch, trim and power that hold this speed along a path of
   * `climb` radians, so it flies on by itself until someone touches the controls. Returns the trim and power it found.
   */
  settle(climb: number, flaps: number): { trim: number; throttle: number } {
    const S = this.type, { lat, lon, h } = this.t.lla, ned = nedBasis(lat, lon), up = scale(ned.d, -1), { hdg } = eulerFrom(this.s.q, ned), V = len(this.s.vel), ahead = add(scale(ned.n, Math.cos(hdg)), ned.e, Math.sin(hdg));
    const vel = add(scale(ahead, V * Math.cos(climb)), up, V * Math.sin(climb)), lift = add(scale(up, Math.cos(climb)), ahead, -Math.sin(climb)), open: World = { ground: () => -1e5, paved: () => false, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) }, dt = 1 / 120, { fuel } = this.s;
    const c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0.5, flaps, brake: 0, trim: 0 }; let pitch = climb + 0.03; this.s.flaps = S.flapSteps[flaps] * DEG; const { pos } = this.s;
    for (let i = 0; i < 2400; i++) {
      this.s.pos = pos; this.s.vel = vel; this.s.w = [0, 0, 0]; this.s.q = attitude(lat, lon, hdg, pitch, 0); this.sub(dt, c, open); const a = scale(sub(this.s.vel, vel), 1 / dt);
      pitch = clamp(pitch - dot(a, lift) * 0.0008, climb - 0.2, climb + 0.24); c.trim = clamp(c.trim - (this.s.w[1] / dt) * 0.004, -1, 1); c.throttle = clamp(c.throttle - (dot(a, vel) / V) * 0.002, 0, 1);
    }
    this.s.pos = pos; this.s.vel = vel; this.s.w = [0, 0, 0]; this.s.q = attitude(lat, lon, hdg, pitch, 0); this.t.lla = { lat, lon, h }; this.t.ned = ned; this.t.vs = V * Math.sin(climb); this.s.fuel = fuel; this.t.burner = 0; this.soak = 0; this.t.hot = false; return { trim: c.trim, throttle: c.throttle };
  }

  step(dt: number, c: Controls, world: World): void {
    if (this.lost === 'land') { this.s.rpm = 0; return; } if (this.lost || this.afloat) { this.float(dt, world); return; }
    const n = this.t.agl < this.type.gear.z + 2.7 ? 4 : 1;
    const had = this.s.fuel; this.choke(dt); for (let i = 0; i < n; i++) this.sub(dt / n, c, world);
    const { t, s, h, type: S } = this; if (this.thirst !== 1) s.fuel = Math.max(0, had - (had - s.fuel) * this.thirst); if (t.agl > 30) this.left = true;
    // Back on the ground and standing still, the tanks are filled up again.
    if (S.fuel && this.fills && this.left && t.wheels === 3 && len(s.vel) < 1 && c.throttle < 0.05) s.fuel = Math.min(S.fuel, s.fuel + S.fuel * 0.02 * dt);
    const full = S.fuel ?? 0, out = Math.min(s.fuel, (h.leak && t.wheels < 2 ? full * 0.0028 * dt : 0) + (this.dump && !t.wheels ? Math.min(full * 0.009 * dt, Math.max(0, s.fuel - full * 0.25)) : 0)); s.fuel -= out; this.spilt += out; if (this.dump && (t.wheels || s.fuel <= full * 0.25)) this.dump = false;
    h.hot *= 1 - dt / (t.wheels ? 240 : t.up ? 200 : 60); if (h.hot > 1.35) { h.hot = 1; if (!h.burst[1] && !h.burst[2]) fail(h, S, 'tyre', s.w[2] > 0 ? 0.9 : 0.1); }
    // Pulling hard can shake a stuck wheel loose, which is what pilots really try.
    if (!h.gear && h.hydraulics && t.up && t.g > (S.deck ? 1.6 : 2.2)) h.gear = true;
    if (this.wears && this.tumble <= 0) wear(h, S, { kt: t.ias / 0.5144, mach: t.mach, g: t.g, flaps: s.flaps, wheels: t.wheels, work: S.engine.kind === 'jet' ? 0 : clamp(t.power / (S.engine.kind === 'fixed' ? S.engine.maxTorque * 283 : S.engine.watts), 0, 1.1) }, dt, Math.abs(Math.sin(s.pos[0] * 12.9 + t.tas)));
  }

  /** With less than a minute left the pumps suck in air now and then, more and more often. */
  private choke(dt: number): void {
    const { type: S, s } = this, secs = S.fuel ? s.fuel / ((S.fuel / (S.hours * 3600)) * this.thirst) : 1e9; if (!this.coughs || this.off || s.fuel <= 0 || secs > 50) { this.feed = 1; return; }
    const g = (this.gulp += dt); this.feed = Math.sin(g * 2.1) + Math.sin(g * 4.9 + 1) + 0.7 * Math.sin(g * 0.8) > lerp(0.3, 1.7, secs / 50) ? 0.06 : 1;
  }

  private sub(dt: number, c: Controls, world: World): void {
    if (this.tumble > 0) { this.roll(dt, world); return; }
    const s = this.s, t = this.t, S = this.type, K = this.f, H = this.h, mass = this.mass, stiff = Math.min(1, (S.stiff / Math.max(t.ias, 1)) ** 2);
    // Control surfaces move at a finite speed, like real linkages.
    const drive = (now: number, to: number, rate: number) => now + clamp(to - now, -rate * H.quick * dt, rate * H.quick * dt), part = H.controls;
    const el = clamp(c.elevator + (S.stab ? 0 : c.trim * 0.45), -1, 1); if (S.stab) this.stab = drive(this.stab, clamp(c.trim, -1, 1) * S.stab * DEG, 2.5 * DEG);
    s.aileron = drive(s.aileron, clamp(c.aileron, -1, 1) * part * S.throw.aileron * Math.sqrt(stiff), 2.2);
    s.elevator = drive(s.elevator, (el > 0 ? el * S.throw.elevatorUp : el * S.throw.elevatorDown) * stiff * (0.4 + 0.6 * part), 2.2);
    s.rudder = drive(s.rudder, clamp(c.rudder, -1, 1) * part * S.throw.rudder * stiff, 2.2);
    // Flown too fast for them, the flaps fold away by themselves and come back out as you slow down. Speed never jams them.
    if (H.flaps) s.flaps = drive(s.flaps, this.t.ias / 0.5144 > S.limits[2] * 1.02 ? 0 : S.flapSteps[clamp(Math.round(c.flaps), 0, 3)] * DEG, 6 * DEG);

    const lla = ecefToLla(s.pos), ned = nedBasis(lla.lat, lla.lon), up = scale(ned.d, -1), m = qToMat(s.q), gh = world.ground(lla.lat, lla.lon), agl = lla.h - gh, near = agl < Math.max(12, S.size * 8);
    const air = world.air(lla, agl, dt, t.tas), rho = airDensity(lla.h) * (air.thin ?? 1), v = toBody(m, sub(s.vel, air.wind)), V = Math.max(len(v), 0.1), q = 0.5 * rho * V * V;
    const w: V3 = [s.w[0] + air.gustRoll, s.w[1], s.w[2]];
    const alpha = Math.atan2(v[2], Math.max(v[0], 0.1)), beta = Math.asin(clamp(v[1] / V, -1, 1));
    const F: V3 = [0, 0, 0], M: V3 = [0, 0, 0];
    const push = (r: V3, x: number, y: number, z: number) => { F[0] += x; F[1] += y; F[2] += z; M[0] += r[1] * z - r[2] * y; M[1] += r[2] * x - r[0] * z; M[2] += r[0] * y - r[1] * x; };

    const E = S.engine, V0 = Math.max(v[0], 0), thin = rho / 1.225, disc = (Math.PI / 4) * E.diameter ** 2, dry = !!S.fuel && s.fuel <= 0, throttle = Math.min(clamp(c.throttle, 0, 1), dry && this.limp ? 0.6 : 1), fed = !this.off && (!dry || this.limp) ? 1 : 0, pw = fed * H.power[0] * (1 - 0.6 * H.carb) * this.feed; let T = 0, Qp = 0, slip = 0;
    if (E.kind === 'fixed') {
      // Fixed-pitch propeller: torque balance sets the revs, blade tables set the thrust.
      const rps = Math.max(s.rpm / 60, 0.5), J = clamp(V0 / (rps * E.diameter), 0, 1.6), d4 = E.diameter ** 4;
      const CT = Math.max(0.105 - 0.035 * J - 0.06 * J * J, -0.04), CP = Math.max(0.072 - 0.02 * J - 0.022 * J * J, 0.006);
      T = CT * rho * rps * rps * d4; Qp = (CP / (2 * Math.PI)) * rho * rps * rps * d4 * E.diameter;
      const breathe = 1.132 * thin - 0.132, open = 0.11 + 0.89 * throttle, rp = s.rpm / 2700;
      const Qe = E.maxTorque * breathe * open * clamp(1.12 - 0.12 * rp * rp, 0.4, 1.12) * (s.rpm > 2750 ? Math.max(0, 1 - (s.rpm - 2750) / 120) : 1) * (open < 0.3 ? clamp(1.6 - rp, 0.4, 1.3) : 1) * pw - E.friction;
      s.rpm = clamp(s.rpm + ((Qe - Qp) / E.inertia) * dt * (30 / Math.PI), this.off ? 0 : Math.min(450, s.rpm + 500 * dt), 3000); t.power = (Qe * s.rpm * Math.PI) / 30; s.fuel = Math.max(0, s.fuel - (Math.max(0, t.power) * 7.8e-8 + 4e-4) * fed * dt);
    } else if (E.kind === 'governed') {
      // Governed propeller: the blades change pitch to hold the revs, so thrust follows engine power and airspeed.
      s.rpm += ((pw > 0.05 ? 750 + 1950 * Math.min(1, throttle * 1.5) : Math.min(1500, V0 * 22)) - s.rpm) * Math.min(1, dt * (this.off ? 0.8 : 2.2));
      const P = E.watts * (1.132 * thin - 0.132) * Math.max(0, throttle * 1.04 - 0.02) * Math.min(1, s.rpm / 2500) * pw, useful = P * lerp(0.6, 0.83, clamp(V0 / 45, 0, 1));
      T = this.thrust; for (let i = 0; i < 2; i++) T = 0.5 * T + (0.5 * useful) / (V0 / 2 + Math.sqrt((V0 * V0) / 4 + Math.max(T, 20) / (2 * rho * disc)));
      this.thrust = T; Qp = (P * 9.55) / Math.max(s.rpm, 500); T -= 0.5 * rho * V0 * V0 * 0.09 * (1 - throttle * pw); t.power = P; s.fuel = Math.max(0, s.fuel - (P * 7.8e-8 + 4e-4) * fed * dt);
    } else if (E.wet) {
      // Fighter engine: nine tenths of the lever is dry power, the last tenth lights the afterburner. Air rammed in at speed adds thrust.
      const N = s.rpm / 3000, lever = fed * Math.min(1, throttle / 0.9), mach = t.mach, ram = clamp(1 - (mach - 1.92) * 3, 0, 1) * thin ** 0.75;
      s.rpm += (3000 * (pw > 0.05 ? 0.3 + 0.7 * lever * (0.5 + 0.5 * pw) : this.off ? 0 : 0.12) - s.rpm) * Math.min(1, dt * (0.7 + N * 1.5)); const share = Math.max(0, (s.rpm / 3000 - 0.24) / 0.76) ** 1.7;
      const light = throttle > 0.93 && s.rpm > 2700 && pw > 0.9 && !t.hot && s.fuel > (S.fuel ?? 0) * 0.12 ? lerp(0.4, 1, (throttle - 0.93) / 0.07) : 0; t.burner += clamp(light - t.burner, -3.5 * dt, 1.8 * dt);
      const mil = E.newtons * share * (1 - 0.25 * mach + 0.2 * mach * mach), wet = E.wet * (1 + 0.12 * mach + 0.2 * mach * mach); T = Math.max(0, lerp(mil, wet, t.burner) * ram); t.power = T * V0;
      // About 23 grams of fuel a second for each kilonewton of dry thrust, and more than twice that with the afterburner.
      s.fuel = Math.max(0, s.fuel - (lerp(0.0228, 0.055, t.burner) * (T / 1000) + 0.09 * fed) * dt);
      this.core += (380 + 340 * share - this.core) * Math.min(1, dt / 5); this.soak += (190 * t.burner - this.soak) * Math.min(1, dt / (t.burner > 0.1 ? 110 : 45)); t.heat = this.core + this.soak; t.hot = this.soak > (t.hot ? 60 : 140);
    } else {
      // Jet: slow to spool up, and thinner air means less thrust. Revs stand in for spool speed.
      const N = s.rpm / 3000; s.rpm += (3000 * (fed ? 0.3 + 0.7 * throttle * this.feed : this.off ? 0 : 0.12) - s.rpm) * Math.min(1, dt * (0.35 + N * 0.9)); const share = Math.max(0, (s.rpm / 3000 - 0.24) / 0.76) ** 1.7;
      // An engine built for supersonic flight gains thrust from the air rammed into it.
      T = E.newtons * thin ** 0.8 * share * Math.max(0.2, 1 - E.fade * V0) * (S.mmo ? 1 + 0.75 * Math.min(t.mach, 2.1) ** 2 : 1); t.power = T * V0; s.fuel = Math.max(0, s.fuel - ((T / 1000) * 0.0165 * (H.power[0] + H.power[1]) * 0.5 + 0.1) * fed * dt);
    }
    // Two engines push from their own places, so losing one also swings the nose.
    if (E.kind === 'jet' && E.pods) { const gone = -0.1 * rho * V0 * V0 * disc; let sum = 0; for (const [i, y] of [-E.pods.y, E.pods.y].entries()) { const Ti = H.power[i] > 0 ? (T / 2) * H.power[i] : gone; sum += Ti; push([E.x, y, E.pods.z * 0.4], Ti, 0, 0); } T = sum; } else push([E.x, 0, 0], T, 0, 0); if (E.kind !== 'jet') { M[0] -= Qp * TWIST; M[2] -= T * 0.35 * TWIST * alpha; slip = Math.max(0, Math.sqrt(V0 ** 2 + (2 * Math.max(T, 0)) / (rho * disc)) - V0); }

    // Wing and tail strips.
    const phi = groundEffect((agl + 0.02 - K.lastWing.r[2]) / K.span), ind = phi / (Math.PI * K.aspect * S.oswald);
    let lift = 0, stalled = 0, eps = 0; const mach = V / soundSpeed(lla.h), fast = S.combat ? smoothstep(0.92, 1.25, mach) : 0;
    for (const k of K.strips) {
      const r = k.r, blow = slip * k.wash;
      let vx = v[0] + w[1] * r[2] - w[2] * r[1] + blow, vy = v[1] + w[2] * r[0] - w[0] * r[2], vz = v[2] + w[0] * r[1] - w[1] * r[0];
      if (k.kind === 1) vz -= eps * Math.max(vx, 0);
      if (k.kind === 2) vy -= slip * 0.1 * TWIST * k.wash;
      const u = vx * k.c[0] + vy * k.c[1] + vz * k.c[2], wn = -(vx * k.n[0] + vy * k.n[1] + vz * k.n[2]), v2 = u * u + wn * wn;
      if (v2 < 0.01) continue;
      const a = Math.atan2(wn, u), qs = 0.5 * rho * v2 * k.s;
      let shift = 0, drag = 0.02 * H.ice, cm = 0, hi = k.hi - (k.kind ? 0 : 0.09 * H.ice), slope = k.slope;
      if (k.kind === 0) {
        slope = (k.slope / (1 + k.slope * ind)) * (1 - 0.1 * H.ice) * (1 - H.torn[k.r[1] < 0 ? 0 : 1]); const f = s.flaps * k.flap, al = -s.aileron * k.ail;
        shift = (0.5 - (S.slats ?? 0)) * f + 0.42 * al * (al < 0 ? 1.12 : 0.88); drag += 0.055 * (k.flap ? 1 : 0) * (s.flaps / 0.5585) ** 1.5 + 0.02 * Math.abs(al); hi += (S.slats ?? 0) * s.flaps - 0.06 * f; cm = -0.045 - 0.17 * f;
      } else if (k.kind === 1) shift = -(S.combat ? 0.95 : 0.52) * s.elevator - this.stab; else shift = -0.55 * s.rudder;
      const att = 1 / ((1 + Math.exp((a - hi) / 0.024)) * (1 + Math.exp((k.lo - a) / 0.024))), sa = Math.sin(a), ca = Math.cos(a);
      const lin = slope * (1 - 0.22 * fast) * (a - k.a0 + shift), cl = att * lin + (1 - att) * 1.05 * Math.sin(2 * a);
      const di = k.kind === 0 ? cl * cl * ind : (cl * cl) / (Math.PI * 3.2), cd = k.cd0 + drag + att * di + 0.0035 * cl * cl + (1 - att) * 1.7 * sa * sa;
      const L = qs * cl, D = qs * cd, fn = L * ca + D * sa, fc = L * sa - D * ca;
      push(r, k.n[0] * fn + k.c[0] * fc, k.n[1] * fn + k.c[1] * fc, k.n[2] * fn + k.c[2] * fc);
      if (k.kind === 0) {
        M[1] += qs * k.chord * (cm - (1 - att) * 0.16 * sa); lift += cl * k.s; stalled += (1 - att) * k.s;
        if (k === K.lastWing) eps = clamp((lift / K.area) * (2 / (Math.PI * K.aspect)) * 0.95 * phi, -0.1, 0.12);
      }
    }
    // Fuselage, canopy and wheels.
    // Close to the speed of sound shock waves form: drag jumps, and the lift moves back, which makes the nose heavy.
    s.airbrake = S.combat ? drive(s.airbrake, t.wheels ? 0 : c.brake, 1.6) : 0;
    const shock = S.wave ? (S.wave * smoothstep(0.86, 1.07, mach) * (1 - 0.32 * clamp((mach - 1.1) / 0.9, 0, 1))) / S.drag : mach > 0.6 ? 45 * (mach - 0.6) ** 2 : 0;
    push([0, 0, S.combat ? 0 : 0.12], -0.5 * rho * v[0] * Math.abs(v[0]) * S.drag * (1 + shock + (S.gear.folds && !t.up ? 0.9 : 0) + 4 * s.airbrake + H.drag), 0, 0); if (fast) M[1] -= q * K.chord * lift * 0.1 * fast;
    if (S.gear.folds && H.gear) { const kt = t.ias / 0.5144; if (t.up) t.up = !(c.flaps >= 2 && kt < S.limits[2]) && !(agl < 40 && t.vs < 0) && !(agl < 400 && t.vs < -0.5 && kt < S.rotate * 1.3); else t.up = agl > S.gear.z + 12 && !(c.flaps >= 2 && kt < S.limits[2]) && (t.vs > 1 || kt > S.rotate * 1.5); }
    const big = S.size * S.size; push([-0.35 * S.size, 0, 0], 0, -0.5 * rho * V * v[1] * 2.6 * big, -0.5 * rho * V * v[2] * 1.1 * big);
    M[1] += q * K.area * K.chord * 0.22 * clamp(alpha, -0.4, 0.4); M[2] -= q * K.area * K.span * 0.028 * clamp(beta, -0.4, 0.4);
    M[0] -= q * K.area * K.span * 0.02 * beta;

    // Ground contact.
    let wheels = 0; t.skim = false; const load: V3 = [F[0] / mass, F[1] / mass, F[2] / mass], under = near ? world.skin?.(lla.lat, lla.lon) ?? (world.paved(lla.lat, lla.lon) ? DRY : GRASS) : GRASS;
    if (near && under.deep) { t.skin = null; t.gear[0] = t.gear[1] = t.gear[2] = 0; this.righting = 0; if (this.wade(dt, up, m, agl)) return; }
    else if (near) {
      const dN = 3 / 6371000, hN = world.ground(lla.lat + dN, lla.lon) - gh, hE = world.ground(lla.lat, lla.lon + dN / Math.max(0.05, Math.cos(lla.lat))) - gh;
      let nw = add(add(up, ned.n, -hN / 3), ned.e, -hE / 3); nw = scale(nw, 1 / len(nw));
      // Never let the ground close over the aircraft, whether it dived in or sharper terrain loaded underneath.
      let h0 = agl * dot(up, nw); const floor = S.gear.z * 0.26; if (h0 < floor) { s.pos = add(s.pos, nw, floor - h0); h0 = floor; this.righting = 1.5; }
      const n = toBody(m, nw);
      if (this.getup > 0) { this.getup -= dt; const over = -dot(s.vel, nw) - 4.5; if (over > 0) s.vel = add(s.vel, nw, over); if (n[2] < 0.97) this.righting = Math.max(this.righting, 0.3); else if (t.wheels > 1) this.getup = 0; }
      const vg = toBody(m, s.vel), fall = -dot(vg, n), skin = under, paved = skin.paved, psi = S.gear.psi, X = lla.lat * 6371000, Y = lla.lon * 6371000 * Math.cos(lla.lat); t.skin = skin;
      for (let i = 0; i < 3; i++) {
        const W = K.wheels[i], spot = skin.rough ? toWorld(m, W.r) : ned.d, gap = h0 + dot(W.r, n) - bumpAt(X + dot(spot, ned.n), Y + dot(spot, ned.e), skin.rough);
        t.gear[i] = 0; if (gap >= 0 || t.up) continue;
        const pen = -gap, vp = add(vg, cross(s.w, W.r)), sink = -dot(vp, n);
        if (fall > 5.2 && !(this.righting > 0 && fall < 7)) { this.knock(fall, nw, up, add(s.pos, toWorld(m, W.r)), fall < 9 ? 1 : 0); return; }
        const N = Math.max(0, W.k * pen + W.c * Math.min(sink, 6) + (pen > 0.2 ? 400000 * Math.max(1, S.mass / 1000) * (pen - 0.2) : 0)); wheels++; t.gear[i] = Math.min(pen, 0.22);
        const tw = S.gear.nose < 0, steer = i === 0 ? c.rudder * wheelTurn(V) * (tw ? -1 : 1) : 0;
        let f: V3 = [Math.cos(steer), Math.sin(steer), 0]; f = add(f, n, -dot(f, n)); f = scale(f, 1 / len(f));
        const side = cross(n, f), vf = dot(vp, f), vs = dot(vp, side), sat = (x: number) => clamp(x, -1, 1);
        const go = Math.abs(vf), skim = skims(skin, go, psi), flat = H.burst[i], mu = grip(skin, go, psi) * (flat ? 0.5 : 1), roll = (flat ? 0.13 : paved ? 0.016 : 0.055) * N, brake = i ? c.brake * mu * (tw ? 0.35 : S.combat ? 0.5 : 0.8) * (flat ? 0.4 : 1) * H.brakes * (1 - 0.5 * smoothstep(0.95, 1.3, H.hot)) * N : 0; H.hot += (brake * go * dt) / (0.5 * S.mass * (S.rotate * 0.643) ** 2);
        const fx = -(roll + brake + splash(skin, go, 0.15 * (i ? S.gear.tyre : S.gear.noseTyre) * (S.gear.twin ? 1.7 : 1)) * (skim ? 0.6 : 1)) * sat(vf / 0.3), fy = -mu * N * sat(vs / Math.max(0.09 * Math.abs(vf), 0.3));
        const r: V3 = [W.r[0], W.r[1], W.r[2] - pen];
        if (i && skim) t.skim = true; push(r, n[0] * N + f[0] * fx + side[0] * fy, n[1] * N + f[1] * fx + side[1] * fy, n[2] * N + f[2] * fx + side[2] * fy);
      }
      // An engine only pulls forwards, so going back is a push from outside, like the ground crew's tug. It never pushes hard enough to tip the aircraft.
      if (c.push && wheels > 1) push([0, 0, 0], mass * clamp((-c.push * BACK_SPEED - vg[0]) * 6, -1.4, 1.4), 0, 0);
      // Body contact: hold the lowest point on the surface, so a wingtip can act as the pivot while it rolls upright.
      let deep = 0, low: V3 = [0, 0, 0]; for (const r of K.hull) { const d = -(h0 + dot(r, n)); if (d > deep) { deep = d; low = r; } } this.scrape = null;
      if (deep > 0) {
        const at = add(s.pos, toWorld(m, low)), settling = this.righting > 0 || this.getup > 0; this.righting = 1.5; if (fall > (settling ? 7 : 2.5)) { this.knock(fall, nw, up, at, 0); return; }
        const down = Math.min(0, dot(s.vel, nw)), flat = add(s.vel, nw, -down), sp = len(flat); this.scrape = { at, speed: sp };
        s.vel = scale(flat, Math.max(0, 1 - (5 * dt) / Math.max(sp, 0.01))); s.pos = add(s.pos, nw, Math.min(deep, 25 * dt));
      }
      if (this.righting > 0) {
        // Roll upright about the shortest way; flat on its back there is no shortest way, so pick the roll axis.
        this.righting -= dt; const turn: V3 = n[2] > 0.9 ? [1.2, 0, 0] : [n[1], -n[0], 0], k = Math.min(1, dt * 9), rate = 3 / Math.sqrt(Math.max(1, S.size));
        s.w = [lerp(s.w[0], turn[0] * rate, k), lerp(s.w[1], turn[1] * rate, k), lerp(s.w[2], 0, k)];
      }
    } else { t.skin = null; t.gear[0] = t.gear[1] = t.gear[2] = 0; this.scrape = null; this.getup = 0; }

    // Integrate: velocities first, then positions, which keeps energy steady at this step size.
    const a = toWorld(m, scale(F, 1 / mass)), I = S.inertia;
    s.vel = add(add(s.vel, a, dt), ned.d, G * dt); s.pos = add(s.pos, s.vel, dt);
    const wx = s.w[0], wy = s.w[1], wz = s.w[2];
    s.w = [wx + ((M[0] - (I[2] - I[1]) * wy * wz) / I[0]) * dt, wy + ((M[1] - (I[0] - I[2]) * wz * wx) / I[1]) * dt, wz + ((M[2] - (I[1] - I[0]) * wx * wy) / I[2]) * dt];
    const [p, qq, r] = s.w, [Q0, Q1, Q2, Q3] = s.q, h = dt / 2;
    s.q = qnorm([Q0 + (-Q1 * p - Q2 * qq - Q3 * r) * h, Q1 + (Q0 * p + Q2 * r - Q3 * qq) * h, Q2 + (Q0 * qq - Q1 * r + Q3 * p) * h, Q3 + (Q0 * r + Q1 * qq - Q2 * p) * h]);

    t.lla = lla; t.ned = ned; t.tas = V; t.ias = V * Math.sqrt(rho / 1.225); t.alpha = alpha; t.beta = beta; t.agl = agl; t.vs = -dot(s.vel, ned.d);
    t.mach = mach; t.g = lerp(t.g, -(near ? F[2] / mass : load[2]) / G, Math.min(1, dt * 12)); t.slip = lerp(t.slip, F[1] / mass / G, Math.min(1, dt * 6)); t.stall = stalled / K.area; t.wheels = wheels; t.thrust = T; t.wind = air.wind;
  }

  /** Takes the speed out of an impact. On gentle ground the aircraft tumbles or slides; off a steep face it glances away and keeps flying. */
  private knock(speed: number, normal: V3, up: V3, at: V3, soft: number, worst = false): void {
    const s = this.s, S = this.type, { ned, lla } = this.t, down = dot(s.vel, normal), flat = add(s.vel, normal, -down), rise = dot(normal, up), go = len(s.vel), e = eulerFrom(s.q, ned), steep = rise <= 0.94, tier = soft ? 1 : worst || speed > 13 || (steep && speed > 8) || (speed > 7 && go > S.limits[1] * 0.8) ? 3 : 2;
    this.hit = Math.max(this.hit, speed); this.hits++; if (!this.impact || tier >= this.impact.tier) this.impact = { tier, at, vel: s.vel, up, sink: Math.max(0, -dot(s.vel, up)), ias: this.t.ias, angle: Math.asin(clamp(speed / Math.max(go, 0.1), 0, 1)), bank: e.roll, steep };
    if (!steep) {
      const keep = soft ? 1 : clamp(1 - speed / 40, 0.3, 0.9), side = Math.abs(e.roll) > 0.05 ? Math.sign(e.roll) : 1, slow = 1 / Math.sqrt(S.size);
      s.vel = add(scale(flat, keep), normal, soft ? Math.max(down, -0.8) : Math.min(speed * 0.3, tier === 3 ? 6 : 2)); if (soft) { s.w = scale(s.w, 0.3); return; }
      this.tumble = tier === 3 ? 1.9 : 0.8; s.w = tier === 3 ? [side * 4.2 * slow, -1.6 * slow, side * 2.4 * slow] : [side * 1.6 * slow, -0.3 * slow, side * 1.5 * slow]; return;
    }
    const out = scale(add(normal, up, -rise), 1 / Math.sqrt(1 - rise * rise)); let along = cross(up, out); if (dot(along, s.vel) < 0) along = scale(along, -1);
    const dir = add(scale(out, 0.8), along, 0.6), v = Math.max(go * 0.75, S.limits[1] * 0.66);
    s.pos = add(s.pos, normal, S.wing.half * 1.1); s.vel = add(scale(dir, v), up, 3); s.w = [0, 0, 0]; s.q = attitude(lla.lat, lla.lon, Math.atan2(dot(dir, ned.e), dot(dir, ned.n)), 4 * DEG, 0); this.righting = this.getup = 0;
  }

  /** Meets open water. Flat and slow it skims, throws up spray and slows down, and until then it can still climb away. Falling, nose first or with a wing low it breaks up. True for that last one. */
  private wade(dt: number, up: V3, m: [V3, V3, V3], h: number): boolean {
    const s = this.s, n = toBody(m, up), dip = (r: V3) => -(h + dot(r, n)); this.scrape = null; let deep = 0, low: V3 = [0, 0, 0]; for (const r of this.f.hull) { const d = dip(r); if (d > deep) { deep = d; low = r; } }
    const legs = !this.t.up && this.f.wheels.some((w) => dip(w.r) > 0); this.getup = Math.max(0, this.getup - dt); if (!deep && !legs) return false;
    const fall = -dot(s.vel, up), flat = add(s.vel, up, fall), go = len(flat), e = eulerFrom(s.q, this.t.ned), at = add(s.pos, toWorld(m, low));
    if (deep && !this.getup && (fall > 4.2 || (go > 12 && (Math.abs(e.roll) > 17 * DEG || e.pitch < -6 * DEG)))) { this.knock(fall, up, up, at, 0, true); return true; }
    const wet = clamp(deep / 0.25, 0, 1), slow = Math.min(8, wet * (1.2 + 0.0035 * go * go) + (legs ? 1.5 : 0)), k = Math.min(1, dt * 5 * wet);
    s.vel = add(scale(flat, Math.max(0, 1 - (slow * dt) / Math.max(go, 0.01))), up, -fall + clamp(deep * 45 + (deep ? fall * 7 : 0), 0, 45) * dt); s.w = [lerp(s.w[0], -e.roll * 1.5, k), lerp(s.w[1], (0.05 - e.pitch) * 1.5, k), lerp(s.w[2], 0, k * 0.5)];
    if (deep) this.scrape = { at, speed: go }; if (deep && go < 13) { this.afloat = true; this.course = e.hdg; } return false;
  }
  /** Too slow to fly: it rides on the water, fills up and goes under, nose first. After a gentle landing that takes most of a minute, after a hard hit some seconds. */
  private float(dt: number, world: World): void {
    const s = this.s, S = this.type, hard = this.lost === 'water', lla = ecefToLla(s.pos), ned = nedBasis(lla.lat, lla.lon), up = scale(ned.d, -1), h = lla.h - world.ground(lla.lat, lla.lon), wide = Math.max(...S.body.map((b) => b[1])), was = this.flood;
    this.flood = Math.min(1, was + dt / (hard ? 11 : 52)); const sunk = smoothstep(0.35, 1, this.flood), beat = Math.sin(this.flood * (hard ? 11 : 52) * 1.3) * (1 - sunk);
    const to = lerp(wide * 0.4 + 0.05 * wide * beat, -Math.max(S.wing.half, S.body[0][0]) * 0.8 - S.fin.h - wide, sunk ** 1.6), rise = dot(s.vel, up), flat = add(s.vel, up, -rise), k = 1 - Math.exp(-dt * (hard ? 1.6 : 0.9));
    s.vel = add(scale(flat, Math.exp(-dt * (hard ? 1.6 : 0.45))), up, rise + ((to - h) * 3 - rise * 2.6) * dt); s.pos = add(s.pos, s.vel, dt); s.w = [0, 0, 0];
    s.q = qslerp(s.q, attitude(lla.lat, lla.lon, this.course, hard ? lerp(-0.12, -0.95, sunk) : lerp(0.04, -0.42, sunk), 0.025 * beat + 0.14 * sunk), k); s.rpm *= Math.exp(-dt * 1.5); this.scrape = null; this.idle(lla, ned, h);
  }
  /** Ends this aircraft where it is: `at` is the place on a steep slope it flew into. */
  lose(on: 'land' | 'water', at = this.s.pos): void {
    const s = this.s, up = scale(this.t.ned.d, -1), flat = add(s.vel, up, -dot(s.vel, up)); this.lost = on; this.course = eulerFrom(s.q, this.t.ned).hdg; this.flood = on === 'water' ? 0.15 : 0; this.tumble = this.righting = this.getup = 0; this.scrape = null; s.pos = at; s.vel = on === 'water' ? scale(flat, 0.25) : [0, 0, 0]; s.w = [0, 0, 0]; s.rpm = 0;
    const lla = ecefToLla(at); this.idle(lla, nedBasis(lla.lat, lla.lon), Math.max(0, this.t.agl)); this.t.tas = this.t.ias = this.t.vs = 0;
  }
  /** What the instruments show while nothing flies. */
  private idle(lla: Lla, ned: Ned, agl: number): void {
    const t = this.t, s = this.s; t.burner = 0; t.mach = len(s.vel) / soundSpeed(lla.h); s.airbrake = 0; t.lla = lla; t.ned = ned; t.agl = agl; t.vs = -dot(s.vel, ned.d); t.tas = t.ias = len(s.vel); t.wheels = 0; t.skin = null; t.skim = false; t.gear = [0, 0, 0]; t.stall = 0; t.alpha = t.beta = t.slip = 0; t.g = 1;
  }

  /** Hit by another aircraft in the air, or fast on the ground: thrown off, spinning, with dead engines. */
  struck(at: V3, away: V3, speed: number): Impact {
    const s = this.s, up = scale(this.t.ned.d, -1), slow = 1 / Math.sqrt(this.type.size), k = clamp(speed / 60, 0.4, 1.5), side = dot(cross(this.t.ned.n, away), up) > 0 ? 1 : -1, e = eulerFrom(s.q, this.t.ned), was = s.vel; this.hit = Math.max(this.hit, speed); this.hits++;
    s.vel = add(scale(s.vel, 0.72), away, Math.min(9, speed * 0.2)); s.w = [side * 3.6 * k * slow, -0.9 * k * slow, side * 2.2 * k * slow]; this.tumble = 2.4; this.righting = 0; this.h.power = [0, 0]; this.h.controls = Math.min(this.h.controls, 0.55);
    return { tier: 3, at, vel: was, up, sink: Math.max(0, -dot(was, up)), ias: this.t.ias, angle: 0, bank: e.roll, steep: false };
  }
  /** A slow knock against something solid on the ground: moved out of it, and stopped in that direction. True the first time. */
  bumped(away: V3, deep: number, speed: number): boolean {
    const s = this.s, up = scale(this.t.ned.d, -1), flat = norm(add(away, up, -dot(away, up))), into = dot(s.vel, flat), fresh = into < -0.4; s.pos = add(s.pos, flat, Math.min(deep, 0.4)); if (into < 0) s.vel = add(s.vel, flat, -into * 1.15); s.vel = scale(s.vel, 0.6); if (fresh) { this.hit = Math.max(this.hit, speed); this.hits++; } return fresh;
  }

  /** Out of control after a hit: gravity, bounces and spin only. */
  private roll(dt: number, world: World): void {
    const s = this.s, t = this.t, lla = ecefToLla(s.pos), ned = nedBasis(lla.lat, lla.lon), up = scale(ned.d, -1), m = qToMat(s.q), agl = lla.h - world.ground(lla.lat, lla.lon), n = toBody(m, up); this.tumble -= dt;
    let deep = 0, low: V3 = [0, 0, 0]; for (const r of this.f.hull) { const d = -(agl + dot(r, n)); if (d > deep) { deep = d; low = r; } }
    this.scrape = null; const down = dot(s.vel, up), flat = add(s.vel, up, -down);
    // Falling out of the sky is a new crash, bouncing along the ground is not.
    if (deep > 0 && down < -13) this.impact = { tier: 3, at: add(s.pos, toWorld(m, low)), vel: s.vel, up, sink: -down, ias: t.ias, angle: Math.asin(clamp(-down / len(s.vel), 0, 1)), bank: eulerFrom(s.q, ned).roll, steep: false };
    if (deep > 0) { const sp = len(flat); s.vel = add(scale(flat, Math.exp(-1.6 * dt)), up, down < 0 ? -down * 0.35 : down); s.pos = add(s.pos, up, Math.min(deep, 25 * dt)); s.w = scale(s.w, Math.exp(-1.2 * dt)); this.scrape = { at: add(s.pos, toWorld(m, low)), speed: sp }; }
    s.vel = add(scale(s.vel, Math.exp(-0.25 * dt)), ned.d, G * dt); s.pos = add(s.pos, s.vel, dt); s.q = spin(s.q, s.w, dt); if (this.tumble <= 0) { this.tumble = 0; this.righting = 1.5; this.getup = 8; s.w = scale(s.w, 0.5); }
    s.rpm = Math.max(this.off ? 0 : 750, s.rpm * Math.exp(-dt)); this.idle(lla, ned, agl);
  }
}
const spin = ([a, b, c, d]: Q4, [p, q, r]: V3, dt: number): Q4 => { const h = dt / 2; return qnorm([a + (-b * p - c * q - d * r) * h, b + (a * p + c * r - d * q) * h, c + (a * q - b * r + d * p) * h, d + (a * r + b * q - c * p) * h]); };

// Wing strips must run before the tail, which needs their downwash.
