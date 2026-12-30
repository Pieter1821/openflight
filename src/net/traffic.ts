import * as THREE from 'three';
import { typeAt } from '../sim/types.ts';
import { DEG, sub, type V3 } from '../sim/geo.ts';
import { AircraftModel, dropLite, liteAircraft, type Lite } from '../render/aircraftModel.ts';
import { litBy } from '../render/lights.ts';
import { overlaps } from './overlap.ts';
import type { Net, Other } from './client.ts';

const FULL_RANGE = 1200, FULL_MAX = 6, TAGS = 12;
interface Shown { full: AircraftModel | null; lite: Lite | null; livery: number; kind: number; hidden: boolean }

/** Draws other pilots: a moving model up close, a single mesh further out, and a name tag. */
export class Traffic {
  readonly group = new THREE.Group();
  private shown = new Map<number, Shown>(); private v = new THREE.Vector3(); private up = new THREE.Vector3();

  update(net: Pick<Net, 'others'>, own: V3, mine: number, cam: V3, camera: THREE.PerspectiveCamera, dt: number): { id: number; name: string; x: number; y: number; km: number }[] {
    const near: { o: Other; d: number; r: V3 }[] = [];
    for (const o of net.others.values()) if (o.s) { const r = sub(o.pos, cam); near.push({ o, r, d: Math.hypot(...r) }); }
    near.sort((a, b) => a.d - b.d); const up = this.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    for (const [id, s] of this.shown) if (!net.others.has(id)) { this.drop(s); this.shown.delete(id); }
    const tags: { id: number; name: string; x: number; y: number; km: number }[] = [];
    near.forEach(({ o, d, r }, i) => {
      let s = this.shown.get(o.id); if (s && (s.livery !== o.livery || s.kind !== o.kind)) { this.drop(s); s = undefined; } if (!s) this.shown.set(o.id, (s = { full: null, lite: null, livery: o.livery, kind: o.kind, hidden: false }));
      const T = typeAt(o.kind); s.hidden = overlaps(Math.hypot(...sub(o.pos, own)), s.hidden, mine + T.wing.half + 0.5);
      if (s.hidden) { if (s.full) s.full.group.visible = false; if (s.lite) s.lite.visible = false; return; }
      const full = i < FULL_MAX && d < FULL_RANGE && o.tier === 0;
      if (full && !s.full) { s.full = new AircraftModel(o.kind, o.livery); this.group.add(s.full.group); } if (!full && !s.lite) { s.lite = liteAircraft(o.kind, o.livery); this.group.add(s.lite); }
      if (s.full) s.full.group.visible = full; if (s.lite) s.lite.visible = !full && d < 40000;
      const g = full ? s.full!.group : s.lite!; g.position.set(r[0], r[1], r[2]); g.quaternion.set(o.q[1], o.q[2], o.q[3], o.q[0]); g.scale.setScalar(full ? 1 : Math.max(1, d / 2600));
      const speed = Math.hypot(...o.s!.vel), lit = litBy({ engine: true, taxiing: o.s!.ground && speed < 15, height: o.s!.h }); if (!full) s.lite!.lamps.set(lit);
      if (full) s.full!.pose({ lit, aileron: o.s!.aileron, elevator: o.s!.elevator, rudder: o.s!.rudder, flaps: o.s!.flaps * 42 * DEG, up: !o.s!.ground && speed > T.rotate * 0.67, rpm: 700 + o.s!.throttle * 1900, burner: o.s!.throttle > 0.93 ? 1 : 0, dt });
      if (tags.length < TAGS && d < 30000) { const p = this.v.set(r[0], r[1], r[2]).addScaledVector(up, 1.7 * T.size * g.scale.x).applyMatrix4(camera.matrixWorldInverse), ahead = p.z < -1; p.applyMatrix4(camera.projectionMatrix); if (ahead && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05) tags.push({ id: o.id, name: o.name, x: (p.x * 0.5 + 0.5) * innerWidth, y: (0.5 - p.y * 0.5) * innerHeight - 4, km: d / 1000 }); }
    });
    return tags;
  }
  private drop(s: Shown): void { s.full?.dispose(); if (s.lite) { s.lite.lamps.dispose(); this.group.remove(s.lite); dropLite(s.kind, s.livery); } }
}
