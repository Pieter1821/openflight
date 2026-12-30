import { DEG, clamp, lerp, smoothstep, wrapPi } from '../sim/geo.ts';
import type { Skin } from '../sim/surface.ts';
import { ALL_RUNWAYS, FIELDS, runwayAt, runwayHeading, runwayPos, type Airport, type Runway } from './airports.ts';

/**
 * Everything on the ground at an airfield, worked out from each runway's length and width.
 * The rules follow the international aerodrome design standard: stripe counts, aiming points, light spacing and colours.
 * Runway positions, sizes, surfaces and displaced thresholds are real. Taxiways, aprons and buildings are generated on the side where the real ones stand.
 *
 * Positions are `s` metres along the runway from end `a`, and `y` metres to its right.
 */
export type Grade = 'major' | 'regional' | 'strip';
export interface EndMarks { /** Displaced threshold. */ shift: number; /** Landing distance from the threshold. */ lda: number; /** Threshold to aiming point. */ aim: number; aimLength: number; /** Distances from the threshold to each touchdown zone pair. */ zone: number[]; /** Where the runway number starts, from the threshold. */ number: number }
export interface Marks { stripes: number; centre: number; side: number; /** Half the gap between the aiming point blocks, and their width. */ gap: number; block: number; letter: number; ends: [EndMarks, EndMarks] }
export interface Lights { edge: number; centre: boolean; zone: boolean; approach: 'full' | 'simple' | 'none'; papi: boolean; taxiCentre: boolean }
export interface Exit { name: string; s: number }
/** Another runway that the parallel taxiway has to cross. */
export interface Cross { runway: Runway; s: number; /** Direction of that runway in this frame. */ ds: number; dy: number; hold: number }
export interface Apron { s: number; y: number; half: number; depth: number }
/** `full` has a parallel taxiway, `apron` leads straight to the parking area, `link` joins two parallel runways. */
export interface Taxi { letter: string; kind: 'full' | 'apron' | 'link'; side: 1 | -1; /** Centre of the parallel taxiway, or the near edge of what the exits lead to. */ at: number; half: number; span: [number, number]; exits: Exit[]; hold: number; apron: Apron | null; crosses: Cross[] }
export interface Spec { runway: Runway; field: Airport; index: number; grade: Grade; marks: Marks; lights: Lights; taxi: Taxi | null; /** Level ground beyond the pavement. */ margin: number; wear: number; grass: [number, number, number] }

/** Stripes 1.8 m wide with equal gaps, reaching to within 3 m of the edge: 4 on an 18 m runway, 12 on 45 m, 16 on 60 m. */
export const stripes = (width: number): number => 2 * Math.floor((Math.min(width / 2, 30.5) + 0.1) / 3.6);
export function aimingPoint(lda: number): { at: number; length: number } { return lda < 800 ? { at: Math.min(150, lda * 0.2), length: 30 } : lda < 1200 ? { at: 250, length: 30 } : { at: lda < 2400 ? 300 : 400, length: lda < 2400 ? 45 : 60 }; }
/** Pairs every 150 m. Those within 50 m of the aiming point are left out, because the aiming point stands in for them. */
export function touchdownZone(lda: number, aim: number): number[] {
  const n = lda < 900 ? 1 : lda < 1200 ? 2 : lda < 1500 ? 3 : lda < 2400 ? 4 : 6; return Array.from({ length: n }, (_, i) => (i + 1) * 150).filter((d) => Math.abs(d - aim) > 50 && d < lda / 2 - 60);
}

const gradeOf = (r: Runway): Grade => (r.width > 40 && r.length > 2300 ? 'major' : r.width < 28 || r.length < 900 || (!r.lit && r.length < 1500) ? 'strip' : 'regional');

