import * as THREE from 'three';
import { DEG, add, clamp, cross, ecefToLla, eulerFrom, len, llaToEcef, nedBasis, norm, qToMat, scale, sub, wrapPi, type Q4, type V3 } from '../sim/geo.ts';

export type View = 'chase' | 'cockpit' | 'flyby' | 'free' | 'parade';

/** Chase, cockpit and fly-by views. Works in Earth coordinates; the GPU only sees the result relative to the camera. */
export class Rig {
  view: View = 'chase';
  pos: V3 = [0, 0, 0];
  /** Pilot's eye in body axes, and how far back the outside views stand, for the aircraft being flown. */
  eye: V3 = [-0.3, -0.24, -0.83]; size = 1; /** The same for the start screen, where a long nose has to fit in as well. */ room = 1;
  /** Shares of the window covered on the left and along the bottom of the start screen, so the parked aircraft sits in the middle of what is left. */ aside = 0; below = 0; /** Moves the aircraft up in the view, as a share of the window, to keep it clear of the instruments. Below zero moves it down. */ lift = 0; private raised = 0; /** Share of the window the map covers on the right. In flight the picture moves over, so the aircraft sits in the middle of the rest. */ beside = 0; private moved = 0;
  /** Set by the game: 0 to 1 for how fast this feels, and forward acceleration in g. The view widens and falls back a little. */ rush = 0; push = 0; private lean = 0;
  private yaw = 0; private tilt = 0; private roll = 0; private fresh = true; private spot: V3 | null = null; /** How strongly the view is being rocked, and where that has moved it: across and up. */ private shake = 0; private beat = 0; private sway = [0, 0];
  private m = new THREE.Matrix4();

  reset(): void { this.fresh = true; this.spot = null; }
  next(): View { this.view = this.view === 'chase' || this.view === 'parade' ? 'cockpit' : this.view === 'cockpit' ? 'free' : this.view === 'free' ? 'flyby' : 'chase'; this.spot = null; this.fresh = true; return this.view; }

