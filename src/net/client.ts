import { NET_SEND_HZ } from '../config.ts';
import { add, clamp, cross, llaToEcef, lerp, nedBasis, norm, qFromMat, qslerp, scale, sub, dot, type Q4, type V3 } from '../sim/geo.ts';
import { PROTOCOL, decodeSnapshot, encodeUplink, type PlaneState, type ServerText } from './protocol.ts';

interface Sample { t: number; pos: V3; vel: V3; q: Q4; s: PlaneState }
export interface Other { id: number; name: string; livery: number; kind: number; a: Sample | null; b: Sample | null; gap: number; pos: V3; q: Q4; s: PlaneState | null; tier: number; /** Standing at its gate with everything off. */ parked?: boolean; /** Crashed, with the engine stopped. */ dead?: boolean; /** Part of your own flight, so you pass through each other. */ mate?: boolean }

/** Keeps the shared sky in step: sends our state, smooths everyone else's. */
export class Net {
  readonly others = new Map<number, Other>(); online: number | null = null; onOnline: (n: number | null) => void = () => {}; /** The sky would not have us, and says why. */ onRefused: (why: string) => void = () => {};
  readonly stats = { inBytes: 0, outBytes: 0, inRate: 0, outRate: 0 };
  private ws: WebSocket | null = null; hello: { name: string; livery: number; kind: number; room: string } | null = null; private room = ''; /** Turned away: no more knocking until the next flight. */ private refused = false; private wait = 1000; private seq = 0; private nextSend = 0; private skew = Infinity; private rateAt = 0;

  /** The page says where the shared sky is. Without an address there is none, and this says so by returning false. */
  connect(): boolean {
    const at = document.querySelector<HTMLMetaElement>('meta[name=sky]')?.content; if (!at) { this.onOnline(null); return false; }
    const ws = this.ws = new WebSocket(new URL(at, location.href).href.replace(/^http/, 'ws')); ws.binaryType = 'arraybuffer';
    ws.onopen = () => { this.skew = Infinity; if (this.hello) this.greet(); };
    ws.onmessage = (e) => { const d = e.data as ArrayBuffer | string; this.stats.inBytes += typeof d === 'string' ? d.length : d.byteLength; try { if (typeof d === 'string') this.text(JSON.parse(d) as ServerText); else this.snapshot(d); } catch { /* A message we can't read is skipped, and the next one may be fine. */ } };
    ws.onclose = () => { this.ws = null; this.others.clear(); if (this.online !== null || this.wait === 1000) { this.online = null; this.onOnline(null); } if (this.refused) return; setTimeout(() => this.connect(), this.wait); this.wait = Math.min(this.wait * 1.8, 60000); };
    return true;
  }
  fly(name: string, livery: number, kind: number, room = ''): void { this.hello = { name, livery, kind, room }; if (this.ws?.readyState === WebSocket.OPEN) this.greet(); else if (this.refused && !this.ws) { this.refused = false; this.wait = 1000; this.connect(); } }
  private greet(): void { this.ws!.send(JSON.stringify({ t: 'hello', v: PROTOCOL, ...this.hello })); }

  private text(m: ServerText): void {
    // Another room is another sky, with its own pilots and its own clock.
    if (m.t === 'welcome') { this.wait = 1000; if (this.room !== this.hello?.room) { this.room = this.hello?.room ?? ''; this.others.clear(); this.skew = Infinity; } }
    else if (m.t === 'online') { this.online = m.n; this.onOnline(m.n); }
    else if (m.t === 'info') for (const [id, name, livery, kind] of m.list) { const o = this.others.get(id); if (o) { o.name = name; o.livery = livery; o.kind = kind; } else this.others.set(id, { id, name, livery, kind, a: null, b: null, gap: 0.1, pos: [0, 0, 0], q: [1, 0, 0, 0], s: null, tier: 2 }); }
    else if (m.t === 'bye') { this.refused = true; this.others.clear(); this.onRefused(typeof m.why === 'string' ? m.why : 'The shared sky is closed right now.'); this.ws?.close(); }
    else if (m.t === 'gone') for (const id of m.ids) this.others.delete(id);
  }

  private snapshot(b: ArrayBuffer): void {
    const m = decodeSnapshot(b); if (!m) return;
    // The smallest delay seen so far is the best guess at the clock offset; let it drift up slowly.
    const off = performance.now() - m.time; this.skew = Math.min(this.skew + 0.05, off);
    for (const r of m.list) {
      const o = this.others.get(r.id); if (!o || (o.b && r.at <= o.b.t)) continue;
      const s = r.state, pos = llaToEcef(s.lat, s.lon, s.h); let q = s.q;
      if (r.tier === 2) { const n = nedBasis(s.lat, s.lon), f = Math.hypot(...s.vel) > 3 ? norm(s.vel) : n.n, y = norm(cross(n.d, f)); q = o.b && o.tier < 2 ? o.b.q : qFromMat(f, y, cross(f, y)); }
      if (o.b) o.gap = lerp(o.gap, clamp((r.at - o.b.t) / 1000, 0.05, 1.5), 0.25);
      o.a = o.b; o.b = { t: r.at, pos, vel: s.vel, q, s }; o.tier = r.tier;
      if (o.a && Math.hypot(...sub(pos, o.a.pos)) > 1500) o.a = null;
    }
  }

  /** Places every other aircraft slightly in the past, where we have data on both sides. */
  animate(now: number): void {
    if (this.skew === Infinity) return;
    for (const o of this.others.values()) {
      const b = o.b, a = o.a; if (!b) continue;
      const t = now - this.skew - Math.min(o.gap * 1250 + 40, 1400); o.s = b.s;
      if (a && t < b.t) {
        const T = (b.t - a.t) / 1000, u = clamp((t - a.t) / (b.t - a.t), 0, 1), u2 = u * u, u3 = u2 * u;
        o.pos = [0, 1, 2].map((i) => (2 * u3 - 3 * u2 + 1) * a.pos[i] + (u3 - 2 * u2 + u) * T * a.vel[i] + (3 * u2 - 2 * u3) * b.pos[i] + (u3 - u2) * T * b.vel[i]) as V3; o.q = qslerp(a.q, b.q, u);
      } else { o.pos = add(b.pos, scale(b.vel, clamp((t - b.t) / 1000, 0, 2))); o.q = b.q; }
    }
    void dot;
  }

  send(now: number, make: () => PlaneState): void {
    if (now - this.rateAt > 1000) { const k = (now - this.rateAt) / 1000; this.stats.inRate = this.stats.inBytes / k; this.stats.outRate = this.stats.outBytes / k; this.stats.inBytes = this.stats.outBytes = 0; this.rateAt = now; }
    if (!this.hello || this.ws?.readyState !== WebSocket.OPEN || now < this.nextSend) return;
    this.nextSend = Math.max(this.nextSend + 1000 / NET_SEND_HZ, now - 50); const m = encodeUplink(this.seq++, now, make()); this.stats.outBytes += m.byteLength; this.ws.send(m);
  }
}
