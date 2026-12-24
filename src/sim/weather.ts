import { DEG, EARTH_A, add, clamp, nedBasis, scale, smoothstep, wrapPi, type Lla } from './geo.ts';
import type { Air } from './physics.ts';

export interface WeatherSettings {
  fromDeg: number; speedKt: number; gust: number; seed: number;
  /** Thunderstorms around you, 0 to 1. */ storm?: number;
  /** Strength of rising warm air, 0 to 1. It needs sun on dry land. */ lift?: number; /** Cloud base in metres above sea level: warm air rises no further. */ base?: number;
  /** Degrees Celsius at the airfield, and its height. */ warm?: number; field?: number;
}
/** One thunderstorm. It stays where it is, so everybody can go around it. `r` is its radius in metres and `k` its strength. */
export interface Cell { lat: number; lon: number; r: number; k: number }

const GRID = 17000, BUBBLE = 1900;
/** A number from 0 to 1 that depends only on the place, so every pilot meets the same weather. */
const hash = (x: number, y: number, n: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(n, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
const metres = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): [number, number] => [(b.lat - a.lat) * EARTH_A, wrapPi(b.lon - a.lon) * EARTH_A * Math.cos(a.lat)];
/** Places scattered on a grid around a point: `size` metres apart, each with its own random numbers. */
function around(lat: number, lon: number, size: number, reach: number): { lat: number; lon: number; a: number; b: number }[] {
  const out: { lat: number; lon: number; a: number; b: number }[] = [], gy = Math.floor((lat * EARTH_A) / size);
  for (let y = gy - reach; y <= gy + reach; y++) { const k = EARTH_A * Math.cos(((y + 0.5) * size) / EARTH_A), gx = Math.floor((lon * k) / size); for (let x = gx - reach; x <= gx + reach; x++) out.push({ lat: ((y + 0.2 + 0.6 * hash(x, y, 1)) * size) / EARTH_A, lon: ((x + 0.2 + 0.6 * hash(x, y, 2)) * size) / k, a: hash(x, y, 3), b: hash(x, y, 4) }); }
  return out;
}
export function cellsNear(lat: number, lon: number, storm: number): Cell[] {
  return storm < 0.05 ? [] : around(lat, lon, GRID, 2).filter((p) => p.a < 0.2 + 0.6 * storm).map((p) => ({ lat: p.lat, lon: p.lon, r: 2600 + 1800 * p.b, k: clamp(0.45 + 0.55 * storm + 0.25 * (p.b - 0.5), 0.3, 1) }));
}
/** How hard it rains under the storms at a place, 0 to 1. */
export const soak = (cells: Cell[], p: { lat: number; lon: number }): number => cells.reduce((m, c) => { const [n, e] = metres(p, c); return Math.max(m, c.k * smoothstep(c.r, c.r * 0.45, Math.hypot(n, e))); }, 0);

/** Cold air rushing out from under a storm, as metres a second for each metre of distance from its middle. */
const outflow = (c: Cell, d: number, agl: number) => { const D = c.r * 0.42; return d > c.r * 1.7 ? 0 : (c.k * 17 * Math.exp(0.5 * (1 - (d / D) ** 2)) * Math.exp(-Math.max(agl, 0) / 380)) / D; };

/** Wind that grows and turns with height, rolls over hills, breaks into gusts, rises in the sun and falls out of storms. */
export class Weather {
  set: WeatherSettings; cells: Cell[] = [];
  /** Gusts: `raw` wanders at random, `g` follows it smoothly, so the air heaves and never trembles. */ private raw = [0, 0, 0, 0]; private g = [0, 0, 0, 0]; private rng: number; private clock = 0;
  private slopeAt = { lat: 9, lon: 9, n: 0, e: 0 }; private bubbles: { lat: number; lon: number; w: number; r: number }[] = []; private at = { lat: 9, lon: 9, storm: -1, lift: -1 };
  private ground: (lat: number, lon: number) => number;

  constructor(set: WeatherSettings, ground: (lat: number, lon: number) => number) { this.set = set; this.ground = ground; this.rng = set.seed | 0; }

  private rand(): number { this.rng = (this.rng + 0x6d2b79f5) | 0; let t = Math.imul(this.rng ^ (this.rng >>> 15), 1 | this.rng); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  private normal(): number { return (this.rand() + this.rand() + this.rand() + this.rand() - 2) * 1.732; }

  /** The wind on the ground at this moment. It wanders by some degrees and knots, more so on a rough day. Towers and windsocks read this. */
  now(): { from: number; kt: number } {
    const { fromDeg, speedKt, gust } = this.set, t = this.clock; return { from: (fromDeg + gust * (13 * Math.sin(t / 47) + 7 * Math.sin(t / 19 + 2)) + 360) % 360, kt: Math.max(0, speedKt * (1 + gust * (0.2 * Math.sin(t / 31 + 1) + 0.12 * Math.sin(t / 11)))) };
  }
  /** Air temperature at a height, in degrees. */
  temp(h: number): number { return (this.set.warm ?? 15) - 0.0065 * (h - (this.set.field ?? 0)); }

  /** What a tower measures on its field, with whatever a storm close by adds. */
  field(p: { lat: number; lon: number }): { from: number; kt: number } {
    const { from, kt } = this.now(), a = (from + 180) * DEG; let n = Math.cos(a) * kt, e = Math.sin(a) * kt; for (const c of cellsNear(p.lat, p.lon, this.set.storm ?? 0)) { const [dn, de] = metres(c, p), k = outflow(c, Math.hypot(dn, de), 10) / 0.5144; n += dn * k; e += de * k; } return { from: (Math.atan2(-e, -n) / DEG + 360) % 360, kt: Math.hypot(n, e) };
  }
  /** Finds the storms and warm air around a place. Cheap to call often. */
  scan(p: { lat: number; lon: number }): void {
    const storm = this.set.storm ?? 0, lift = this.set.lift ?? 0, [n, e] = metres(this.at, p); if (Math.hypot(n, e) < 400 && storm === this.at.storm && lift === this.at.lift) return;
    this.at = { lat: p.lat, lon: p.lon, storm, lift }; this.cells = cellsNear(p.lat, p.lon, storm);
    this.bubbles = lift < 0.02 ? [] : around(p.lat, p.lon, BUBBLE, 1).filter((b) => b.a < 0.7).map((b) => ({ lat: b.lat, lon: b.lon, w: (1.4 + 2.6 * b.b) * lift, r: 170 + 150 * b.a }));
  }

  air(p: Lla, agl: number, dt: number, tas: number): Air {
    this.clock += dt; this.scan(p); const live = this.now(), b = nedBasis(p.lat, p.lon), ref = live.kt * 0.5144, sp = ref * clamp((Math.max(agl, 1) / 10) ** 0.16, 0.6, 1.9);
    // Away from the ground the wind turns: to the right in the northern half of the world, to the left in the southern half.
    const a = (live.from + 180 + (p.lat < 0 ? -20 : 20) * smoothstep(40, 1100, agl)) * DEG, wn = Math.cos(a) * sp, we = Math.sin(a) * sp;
    if (Math.abs(p.lat - this.slopeAt.lat) + Math.abs(p.lon - this.slopeAt.lon) > 4e-6) {
      const d = 130 / 6371000, c = Math.max(0.05, Math.cos(p.lat));
      this.slopeAt = { lat: p.lat, lon: p.lon, n: (this.ground(p.lat + d, p.lon) - this.ground(p.lat - d, p.lon)) / 260, e: (this.ground(p.lat, p.lon + d / c) - this.ground(p.lat, p.lon - d / c)) / 260 };
    }
    // Air has to follow the hill: upwind faces lift, lee sides sink.
    const ridge = clamp((wn * this.slopeAt.n + we * this.slopeAt.e) * 0.8 * Math.exp(-Math.max(agl, 0) / 320), -7, 7); let up = ridge, on = 0, oe = 0, rough = 0;
    // Thermals: a warm core with gently sinking air around it, up to the cloud base.
    if (this.bubbles.length && p.h - agl > 1.5) { const top = Math.max(500, (this.set.base ?? 1500) - (p.h - agl)), high = smoothstep(20, 260, agl) * (1 - smoothstep(top * 0.85, top * 1.05, agl)); if (high) for (const c of this.bubbles) { const [n, e] = metres(p, c), q = Math.hypot(n, e) / (c.r + 0.08 * agl); if (q < 3) { up += c.w * high * (1.12 * Math.exp(-q * q) - 0.12 * Math.exp(-((q - 1.6) ** 2) * 2)); rough += 0.25 * c.w * high * Math.exp(-((q - 0.9) ** 2) * 4); } } }
    // Storms: a strong updraught aloft, and cold air that falls in the middle and rushes outwards along the ground.
    for (const c of this.cells) {
      const [n, e] = metres(c, p), d = Math.hypot(n, e); if (d > c.r * 1.7) continue; const out = outflow(c, d, agl);
      on += n * out; oe += e * out; up += c.k * (11 * Math.exp(-(((d - 0.35 * c.r) / (0.3 * c.r)) ** 2)) * smoothstep(400, 1600, agl) - 9 * Math.exp(-((d / (0.35 * c.r)) ** 2)) * smoothstep(0, 250, agl) * (1 - smoothstep(800, 1800, agl))); rough += c.k * 3.4 * smoothstep(c.r * 1.4, c.r * 0.5, d);
    }
    const sigma = this.set.gust * (0.3 + 0.085 * ref) * clamp(agl / 60, 0.25, 1) * Math.exp(-Math.max(agl - 900, 0) / 1500) + Math.abs(ridge) * 0.12 + rough * clamp(agl / 60, 0.3, 1);
    // Big slow eddies carry nearly all the energy. The small quick ones average out over a whole wing, so they are left out: `ease` is the time the aircraft takes to feel a gust.
    const slow = Math.max(clamp(agl * 1.5, 120, 600) / Math.max(tas, 8), 2.2), ease = 0.7, k = Math.min(1, dt / slow), f = Math.min(1, dt / ease), s = sigma * Math.sqrt(2 * k * (1 + ease / slow));
    for (let i = 0; i < 4; i++) { this.raw[i] += -this.raw[i] * k + s * this.normal() * [1, 1, 0.8, 0.022][i]; this.g[i] += (this.raw[i] - this.g[i]) * f; }
    const w = add(add(scale(b.n, wn + on + this.g[0]), b.e, we + oe + this.g[1]), b.d, this.g[2] - up);
    // Warm air is thin air: less lift, less thrust and a longer run.
    return { wind: w, gustRoll: this.g[3], thin: 288.15 / (273.15 + (this.set.warm ?? 15)) };
  }
}
export const CALM: WeatherSettings = { fromDeg: 0, speedKt: 0, gust: 0, seed: 1 };