type Plan = { r: number; side: 1 | -1; kind?: Taxi['kind']; /** Middle of the apron as a share of the runway, and its size in metres. */ apron?: [number, number, number]; span?: [number, number]; to?: number };
/** Which side the real aprons are on, read from satellite pictures, and the colour of the grass there. */
const PLANS: Record<string, { grass: [number, number, number]; taxi: Plan[] }> = {
  FACT: { grass: [0.155, 0.135, 0.078], taxi: [{ r: 0, side: -1, apron: [0.5, 900, 170] }] },
  NZQN: { grass: [0.15, 0.145, 0.072], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.24, 330, 110] }] },
  LOWI: { grass: [0.062, 0.115, 0.032], taxi: [{ r: 0, side: 1, apron: [0.62, 420, 110], span: [0.2, 1] }] },
  LPMA: { grass: [0.12, 0.105, 0.06], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.42, 380, 90] }] },
  KSFO: { grass: [0.15, 0.135, 0.085], taxi: [{ r: 0, side: -1, apron: [0.2, 620, 160] }, { r: 2, side: -1, apron: [0.16, 520, 170], span: [0, 0.33] }, { r: 1, side: -1, kind: 'link', to: 0 }, { r: 3, side: -1, kind: 'link', to: 2 }] },
  VNLK: { grass: [0.1, 0.105, 0.05], taxi: [{ r: 0, side: -1, kind: 'apron', apron: [0.86, 95, 45] }] },
  EGLL: { grass: [0.075, 0.115, 0.04], taxi: [{ r: 0, side: 1, apron: [0.5, 1500, 180] }, { r: 1, side: -1, apron: [0.5, 1300, 150] }] },
  EGLC: { grass: [0.075, 0.11, 0.042], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.42, 420, 60] }] },
  EGKK: { grass: [0.066, 0.115, 0.036], taxi: [{ r: 0, side: -1, apron: [0.5, 1000, 190] }] },
  EGKB: { grass: [0.085, 0.11, 0.048], taxi: [{ r: 0, side: -1, kind: 'apron', apron: [0.5, 300, 90] }] },
  FALW: { grass: [0.105, 0.115, 0.05], taxi: [{ r: 1, side: -1, apron: [0.34, 420, 120] }, { r: 0, side: -1, kind: 'link', to: 1 }] },
  FAOB: { grass: [0.11, 0.1, 0.06], taxi: [{ r: 0, side: 1, apron: [0.24, 360, 110] }] },
  NZWF: { grass: [0.11, 0.125, 0.05], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.5, 260, 80] }] },
  NZNV: { grass: [0.06, 0.12, 0.034], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.7, 300, 90] }] },
  LOIJ: { grass: [0.058, 0.115, 0.03], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.62, 120, 50] }] },
  LIPB: { grass: [0.07, 0.115, 0.038], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.62, 280, 80] }] },
  EDDM: { grass: [0.062, 0.115, 0.034], taxi: [{ r: 0, side: 1, apron: [0.45, 1100, 190] }, { r: 1, side: -1, apron: [0.5, 1000, 190] }] },
  LOWS: { grass: [0.06, 0.112, 0.034], taxi: [{ r: 0, side: 1, apron: [0.45, 560, 130] }] },
  LPPS: { grass: [0.21, 0.165, 0.105], taxi: [{ r: 0, side: -1, kind: 'apron', apron: [0.6, 300, 110] }] },
  KHAF: { grass: [0.125, 0.125, 0.06], taxi: [{ r: 0, side: -1, apron: [0.55, 320, 90] }] },
  KOAK: { grass: [0.15, 0.13, 0.08], taxi: [{ r: 0, side: -1, apron: [0.66, 760, 160] }] },
  KSJC: { grass: [0.16, 0.135, 0.085], taxi: [{ r: 0, side: -1, apron: [0.5, 900, 150] }, { r: 1, side: -1, kind: 'link', to: 0 }] },
  VNKT: { grass: [0.12, 0.125, 0.055], taxi: [{ r: 0, side: -1, apron: [0.52, 520, 130] }] },
  FAGG: { grass: [0.075, 0.12, 0.04], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.55, 320, 100] }] },
  FAPG: { grass: [0.09, 0.115, 0.045], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.5, 150, 50] }] },
  FAPE: { grass: [0.11, 0.12, 0.055], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.32, 380, 110] }] },
  SBRJ: { grass: [0.075, 0.12, 0.038], taxi: [{ r: 0, side: -1, kind: 'apron', apron: [0.5, 420, 110] }] },
  SBGL: { grass: [0.075, 0.12, 0.038], taxi: [{ r: 0, side: -1, apron: [0.5, 900, 170] }] },
  TNCM: { grass: [0.12, 0.125, 0.055], taxi: [{ r: 0, side: -1, kind: 'apron', apron: [0.6, 380, 90] }] },
  TFFJ: { grass: [0.1, 0.12, 0.05], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.6, 90, 40] }] },
  TQPF: { grass: [0.14, 0.13, 0.07], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.5, 200, 70] }] },
  TKPK: { grass: [0.085, 0.125, 0.04], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.5, 300, 90] }] },
  KGCN: { grass: [0.15, 0.12, 0.07], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.45, 320, 100] }] },
  KSEZ: { grass: [0.19, 0.115, 0.07], taxi: [{ r: 0, side: 1, kind: 'apron', apron: [0.45, 240, 70] }] },
};

