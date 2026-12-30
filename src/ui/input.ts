import { clamp } from '../sim/geo.ts';
import type { Stick } from '../sim/assist.ts';
import { Glide, Thumb, soften } from './touch.ts';

export type Action = 'camera' | 'pause' | 'restart' | 'assist' | 'hud' | 'mute' | 'flapsDown' | 'flapsUp' | 'help' | 'stats' | 'map' | 'nearest' | 'frames' | 'approach' | 'sky' | 'join' | 'invite' | 'radio' | 'auto' | 'heat' | 'dump' | 'leave' | 'call1' | 'call2' | 'call3';
const ACTIONS: Record<string, Action> = { KeyC: 'camera', KeyP: 'pause', KeyR: 'restart', KeyL: 'assist', KeyH: 'hud', KeyM: 'map', KeyK: 'mute', KeyN: 'nearest', KeyG: 'frames', KeyT: 'approach', KeyO: 'sky', KeyJ: 'join', KeyU: 'radio', KeyX: 'auto', KeyI: 'heat', KeyY: 'dump', Enter: 'call1', NumpadEnter: 'call1', Digit1: 'call1', Digit2: 'call2', Digit3: 'call3', KeyF: 'flapsDown', KeyV: 'flapsUp', Slash: 'help', F3: 'stats' };
const USED = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown', 'F3', 'Slash']);

