/** Prints lift, drag and pitching moment against angle of attack, the way a wind tunnel would. */
import { DEG, add, attitude, dot, len, scale, sub, type V3 } from '../src/sim/geo.ts';
import { Aircraft, SPEC, type Controls, type World } from '../src/sim/physics.ts';

const AREA = (SPEC.wing.root + SPEC.wing.tip) * SPEC.wing.half;
const world: World = { ground: () => -9999, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
export function sample(alphaDeg: number, flapDeg: number, elevator: number, speed = 35) {
  const ac = new Aircraft(0, 0, 0, 0, speed), c: Controls = { aileron: 0, elevator, rudder: 0, throttle: 0, flaps: SPEC.flapSteps.indexOf(flapDeg), brake: 0, trim: 0 };
  ac.s.q = attitude(0, 0, 0, alphaDeg * DEG, 0); ac.s.flaps = flapDeg * DEG; ac.s.elevator = elevator * (elevator > 0 ? SPEC.throw.elevatorUp : SPEC.throw.elevatorDown); ac.s.rpm = 900;
  const dt = 1e-6, v0 = ac.s.vel; let m = 0;
  for (let i = 0; i < 2; i++) { const w = ac.s.w[1]; ac.step(dt, c, world); m = ((ac.s.w[1] - w) / dt) * SPEC.inertia[1]; }
  const a = add(scale(sub(ac.s.vel, v0), 1 / (2 * dt)), ac.t.ned.d, -9.80665) as V3, qS = 0.5 * 1.225 * speed * speed * AREA, dir = scale(v0, 1 / len(v0)), up = scale(ac.t.ned.d, -1);
  return { cl: (dot(a, up) * SPEC.mass) / qS, cd: (-dot(a, dir) * SPEC.mass) / qS, cm: m / (qS * 1.45), stall: ac.t.stall };
}
if (process.argv[1]?.endsWith('polar.ts')) for (const flap of [0, 32]) {
  console.log(`flaps ${flap}`);
  for (let a = -4; a <= 22; a += 2) { const s = sample(a, flap, 0), u = sample(a, flap, 1); console.log(`${String(a).padStart(3)}  CL ${s.cl.toFixed(3)}  CD ${s.cd.toFixed(3)}  L/D ${(s.cl / s.cd).toFixed(1)}  Cm ${s.cm.toFixed(3)}  Cm(full up) ${u.cm.toFixed(3)}  stalled ${(s.stall * 100).toFixed(0)}%`); }
}
