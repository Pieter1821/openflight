/// <reference lib="webworker" />
/** Builds the tiling noise textures once at start-up, off the main thread. */
const hash = (x: number, y: number, z: number, s: number) => {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(s, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  h = Math.imul(h, 2246822519); return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

function value(size: number, f: number, seed: number, out: Float32Array, amp: number, depth: number): void {
  const lat = new Float32Array(f * f * f);
  for (let i = 0; i < lat.length; i++) lat[i] = hash(i % f, ((i / f) | 0) % f, (i / (f * f)) | 0, seed);
  for (let z = 0, k = 0; z < depth; z++) {
    const pz = (z / size) * f, z0 = pz | 0, wz = fade(pz - z0), za = (z0 % f) * f * f, zb = ((z0 + 1) % f) * f * f;
    for (let y = 0; y < size; y++) {
      const py = (y / size) * f, y0 = py | 0, wy = fade(py - y0), ya = (y0 % f) * f, yb = ((y0 + 1) % f) * f;
      for (let x = 0; x < size; x++, k++) {
        const px = (x / size) * f, x0 = px | 0, wx = fade(px - x0), xa = x0 % f, xb = (x0 + 1) % f;
        const m = (o: number) => lat[o + xa] + (lat[o + xb] - lat[o + xa]) * wx;
        const a = m(za + ya) + (m(za + yb) - m(za + ya)) * wy, b = m(zb + ya) + (m(zb + yb) - m(zb + ya)) * wy;
        out[k] += (a + (b - a) * wz) * amp;
      }
    }
  }
}

function worley(size: number, f: number, seed: number, out: Float32Array, amp: number): void {
  const pts = new Float32Array(f * f * f * 3);
  for (let z = 0, i = 0; z < f; z++) for (let y = 0; y < f; y++) for (let x = 0; x < f; x++, i += 3) { pts[i] = hash(x, y, z, seed); pts[i + 1] = hash(x, y, z, seed + 1); pts[i + 2] = hash(x, y, z, seed + 2); }
  for (let z = 0, k = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, k++) {
    const px = (x / size) * f, py = (y / size) * f, pz = (z / size) * f, cx = px | 0, cy = py | 0, cz = pz | 0;
    let best = 9;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const i = (((cz + a + f) % f) * f * f + ((cy + b + f) % f) * f + ((cx + c + f) % f)) * 3;
      const dx = cx + c + pts[i] - px, dy = cy + b + pts[i + 1] - py, dz = cz + a + pts[i + 2] - pz, d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
    }
    out[k] += (1 - Math.min(1, Math.sqrt(best))) * amp;
  }
}

/** Flat cells for the ground: how close the middle of a cell is, and how close the crack between two cells. */
function cells(size: number, f: number, seed: number, use: (i: number, near: number, crack: number) => void): void {
  for (let y = 0, k = 0; y < size; y++) for (let x = 0; x < size; x++, k++) {
    const px = (x / size) * f, py = (y / size) * f, cx = px | 0, cy = py | 0; let a = 9, b = 9;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const u = (cx + i + f) % f, v = (cy + j + f) % f, d = Math.hypot(cx + i + hash(u, v, 0, seed) - px, cy + j + hash(u, v, 0, seed + 1) - py); if (d < a) { b = a; a = d; } else if (d < b) b = d; }
    use(k, Math.max(0, 1 - a), Math.min(1, (b - a) * 2.2));
  }
}
/** Close-up ground, tiling: grass tufts in R, cracked rock in G, soil with pebbles in B, and larger clumps in A. */
function ground(D: number): Uint8Array {
  const n = D * D, L = [0, 1, 2, 3].map(() => new Float32Array(n)), [R, G, B, A] = L; const low = new Float32Array(n);
  value(D, 128, 61, R, 0.35, 1); value(D, 64, 62, R, 0.25, 1); cells(D, 72, 63, (i, m) => { R[i] += m * m * 0.7; }); cells(D, 30, 65, (i, m) => { R[i] += m * 0.35; });
  value(D, 8, 71, low, 1, 1); value(D, 16, 72, low, 0.6, 1); value(D, 64, 73, G, 0.3, 1); value(D, 32, 74, G, 0.35, 1); for (let i = 0; i < n; i++) G[i] += 1 - Math.abs(low[i] - 0.8) * 1.6; cells(D, 9, 75, (i, _, c) => { G[i] += Math.min(1, c * 3) * 0.55; }); cells(D, 26, 77, (i, _, c) => { G[i] += Math.min(1, c * 2.4) * 0.3; });
  value(D, 128, 81, B, 0.5, 1); value(D, 48, 82, B, 0.4, 1); value(D, 12, 83, B, 0.5, 1); cells(D, 60, 84, (i, m, c) => { if (m > 0.62) B[i] += 0.5 * c; });
  value(D, 4, 91, A, 1, 1); value(D, 8, 92, A, 0.8, 1); value(D, 20, 93, A, 0.6, 1); cells(D, 14, 94, (i, m) => { A[i] += m * 0.7; });
  const E = L.map(equalise), out = new Uint8Array(n * 4); for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) out[i * 4 + c] = E[c][i]; return out;
}

