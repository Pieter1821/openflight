import type { Spec } from './airfield.ts';

/** One lamp. `ahead` is its colour for somebody flying along the runway from end a, `back` for somebody coming the other way. */
export interface Lamp { s: number; y: number; h: number; ahead: RGB; back: RGB; kind: number; param: number; size: number; way: number; /** Stands on whatever ground is there, beyond the level part of the airfield. */ loose?: boolean }
type RGB = [number, number, number];
export const WHITE: RGB = [1, 0.93, 0.8], YELLOW: RGB = [1, 0.62, 0.1], RED: RGB = [1, 0.05, 0.02], GREEN: RGB = [0.06, 1, 0.36], BLUE: RGB = [0.08, 0.22, 1], OFF: RGB = [0, 0, 0];
const ROUND = 0, BEAM = 1, SLOPE = 2, WIGWAG = 3, FLASH = 4, BLINK = 5, DEG = Math.PI / 180;

/** Glide-path lights, seen from the lamp nearest the runway outwards. Two white and two red means you are on a 3 degree path. */
export const PAPI = [3.5, 3 + 1 / 6, 3 - 1 / 6, 2.5];
/** Centreline lights: white, then red and white from 900 m before the end, then all red for the last 300 m. */
export const centreColour = (left: number, i: number): RGB => (left > 900 ? WHITE : left > 300 ? (i % 2 ? RED : WHITE) : RED);
/** Edge lights: red before a displaced threshold, white, and yellow for the last 600 m or third of the runway. */
export const edgeColour = (s: number, length: number, shift: number): RGB => (s < shift - 1 ? RED : length - s < Math.min(600, length / 3) ? YELLOW : WHITE);

export function lampsOf(x: Spec, beacon: { s: number; y: number; h: number } | null): Lamp[] {
  const out: Lamp[] = [], L = x.runway.length, H = x.runway.width / 2, G = x.lights, t = x.taxi, ends = x.marks.ends, [A, B] = [ends[0].shift, ends[1].shift];
  const put = (s: number, y: number, h: number, ahead: RGB, back: RGB, kind = ROUND, size = 0.4, param = 0, way = 0, loose = false) => out.push({ s, y, h, ahead, back, kind, param, size, way, loose });
  if (G.edge) {
    const n = Math.round(L / G.edge); for (let i = 0; i <= n; i++) { const s = (i / n) * L; for (const d of [-1, 1]) put(s, d * (H + 1.8), 0.35, edgeColour(s, L, A), edgeColour(L - s, L, B)); }
    for (const end of [0, 1]) {
      const shift = ends[end].shift, at = (d: number) => (end ? L - d : d), way = end ? 1 : -1, two = (mine: RGB, other: RGB): [RGB, RGB] => (end ? [other, mine] : [mine, other]);
      // Green to land over, red to stop at. With a displaced threshold the green ones stand beside the runway.
      for (let y = -H + 1.5; y <= H - 1.4; y += 3) put(at(-1.5), y, 0.25, ...two(shift > 1 ? OFF : GREEN, RED), BEAM, 0.42);
      if (shift > 1) for (const d of [-1, 1]) for (let i = 0; i < 5; i++) put(at(shift), d * (H + 3 + i * 2.5), 0.35, ...two(GREEN, OFF), BEAM, 0.5);
      if (G.zone) for (let d = 60; d <= Math.min(900, ends[end].lda / 2); d += 60) for (const k of [-1, 1]) for (let i = 0; i < 3; i++) put(at(shift + d), k * (x.marks.gap + i * 1.5), 0.05, ...two(WHITE, OFF), BEAM, 0.24);
      const lamp = (d: number, y: number, size = 0.55) => put(at(shift - d), y, 0.6, ...two(WHITE, OFF), BEAM, size, 0, 0, d > shift);
      if (G.approach === 'full') {
        for (let d = 30; d <= 900; d += 30) { for (let i = -2; i <= 2; i++) lamp(d, i); if (d >= 300) put(at(shift - d), 0, 0.9, ...two([1, 1, 1], OFF), FLASH, 0.9, 1 - d / 900, way, d > shift); }
        for (const d of [150, 300, 450, 600, 750]) { const half = (d + 300) * 0.025; for (let y = 4; y <= half; y += 2.7) { lamp(d, y); lamp(d, -y); } }
      } else if (G.approach === 'simple') { for (let d = 60; d <= 420; d += 60) for (const y of [-1, 0, 1]) lamp(d, y, 0.6); for (let y = 3; y <= 15; y += 3) { lamp(300, y, 0.6); lamp(300, -y, 0.6); } }
    }
    if (G.centre) { let i = 0; for (let s = 15; s < L; s += 30, i++) put(s, 0.6, 0.03, centreColour(L - s, i), centreColour(s, i), BEAM, 0.24); }
  }
  // These stay in use by day and at airfields without other lights.
  if (G.papi) for (const end of [0, 1]) { const E = ends[end], way = end ? 1 : -1; PAPI.forEach((a, i) => put(end ? L - E.shift - E.aim : E.shift + E.aim, way * (H + 15 + i * 9), 0.7, WHITE, WHITE, SLOPE, 1.5, a * DEG, way)); }
  if (t && G.edge) {
    const free = (s: number) => t.exits.every((e) => Math.abs(e.s - s) > t.half + 11), edge = t.half + 1.6;
    if (t.kind === 'full') { const n = Math.round((t.span[1] - t.span[0]) / 45); for (let i = 0; i <= n; i++) { const s = t.span[0] + ((t.span[1] - t.span[0]) * i) / n; if (free(s)) put(s, t.side * (t.at - edge), 0.3, BLUE, BLUE, ROUND, 0.26); if (!t.apron || Math.abs(s - t.apron.s) > t.apron.half + 4) put(s, t.side * (t.at + edge), 0.3, BLUE, BLUE, ROUND, 0.26); } if (G.taxiCentre) for (let s = t.span[0]; s <= t.span[1]; s += 30) put(s, t.side * t.at, 0.03, GREEN, GREEN, ROUND, 0.2); }
    for (const e of t.exits) {
      for (let v = H + 26; v < t.at - 24; v += 30) for (const d of [-1, 1]) put(e.s + d * edge, t.side * v, 0.3, BLUE, BLUE, ROUND, 0.26);
      if (G.taxiCentre) for (let v = H + 8; v < t.at - 8; v += 20) put(e.s, t.side * v, 0.03, GREEN, GREEN, ROUND, 0.2);
      for (const d of [-1, 1]) for (const k of [0, 1]) put(e.s + d * (edge + 2) + k * 0.6, t.side * t.hold, 0.7, YELLOW, YELLOW, WIGWAG, 0.36, k * 0.5);
    }
  }
  if (beacon) put(beacon.s, beacon.y, beacon.h, RED, RED, BLINK, 0.9);
  return out;
}
