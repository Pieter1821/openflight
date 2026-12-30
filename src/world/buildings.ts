import { type Spec } from './airfield.ts';

/** What stands next to the apron. Real airfields differ in size and style, so each gets its own colours, roof shape and tower. Layouts are generated, not surveyed. */
type RGB = [number, number, number];
export interface Look { wall: RGB; roof: RGB; accent: RGB; glass: boolean; /** Roof pitch: 0 is flat. */ gable: number; tower: number; /** The real buildings stand here, so none are made up. */ real?: boolean }
const LOOK: Record<string, Look> = {
  FACT: { wall: [0.6, 0.6, 0.57], roof: [0.44, 0.46, 0.48], accent: [0.07, 0.2, 0.36], glass: true, gable: 0, tower: 42 },
  EGLL: { wall: [0.62, 0.63, 0.63], roof: [0.5, 0.51, 0.52], accent: [0.12, 0.2, 0.32], glass: true, gable: 0, tower: 87, real: true },
  NZQN: { wall: [0.17, 0.12, 0.085], roof: [0.12, 0.13, 0.14], accent: [0.42, 0.3, 0.17], glass: true, gable: 0.3, tower: 18 },
  LOWI: { wall: [0.7, 0.67, 0.6], roof: [0.27, 0.12, 0.075], accent: [0.27, 0.16, 0.08], glass: false, gable: 0.38, tower: 28 },
  LPMA: { wall: [0.76, 0.73, 0.66], roof: [0.46, 0.17, 0.09], accent: [0.08, 0.2, 0.34], glass: false, gable: 0.24, tower: 30 },
  KSFO: { wall: [0.52, 0.53, 0.54], roof: [0.6, 0.6, 0.58], accent: [0.16, 0.24, 0.3], glass: true, gable: 0, tower: 62 },
  VNLK: { wall: [0.38, 0.34, 0.29], roof: [0.05, 0.16, 0.42], accent: [0.52, 0.09, 0.07], glass: false, gable: 0.4, tower: 11 },
  EDDM: { wall: [0.72, 0.73, 0.73], roof: [0.55, 0.56, 0.57], accent: [0.3, 0.34, 0.37], glass: true, gable: 0, tower: 66 },
  VNKT: { wall: [0.4, 0.17, 0.11], roof: [0.3, 0.15, 0.1], accent: [0.5, 0.4, 0.27], glass: false, gable: 0.3, tower: 24 },
  LPPS: { wall: [0.78, 0.76, 0.7], roof: [0.48, 0.2, 0.1], accent: [0.1, 0.26, 0.4], glass: false, gable: 0.26, tower: 17 },
};
const WALLS: RGB[] = [[0.62, 0.6, 0.54], [0.5, 0.52, 0.53], [0.66, 0.63, 0.55], [0.55, 0.47, 0.37]], ROOFS: RGB[] = [[0.3, 0.32, 0.33], [0.36, 0.16, 0.1], [0.18, 0.26, 0.22], [0.46, 0.47, 0.46]], ACCENTS: RGB[] = [[0.1, 0.22, 0.34], [0.4, 0.13, 0.08], [0.12, 0.27, 0.2], [0.42, 0.32, 0.12]];
const pick = (id: string, salt: number) => ([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7 + salt * 97) >>> 3) % 4;
export const lookOf = (id: string): Look => LOOK[id] ?? { wall: WALLS[pick(id, 1)], roof: ROOFS[pick(id, 2)], accent: ACCENTS[pick(id, 3)], glass: pick(id, 4) === 0, gable: pick(id, 5) > 1 ? 0.22 : 0, tower: 16 + pick(id, 6) * 4 };

/** What a wall is made of. The numbers are read by the shader. */
export const WALL = { plain: 0, windows: 1, glass: 2, roof: 3, metal: 4, door: 5, lamp: 6, sign: 7, fence: 8 } as const;
type Wall = (typeof WALL)[keyof typeof WALL];