/** Distance from a point to a rectangle, zero inside. */
const box = (s: number, y: number, s0: number, s1: number, y0: number, y1: number): number => Math.hypot(Math.max(s0 - s, 0, s - s1), Math.max(y0 - y, 0, y - y1));

function taxiFor(field: Airport, r: Runway, grade: Grade, p: Plan, letter: string): Taxi {
  const kind = p.kind ?? 'full', half = grade === 'major' ? 11.5 : grade === 'regional' ? 8 : 5, hold = grade === 'major' ? 90 : grade === 'regional' ? 75 : 32, L = r.length, others = field.runways.filter((o) => o !== r);
  const rel = (o: Runway) => { const u = runwayPos(r, o.a.lat, o.a.lon), v = runwayPos(r, o.b.lat, o.b.lon), l = Math.hypot(v.along - u.along, v.across - u.across); return { s: u.along, y: u.across, ds: (v.along - u.along) / l, dy: (v.across - u.across) / l, l }; };
  const near = p.to === undefined ? 0 : Math.abs(rel(field.runways[p.to]).y), at = kind === 'link' ? near - field.runways[p.to!].width / 2 : grade === 'major' ? 172 : grade === 'regional' ? 118 : 48;
  const span: [number, number] = [Math.max(half + 2, (p.span?.[0] ?? 0) * L), Math.min(L - half - 2, (p.span?.[1] ?? 1) * L)];
  const apron = p.apron ? { s: p.apron[0] * L, y: kind === 'full' ? at + half - 1 : at, half: p.apron[1] / 2, depth: p.apron[2] } : null;
  // Exits keep clear of other runways. The gap has to leave room for both holding lines.
  const clear = (s: number) => others.every((o) => { if (p.to !== undefined && o === field.runways[p.to]) return true; const q = rel(o); for (let y = 0; y <= at; y += 20) { const a = s - q.s, b = p.side * y - q.y, t = clamp(a * q.ds + b * q.dy, -60, q.l + 60); if (Math.hypot(a - t * q.ds, b - t * q.dy) < o.width / 2 + 75) return false; } return true; });
  const count = clamp(Math.round((span[1] - span[0]) / 680) + 1, 2, 7), want = kind === 'apron' ? [apron!.s - apron!.half * 0.62, apron!.s + apron!.half * 0.62] : Array.from({ length: count }, (_, i) => lerp(span[0], span[1], i / (count - 1)));
  const crosses = kind !== 'full' ? [] : others.flatMap((o): Cross[] => { const q = rel(o), y = p.side * at; if (Math.abs(q.dy) < 0.3) return []; const t = (y - q.y) / q.dy, s = q.s + t * q.ds; return t > -30 && t < q.l + 30 && s > span[0] - 40 && s < span[1] + 40 ? [{ runway: o, s, ds: q.ds, dy: q.dy, hold: gradeOf(o) === 'major' ? 90 : 75 }] : []; });
  return { letter, kind, side: p.side, at, half, span, exits: want.filter(clear).map((s, i) => ({ name: `${letter}${i + 1}`, s })), hold: kind === 'link' ? Math.min(hold, at / 2 - 4) : hold, apron, crosses };
}