/** Spreads values evenly over 0..255 so coverage settings behave predictably. */
function equalise(a: Float32Array): Uint8Array {
  let lo = Infinity, hi = -Infinity;
  for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const bins = new Uint32Array(4096), s = 4095 / (hi - lo || 1), out = new Uint8Array(a.length);
  for (const v of a) bins[((v - lo) * s) | 0]++;
  let run = 0; const map = new Uint8Array(4096);
  for (let i = 0; i < 4096; i++) { run += bins[i]; map[i] = (run / a.length) * 255; }
  for (let i = 0; i < a.length; i++) out[i] = map[((a[i] - lo) * s) | 0];
  return out;
}

/** Open water, tiling: many wave trains that all run more or less with the wind, long ones and short ones. R and G hold how steep the water is along and across the wind, B how high it stands. */
function waves(D: number): Uint8Array {
  const n = D * D, along = new Float32Array(n), across = new Float32Array(n), high = new Float32Array(n), out = new Uint8Array(n * 4);
  for (let i = 0; i < 48; i++) {
    const k = 2.2 * 17 ** (i / 47), way = (hash(i, 1, 0, 7) + hash(i, 2, 0, 7) + hash(i, 3, 0, 7) - 1.5) * 1.15, x = Math.round(k * Math.cos(way)), y = Math.round(k * Math.sin(way)), l = Math.hypot(x, y) || 1, steep = l ** -0.12, start = hash(i, 4, 0, 7) * 2 * Math.PI;
    for (let v = 0, o = 0; v < D; v++) for (let u = 0; u < D; u++, o++) { const a = ((x * u + y * v) / D) * 2 * Math.PI + start, c = Math.cos(a) * steep; along[o] += (c * x) / l; across[o] += (c * y) / l; high[o] += (Math.sin(a) * steep) / l; }
  }
  const spread = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / n), s = spread(along) * 3.2, h = spread(high) * 3.2, byte = (v: number) => Math.max(0, Math.min(255, 127.5 + 127.5 * v));
  for (let i = 0; i < n; i++) { out[i * 4] = byte(along[i] / s); out[i * 4 + 1] = byte(across[i] / s); out[i * 4 + 2] = byte(high[i] / h); out[i * 4 + 3] = 255; } return out;
}

self.onmessage = () => {
  const S = 64, n = S * S * S, r = new Float32Array(n), g = new Float32Array(n);
  value(S, 4, 1, r, 0.5, S); value(S, 8, 2, r, 0.25, S); value(S, 16, 3, r, 0.1, S); worley(S, 4, 4, r, 0.45); worley(S, 8, 7, r, 0.2);
  worley(S, 8, 10, g, 0.6); worley(S, 16, 13, g, 0.4);
  const R = equalise(r), G = equalise(g), vol = new Uint8Array(n * 2);
  for (let i = 0; i < n; i++) { vol[i * 2] = R[i]; vol[i * 2 + 1] = G[i]; }
  const D = 256, det = new Uint8Array(D * D * 4);
  for (let c = 0; c < 3; c++) {
    const a = new Float32Array(D * D); let amp = 0.5;
    for (let f = 8 << c; f <= 128; f *= 2, amp *= 0.6) value(D, f, 20 + c * 9 + f, a, amp, 1);
    const e = equalise(a);
    for (let i = 0; i < D * D; i++) det[i * 4 + c] = e[i];
  }
  for (let i = 0; i < D * D; i++) det[i * 4 + 3] = 255;
  const land = ground(512), sea = waves(256); self.postMessage({ vol, size: S, det, dsize: D, land, lsize: 512, sea, ssize: 256 }, [vol.buffer, det.buffer, land.buffer, sea.buffer] as Transferable[]);
};