/** Collects faces. Positions are metres along the runway, metres right of it and metres up. */
export class Solid {
  pos: number[] = []; normal: number[] = []; uv: number[] = []; tint: number[] = []; kind: number[] = []; index: number[] = [];
  quad(p: RGB[], n: RGB, uv: [number, number][], tint: RGB, kind: Wall): void { const at = this.pos.length / 3; for (let i = 0; i < p.length; i++) { this.pos.push(...p[i]); this.normal.push(...n); this.uv.push(...uv[i]); this.tint.push(...tint); this.kind.push(kind); } for (let i = 2; i < p.length; i++) this.index.push(at, at + i - 1, at + i); }
  /** A wall from one ground point to another. The outside is on the right-hand side as you walk from a to b. */
  wall(a: [number, number], b: [number, number], h0: number, h1: number, tint: RGB, kind: Wall, h1b = h1): void { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; this.quad([[a[0], a[1], h0], [b[0], b[1], h0], [b[0], b[1], h1b], [a[0], a[1], h1]], [(b[1] - a[1]) / l, -(b[0] - a[0]) / l, 0].map((v) => -v) as RGB, [[0, 0], [l, 0], [l, h1b - h0], [0, h1 - h0]], tint, kind); }
  box(s: number, y: number, hs: number, hy: number, h0: number, h1: number, tint: RGB, kind: Wall, top: RGB, topKind: Wall = WALL.roof): void {
    const A: [number, number] = [s - hs, y - hy], B: [number, number] = [s + hs, y - hy], C: [number, number] = [s + hs, y + hy], D: [number, number] = [s - hs, y + hy]; this.wall(B, A, h0, h1, tint, kind); this.wall(C, B, h0, h1, tint, kind); this.wall(D, C, h0, h1, tint, kind); this.wall(A, D, h0, h1, tint, kind);
    this.quad([[...A, h1], [...B, h1], [...C, h1], [...D, h1]] as RGB[], [0, 0, 1], [A, B, C, D], top, topKind); if (h0 > 0.5) this.quad([[...A, h0], [...D, h0], [...C, h0], [...B, h0]] as RGB[], [0, 0, -1], [A, D, C, B], top, WALL.plain);
  }
  /** A house with a pitched roof that runs along the runway, with eaves that stick out a little. */
  gabled(s: number, y: number, hs: number, hy: number, h: number, pitch: number, tint: RGB, kind: Wall, roof: RGB): void {
    this.box(s, y, hs, hy, 0, h, tint, kind, roof); const up = hy * 2 * pitch, o = 0.9, e = h - o * 2 * pitch * 0.5, k = Math.hypot(1, 2 * pitch);
    for (const d of [-1, 1]) { this.quad([[s - hs - o, y + d * (hy + o), e], [s + hs + o, y + d * (hy + o), e], [s + hs + o, y, h + up], [s - hs - o, y, h + up]], [0, (d * 2 * pitch) / k, 1 / k], [[0, 0], [hs * 2, 0], [hs * 2, hy * k], [0, hy * k]], roof, WALL.door); this.quad([[s + d * hs, y - hy, h], [s + d * hs, y + hy, h], [s + d * hs, y, h + up]], [d, 0, 0], [[0, 0], [hy * 2, 0], [hy, up]], tint, WALL.plain); }
  }
  /** Upright tube, or a cone when the radii differ. */
  tube(s: number, y: number, r0: number, r1: number, h0: number, h1: number, sides: number, tint: RGB, kind: Wall, cap = true): void {
    const at = (i: number, r: number): [number, number] => [s + Math.cos((i / sides) * 2 * Math.PI) * r, y + Math.sin((i / sides) * 2 * Math.PI) * r], w = (2 * Math.PI * Math.max(r0, r1)) / sides;
    for (let i = 0; i < sides; i++) { const m = ((i + 0.5) / sides) * 2 * Math.PI; this.quad([[...at(i, r0), h0], [...at(i + 1, r0), h0], [...at(i + 1, r1), h1], [...at(i, r1), h1]] as RGB[], [Math.cos(m), Math.sin(m), 0], [[i * w, 0], [i * w + w, 0], [i * w + w, h1 - h0], [i * w, h1 - h0]], tint, kind); }
    if (cap && r1 > 0.05) this.quad(Array.from({ length: sides }, (_, i) => [...at(i, r1), h1] as RGB), [0, 0, 1], Array.from({ length: sides }, (_, i) => at(i, r1)), tint, WALL.roof);
  }
}

