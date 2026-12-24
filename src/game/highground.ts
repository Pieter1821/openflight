import { EARTH_A, clamp, wrapPi } from '../sim/geo.ts';

export type Ground = (lat: number, lon: number) => number;
export interface Way {
  lat: number; lon: number; /** Height in metres. */ h: number; /** Where the nose points, how far it is banked now, and the speed through the air in m/s. */ hdg: number; bank: number; speed: number; /** Wind blowing towards the north and east, in m/s. */ wind: [number, number];
  /** Climb it can count on, in m/s, its steepest bank, and how fast it rolls, in radians and radians a second. */ climb: number; most: number; roll: number; /** Room to leave above the ground, after `s` metres. It may shrink towards a runway. */ gap: (s: number, lat: number, lon: number) => number;
}

/**
 * A way to fly on: turn to `to`, then straight on. With `round` it ends in a climbing circle to that side once `hold` seconds have passed.
 * The circle stays over one spot on the ground, whatever the wind does. So when one lap is clear, every later lap is clear too.
 */
export interface Plan { to: number; /** Which way to turn first, or 0 for the shortest. */ side: -1 | 0 | 1; hold: number; round: -1 | 0 | 1; /** Middle of the circle, once it has begun, and its radius in metres. */ mid: { lat: number; lon: number } | null; r: number }

/** Smallest circle it can fly over the ground, even with the wind behind it. */
export const circleOf = (w: { speed: number; wind: [number, number]; most: number }): number => (w.speed + Math.hypot(...w.wind)) ** 2 / (9.81 * Math.tan(w.most * 0.88));
/** Bank for a new course. A turn that began to one side goes on to that side. */
export function turnBank(to: number, course: number, side: -1 | 0 | 1, most: number): number { let off = wrapPi(to - course); if (side && off * side < -1.2) off = side * 3; return clamp(off * 1.5, -most, most); }
/** Bank that keeps it on a circle. `n` and `e` are metres from the middle, `vn` and `ve` the speed over the ground. */
export function circleBank(n: number, e: number, vn: number, ve: number, r: number, round: number, most: number): number {
  const d = Math.hypot(n, e) || 1, out = clamp((d - r) / (r * 0.4), -1, 1); let off = wrapPi(Math.atan2(e, n) + round * (Math.PI / 2 + out * 0.9) - Math.atan2(ve, vn)); if (off * round < -1.6) off = round * 3;
  return clamp(round * Math.atan((vn * vn + ve * ve) / (9.81 * r)) * (Math.abs(off) < 0.6 ? 1 : 0.5) + off * 1.5, -most, most);
}

/**
 * The lowest safe height right now for flying a plan, `far` metres at most.
 * Starting a full climb at this height still clears every ridge on the way. It steers with the same rules as the autopilot, wind and all.
 * It stops looking once the answer is above `enough`.
 */
