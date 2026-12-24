import { DEG, clamp, qnorm, type Q4, type V3 } from '../sim/geo.ts';

/** Binary aircraft state, shared by the browser and the server so the two can never disagree. */
export interface PlaneState { lat: number; lon: number; h: number; vel: V3; q: Q4; w: V3; aileron: number; elevator: number; rudder: number; throttle: number; flaps: number; ground: boolean }

export const PROTOCOL = 4;
/** Fastest speed a record can hold, m/s. A fighter at height passes 550. */
export const TOP_SPEED = 680;
export const MSG_STATE = 1, MSG_SNAPSHOT = 2;
export const STATE_BYTES = 30, UPLINK_BYTES = 7 + STATE_BYTES, HEADER_BYTES = 8;
/** Bytes per aircraft at each distance tier, including id and age. */
export const NEAR_BYTES = 3 + 30, MID_BYTES = 3 + 22, FAR_BYTES = 3 + 18;

const i8 = (v: number, max: number) => Math.round(clamp(v / max, -1, 1) * 127);
const R = Math.SQRT1_2;

/** Smallest-three quaternion packing: 2 bits say which part was dropped, 10 bits for each of the rest. */
export function packQuat(q: Q4): number {
  let m = 0; for (let i = 1; i < 4; i++) if (Math.abs(q[i]) > Math.abs(q[m])) m = i;
  const s = q[m] < 0 ? -1 : 1; let out = m;
  for (let i = 0; i < 4; i++) if (i !== m) out = out * 1024 + Math.round((clamp((q[i] * s) / R, -1, 1) * 0.5 + 0.5) * 1023);
  return out >>> 0;
}
export function unpackQuat(v: number): Q4 {
  const m = v >>> 30, a = [(v >>> 20) & 1023, (v >>> 10) & 1023, v & 1023].map((x) => ((x / 1023) * 2 - 1) * R), q: number[] = []; let k = 0, sum = 0;
  for (let i = 0; i < 4; i++) if (i === m) q.push(0); else { sum += a[k] * a[k]; q.push(a[k++]); }
  q[m] = Math.sqrt(Math.max(0, 1 - sum)); return qnorm(q as Q4);
}

/** Order matters: far and mid tiers are prefixes of the full record, so one encoding serves all three. */
export function writeState(d: DataView, o: number, s: PlaneState): void {
  d.setInt32(o, Math.round((s.lat / DEG) * 1e7), true); d.setInt32(o + 4, Math.round((s.lon / DEG) * 1e7), true); d.setInt32(o + 8, Math.round(s.h * 100), true);
  for (let i = 0; i < 3; i++) d.setInt16(o + 12 + i * 2, Math.round(clamp(s.vel[i], -TOP_SPEED, TOP_SPEED) * 48), true);
  d.setUint32(o + 18, packQuat(s.q), true);
  for (let i = 0; i < 3; i++) d.setInt8(o + 22 + i, i8(s.w[i], 4));
  d.setInt8(o + 25, i8(s.aileron, 0.6)); d.setInt8(o + 26, i8(s.elevator, 0.6)); d.setInt8(o + 27, i8(s.rudder, 0.6));
  d.setUint8(o + 28, Math.round(clamp(s.throttle, 0, 1) * 255)); d.setUint8(o + 29, Math.round(clamp(s.flaps, 0, 1) * 100) | (s.ground ? 128 : 0));
}
export function readState(d: DataView, o: number, bytes: number): PlaneState {
  const s: PlaneState = { lat: (d.getInt32(o, true) / 1e7) * DEG, lon: (d.getInt32(o + 4, true) / 1e7) * DEG, h: d.getInt32(o + 8, true) / 100, vel: [d.getInt16(o + 12, true) / 48, d.getInt16(o + 14, true) / 48, d.getInt16(o + 16, true) / 48], q: [0, 0, 0, 0], w: [0, 0, 0], aileron: 0, elevator: 0, rudder: 0, throttle: 0.6, flaps: 0, ground: false };
  if (bytes >= 22) s.q = unpackQuat(d.getUint32(o + 18, true));
  if (bytes >= 30) {
    s.w = [d.getInt8(o + 22), d.getInt8(o + 23), d.getInt8(o + 24)].map((v) => (v / 127) * 4) as V3; s.aileron = (d.getInt8(o + 25) / 127) * 0.6; s.elevator = (d.getInt8(o + 26) / 127) * 0.6; s.rudder = (d.getInt8(o + 27) / 127) * 0.6;
    s.throttle = d.getUint8(o + 28) / 255; const f = d.getUint8(o + 29); s.flaps = (f & 127) / 100; s.ground = f > 127;
  }
  return s;
}
export function encodeUplink(seq: number, ms: number, s: PlaneState): ArrayBuffer {
  const b = new ArrayBuffer(UPLINK_BYTES), d = new DataView(b); d.setUint8(0, MSG_STATE); d.setUint16(1, seq & 65535, true); d.setUint32(3, ms >>> 0, true); writeState(d, 7, s); return b;
}
export interface Remote { id: number; at: number; state: PlaneState; tier: 0 | 1 | 2 }
export function decodeSnapshot(b: ArrayBuffer): { time: number; list: Remote[] } | null {
  const d = new DataView(b); if (b.byteLength < HEADER_BYTES || d.getUint8(0) !== MSG_SNAPSHOT) return null;
  const time = d.getUint32(1, true), n = [d.getUint8(5), d.getUint8(6), d.getUint8(7)], size = [NEAR_BYTES, MID_BYTES, FAR_BYTES], list: Remote[] = []; let o = HEADER_BYTES;
  for (let t = 0; t < 3; t++) for (let i = 0; i < n[t]; i++, o += size[t]) { if (o + size[t] > b.byteLength) return null; list.push({ id: d.getUint16(o, true), at: time - d.getUint8(o + 2) * 8, state: readState(d, o + 3, size[t] - 3), tier: t as 0 | 1 | 2 }); }
  return { time, list };
}

export type Hello = { t: 'hello'; v: number; name: string; livery: number; kind: number; room: string };
export type ServerText = { t: 'welcome'; id: number; time: number } | { t: 'info'; list: [number, string, number, number][] } | { t: 'gone'; ids: number[] } | { t: 'online'; n: number } | { t: 'bye'; why: string };

/** Printable, short and never empty. */
export function cleanName(raw: unknown, id: number): string {
  const s = String(raw ?? '').normalize('NFKC').replace(/[^\p{L}\p{N} ._'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16); return s || `Pilot ${id}`;
}
