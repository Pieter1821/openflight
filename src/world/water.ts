/** Where the water is in a square of heights. The sea lies at zero. A lake is a large area at exactly one height that also looks like water in the photo. */
export interface Photo { size: number; px: Uint8ClampedArray }
/** Metres from the shore that still make a difference: beyond it all water looks the same. */
export const SHORE = 500;

/** Dark, or clearly more blue-green than red. Fields are green without the blue, and concrete, sand and snow have as much red. */
export const watery = (r: number, g: number, b: number): boolean => { const top = Math.max(g, b); return top < 26 || (r < 150 && r < top * 0.82 && b > g * 0.66); };

/** Heights come in steps of half a metre, so flat land has level patches too. That is why size and colour both count. Returns 1 for the sea, 2 for places that could be a lake, and how many of those there are. */
export function level(d: Float32Array, S: number): { map: Uint8Array; lakes: number[][] } {
  const map = new Uint8Array(S * S), seen = new Uint8Array(S * S), stack: number[] = [], lakes: number[][] = [];
  for (let i = 0; i < S * S; i++) if (d[i] <= 0.05 && d[i] > -8 && (d[i] === d[i % S === S - 1 ? i - 1 : i + 1] || d[i] === d[i >= S * (S - 1) ? i - S : i + S])) map[i] = 1;
  for (let y = 0; y < S - 1; y++) for (let x = 0; x < S - 1; x++) {
    const s = y * S + x, h = d[s]; if (seen[s] || map[s] || d[s + 1] !== h || d[s + S] !== h || d[s + S + 1] !== h) continue;
    const all = [s]; let edge = false; seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop()!, u = i % S, v = (i / S) | 0; if (!u || !v || u === S - 1 || v === S - 1) edge = true;
      for (const [j, ok] of [[i - 1, u > 0], [i + 1, u < S - 1], [i - S, v > 0], [i + S, v < S - 1]] as const) if (ok && !seen[j] && d[j] === h) { seen[j] = 1; all.push(j); stack.push(j); }
    }
    // One that runs over the edge may be much larger next door.
    if (all.length >= (edge ? 24 : 90)) { lakes.push(all); for (const i of all) map[i] = 2; }
  }
  return { map, lakes };
}
/** Keeps the lakes that look like water, and turns the rest back into land. */
export function settle(map: Uint8Array, lakes: number[][], S: number, photo: Photo | null): void {
  for (const all of lakes) {
    let wet = 0, n = 0; if (photo) for (let k = 0, by = Math.max(1, Math.floor(all.length / 400)); k < all.length; k += by, n++) { const x = Math.floor((((all[k] % S) + 0.5) / S) * photo.size), y = Math.floor((((all[k] / S) | 0) + 0.5) / S * photo.size), i = (y * photo.size + x) * 4; if (watery(photo.px[i], photo.px[i + 1], photo.px[i + 2])) wet++; }
    const is = n > 0 && wet / n > (all.length > 2000 ? 0.5 : 0.66) ? 1 : 0; for (const i of all) map[i] = is;
  }
}
/** On a low coast the heights are often a few metres and a few dozen metres off. Where the photo shows water right next to the sea, it is the sea. */
export function coast(map: Uint8Array, d: Float32Array, S: number, photo: Photo, top = 14): number {
  const at = (i: number) => { const x = Math.floor((((i % S) + 0.5) / S) * photo.size), y = Math.floor(((((i / S) | 0) + 0.5) / S) * photo.size), k = (y * photo.size + x) * 4; return watery(photo.px[k], photo.px[k + 1], photo.px[k + 2]); };
  const stack: number[] = [], seen = new Uint8Array(S * S); let n = 0; for (let i = 0; i < S * S; i++) if (map[i] === 1 && d[i] <= 0.05) stack.push(i);
  while (stack.length) { const i = stack.pop()!, u = i % S, v = (i / S) | 0; for (const [j, ok] of [[i - 1, u > 0], [i + 1, u < S - 1], [i - S, v > 0], [i + S, v < S - 1]] as const) if (ok && !seen[j] && map[j] !== 1 && d[j] < top) { seen[j] = 1; if (at(j)) { map[j] = 1; n++; stack.push(j); } } }
  return n;
}
/** The same water with a strip of its neighbours around it, so the shore of the next square is seen in time. `next` gives the heights next door, or null where they are not known. */
export function framed(map: Uint8Array, d: Float32Array, S: number, P: number, next: (dx: number, dy: number) => Float32Array | null): Uint8Array {
  const W = S + 2 * P, out = new Uint8Array(W * W).fill(1); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) out[(y + P) * W + x + P] = map[y * S + x] & 1;
  const lake = new Set<number>(); for (let i = 0; i < S; i++) for (const k of [i, (S - 1) * S + i, i * S, i * S + S - 1]) if (map[k] & 1 && d[k] > 0.05) lake.add(d[k]);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const t = dx || dy ? next(dx, dy) : null; if (!t) continue; for (let y = dy < 0 ? 0 : dy ? S + P : P, yy = dy ? y + P : S + P; y < yy; y++) for (let x = dx < 0 ? 0 : dx ? S + P : P, xx = dx ? x + P : S + P; x < xx; x++) { const h = t[(y - P - dy * S) * S + x - P - dx * S]; out[y * W + x] = h <= 0.05 || lake.has(h) ? 1 : 0; } }
  return out;
}
/** Steps to the nearest land for every place on the water, up to `most`. What lies past the edge is not known, so it counts as more water. */
export function offshore(map: Uint8Array, S: number, most: number): Float32Array {
  const o = new Float32Array(S * S), D = Math.SQRT2; for (let i = 0; i < o.length; i++) o[i] = map[i] === 1 ? most : 0;
  for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) if (o[i]) o[i] = Math.min(o[i], x ? o[i - 1] + 1 : most, y ? o[i - S] + 1 : most, x && y ? o[i - S - 1] + D : most, y && x < S - 1 ? o[i - S + 1] + D : most);
  for (let y = S - 1, i = S * S - 1; y >= 0; y--) for (let x = S - 1; x >= 0; x--, i--) if (o[i]) o[i] = Math.min(o[i], x < S - 1 ? o[i + 1] + 1 : most, y < S - 1 ? o[i + S] + 1 : most, x < S - 1 && y < S - 1 ? o[i + S + 1] + D : most, y < S - 1 && x ? o[i + S - 1] + D : most);
  return o;
}