export function floorFor(w: Way, o: Plan, far: number, ground: Ground, enough = 1e9): number {
  const k = 1 / (EARTH_A * Math.cos(w.lat)), n1 = Math.cos(o.to), e1 = Math.sin(o.to), cross = clamp((w.wind[1] * n1 - w.wind[0] * e1) / w.speed, -0.7, 0.7), along = Math.max(w.speed * Math.sqrt(1 - cross * cross) + w.wind[0] * n1 + w.wind[1] * e1, w.speed * 0.4);
  let low = -1e4, gone = 0, n = 0, e = 0, up = 0, hdg = w.hdg, bank = w.bank, lap = 0, step = 1.6, mn = 0, me = 0, set = false, was = 0; if (o.mid) { mn = (o.mid.lat - w.lat) * EARTH_A; me = (o.mid.lon - w.lon) / k; set = true; }
  for (let t = 0; gone <= far && t < 1200 && low <= enough; ) {
    let vn = w.speed * Math.cos(hdg) + w.wind[0], ve = w.speed * Math.sin(hdg) + w.wind[1], d = 1.6; const course = Math.atan2(ve, vn), round = !!o.round && t >= o.hold;
    if (round) {
      // The circle begins beside the place where it is now.
      if (!set) { set = true; mn = n - Math.sin(course) * o.r * o.round; me = e + Math.cos(course) * o.r * o.round; } const at = Math.atan2(e - me, n - mn); if (was || lap) lap += Math.max(-0.2, wrapPi(at - was) * o.round); was = at || 1e-9; if (lap > 6.4) break;
    }
    const straight = !round && Math.abs(wrapPi(o.to - course)) < 0.04 && Math.abs(bank) < 0.08; if (straight) { d = o.round ? clamp(o.hold - t, 0.4, step) : step; step *= 1.05; vn = along * n1; ve = along * e1; hdg = o.to - Math.asin(cross); bank = 0; }
    else { const goal = round ? circleBank(n - mn, e - me, vn, ve, o.r, o.round, w.most) : turnBank(o.to, course, t < 8 ? o.side : 0, w.most), b0 = bank; bank += clamp(goal - bank, -w.roll * d, w.roll * d); const by = ((9.81 * Math.tan((b0 + bank) / 2)) / w.speed) * d; vn = w.speed * Math.cos(hdg + by / 2) + w.wind[0]; ve = w.speed * Math.sin(hdg + by / 2) + w.wind[1]; hdg = wrapPi(hdg + by); }
    // The ground a little to each side counts too, with less room.
    const Vg = Math.hypot(vn, ve) || 1, wide = 60 + Math.min(gone, 9000) * 0.03, dn = (-ve / Vg) * wide, de = (vn / Vg) * wide, la = w.lat + n / EARTH_A, lo = w.lon + e * k, at = (m: number) => ground(la + (dn * m) / EARTH_A, lo + de * m * k), gap = w.gap(gone, la, lo);
    low = Math.max(low, at(0) + gap - up, Math.max(at(-1), at(1)) + gap * 0.6 - up); n += vn * d; e += ve * d; gone += Vg * d; up += w.climb * d * (straight ? 1 : 0.55); t += d;
  }
  return low;
}

/** A circle to one side that begins right here. */
export function circleHere(w: Way, round: -1 | 1): Plan {
  const r = circleOf(w), c = Math.atan2(w.speed * Math.sin(w.hdg) + w.wind[1], w.speed * Math.cos(w.hdg) + w.wind[0]);
  return { to: c, side: 0, hold: 0, round, r, mid: { lat: w.lat - (Math.sin(c) * r * round) / EARTH_A, lon: w.lon + (Math.cos(c) * r * round) / (EARTH_A * Math.cos(w.lat)) } };
}

export interface Safe { /** What it is doing, and what it falls back on. */ plan: Plan; /** Circling right now, to this side. */ round: -1 | 0 | 1; /** Lowest safe height on that way, in metres. */ floor: number; /** The way that was asked for is blocked. */ around: boolean; /** No way out has enough room. */ tight: boolean }

/**
 * Keeps the way you want while it is safe, and otherwise takes the smallest turn that is.
 * It only takes a way when it could still leave it a few seconds later for a clear circle, and it keeps that circle in hand until it has proved the next one.
 * So it can always stop and climb, and it cannot end up in a dead-end valley.
 * With a way out in hand there is no hurry, so each look tries only a few of the other ways. `count` says which.
 */
