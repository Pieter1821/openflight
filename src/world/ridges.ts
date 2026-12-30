import * as THREE from 'three';
import { EARTH_A, clamp, smoothstep, wrapPi, type Lla } from '../sim/geo.ts';
import { shared } from '../render/shared.ts';
import { FAR, MAP, type RidgeAsk, type RidgeReply } from './ridge.ts';

type Helper = Pick<Worker, 'postMessage' | 'terminate'> & { onmessage: ((e: MessageEvent<RidgeReply | null>) => void) | null; onerror: ((e: ErrorEvent) => void) | null };
/** Keeps the map of mountain shadows up to date while you fly and the sun moves. */
export class Ridges {
  on = true; private helper: Helper | null = null; private busy = false; private next = 0; private have: RidgeReply | null = null; private shown = 0; private last = 0; private spawn: () => Helper; private tex = new THREE.DataTexture(new Uint8Array(MAP * MAP * 4).fill(0), MAP, MAP);
  constructor(spawn: () => Helper = () => new Worker(new URL('./scenery.worker.ts', import.meta.url), { type: 'module' })) { this.spawn = spawn; this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter; this.tex.needsUpdate = true; shared.uRidge.value = this.tex; }
  private hire(): Helper { if (this.helper) return this.helper; const h = this.helper = this.spawn(); h.onmessage = ({ data }) => { this.busy = false; if (!data) { this.next = performance.now() + 20000; return; } this.have = data; this.tex.image.data = data.data as Uint8Array<ArrayBuffer>; this.tex.needsUpdate = true; }; h.onerror = () => { h.terminate(); this.helper = null; this.busy = false; this.next = performance.now() + 60000; }; return h; }
  /** Metres east and north of the middle of the map. */
  private off(at: Lla, m: RidgeAsk): [number, number] { return [wrapPi(at.lon - m.lon) * EARTH_A * Math.cos(m.lat), (at.lat - m.lat) * EARTH_A]; }
  update(at: Lla, now = performance.now()): void {
    const s = shared, e = s.uSun.value.dot(s.uEast.value), n = s.uSun.value.dot(s.uNorth.value), up = s.uSun.value.dot(s.uUp.value), l = Math.hypot(e, n), dt = clamp((now - this.last) / 1000, 0, 0.1), sunny = this.on && at.h < 14000 && s.uSunE.value > 0.01 && up > 0.004 && up < 0.94 && l > 0.01; this.last = now; let m = this.have;
    if (sunny && !this.busy && now > this.next) {
      const [x, y] = m ? this.off(at, m) : [1e9, 0], turn = m ? Math.abs(e / l - m.e * -1) + Math.abs(n / l - m.n * -1) + Math.abs(up / l - m.tan) * (1 / Math.max(up / l, 0.12)) * 0.5 : 9;
      if (Math.hypot(x, y) > (at.h > 6000 ? 5000 : 2200) || turn > 0.006) { this.busy = true; this.next = now + 1200; this.hire().postMessage({ lat: at.lat, lon: at.lon, e: -e / l, n: -n / l, tan: up / l } satisfies RidgeAsk); }
    }
    m = this.have; const old = !m || Math.hypot(...this.off(at, m)) > FAR * 0.4 || Math.abs(up / Math.max(l, 0.01) - m.tan) > 0.5 || -(e * m.e + n * m.n) / Math.max(l, 0.01) < 0.8; this.shown = sunny && !old ? Math.min(1, this.shown + dt * 1.2) : 0; s.uRidgeOn.value = this.shown * smoothstep(0.004, 0.03, up);
    if (m) { const [x, y] = this.off(at, m); s.uRidgeAt.value.set(x * m.e + y * m.n, -x * m.n + y * m.e, m.e, m.n); }
  }
  /** How much sun reaches an aircraft here, `agl` metres above the ground. */
  sunAt(at: Lla, agl: number): number {
    const m = this.have, k = shared.uRidgeOn.value; if (!m || k <= 0) return 1; const [x, y] = this.off(at, m), i = Math.floor(((x * m.e + y * m.n) / FAR + 0.5) * MAP), j = Math.floor(((-x * m.n + y * m.e) / FAR + 0.5) * MAP); if (i < 0 || j < 0 || i >= MAP || j >= MAP) return 1;
    return 1 - k * smoothstep(0, 24, m.data[(j * MAP + i) * 4 + 2] * 8 - agl);
  }
}