function specFor(field: Airport, r: Runway, index: number): Spec {
  const grade = gradeOf(r), P = PLANS[field.id], plan = P.taxi.find((t) => t.r === index), W = r.width, wide = W > 40, n = stripes(W);
  const end = (shift: number): EndMarks => { const lda = r.length - shift, { at, length } = aimingPoint(lda); return { shift, lda, aim: at, aimLength: length, zone: grade === 'strip' ? [] : touchdownZone(lda, at), number: 48 }; };
  const gap = Math.min(r.length < 800 ? 3 : r.length < 1200 ? 4.5 : 9, W * 0.2), block = Math.min(wide ? 9 : 6, W / 2 - gap - 2.2), lit = r.lit && grade !== 'strip';
  return {
    runway: r, field, index, grade, grass: P.grass, wear: grade === 'major' ? 0.25 : grade === 'regional' ? 0.5 : 0.85, margin: grade === 'strip' ? 24 : 60,
    marks: { stripes: n, centre: grade === 'major' ? 0.9 : grade === 'regional' ? 0.45 : 0.3, side: grade === 'strip' ? 0 : W >= 29 ? 0.9 : 0.45, gap, block, letter: wide ? 13 : W >= 28 ? 9 : 6, ends: [end(r.shift[0]), end(r.shift[1])] },
    lights: { edge: lit ? 60 : 0, centre: lit && grade === 'major', zone: lit && grade === 'major', approach: !lit ? 'none' : grade === 'major' ? 'full' : 'simple', papi: grade !== 'strip', taxiCentre: lit && grade === 'major' },
    taxi: plan ? taxiFor(field, r, grade, plan, plan.kind === 'link' ? (index > 1 ? 'E' : 'D') : 'ABC'[P.taxi.filter((t) => t.kind !== 'link').indexOf(plan)]) : null,
  };
}

export const SPECS: Spec[] = FIELDS.flatMap((f) => f.runways.map((r, i) => specFor(f, r, i)));
const BY = new Map(SPECS.map((x) => [x.runway, x]));
export const specOf = (r: Runway): Spec => BY.get(r)!;
/** The runway with the main apron. */
export const homeOf = (a: Airport): Spec => a.runways.map(specOf).find((x) => x.taxi?.apron) ?? specOf(a.runways[0]);

/** Metres from a point to the nearest pavement of this runway, its taxiways and apron. */
export function toPavement(x: Spec, s: number, y: number): number {
  const L = x.runway.length, t = x.taxi; let d = box(s, y, 0, L, -x.runway.width / 2, x.runway.width / 2); if (!t) return d; const v = y * t.side;
  d = Math.min(d, box(s, v, t.exits.length ? t.exits[0].s - t.half : 0, t.exits.length ? t.exits[t.exits.length - 1].s + t.half : 0, 0, t.at)); if (t.kind === 'full') d = Math.min(d, box(s, v, t.span[0] - t.half, t.span[1] + t.half, 0, t.at + t.half));
  if (t.apron) d = Math.min(d, box(s, v, t.apron.s - t.apron.half, t.apron.s + t.apron.half, 0, t.apron.y + t.apron.depth)); return d;
}
/** Height of the level ground that belongs to a runway. */
export const planeAt = (r: Runway, s: number): number => lerp(r.a.elev, r.b.elev, clamp(s / r.length, 0, 1));