export function safeWay(w: Way, want: number, far: number, tol: number, ground: Ground, was: Safe | null, dt: number, count = 0): Safe {
  const HOLD = 12, room = w.h + tol, near = Math.min(far, 14000), r = circleOf(w), cn = w.speed * Math.cos(w.hdg) + w.wind[0], ce = w.speed * Math.sin(w.hdg) + w.wind[1], course = Math.atan2(ce, cn), turn = (to: number) => (Math.abs(wrapPi(to - course)) / 9.81 / Math.tan(w.most)) * w.speed;
  const done = (plan: Plan, floor: number, tight: boolean): Safe => ({ plan, round: plan.mid ? plan.round : 0, floor, around: !!plan.mid || Math.abs(wrapPi(plan.to - want)) > 1e-3, tight });
  let kept: Plan | null = was?.plan.round ? { ...was.plan, hold: Math.max(0, was.plan.hold - dt) } : null; if (kept && kept.hold <= 0 && !kept.mid) kept = { ...circleHere(w, kept.round as -1 | 1), r: Math.max(kept.r, r * 0.9) };
  const circling = !!was?.round, ways: [number, number][] = [[was?.around ? 0.1 : 0, want]], add = (c: number, to: number) => { if (!circling || c < 0.8) ways.push([c, to]); }; add(Math.abs(wrapPi(course - want)) * 0.9 + 0.05, course); if (was?.around && !circling) add(Math.max(0.05, Math.abs(wrapPi(was.plan.to - want)) * 0.8 - 0.3), was.plan.to);
  const all18 = !kept || was!.tight; let i = 0; for (const d of [15, 30, 45, 60, 80, 100, 125, 150, 175]) for (const m of [-1, 1]) { if (!all18 && (i++ + count) % 6) continue; const to = wrapPi(want + (d * m * Math.PI) / 180); add(d / 57.3 + Math.abs(wrapPi(to - course)) * 0.12, to); }
  // Cheapest first, so usually only the way you want has to be looked at.
  ways.sort((a, b) => a[0] - b[0]); let best: { c: number; s: Safe } | null = null, least: { o: Plan; f: number } | null = null; const first = was?.plan.round === -1 ? -1 : 1;
  for (const [c, to] of ways) {
    if (best && best.c <= c) break; const by = wrapPi(to - course), side = Math.abs(by) > 1.2 ? (Math.sign(by) as -1 | 1) : 0, hold = HOLD + turn(to); let out: Plan | null = null, f = 0;
    for (const round of [first, -first] as (-1 | 1)[]) { const o: Plan = { to, side, hold, round, mid: null, r }; f = floorFor(w, o, 1e9, ground, kept ? room : 1e9); if (!kept && (!least || f < least.f)) least = { o, f }; if (f <= room) { out = o; break; } } if (!out) continue;
    const all = floorFor(w, { ...out, round: 0 }, to === want ? far : near, ground, room), clear = all <= room, cost = c + (clear ? 0 : 0.5); if (!best || cost < best.c) best = { c: cost, s: done(out, clear ? Math.max(all, f) : f, false) };
  }
  if (best && !(circling && best.c > 0.75)) return best.s;
  // Nothing new is safe, so it keeps to the way out it had already proved. Without one it takes whatever leaves the most room.
  if (kept) { const f = floorFor(w, kept, 1e9, ground); if (f < w.h + Math.max(tol, w.gap(1e5, w.lat, w.lon) * 0.7)) return done(kept, f, f > room + 30); if (!least || f < least.f) least = { o: kept, f }; }
  for (const round of [1, -1] as const) { const o = circleHere(w, round), f = floorFor(w, o, 1e9, ground); if (f <= room) return done(o, f, false); if (!least || f < least.f) least = { o, f }; } return done(least!.o, least!.f, true);
}

/** Highest ground on the straight line between two places. */
export function topBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }, ground: Ground): number {
  const n = clamp(Math.ceil(Math.hypot((b.lat - a.lat) * EARTH_A, wrapPi(b.lon - a.lon) * EARTH_A * Math.cos(a.lat)) / 400), 1, 400); let top = -1e4; for (let i = 0; i <= n; i++) top = Math.max(top, ground(a.lat + ((b.lat - a.lat) * i) / n, a.lon + (wrapPi(b.lon - a.lon) * i) / n)); return top;
}
