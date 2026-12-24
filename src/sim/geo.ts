/** Vector, quaternion and Earth maths. Everything is 64-bit; only the GPU sees 32-bit, camera-relative numbers. */
export type V3 = [number, number, number];
/** Quaternion as w, x, y, z. */
export type Q4 = [number, number, number, number];
/** Latitude and longitude in radians, height in metres. */
export interface Lla { lat: number; lon: number; h: number }

export const DEG = Math.PI / 180;
export const EARTH_A = 6378137;
const F = 1 / 298.257223563;
const EARTH_B = EARTH_A * (1 - F);
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Wraps an angle to -pi..pi. */
export const wrapPi = (a: number) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => scale(a, 1 / (len(a) || 1));

export function llaToEcef(lat: number, lon: number, h: number): V3 {
  const sl = Math.sin(lat), cl = Math.cos(lat);
  const n = EARTH_A / Math.sqrt(1 - E2 * sl * sl);
  return [(n + h) * cl * Math.cos(lon), (n + h) * cl * Math.sin(lon), (n * (1 - E2) + h) * sl];
}

export function ecefToLla(p: V3): Lla {
  const r = Math.hypot(p[0], p[1]);
  const th = Math.atan2(p[2] * EARTH_A, r * EARTH_B);
  const st = Math.sin(th), ct = Math.cos(th);
  const lat = Math.atan2(p[2] + EP2 * EARTH_B * st * st * st, r - E2 * EARTH_A * ct * ct * ct);
  const sl = Math.sin(lat), cl = Math.cos(lat);
  const n = EARTH_A / Math.sqrt(1 - E2 * sl * sl);
  const h = cl > 1e-3 ? r / cl - n : Math.abs(p[2]) / Math.abs(sl) - n * (1 - E2);
  return { lat, lon: Math.atan2(p[1], p[0]), h };
}

export interface Ned { n: V3; e: V3; d: V3 }
export function nedBasis(lat: number, lon: number): Ned {
  const sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
  return { n: [-sl * co, -sl * so, cl], e: [-so, co, 0], d: [-cl * co, -cl * so, -sl] };
}

export const qmul = (a: Q4, b: Q4): Q4 => [
  a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
  a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
  a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
  a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];
export const qnorm = (q: Q4): Q4 => {
  const s = 1 / (Math.hypot(q[0], q[1], q[2], q[3]) || 1);
  return [q[0] * s, q[1] * s, q[2] * s, q[3] * s];
};
export const qconj = (q: Q4): Q4 => [q[0], -q[1], -q[2], -q[3]];

/** Columns of the returned matrix are the body axes written in the outer frame. */
export function qToMat(q: Q4): [V3, V3, V3] {
  const [w, x, y, z] = q;
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)],
    [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)],
    [2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)],
  ];
}

export function qFromMat(c0: V3, c1: V3, c2: V3): Q4 {
  const m00 = c0[0], m10 = c0[1], m20 = c0[2], m01 = c1[0], m11 = c1[1], m21 = c1[2], m02 = c2[0], m12 = c2[1], m22 = c2[2];
  const t = m00 + m11 + m22;
  if (t > 0) { const s = Math.sqrt(t + 1) * 2; return [s / 4, (m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s]; }
  if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; return [(m21 - m12) / s, s / 4, (m01 + m10) / s, (m02 + m20) / s]; }
  if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; return [(m02 - m20) / s, (m01 + m10) / s, s / 4, (m12 + m21) / s]; }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
  return [(m10 - m01) / s, (m02 + m20) / s, (m12 + m21) / s, s / 4];
}

export function qslerp(a: Q4, b: Q4, t: number): Q4 {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1; d *= s;
  let wa = 1 - t, wb = t * s;
  if (d < 0.9995) { const th = Math.acos(d), i = 1 / Math.sin(th); wa = Math.sin((1 - t) * th) * i; wb = Math.sin(t * th) * i * s; }
  return qnorm([a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb]);
}

/** Body-to-ECEF attitude from heading, pitch and roll (radians) at a place on Earth. */
export function attitude(lat: number, lon: number, hdg: number, pitch: number, roll: number): Q4 {
  const b = nedBasis(lat, lon);
  const h = hdg / 2, p = pitch / 2, r = roll / 2;
  const qh: Q4 = [Math.cos(h), 0, 0, Math.sin(h)], qp: Q4 = [Math.cos(p), 0, Math.sin(p), 0], qr: Q4 = [Math.cos(r), Math.sin(r), 0, 0];
  return qnorm(qmul(qFromMat(b.n, b.e, b.d), qmul(qh, qmul(qp, qr))));
}

export function eulerFrom(q: Q4, b: Ned): { hdg: number; pitch: number; roll: number } {
  const [x, y, z] = qToMat(q);
  const hdg = Math.atan2(dot(x, b.e), dot(x, b.n));
  return { hdg: hdg < 0 ? hdg + 2 * Math.PI : hdg, pitch: Math.asin(clamp(-dot(x, b.d), -1, 1)), roll: Math.atan2(dot(y, b.d), dot(z, b.d)) };
}

/** Speed of sound in still air, m/s. */
export const soundSpeed = (h: number): number => 340.3 * Math.sqrt(Math.max(216.65, 288.15 - 0.0065 * h) / 288.15);

/** International Standard Atmosphere up to 20 km. */
export function airDensity(h: number): number {
  if (h < 11000) return 1.225 * Math.pow(1 - 2.25577e-5 * Math.max(h, -500), 4.2559);
  return 0.36391 * Math.exp(-(h - 11000) / 6341.6);
}