const close = (r: Runway, lat: number, lon: number) => Math.abs(lat - r.a.lat) < 0.0012 && Math.abs(wrapPi(lon - r.a.lon)) < 0.0018;
/** Blends raw terrain into level ground around the runways, taxiways and aprons, so wheels, pictures and data all agree. Every runway keeps its own slope, and where two meet the ground eases from one to the other. */
export function flatten(lat: number, lon: number, h: number): number {
  let sum = 0, all = 0, most = 0;
  for (const x of SPECS) {
    const r = x.runway; if (!close(r, lat, lon)) continue; const { along, across } = runwayPos(r, lat, lon); if (Math.abs(across) > 900 || along < -400 || along > r.length + 400) continue;
    const w = 1 - smoothstep(x.margin, x.margin + 170, toPavement(x, along, across)); if (w <= 0) continue;
    // The closest runway counts by far the most. Where two meet at different heights the step is spread over some hundred metres: any shorter and the ground, which is drawn on a coarser grid, sticks out through the pavement.
    const k = w / (box(along, across, 0, r.length, -r.width / 2, r.width / 2) + 60) ** 3; sum += planeAt(r, along) * k; all += k; most = Math.max(most, w);
  }
  return all ? lerp(h, sum / all, most) : h;
}

export function onRunway(lat: number, lon: number): Runway | null {
  for (const r of ALL_RUNWAYS) { if (!close(r, lat, lon)) continue; const p = runwayPos(r, lat, lon); if (Math.abs(p.across) <= r.width / 2 && p.along >= 0 && p.along <= r.length) return r; }
  return null;
}
/** What the wheels are on. */
export interface Footing { kind: 'runway' | 'taxiway' | 'apron'; spec: Spec; s: number; y: number }
export function footing(lat: number, lon: number): Footing | null {
  const r = onRunway(lat, lon); if (r) { const p = runwayPos(r, lat, lon); return { kind: 'runway', spec: specOf(r), s: p.along, y: p.across }; }
  for (const x of SPECS) {
    const t = x.taxi; if (!t || !close(x.runway, lat, lon)) continue; const p = runwayPos(x.runway, lat, lon), s = p.along, v = p.across * t.side; if (v < 0 || v > 700) continue;
    if (t.apron && box(s, v, t.apron.s - t.apron.half, t.apron.s + t.apron.half, t.apron.y, t.apron.y + t.apron.depth) === 0) return { kind: 'apron', spec: x, s, y: p.across };
    const e = t.half + 1.5; if ((t.kind === 'full' && box(s, v, t.span[0] - e, t.span[1] + e, t.at - e, t.at + e) === 0) || (v <= t.at + 1 && t.exits.some((q) => Math.abs(q.s - s) < e + 9 * Math.max(0, 1 - (v - x.runway.width / 2) / 14, 1 - (t.at - v) / 14)))) return { kind: 'taxiway', spec: x, s, y: p.across };
  }
  return null;
}

const ROUGH: Record<Grade, number> = { major: 0.003, regional: 0.006, strip: 0.014 };
/** What the wheels feel here, with `mm` of water on the ground. Runways are highest in the middle, so water is deepest near the edges, and it gathers in shallow dips. */
export function skinAt(lat: number, lon: number, mm: number): Skin {
  const f = footing(lat, lon); if (!f) return { paved: false, water: mm, rough: 0.03 }; const side = f.kind === 'runway' ? Math.abs(f.y) / (f.spec.runway.width / 2) : 0.5;
  return { paved: true, water: mm && Math.max(0, mm * (0.8 + 0.35 * side + 0.22 * Math.sin(f.s / 37 + 2 * Math.sin(f.s / 151)))), rough: ROUGH[f.spec.grade] * (f.kind === 'runway' ? 1 : 1.3) };
}

/** Taxiing: it starts on a taxiway or an apron and lasts, also over the grass or across a runway, until lined up on one. `was` is the answer a moment ago. */
export function taxiing(was: boolean, lat: number, lon: number, hdg: number): boolean {
  const f = footing(lat, lon); return f && f.kind !== 'runway' ? true : was && (!f || Math.abs(Math.sin(hdg - runwayHeading(f.spec.runway))) > Math.sin(25 * DEG));
}