/** A building's footprint and height, for its shadow. `v` is metres out on the taxiway side. */
export interface House { s: number; v: number; hs: number; hv: number; h: number }
export interface Site { solid: Solid; fence: Solid; houses: House[]; /** Foot of the windsock pole and its height. */ socks: { s: number; y: number; h: number }[]; /** Top of the control tower, for its red light. */ beacon: { s: number; y: number; h: number } | null; /** Texts on the signs, in the order of the picture they are read from. */ words: Word[] }
export interface Word { text: string; ink: string; paper: string }
export const SIGNS = { across: 4, down: 16 };

export function siteOf(x: Spec, home: boolean): Site {
  const S = new Solid(), F = new Solid(), houses: House[] = [], look = lookOf(x.field.id), t = x.taxi, L = x.runway.length, W = x.runway.width, side = t?.side ?? 1, words: Word[] = [], big = x.grade === 'major', small = x.grade === 'strip';
  const house = (s: number, v: number, hs: number, hv: number, h: number) => houses.push({ s, v, hs, hv, h }), steel: RGB = [0.3, 0.31, 0.32], white: RGB = [0.68, 0.68, 0.66];
  let beacon: Site['beacon'] = null; const socks: Site['socks'] = [];

  if (t?.apron) {
    const A = t.apron, back = A.y + A.depth;
    const hangar = (s: number, hs: number, hv: number, h: number, tint: RGB) => { const v = back + hv + 4, y = v * side; S.box(s, y, hs, hv, 0, h, tint, WALL.metal, look.roof, WALL.metal); const f = (v - hv) * side - 0.15 * side, a: [number, number] = [s - hs * 0.84, f], b: [number, number] = [s + hs * 0.84, f]; if (side > 0) S.wall(b, a, 0, h * 0.78, look.accent, WALL.door); else S.wall(a, b, 0, h * 0.78, look.accent, WALL.door); S.box(s, y, hs + 0.5, hv + 0.5, h, h + 0.6, look.roof, WALL.metal, look.roof, WALL.metal); house(s, v, hs, hv, h); };
    if (look.real) for (let s = A.s - A.half + 35; s < A.s + A.half; s += 90) { S.tube(s, (back + 1) * side, 0.24, 0.13, 0, 24, 6, steel, WALL.plain, false); S.box(s, (back + 1) * side, 1.7, 0.3, 24, 24.7, [1, 0.88, 0.66], WALL.lamp, steel); }
    else if (small) {
      if (home) { const s = A.s - A.half * 0.45, v = back + 7; S.gabled(s, v * side, 9, 4.6, 3.6, Math.max(look.gable, 0.25), look.wall, WALL.windows, look.roof); house(s, v, 9, 4.6, 5); if (look.tower > 10) { const q = s + 17; S.box(q, v * side, 2.2, 2.2, 0, look.tower - 3, look.wall, WALL.plain, look.roof); S.box(q, v * side, 2.8, 2.8, look.tower - 3, look.tower, [0.1, 0.12, 0.13], WALL.glass, look.roof); S.box(q, v * side, 3.3, 3.3, look.tower, look.tower + 0.4, look.roof, WALL.roof, look.roof); house(q, v, 2.8, 2.8, look.tower); beacon = { s: q, y: v * side, h: look.tower + 1 }; } }
      hangar(A.s + A.half * 0.55, 11, 8, 6, white);
    } else {
      const T = home ? { hs: Math.min(A.half * (big ? 0.52 : 0.42), big ? 210 : 46), hv: big ? 21 : 11, h: big ? 15 : 8.4 } : null;
      if (T) {
        const v = back + T.hv + 3, y = v * side; if (look.gable && !big) S.gabled(A.s, y, T.hs, T.hv, T.h, look.gable, look.wall, look.glass ? WALL.glass : WALL.windows, look.roof);
        else { S.box(A.s, y, T.hs, T.hv, 0, T.h, look.wall, look.glass ? WALL.glass : WALL.windows, look.roof); S.box(A.s, y - 2.5 * side, T.hs + 3, T.hv + 4, T.h, T.h + 1.1, look.roof, WALL.roof, look.roof); if (big) { S.box(A.s, y + 5 * side, T.hs * 0.55, T.hv * 0.5, T.h + 1.1, T.h + 7, look.accent, WALL.glass, look.roof); S.box(A.s - T.hs * 0.7, y, 9, 9, T.h + 1.1, T.h + 4, steel, WALL.metal, steel); S.box(A.s + T.hs * 0.74, y, 12, 7, T.h + 1.1, T.h + 3.4, steel, WALL.metal, steel); } }
        house(A.s, v, T.hs + 1, T.hv + 1, T.h + (big ? 2 : 1));
        // Walkways to the parked aircraft.
        if (big) for (let s = A.s - T.hs + 22; s < A.s + T.hs - 10; s += 52) { S.box(s, (back - 8) * side, 1.7, 11, 3.6, 6.6, white, WALL.windows, look.roof); S.box(s, (back - 17.5) * side, 2.6, 2.6, 3.2, 7, look.accent, WALL.plain, look.roof); S.tube(s, (back - 15) * side, 0.45, 0.45, 0, 3.6, 8, steel, WALL.plain, false); house(s, back - 8, 1.7, 11, 6.6); }
        const q = A.s + T.hs + (big ? 34 : 15), tv = back + (big ? 22 : 10), H = look.tower, r = big ? 4.6 : 2.7; S.tube(q, tv * side, r, r * 0.82, 0, H - 7, 12, look.wall, WALL.plain); S.tube(q, tv * side, r * 0.95, r * 1.6, H - 7, H - 4.4, 12, look.accent, WALL.plain); S.tube(q, tv * side, r * 1.45, r * 1.75, H - 4.4, H - 0.9, 12, [0.1, 0.12, 0.13], WALL.glass); S.tube(q, tv * side, r * 1.95, r * 1.7, H - 0.9, H, 12, look.roof, WALL.roof); S.tube(q, tv * side, 0.12, 0.05, H, H + 6, 6, steel, WALL.plain, false); house(q, tv, r * 1.3, r * 1.3, H); beacon = { s: q, y: tv * side, h: H + 6.2 };
      }
      const n = big ? 3 : 2, w = big ? 31 : 15; for (let i = 0; i < n; i++) { const s = A.s - A.half + w + 6 + i * (w * 2 + 8); if (!T || s + w < A.s - T.hs - 6) hangar(s, w, big ? 24 : 12, (big ? 17 : 8.5) + (i % 2) * 1.5, i % 2 ? look.wall : white); }
      const f = A.s + A.half - (big ? 30 : 14); S.box(f - (big ? 42 : 20), (back + 12) * side, big ? 13 : 8, 7, 0, big ? 7 : 5.5, [0.5, 0.1, 0.06], WALL.windows, look.roof); house(f - (big ? 42 : 20), back + 12, big ? 13 : 8, 7, 7);
      for (let i = 0; i < (big ? 3 : 2); i++) { const r = big ? 7 : 2.6, s = f + i * r * 2.6; S.tube(s, (back + 14) * side, r, r, 0, r * 1.35, 18, white, WALL.metal); house(s, back + 14, r * 0.85, r * 0.85, r * 1.35); }
      for (let s = A.s - A.half + 35; s < A.s + A.half; s += 70) { const H = big ? 24 : 13, y = (back + 1) * side; S.tube(s, y, 0.24, 0.13, 0, H, 6, steel, WALL.plain, false); S.box(s, y, 1.7, 0.3, H, H + 0.7, [1, 0.88, 0.66], WALL.lamp, steel); }
    }
    if (!look.real) { const deep = small ? back + 19 : back + 54, a = A.s - A.half - (small ? 10 : 34), b = A.s + A.half + (small ? 10 : 34); for (const [p, q] of [[[a, deep], [b, deep]], [[a, deep], [a, back - 4]], [[b, deep], [b, back - 4]]] as [[number, number], [number, number]][]) F.wall([p[0], p[1] * side], [q[0], q[1] * side], 0, 2.5, [0.3, 0.3, 0.3], WALL.fence); }
  }

  const word = (text: string, ink: string, paper: string) => { let i = words.findIndex((w) => w.text === text && w.paper === paper); if (i < 0) i = words.push({ text, ink, paper }) - 1; return i % (SIGNS.across * SIGNS.down); };
  /** A sign on two short legs. `face` is the direction it is read from: 1 when you look along the runway, -1 the other way, 2 or -2 when you look towards or away from the taxiway side. */
  const sign = (s: number, y: number, w: number, h: number, i: number, face: number) => {
    const [ds, dy]: [number, number] = Math.abs(face) === 2 ? [0, Math.sign(face)] : [face, 0], r: [number, number] = [-dy, ds], c = SIGNS, u0 = (i % c.across) / c.across, v1 = 1 - Math.floor(i / c.across) / c.down, u1 = u0 + 1 / c.across, v0 = v1 - 1 / c.down, at = (k: number, z: number): RGB => [s + r[0] * k * w * 0.5 - ds * 0.12, y + r[1] * k * w * 0.5 - dy * 0.12, z];
    S.box(s, y, Math.abs(r[0]) * w * 0.5 + 0.1, Math.abs(r[1]) * w * 0.5 + 0.1, 0.35, 0.35 + h, [0.05, 0.05, 0.05], WALL.plain, [0.05, 0.05, 0.05]); S.quad([at(-1, 0.35), at(1, 0.35), at(1, 0.35 + h), at(-1, 0.35 + h)], [-ds, -dy, 0], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], [1, 1, 1], WALL.sign);
    for (const k of [-0.7, 0.7]) S.tube(s + r[0] * k * w * 0.5, y + r[1] * k * w * 0.5, 0.05, 0.05, 0, 0.35, 5, steel, WALL.plain, false);
  };
  if (t && !small) for (const e of t.exits) {
    // Looking towards the runway from the taxiway, end a is on the left when the taxiway is on the right-hand side.
    const both = side > 0 ? `${x.runway.a.ident}-${x.runway.b.ident}` : `${x.runway.b.ident}-${x.runway.a.ident}`, ends = e.s < 260 || e.s > L - 260 ? (e.s < 260 ? x.runway.a.ident : x.runway.b.ident) : both, i = word(ends, '#fff', '#a3140f'), j = word(e.name, '#f5c21b', '#0b0b0b'), k = word(e.name, '#0b0b0b', '#f0bc18'), o = t.half + (big ? 7 : 5), h = big ? 1.25 : 0.95;
    for (const d of [-1, 1]) sign(e.s + d * (o + h * 2), side * (t.hold + 1), h * 4, h, i, -2 * side); sign(e.s + side * (o + h * 6.4), side * (t.hold + 1), h * 4, h, j, -2 * side);
    for (const d of [-1, 1]) if (e.s - d * 45 > 60 && e.s - d * 45 < L - 60) sign(e.s - d * 45, side * (W / 2 + 10), h * 4, h, k, d);
  }
  if (big) for (const d of [-1, 1]) for (let n = 1; n * 304.8 < L - 200 && n <= 12; n++) if (!t?.exits.some((e) => d < 0 && Math.abs(e.s - n * 304.8) < t.half + 22)) sign(d > 0 ? L - n * 304.8 : n * 304.8, -side * d * (W / 2 + 12), 4.8, 1.2, word(`${n}`, '#fff', '#0b0b0b'), d);
  const m = x.marks.ends; for (const s of small ? [m[0].shift + 60] : [m[0].shift + 210, L - m[1].shift - 210]) { const y = (small ? W / 2 + 13 : W / 2 + 34) * -side, H = small ? 5 : 6.5; S.tube(s, y, 0.1, 0.06, 0, H, 6, [0.6, 0.6, 0.58], WALL.plain, false); S.tube(s, y, 3.2, 3.2, 0.01, 0.03, 20, [0.62, 0.62, 0.6], WALL.plain); socks.push({ s, y, h: H - 0.35 }); }
  return { solid: S, fence: F, houses: houses.slice(0, 12), socks, beacon, words };
}
