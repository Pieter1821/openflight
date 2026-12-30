/** Speed below which an aircraft counts as standing still, in m/s, and the power that starts the engine again. */
const STILL = 0.2, POWER = 0.03;
export interface Stance { ground: boolean; speed: number; throttle: number; /** Waiting for the tower or lined up for take-off, so the engine keeps running. */ waiting: boolean; crashed: boolean }

/** Stops the engine a few seconds after the aircraft has stopped, and starts it again as soon as you add power. */
export class Starter {
  on = true; private idle = 0;
  reset(): void { this.idle = 0; }
  /** Whether the engine is off now. `off` is how it was. */
  update(dt: number, off: boolean, s: Stance): boolean {
    if (s.throttle > POWER || !s.ground) { this.idle = 0; return false; } if (s.crashed && s.speed < 3) return true; if (!this.on) return s.crashed && off;
    this.idle = s.speed < STILL && !s.waiting ? this.idle + dt : 0; return off || this.idle > 4;
  }
}