export interface Stop { s: number; y: number; lat: number; lon: number; hdg: number }
const stop = (x: Spec, s: number, y: number, hdg: number): Stop => ({ s, y, ...runwayAt(x.runway, s, y), hdg: wrapPi(hdg) });
/** Where an aircraft of this half wingspan is parked: on the apron, nose towards the taxiway. A long nose stays clear of the ones that taxi past. */
export function stand(a: Airport, half: number, nose = 0): Stop | null {
  const x = homeOf(a), t = x.taxi; if (!t?.apron) return null; const p = t.apron, exit = [...t.exits].sort((u, v) => Math.abs(u.s - p.s) - Math.abs(v.s - p.s))[0];
  const s = t.kind === 'apron' ? exit.s : clamp(exit.s + 30, p.s - p.half * 0.5, p.s + p.half * 0.5); return stop(x, s, t.side * (p.y + Math.min(p.depth * 0.55, Math.max(half * 1.3, 18, t.kind === 'full' && nose > 6 ? nose + 22 - (p.y - t.at) : 0))), runwayHeading(x.runway) - t.side * 90 * DEG);
}

/** The way from the apron to the runway: the taxiway, the exit to use and the line to stop at. */
export interface Route { spec: Spec; exit: Exit; via: string; /** Points to follow. The last one is the holding point. */ points: Stop[]; crosses: Cross[]; /** The runway has to be taxied down first, because no taxiway reaches its end. */ backtrack: boolean }
export function route(x: Spec, from: { s: number; y: number }, flip: boolean): Route | null {
  const t = x.taxi; if (!t?.exits.length || t.kind === 'link') return null; const L = x.runway.length, start = flip ? L : 0, exit = [...t.exits].sort((u, v) => Math.abs(u.s - start) - Math.abs(v.s - start))[0];
  const out = runwayHeading(x.runway) - t.side * 90 * DEG, along = exit.s > from.s ? 0 : Math.PI, points: Stop[] = []; if (t.kind === 'full' && Math.abs(exit.s - from.s) > 30) points.push(stop(x, from.s + Math.sign(exit.s - from.s) * 25, t.side * t.at, runwayHeading(x.runway) + along), stop(x, exit.s, t.side * t.at, runwayHeading(x.runway) + along));
  if (t.kind === 'apron' && Math.abs(exit.s - from.s) > 20) points.push(stop(x, exit.s, t.side * (t.at + 10), out));
  points.push(stop(x, exit.s, t.side * (t.hold + 6), out)); const lo = Math.min(from.s, exit.s), hi = Math.max(from.s, exit.s);
  return { spec: x, exit, via: t.letter, points, crosses: t.kind === 'full' ? t.crosses.filter((c) => c.s > lo && c.s < hi).sort((a, b) => Math.abs(a.s - from.s) - Math.abs(b.s - from.s)) : [], backtrack: Math.abs(exit.s - start) > 260 };
}
/** The next exit ahead after landing, far enough to slow down for. */
export function exitAhead(x: Spec, s: number, flip: boolean, speed: number): Exit | null {
  const t = x.taxi; if (!t?.exits.length) return null; const dir = flip ? -1 : 1, need = Math.max(20, (speed * speed) / 5), ahead = t.exits.filter((e) => (e.s - s) * dir > need).sort((a, b) => (a.s - b.s) * dir); return ahead[0] ?? [...t.exits].sort((a, b) => Math.abs(a.s - s) - Math.abs(b.s - s))[0];
}
/** Clear of every runway: past the holding line, or not on this airfield's pavement at all. */
export function clearOf(f: Footing | null): boolean { return !f || f.kind === 'apron' || (f.kind === 'taxiway' && Math.abs(f.y) >= (f.spec.taxi!.hold ?? 0) - 1 && f.spec.taxi!.crosses.every((c) => Math.abs((f.s - c.s) * c.dy - (f.y - f.spec.taxi!.side * f.spec.taxi!.at) * c.ds) > c.hold - 1)); }
