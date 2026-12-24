import * as THREE from 'three';
import { attitude, clamp, llaToEcef, sub, type V3 } from '../sim/geo.ts';
import type { AircraftType } from '../sim/types.ts';
import { approachLength, before, type Approach } from '../game/landing.ts';

const COUNT = 8;
/** Amber frames in the sky that mark the way down to the runway. One draw call. */
export class Gates {
  readonly mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(5.2, 2.4, 0.35) }), COUNT * 4);
  private at: { pos: V3; out: number }[] = []; private q = new THREE.Quaternion(); private w = 0; private h = 0;
  private m = new THREE.Matrix4(); private p = new THREE.Vector3(); private s = new THREE.Vector3(); private o = new THREE.Vector3();
  constructor() { this.mesh.frustumCulled = false; this.mesh.visible = false; }

  set(a: Approach | null, T: AircraftType): void {
    this.mesh.visible = !!a; this.at = []; if (!a) return; const L = approachLength(T, a.airport); this.w = Math.max(64, T.wing.half * 6.5); this.h = this.w * 0.56;
    for (let i = 1; i <= COUNT; i++) { const out = L * (i / COUNT) ** 1.35, b = before(a, out); this.at.push({ pos: llaToEcef(b.lat, b.lon, b.h), out }); }
    const q = attitude(a.lat, a.lon, a.hdg, 0, 0); this.q.set(q[1], q[2], q[3], q[0]);
  }
  /** Frames behind you disappear, so the next one is always the nearest. */
  update(cam: V3, out: number): void {
    if (!this.mesh.visible) return; let n = 0;
    for (const g of this.at) {
      if (g.out > out + 30) continue; const d = sub(g.pos, cam), far = Math.hypot(...d), t = clamp(far * 0.0021, 0.5, 9);
      for (const [y, z, w, h] of [[0, -this.h / 2, this.w + t, t], [0, this.h / 2, this.w + t, t], [-this.w / 2, 0, t, this.h], [this.w / 2, 0, t, this.h]]) {
        this.o.set(0, y, z).applyQuaternion(this.q); this.mesh.setMatrixAt(n++, this.m.compose(this.p.set(d[0], d[1], d[2]).add(this.o), this.q, this.s.set(t, w, h)));
      }
    }
    this.mesh.count = n; this.mesh.instanceMatrix.needsUpdate = true;
  }
}
