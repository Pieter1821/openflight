import { DEG, llaToEcef, type V3 } from '../src/sim/geo.ts';
import { FAR_BYTES, HEADER_BYTES, MID_BYTES, MSG_SNAPSHOT, MSG_STATE, NEAR_BYTES, STATE_BYTES, UPLINK_BYTES, cleanName, readState, TOP_SPEED } from '../src/net/protocol.ts';

/** Who hears about whom, and how often. Distances in metres. */
export const TIERS = [{ range: 3000, cap: 10, every: 1, bytes: NEAR_BYTES }, { range: 12000, cap: 18, every: 3, bytes: MID_BYTES }, { range: 60000, cap: 22, every: 10, bytes: FAR_BYTES }] as const;
export const TICK_HZ = 10;
const CELL = 0.6 * DEG, MAX_SPEED = TOP_SPEED;
/** Nobody is told about more aircraft than this, so only the nearest few are ever put in order. */
const MOST = TIERS.reduce((n, t) => n + t.cap, 0), dist = new Float64Array(MOST + 1), pick: Pilot[] = [];

export interface Pilot {
  id: number; name: string; livery: number; kind: number; flying: boolean; send(data: ArrayBuffer | string): void; backlog(): number;
  rec: Uint8Array; pos: V3; lat: number; lon: number; seen: number; tokens: number; refill: number; strikes: number; jumped: number; known: Set<number>; sets: [Pilot[], Pilot[], Pilot[]]; cell: string;
}

/** The shared sky: state, interest management and plausibility checks. No sockets in here, so it can be tested directly. */
export class Sky {
  readonly pilots = new Map<number, Pilot>();
  readonly stats = { bytesOut: 0, packetsOut: 0, bytesIn: 0, dropped: 0, rejected: 0 };
  private cells = new Map<string, Set<Pilot>>(); private nextId = 1; private tickNo = 0; private t0: number; private now: () => number; private wide: boolean;

  /** In a `wide` sky, used for private rooms, everyone hears about everyone however far apart they are. */
  constructor(now: () => number = () => performance.now(), wide = false) { this.wide = wide; this.now = now; this.t0 = now(); }
  get time(): number { return Math.round(this.now() - this.t0) >>> 0; }
  get flying(): number { let n = 0; for (const p of this.pilots.values()) if (p.flying) n++; return n; }

  join(send: Pilot['send'], backlog: Pilot['backlog'] = () => 0): Pilot {
    while (this.pilots.has(this.nextId) || !this.nextId) this.nextId = (this.nextId + 1) & 65535;
    const p: Pilot = { id: this.nextId, name: '', livery: 0, kind: 0, flying: false, send, backlog, rec: new Uint8Array(STATE_BYTES), pos: [0, 0, 0], lat: 0, lon: 0, seen: 0, tokens: 20, refill: this.now(), strikes: 0, jumped: -1e9, known: new Set(), sets: [[], [], []], cell: '' };
    this.nextId = (this.nextId + 1) & 65535; this.pilots.set(p.id, p); return p;
  }
  /** Choosing another aircraft or paint has to reach pilots who already know this one. */
  private forget(p: Pilot): void { for (const o of this.pilots.values()) o.known.delete(p.id); }
  hello(p: Pilot, name: unknown, livery: unknown, kind: unknown = 0): void { p.kind = Number.isInteger(kind) ? Math.min(Math.max(kind as number, 0), 15) : 0; p.name = cleanName(name, p.id); p.livery = Number.isInteger(livery) ? Math.min(Math.max(livery as number, 0), 16 + 0xffffff) : 0; this.forget(p); p.send(JSON.stringify({ t: 'welcome', id: p.id, time: this.time })); }
  leave(p: Pilot): void { this.pilots.delete(p.id); this.cells.get(p.cell)?.delete(p); p.flying = false; }

  /** Accepts a state update if it is well-formed and physically possible. Returns false when it was refused. */
  update(p: Pilot, buf: ArrayBuffer): boolean {
    this.stats.bytesIn += buf.byteLength; const t = this.now();
    p.tokens = Math.min(30, p.tokens + ((t - p.refill) / 1000) * 22); p.refill = t;
    if (p.tokens < 1 || !p.name || buf.byteLength !== UPLINK_BYTES || new DataView(buf).getUint8(0) !== MSG_STATE) { p.strikes++; this.stats.rejected++; return false; }
    p.tokens--;
    const s = readState(new DataView(buf), 7, STATE_BYTES), sp = Math.hypot(...s.vel);
    if (Math.abs(s.lat) > 90 * DEG || Math.abs(s.lon) > 180 * DEG || s.h < -500 || s.h > 30000 || sp > MAX_SPEED) { p.strikes++; this.stats.rejected++; return false; }
    const pos = llaToEcef(s.lat, s.lon, s.h);
    if (p.flying) {
      const moved = Math.hypot(pos[0] - p.pos[0], pos[1] - p.pos[1], pos[2] - p.pos[2]), allowed = 250 + MAX_SPEED * ((t - p.seen) / 1000);
      // Restarting on a runway is a legal jump; doing it constantly is not.
      if (moved > allowed) { if (t - p.jumped < 1500) { p.strikes++; this.stats.rejected++; return false; } p.jumped = t; }
    }
    p.pos = pos; p.lat = s.lat; p.lon = s.lon; p.seen = t; p.rec.set(new Uint8Array(buf, 7, STATE_BYTES)); p.flying = true;
    const c = this.key(s.lat, s.lon); if (c !== p.cell) { this.cells.get(p.cell)?.delete(p); p.cell = c; let set = this.cells.get(c); if (!set) this.cells.set(c, (set = new Set())); set.add(p); }
    return true;
  }
  private key(lat: number, lon: number): string { const r = Math.floor(lat / CELL), n = Math.max(1, Math.floor((2 * Math.PI * Math.cos(r * CELL)) / CELL)); return `${r}:${((Math.floor(((lon + Math.PI) / (2 * Math.PI)) * n) % n) + n) % n}`; }