  update(dt: number, cam: THREE.PerspectiveCamera, p: V3, q: Q4, vel: V3, look: { x: number; y: number; zoom: number; held: boolean }, ground: (lat: number, lon: number) => number, bump: number): void {
    const l = ecefToLla(p), b = nedBasis(l.lat, l.lon), up = scale(b.d, -1), e = eulerFrom(q, b), body = qToMat(q), k = (r: number) => (this.fresh ? 1 : 1 - Math.exp(-r * dt));
    // A knock rocks the view slowly and dies away. Two swells of about once and twice a second, so it never looks like a tremble.
    bump = Number.isFinite(bump) ? clamp(bump, 0, 1) : 0; this.shake += (bump - this.shake) * Math.min(1, dt * (bump > this.shake ? 14 : 4)); this.beat += dt * 6.5; this.sway = [this.shake * (Math.sin(this.beat * 0.9 + 1) * 0.7 + Math.sin(this.beat * 1.9) * 0.3), this.shake * (Math.sin(this.beat * 1.15) * 0.75 + Math.sin(this.beat * 2.1 + 2) * 0.25)];
    let fwd: V3, u: V3, fov = 50; this.lean += (clamp(this.push, -0.6, 1.2) - this.lean) * k(2.2); const wide = 13 * this.rush + 3.5 * this.lean;
    const dir = (yaw: number, tilt: number): V3 => add(scale(add(scale(b.n, Math.cos(yaw)), b.e, Math.sin(yaw)), Math.cos(tilt)), up, Math.sin(tilt));
    // An upright phone is narrow, so the outside views stand further back to show the whole aircraft and where it is going.
    this.moved += (this.beside - this.moved) * k(6); const back = clamp((1 / (cam.aspect * (1 - this.moved))) ** 0.6, 1, 1.7);
    if (this.view === 'cockpit') {
      const cy = Math.cos(look.x), sy = Math.sin(look.x), ct = Math.cos(-look.y - 0.13), st = Math.sin(-look.y - 0.13), eye: V3 = [this.eye[0], this.eye[1], this.eye[2] + this.sway[1] * 0.05];
      const w = (v: V3): V3 => [0, 1, 2].map((i) => body[0][i] * v[0] + body[1][i] * v[1] + body[2][i] * v[2]) as V3;
      this.pos = add(p, w(eye)); fwd = w([cy * ct, sy * ct, -st]); u = w([cy * st, sy * st, ct].map((v, i) => (i === 2 ? -v : -v)) as V3); fov = clamp(68 * look.zoom + wide * 0.7, 25, 92);
    } else if (this.view === 'flyby') {
      // A fast aircraft is met further ahead, but never so far that it is already out of reach, or the view would jump to a new place on every frame.
      const s = Math.max(len(vel), 12), lead = clamp(s * 4.2, 50, 640); if (!this.spot || len(sub(p, this.spot)) > Math.max(420, lead * 1.25 + 26 * this.size)) {
        const side = norm(cross(vel[0] || vel[1] ? vel : body[0], up)), a = add(add(p, scale(len(vel) > 1 ? vel : body[0], lead / Math.max(len(vel), 1))), side, 26 * Math.max(1, this.size * 0.7)), g = ecefToLla(a);
        this.spot = llaToEcef(g.lat, g.lon, Math.max(ground(g.lat, g.lon) + 2.2, g.h - 6));
      }
      this.pos = this.spot; fwd = norm(sub(p, this.spot)); u = up; fov = clamp((1700 * Math.max(1, this.size * 0.7)) / Math.max(len(sub(p, this.spot)), 24) + 6, 9, 55) * clamp(look.zoom, 0.6, 1.5);
    } else if (this.view === 'parade') {
      // From ahead of the wing until you drag it round. It stands far enough back for the whole span to fit what is left of the window, and turns about the middle of the aircraft.
      look.y = clamp(look.y, -0.15, 1.2); look.zoom = clamp(look.zoom, 0.55, 1.8); const yaw = e.hdg + 2.42 + look.x, tilt = -0.1 - look.y, half = 0.3443, d = Math.max(13.5, 20.5 / (cam.aspect * (1 - this.aside))) * this.room * look.zoom; fwd = dir(yaw, tilt); u = up; fov = 38;
      const rt = norm(cross(fwd, up)); this.pos = add(add(add(p, up, 0.35 * this.size), fwd, -d), rt, (this.room * Math.sin(2.42 + look.x)) / Math.sin(2.42) - this.aside * half * d * cam.aspect); const g = ecefToLla(this.pos), floor = ground(g.lat, g.lon) + 0.7; if (g.h < floor) this.pos = add(this.pos, up, floor - g.h); fwd = dir(yaw, tilt - Math.atan(this.below * half));
    } else if (this.view === 'free') {
      // Stays where you drag it, whichever way the aircraft turns. Scroll to go from the wingtip out to a wide shot.
      const tilt = clamp(-look.y - 0.14, -1.5, 1.5); fwd = dir(this.yaw + look.x, tilt); u = up; fov = 50; const target = add(p, up, 0.3 * this.size); this.pos = add(target, fwd, -12.5 * this.size * back * Math.min(look.zoom, 8));
      const g = ecefToLla(this.pos), floor = ground(g.lat, g.lon) + 0.9; if (g.h < floor) { this.pos = add(this.pos, up, floor - g.h); fwd = norm(sub(target, this.pos)); }
    } else {
      const level = Math.cos(e.pitch) > 0.25 ? e.hdg : this.yaw;
      this.yaw += wrapPi(level - this.yaw) * k(3.6); this.tilt += (e.pitch * 0.75 - this.tilt) * k(4); this.roll += (e.roll * 0.18 - this.roll) * k(3);
      const yaw = this.yaw + look.x, tilt = clamp(this.tilt - 9 * DEG - look.y, -1.45, 1.2), dist = 12.5 * this.size * back * Math.min(look.zoom, 3) * (1 + 0.05 * this.rush + 0.07 * this.lean); fov += wide; fwd = dir(yaw, tilt);
      const target = add(p, up, 0.45 * this.size); this.pos = add(target, fwd, -dist);
      const g = ecefToLla(this.pos), floor = ground(g.lat, g.lon) + 0.9; if (g.h < floor) { this.pos = add(this.pos, up, floor - g.h); fwd = norm(sub(target, this.pos)); }
      const rt = norm(cross(fwd, up)), uu = cross(rt, fwd); u = add(scale(uu, Math.cos(this.roll)), rt, Math.sin(this.roll));
      if (!look.held && (look.x || look.y) && len(vel) > 25) { const f = Math.exp(-dt * 0.5); look.x *= f; look.y *= f; }
    }
    this.raised += (this.lift - this.raised) * k(2);
    if (Math.abs(this.raised) > 1e-3 && (this.view === 'chase' || this.view === 'free')) { const a = Math.atan(2 * this.raised * Math.tan((fov * DEG) / 2)), rt = norm(cross(fwd, u)), uu = cross(rt, fwd); fwd = add(scale(fwd, Math.cos(a)), uu, -Math.sin(a)); u = cross(rt, fwd); }
    if (this.shake > 0.005 && (this.view === 'chase' || this.view === 'free')) { const s = 0.3 * this.size; this.pos = add(add(this.pos, up, this.sway[1] * s), norm(cross(fwd, up)), this.sway[0] * s); }
    this.fresh = false;
    const rt = norm(cross(fwd, u)), uu = cross(rt, fwd), m = this.m.set(rt[0], uu[0], -fwd[0], 0, rt[1], uu[1], -fwd[1], 0, rt[2], uu[2], -fwd[2], 0, 0, 0, 0, 1);
    cam.quaternion.setFromRotationMatrix(m); cam.position.set(0, 0, 0);
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; }
    // Moves the picture like a shift lens, without turning the view, which would stretch the aircraft.
    const a = cam.aspect; if (this.moved > 1e-3 && this.view !== 'parade') cam.setViewOffset(a, 1, (a * this.moved) / 2, 0, a, 1); else if (cam.view?.enabled) cam.clearViewOffset();
    cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  }
}
