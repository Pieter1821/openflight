import { damaged, fail, over, partsOf, sound, type Part } from '../sim/health.ts';
import type { Aircraft } from '../sim/physics.ts';
import type { AircraftType } from '../sim/types.ts';

/** How often things go wrong by themselves. They never do unless the player asks for it. */
export type FaultMode = 'off' | 'rare' | 'training';
export const FAULT_MODES: readonly FaultMode[] = ['off', 'rare', 'training'];
export const PART_NAMES: Record<Part, string> = { engine: 'Engine failure', rough: 'Rough engine', birds: 'Bird strike', hydraulics: 'Hydraulics', electrics: 'Electrics', gear: 'Wheels stuck up', flaps: 'Flaps stuck', tyre: 'Burst tyre', brakes: 'Brake failure', leak: 'Fuel leak', frame: 'Damaged airframe' };

const twin = (S: AircraftType) => S.engine.kind === 'jet' && !!S.engine.pods;
/** One sentence on what happened and one on what to do. */
export function advice(part: Part, ac: Aircraft): string {
  const S = ac.type, h = ac.h, glide = Math.round(S.limits[1] * (S.engine.kind === 'jet' ? 1.35 : 1.3)), side = h.power[0] < h.power[1] ? 'Left' : 'Right';
  switch (part) {
    case 'engine': return twin(S) ? `${side} engine failed. Add power on the other one, stop the swing with the rudder and land at the nearest long runway.` : `Engine failed. Hold ${glide} kt and glide to a runway or an open field.`;
    case 'rough': return 'The engine is running rough and has lost power. Keep the speed up and land soon.';
    case 'birds': return h.torn[0] + h.torn[1] > 0 ? 'Birds hit the wing. It pulls to one side, so fly gently and land soon.' : 'Birds went into the engine. It has lost power, so turn back and land.';
    case 'hydraulics': return 'Hydraulics failed. The controls are heavy, the flaps are stuck and the brakes are weak. Use a long runway.';
    case 'electrics': return 'Electrics failed. The radio and landing pointers are off. Fly by the horizon, speed and height.';
    case 'gear': return 'The wheels will not come down. A hard pull may shake them loose. If not, land gently on the belly.';
    case 'flaps': return 'The flaps are stuck. Land a little faster and leave more room to stop.';
    case 'tyre': return 'A tyre has burst. Touch down gently and hold it straight with the rudder.';
    case 'brakes': return 'The brakes have failed. Land slowly on a long runway and let it roll out.';
    case 'leak': return 'Fuel is leaking away. Land within a few minutes.';
    default: return 'That was past the limit and the airframe is damaged. Slow down and fly gently.';
  }
}
/** What a pilot says on the radio. */
export function trouble(ac: Aircraft, low = false): string | null {
  const h = ac.h, S = ac.type; if (h.power[0] === 0 || (twin(S) && h.power[1] === 0)) return 'engine failure'; if (S.fuel && ac.s.fuel <= 0) return 'out of fuel'; if (low) return 'very low on fuel'; if (h.torn[0] + h.torn[1] + h.drag > 0.05) return 'damaged airframe'; if (h.power[0] < 0.9 || h.power[1] < 0.9) return 'engine losing power';
  if (h.leak) return 'fuel leak'; if (!h.hydraulics) return 'hydraulic failure'; if (!h.gear) return 'wheels stuck up'; if (!h.flaps) return 'flaps stuck'; if (h.brakes < 0.5) return 'brake failure'; if (h.burst.some(Boolean)) return 'burst tyre'; return null;
}

export interface Warning { text: string; red: boolean }
/** Lamps on the panel, the most pressing one first. */
export function warnings(ac: Aircraft, flapsOut: number): Warning[] {
  const h = ac.h, S = ac.type, t = ac.t, kt = t.ias / 0.5144, list: Warning[] = [], add = (on: boolean, text: string, red = false) => { if (on) list.push({ text, red }); }, air = !t.wheels;
  add(air && over(S, kt, t.mach) > 1, 'Too fast', true); add(air && t.g > S.gMax * 1.03, 'Too much g', true); add(h.power[0] === 0 || (twin(S) && h.power[1] === 0), twin(S) ? `${h.power[0] === 0 ? 'Left' : 'Right'} engine out` : 'Engine out', true);
  add(!!S.fuel && ac.s.fuel <= 0, 'No fuel', true); add(air && flapsOut > 0 && h.flaps && kt > S.limits[2] * 1.02, 'Flaps folded: too fast'); add(h.torn[0] + h.torn[1] + h.drag > 0, 'Airframe damaged', true); add(!h.hydraulics, 'Hydraulics', true); add(!h.electrics, 'Electrics', true);
  add((h.power[0] < 1 && h.power[0] > 0) || (h.power[1] < 1 && h.power[1] > 0), 'Engine weak'); add(!h.gear, 'Wheels stuck'); add(!h.flaps && h.hydraulics, 'Flaps stuck'); add(h.burst.some(Boolean), 'Tyre burst'); add(h.brakes < 0.5 && h.hydraulics, 'Brakes failed'); add(h.hot > 0.95, 'Brakes hot'); add(h.leak, 'Fuel leak');
  add(h.cyl > 1, 'Engine hot'); add(h.ice > 0.12, 'Ice on wings'); add(h.carb > 0.25, 'Carburettor ice'); add(!!S.fuel && ac.s.fuel > 0 && ac.s.fuel < S.fuel * 0.12, 'Fuel low'); return list;
}

/** Decides when something breaks, and mends everything once you are parked. */
export class Faults {
  mode: FaultMode = 'off'; /** Sends real birds your way instead. False when that can't be done now. */ flock: () => boolean = () => false; private wait = 0; private still = 0; private roll: () => number;
  constructor(roll: () => number = Math.random) { this.roll = roll; }
  /** Training brings the first problem within two minutes. Rare means about one an hour. */
  reset(): void { this.still = 0; this.wait = this.mode === 'training' ? 35 + 80 * this.roll() : -Math.log(1 - this.roll() * 0.98) * 3600; }
  set(mode: FaultMode): void { if (mode !== this.mode) { this.mode = mode; this.reset(); } }
  /** Call with the seconds flown. Returns the parts that have just been mended, if any. */
  update(dt: number, ac: Aircraft): boolean {
    const t = ac.t, h = ac.h, flying = !t.wheels && t.agl > 45;
    if (this.mode !== 'off' && flying && !damaged(h) && (this.wait -= dt) < 0) { this.reset(); if (this.mode === 'training') this.wait += 90; const list = partsOf(ac.type).filter((p) => p !== 'birds' || t.agl < 1200), bird = list.includes('birds') && this.roll() < 0.3, part = bird ? 'birds' : list[Math.floor(this.roll() * list.length)], pick = this.roll(); if (part !== 'birds' || !this.flock()) fail(h, ac.type, part, pick); }
    this.still = t.wheels && Math.hypot(...ac.s.vel) < 1 ? this.still + dt : 0; if (this.still < 4 || (!damaged(h) && h.ice < 0.05)) return false;
    this.still = 0; const { hot, cyl } = h; ac.h = Object.assign(sound(), { hot: Math.min(hot, 0.8), cyl }); return true;
  }
}
