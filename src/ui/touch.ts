import { clamp } from '../sim/geo.ts';

/** Fingers are far less exact than a mouse or a joystick, so they get a rest zone, a gentle middle and a little smoothing. `keen` is the player's own setting, 0 for very calm and 1 for quick. */
const REST = 0.07, SETTLE = 0.04;

/** One direction of the screen stick: nothing in the middle, small movements stay small, and the rim still gives everything. */
export function soften(v: number, keen: number): number { const m = clamp((Math.abs(v) - REST) / (1 - REST), 0, 1), a = 0.12 + 0.56 * clamp(keen, 0, 1); return Math.sign(v) * m * (a + (1 - a) * m * m) || 0; }

/** The stick rests where the thumb lands, so a touch beside the middle is not a sudden hard turn. Near the rim part of it counts, or there would be no room left to push further. All in shares of the radius. */
export class Thumb {
  x = 0; y = 0; private from = [0, 0]; private at = [0, 0];
  press(x: number, y: number): void { const k = Math.min(1, 0.5 / Math.max(Math.hypot(x, y), 1e-6)); this.from = [x * k, y * k]; this.move(x, y); }
  move(x: number, y: number): void { const dx = x - this.from[0], dy = y - this.from[1], l = Math.max(1, Math.hypot(dx, dy)); this.x = dx / l; this.y = dy / l; }
  release(): void { this.x = this.y = 0; this.at = [0, 0]; }
  /** Where the stick has settled after `dt` more seconds. It takes the shiver out of a finger, too short to feel. */
  settle(dt: number): number[] { const k = 1 - Math.exp(-dt / SETTLE); this.at = [this.at[0] + (this.x - this.at[0]) * k, this.at[1] + (this.y - this.at[1]) * k]; return this.at; }
}

/** Turns the view after a finger: smoothly, never faster than `FASTEST`, and it stops soon after the finger does. */
const FASTEST = 2.2, OWED = 0.3;
export class Glide {
  private x = 0; private y = 0;
  /** `dx` and `dy` are in pixels. */
  push(dx: number, dy: number, keen: number): void { const k = 0.0015 + 0.0036 * clamp(keen, 0, 1); this.x = clamp(this.x + dx * k, -OWED, OWED); this.y = clamp(this.y + dy * k * 0.78, -OWED, OWED); }
  stop(): void { this.x = this.y = 0; }
  /** How far to turn in the next `dt` seconds. */
  take(dt: number): [number, number] { const k = 1 - Math.exp(-dt / SETTLE), most = FASTEST * dt, x = clamp(this.x * k, -most, most), y = clamp(this.y * k, -most, most); this.x -= x; this.y -= y; return [x, y]; }
}