  private neighbours(p: Pilot): void {
    const [x, y, z] = p.pos, r0 = Math.floor(p.lat / CELL), wide = this.wide && this.pilots.size <= 50, most = wide ? Infinity : TIERS[2].range ** 2; let have = 0;
    const consider = (o: Pilot) => {
      if (o === p || !o.flying) return;
      const a = o.pos[0] - x, b = o.pos[1] - y, c = o.pos[2] - z, d = a * a + b * b + c * c; if (d >= (have < MOST ? most : dist[MOST - 1])) return;
      let i = have < MOST ? have++ : MOST - 1; while (i > 0 && dist[i - 1] > d) { dist[i] = dist[i - 1]; pick[i] = pick[i - 1]; i--; } dist[i] = d; pick[i] = o;
    };
    if (wide) for (const o of this.pilots.values()) consider(o); else for (let r = r0 - 1; r <= r0 + 1; r++) {
      const n = Math.max(1, Math.floor((2 * Math.PI * Math.cos(r * CELL)) / CELL)), c = Math.floor(((p.lon + Math.PI) / (2 * Math.PI)) * n), done = new Set<number>();
      for (let k = -1; k <= 1; k++) { const i = (((c + k) % n) + n) % n; if (done.has(i)) continue; done.add(i); const cell = this.cells.get(`${r}:${i}`); if (cell) for (const o of cell) consider(o); }
    }
    p.sets = [[], [], []]; let i = 0;
    for (let t = 0; t < 3; t++) while (i < have && p.sets[t].length < TIERS[t].cap && (dist[i] < TIERS[t].range ** 2 || (wide && t === 2))) p.sets[t].push(pick[i++]);
    pick.length = 0;
    const now = new Set<number>(), fresh: [number, string, number, number][] = [];
    for (const s of p.sets) for (const o of s) { now.add(o.id); if (!p.known.has(o.id)) fresh.push([o.id, o.name, o.livery, o.kind]); }
    const gone = [...p.known].filter((id) => !now.has(id)); p.known = now;
    if (fresh.length) this.out(p, JSON.stringify({ t: 'info', list: fresh })); if (gone.length) this.out(p, JSON.stringify({ t: 'gone', ids: gone }));
  }
  private out(p: Pilot, d: ArrayBuffer | string): void { this.stats.bytesOut += typeof d === 'string' ? d.length : d.byteLength; this.stats.packetsOut++; p.send(d); }

  tick(): void {
    const k = this.tickNo++, time = this.time, t = this.now();
    for (const p of this.pilots.values()) if (p.flying && t - p.seen > 8000) { p.flying = false; this.cells.get(p.cell)?.delete(p); p.cell = ''; }
    for (const p of this.pilots.values()) {
      if (!p.flying) continue;
      if ((k + p.id) % 5 === 0) this.neighbours(p);
      if (p.backlog() > 65536) { this.stats.dropped++; continue; }
      const n = [0, 0, 0]; let size = HEADER_BYTES;
      for (let i = 0; i < 3; i++) if ((k + p.id) % TIERS[i].every === 0) { n[i] = p.sets[i].length; size += n[i] * TIERS[i].bytes; }
      if (size === HEADER_BYTES) continue;
      const b = new Uint8Array(size), d = new DataView(b.buffer); d.setUint8(0, MSG_SNAPSHOT); d.setUint32(1, time, true); d.setUint8(5, n[0]); d.setUint8(6, n[1]); d.setUint8(7, n[2]); let o = HEADER_BYTES;
      for (let i = 0; i < 3; i++) for (let j = 0; j < n[i]; j++) { const q = p.sets[i][j], w = TIERS[i].bytes; d.setUint16(o, q.id, true); d.setUint8(o + 2, Math.min(255, Math.round((t - q.seen) / 8))); b.set(q.rec.subarray(0, w - 3), o + 3); o += w; }
      this.out(p, b.buffer);
    }
  }
  announce(): void { const m = JSON.stringify({ t: 'online', n: this.flying }); for (const p of this.pilots.values()) this.out(p, m); }
}