/** Keyboard and gamepad, blended into one stick. Keys ramp so taps make small corrections. */
export class Input {
  /** The nose is moved with keys, which know only all or nothing. */ keyed = false;
  readonly stick: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 };
  onAction: (a: Action) => void = () => {};
  look = { x: 0, y: 0, zoom: 1, held: false };
  enabled = false; /** Set by the game: how quickly fingers steer and turn the view, 0 to 1. */ keen = { steer: 0.35, view: 0.35 }; private thumb = new Thumb(); private glide = new Glide();
  /** Set by the game: on the ground a touch stick also steers the nose wheel. */
  grounded = false; readonly touch = { on: false, x: 0, y: 0, lever: -1, brake: 0, back: false };
  /** The power was already off before the key for less power went down. */ private idle = false;
  private keys = new Set<string>();
  private pad = new Set<number>();

  constructor(el: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey ) return; const on = e.target as HTMLInputElement; if (on.tagName === 'INPUT' && (on.type === 'text' || (on.type === 'range' && /^(Arrow|Page|Home|End)/.test(e.code)))) return; if (e.code === 'Enter' && /^(BUTTON|SELECT|A)$/.test(on.tagName)) return;
      if (USED.has(e.code)) e.preventDefault();
      if (!e.repeat && ACTIONS[e.code]) this.onAction(ACTIONS[e.code]);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    // One finger looks around, two fingers zoom. Measured from where each finger was, because not every phone reports how far it moved.
    const at = new Map<number, { x: number; y: number }>(), /** Fingers that really move, and not just rest or tap. */ going = new Set<number>(); let pinch = 0; const apart = () => { const [a, b] = [...at.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    el.addEventListener('pointerdown', (e) => { at.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (e.pointerType !== 'touch') going.add(e.pointerId); pinch = at.size === 2 ? apart() : 0; this.look.held = true; this.glide.stop(); el.setPointerCapture(e.pointerId); });
    for (const n of ['pointerup', 'pointercancel'] as const) el.addEventListener(n, (e) => { at.delete(e.pointerId); going.delete(e.pointerId); pinch = 0; this.look.held = at.size > 0; });
    el.addEventListener('pointermove', (e) => {
      const was = at.get(e.pointerId); if (!was) return; const wide = at.size === 2 ? apart() : 0, dx = e.clientX - was.x, dy = e.clientY - was.y; if (!going.has(e.pointerId)) { if (at.size === 1 && Math.hypot(dx, dy) < 8) return; going.add(e.pointerId); if (at.size === 1) { at.set(e.pointerId, { x: e.clientX, y: e.clientY }); return; } } at.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // Two fingers never come down at exactly one distance, so the first bit of a pinch does nothing.
      if (wide) { if (pinch) { if (Math.abs(apart() - pinch) < 14) return; pinch = 0; return; } this.look.zoom = clamp((this.look.zoom * wide) / Math.max(apart(), 1), 0.55, 8); }
      else if (at.size === 1 && e.pointerType === 'touch') this.glide.push(dx, dy, this.keen.view); else if (at.size === 1) { this.look.x += dx * 0.0045; this.look.y = clamp(this.look.y + dy * 0.0035, -1.2, 1.35); }
    });
    el.addEventListener('wheel', (e) => { e.preventDefault(); this.look.zoom = clamp(this.look.zoom * Math.exp(clamp(e.deltaY, -120, 120) * 0.001), 0.55, 8); }, { passive: false });
    el.addEventListener('dblclick', () => { this.look.x = this.look.y = 0; this.look.zoom = 1; });
  }

  /** On-screen stick, power lever and buttons for phones and tablets. */
  bindTouch(stick: HTMLElement, lever: HTMLElement, buttons: HTMLElement): void {
    const t = this.touch, thumb = this.thumb, knob = stick.firstElementChild as HTMLElement, track = (el: HTMLElement, move: (x: number, y: number, first: boolean) => void, end: () => void) => {
      const at = (e: PointerEvent, first = false) => { const r = el.getBoundingClientRect(); move(((e.clientX - r.left) / r.width) * 2 - 1, ((e.clientY - r.top) / r.height) * 2 - 1, first); };
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); at(e, true); }); el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) at(e); });
      for (const n of ['pointerup', 'pointercancel'] as const) el.addEventListener(n, end);
    };
    track(stick, (x, y, first) => { if (first) thumb.press(x, y); else thumb.move(x, y); t.x = thumb.x; t.y = thumb.y; t.on = true; knob.style.transform = `translate(${t.x * 42}px,${t.y * 42}px)`; }, () => { thumb.release(); t.x = t.y = 0; t.on = false; knob.style.transform = ''; });
    track(lever, (_, y) => { t.lever = clamp(0.5 - y * 0.55, 0, 1); }, () => { t.lever = -1; });
    for (const b of buttons.querySelectorAll<HTMLElement>('[data-act]')) b.addEventListener('click', () => { if (this.enabled) this.onAction(b.dataset.act as Action); });
    const hold = (name: string, set: (on: boolean) => void) => { const b = buttons.querySelector<HTMLElement>(`[data-hold=${name}]`)!; b.addEventListener('pointerdown', () => set(true)); for (const n of ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture'] as const) b.addEventListener(n, () => set(false)); };
    hold('brake', (on) => { t.brake = on ? 1 : 0; }); hold('back', (on) => { t.back = on; });
  }

  /** Turns the view after a finger. Call it for every picture, also while the game waits. */
  turn(dt: number): void { const [x, y] = this.glide.take(dt); this.look.x += x; this.look.y = clamp(this.look.y + y, -1.2, 1.35); }

  update(dt: number): void {
    const s = this.stick, k = (...c: string[]) => (c.some((x) => this.keys.has(x)) ? 1 : 0);
    const ramp = (now: number, to: number, up: number, down: number) => now + clamp(to - now, -(to === 0 || Math.sign(to) !== Math.sign(now) ? down : up) * dt, (to === 0 || Math.sign(to) !== Math.sign(now) ? down : up) * dt);
    let roll = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), pitch = k('KeyS', 'ArrowDown') - k('KeyW', 'ArrowUp'), yaw = k('KeyE') - k('KeyQ'), thr = k('ShiftLeft', 'ShiftRight', 'Equal', 'PageUp') - k('KeyZ', 'Minus', 'PageDown'), brake = k('KeyB', 'Space');
    this.keyed = pitch !== 0 || this.keyed; const pad = this.enabled ? navigator.getGamepads?.().find((p) => p?.connected) : null;
    if (pad) {
      const dz = (v = 0) => (Math.abs(v) < 0.09 ? 0 : (Math.sign(v) * (Math.abs(v) - 0.09)) / 0.91), curve = (v: number) => v * (0.45 + 0.55 * v * v);
      const px = curve(dz(pad.axes[0])), py = curve(dz(pad.axes[1])), pr = curve(dz(pad.axes[2]));
      if (px || py) { s.roll = roll = px; s.pitch = pitch = py; this.keyed = false; } if (pr) s.yaw = yaw = pr;
      thr += (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0); brake = Math.max(brake, pad.buttons[0]?.value ?? 0);
      for (const [b, a] of [[1, 'restart'], [3, 'camera'], [4, 'flapsUp'], [5, 'flapsDown'], [9, 'pause'], [2, 'call1']] as [number, Action][]) { const on = !!pad.buttons[b]?.pressed; if (on && !this.pad.has(b)) this.onAction(a); if (on) this.pad.add(b); else this.pad.delete(b); }
    }
    const t = this.touch;
    if (t.on) { const [x, y] = this.thumb.settle(dt).map((v) => soften(v, this.keen.steer)); s.roll = roll = x; s.pitch = pitch = y; this.keyed = false; if (this.grounded) yaw = x; }
    if (t.lever >= 0) s.throttle += clamp(t.lever - s.throttle, -1.6 * dt, 1.6 * dt); brake = Math.max(brake, t.brake);
    s.roll = ramp(s.roll, roll, 3.2, 6); s.pitch = ramp(s.pitch, pitch, 2.6, 6); s.yaw = ramp(s.yaw, yaw, 2.5, 5); s.brake = ramp(s.brake, brake, 5, 8);
    // Less power with none left means backwards. The button takes the power off by itself.
    if (thr >= 0) this.idle = s.throttle === 0; s.back = t.back || (thr < 0 && this.idle);
    s.throttle = clamp(s.throttle + thr * 0.55 * dt - (t.back ? 1.6 * dt : 0), 0, 1);
    s.trim = clamp(s.trim + (k('End') - k('Home')) * 0.15 * dt, -1, 1);
  }
}
