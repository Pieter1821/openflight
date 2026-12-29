import { DEG, type V3 } from './geo.ts';

/** Body cross-section: position along the body, half width, top and bottom. Metres; z is down. */
export type Section = [x: number, half: number, top: number, bottom: number];
export interface Wing { x: number; z: number; half: number; root: number; tip: number; sweep: number; dihedral: number; inc: number; twist: number; thick: number; camber: number; a0: number; hi: number; lo: number; flap: [number, number]; ail: [number, number]; flapGain: number }
export interface Tail { x: number; z: number; half: number; root: number; taper: number; sweep: number; inc: number }
export interface Fin { x: number; z: number; h: number; root: number; taper: number; sweep: number }
export type Engine =
  | { kind: 'fixed'; x: number; diameter: number; blades: number; inertia: number; maxTorque: number; friction: number }
  | { kind: 'governed'; x: number; diameter: number; blades: number; watts: number }
  /** `fade` is the share of thrust lost for each m/s of speed. `pods` places engines under the wings; without it the engine sits in the tail. */
  | { kind: 'jet'; x: number; diameter: number; newtons: number; fade: number; /** Thrust with the afterburner fully lit. */ wet?: number; pods?: { y: number; z: number } };

/** One set of measurements drives both the flying and the 3D shape, so what you see is what you fly. */
export interface AircraftType {
  id: string; name: string; role: string;
  mass: number; inertia: V3; drag: number; oswald: number; wing: Wing; tail: Tail; fin: Fin; engine: Engine;
  /** `nose` is the third wheel. Behind the main wheels it is a tail wheel. `z` and `noseZ` are the bottom of the tyres. */
  gear: { nose: number; noseZ: number; main: number; y: number; z: number; tyre: number; noseTyre: number; /** Tyre pressure in psi. Soft tyres lift off standing water sooner. */ psi: number; twin: boolean; spats: boolean; folds: boolean };
  /** 1 for a light aircraft, lower for a heavy one that answers slowly, higher for a fighter. */
  agile: number; /** Leading-edge slats: with flaps out, the wing reaches a higher angle before it stalls instead of flying nose-down. Radians per radian of flap. */ slats?: number; /** Degrees the whole tailplane can tilt for trim. Without it, trim moves the elevator. */ stab?: number; /** An airliner flight deck with screens, instead of a canopy and dials. */ deck?: boolean; /** Drawn from a model file instead of built in code. */ shell?: boolean; /** Highest Mach number for an airliner. */ mmo?: number; /** A military jet: matte service paints and an afterburner. */ combat?: boolean; /** Extra drag area past the speed of sound, in square metres. */ wave?: number; /** Kilograms of fuel with full tanks. `mass` includes it. */ fuel?: number;
  throw: { aileron: number; elevatorUp: number; elevatorDown: number; rudder: number }; flapSteps: [number, number, number, number];
  /** Above this speed (m/s) air loads stop the controls reaching full travel. */
  stiff: number;
  /** Knots: stall with full flaps, stall clean, flap limit, normal limit, never exceed. */
  limits: [number, number, number, number, number]; rotate: number; alphaMax: number; gMax: number;
  /** Measured by the tests: cruise in knots, take-off run in metres, and the height in metres where it stops climbing well. */
  cruise: number; run: number; ceiling: number;
  body: Section[]; glass: Section[]; cabin: { front: number; back: number; sill: number; scale: number }; eye: V3; size: number; struts: boolean;
}

const deg = (o: { aileron: number; elevatorUp: number; elevatorDown: number; rudder: number }) => ({ aileron: o.aileron * DEG, elevatorUp: o.elevatorUp * DEG, elevatorDown: o.elevatorDown * DEG, rudder: o.rudder * DEG });

export const TYPES: AircraftType[] = [
  {
    id: 'tourer', name: 'OF-1 Tourer', role: 'Calm and easy to land',
    mass: 1110, fuel: 110, inertia: [1440, 2110, 3220], drag: 0.31, oswald: 0.82,
    wing: { x: 0.05, z: 0.42, half: 5.5, root: 1.7, tip: 1.2, sweep: 0, dihedral: 5.5, inc: 2, twist: 2, thick: 0.15, camber: 0.024, a0: -2.4, hi: 18.2, lo: -14, flap: [0.64, 2.88], ail: [2.92, 5.1], flapGain: 1.35 },
    tail: { x: -4.55, z: -0.3, half: 1.72, root: 0.98, taper: 0.16, sweep: 0.03, inc: -1.7 }, fin: { x: -4.35, z: -0.28, h: 1.3, root: 1.32, taper: 0.5, sweep: 0.42 },
    engine: { kind: 'fixed', x: 2.4, diameter: 1.92, blades: 2, inertia: 1.7, maxTorque: 545, friction: 38 },
    gear: { nose: 1.55, noseZ: 1.327, main: -0.3, y: 1.45, z: 1.327, tyre: 1, noseTyre: 1, psi: 38, twin: false, spats: true, folds: false }, agile: 1,
    throw: deg({ aileron: 20, elevatorUp: 26, elevatorDown: 18, rudder: 26 }), flapSteps: [0, 10, 20, 32], stiff: 90,
    limits: [48, 54, 105, 129, 163], rotate: 56, alphaMax: 12.8, gMax: 4, cruise: 113, run: 280, ceiling: 4900,
    body: [[2.28, 0.25, -0.24, 0.25], [2.2, 0.38, -0.33, 0.38], [1.95, 0.48, -0.4, 0.49], [1.3, 0.55, -0.46, 0.58], [0.75, 0.58, -0.5, 0.62], [0, 0.6, -0.52, 0.64], [-0.9, 0.57, -0.53, 0.6], [-1.8, 0.45, -0.52, 0.46], [-3, 0.28, -0.46, 0.22], [-4.2, 0.15, -0.41, -0.02], [-5.1, 0.05, -0.36, -0.16]],
    glass: [[1.12, 0.3, -0.5, -0.3], [0.85, 0.5, -0.72, -0.2], [0.45, 0.57, -0.98, -0.15], [-0.05, 0.58, -1.12, -0.12], [-0.55, 0.57, -1.13, -0.12], [-1.1, 0.5, -1.0, -0.15], [-1.7, 0.34, -0.76, -0.25], [-2.2, 0.08, -0.55, -0.42]],
    cabin: { front: 0.66, back: -1.78, sill: -0.445, scale: 1 }, eye: [-0.3, -0.24, -0.83], size: 1, struts: false,
  },
  {
    id: 'bush', name: 'OF-2 Bush', role: 'Big tyres for short strips',
    mass: 794, fuel: 90, inertia: [1350, 1650, 2600], drag: 0.52, oswald: 0.8,
    wing: { x: 0.06, z: -1.24, half: 5.38, root: 1.8, tip: 1.7, sweep: 0, dihedral: 1.5, inc: 2.2, twist: 2, thick: 0.16, camber: 0.036, a0: -4.2, hi: 18.6, lo: -13, flap: [0.6, 3.1], ail: [3.14, 5.02], flapGain: 1.25 },
    tail: { x: -4.6, z: -0.36, half: 1.85, root: 1.06, taper: 0.14, sweep: 0.03, inc: 3 }, fin: { x: -4.4, z: -0.34, h: 1.4, root: 1.4, taper: 0.5, sweep: 0.4 },
    engine: { kind: 'governed', x: 2.28, diameter: 2.12, blades: 2, watts: 134000 },
    gear: { nose: -4.75, noseZ: 0.35, main: 0.42, y: 1.15, z: 1.42, tyre: 1.9, noseTyre: 0.62, psi: 25, twin: false, spats: false, folds: false }, agile: 1,
    throw: deg({ aileron: 22, elevatorUp: 28, elevatorDown: 25, rudder: 28 }), flapSteps: [0, 15, 28, 42], stiff: 80,
    limits: [34, 42, 80, 112, 140], rotate: 40, alphaMax: 12.5, gMax: 3.8, cruise: 102, run: 90, ceiling: 7400,
    body: [[2.15, 0.28, -0.3, 0.3], [2.05, 0.42, -0.4, 0.42], [1.7, 0.5, -0.48, 0.52], [1.1, 0.54, -0.5, 0.6], [0.75, 0.56, -0.52, 0.62], [0, 0.57, -0.54, 0.62], [-0.9, 0.54, -0.55, 0.58], [-1.8, 0.42, -0.56, 0.42], [-3, 0.25, -0.5, 0.16], [-4.3, 0.13, -0.43, -0.06], [-5.1, 0.05, -0.38, -0.2]],
    glass: [[1.04, 0.44, -0.54, -0.3], [0.9, 0.5, -0.7, -0.25], [0.52, 0.545, -1.13, -0.2], [0.1, 0.55, -1.18, -0.2], [-0.6, 0.55, -1.18, -0.2], [-1.2, 0.53, -1.16, -0.2]],
    cabin: { front: 0.66, back: -1.7, sill: -0.445, scale: 1 }, eye: [-0.3, -0.24, -0.8], size: 1.02, struts: true,
  },
  {
    id: 'aerobat', name: 'OF-3 Aerobat', role: 'Fast rolls, loops, no flaps',
    mass: 650, fuel: 90, inertia: [520, 1050, 1400], drag: 0.2, oswald: 0.78,
    wing: { x: 0.12, z: 0.12, half: 3.9, root: 1.6, tip: 0.95, sweep: 0.1, dihedral: 0, inc: 0.4, twist: 0, thick: 0.15, camber: 0.002, a0: -0.4, hi: 18.5, lo: -17.5, flap: [0.55, 0.9], ail: [0.94, 3.6], flapGain: 0 },
    tail: { x: -3.8, z: -0.2, half: 1.45, root: 0.92, taper: 0.16, sweep: 0.05, inc: -1.2 }, fin: { x: -3.7, z: -0.22, h: 1.2, root: 1.2, taper: 0.5, sweep: 0.3 },
    engine: { kind: 'governed', x: 2.2, diameter: 1.98, blades: 3, watts: 212000 },
    gear: { nose: -4.02, noseZ: 0.4, main: 0.42, y: 0.95, z: 1.3, tyre: 0.92, noseTyre: 0.45, psi: 50, twin: false, spats: true, folds: false }, agile: 1,
    throw: deg({ aileron: 32, elevatorUp: 25, elevatorDown: 23, rudder: 30 }), flapSteps: [0, 0, 0, 0], stiff: 62,
    limits: [56, 56, 180, 178, 220], rotate: 62, alphaMax: 14, gMax: 7, cruise: 159, run: 145, ceiling: 9600,
    body: [[2.08, 0.24, -0.24, 0.24], [2.0, 0.36, -0.33, 0.36], [1.7, 0.42, -0.4, 0.44], [1.1, 0.42, -0.44, 0.48], [0.5, 0.41, -0.46, 0.48], [0, 0.4, -0.48, 0.46], [-0.9, 0.38, -0.5, 0.42], [-1.8, 0.31, -0.46, 0.34], [-2.8, 0.2, -0.38, 0.2], [-3.7, 0.11, -0.32, 0.04], [-4.3, 0.05, -0.28, -0.08]],
    glass: [[0.42, 0.18, -0.44, -0.3], [0.14, 0.32, -0.62, -0.22], [-0.28, 0.37, -0.88, -0.18], [-0.8, 0.36, -0.95, -0.18], [-1.3, 0.28, -0.78, -0.24], [-1.95, 0.08, -0.48, -0.36]],
    cabin: { front: 0.08, back: -1.45, sill: -0.415, scale: 0.68 }, eye: [-0.72, 0, -0.74], size: 0.84, struts: false,
  },
  {
    id: 'jet', name: 'OF-4 Jet', role: 'Fighter with an afterburner',
    mass: 9400, inertia: [11500, 64000, 72000], drag: 0.24, oswald: 0.8, wave: 0.78, fuel: 2900,
    wing: { x: 1.35, z: 0.06, half: 4.98, root: 4.72, tip: 1.04, sweep: 2.82, dihedral: 0, inc: 0, twist: 1.5, thick: 0.05, camber: 0.012, a0: -1.2, hi: 25, lo: -19, flap: [0.95, 3.0], ail: [3.04, 4.35], flapGain: 1 },
    tail: { x: -5.1, z: 0.02, half: 2.65, root: 1.95, taper: 0.4, sweep: 0.62, inc: 0 }, fin: { x: -4.5, z: -0.5, h: 2.5, root: 3.0, taper: 0.76, sweep: 0.92 },
    engine: { kind: 'jet', x: -6, diameter: 0.95, newtons: 60000, wet: 98000, fade: 0 },
    gear: { nose: 3.7, noseZ: 1.92, main: -0.8, y: 1.15, z: 1.92, tyre: 1.45, noseTyre: 1.1, psi: 230, twin: false, spats: false, folds: true }, agile: 2, combat: true,
    throw: deg({ aileron: 21, elevatorUp: 24, elevatorDown: 18, rudder: 26 }), flapSteps: [0, 10, 22, 35], stiff: 200,
    limits: [98, 114, 270, 790, 860], rotate: 128, alphaMax: 19, gMax: 8.5, cruise: 580, run: 405, ceiling: 15000,
    body: [[7.1, 0.03, -0.02, 0.06], [6.4, 0.19, -0.18, 0.24], [5.4, 0.36, -0.37, 0.42], [4.3, 0.49, -0.53, 0.55], [3, 0.58, -0.61, 0.68], [1.8, 0.68, -0.65, 0.77], [0.4, 0.76, -0.65, 0.8], [-1.2, 0.77, -0.63, 0.78], [-2.8, 0.72, -0.6, 0.73], [-4.2, 0.63, -0.56, 0.62], [-5.4, 0.54, -0.52, 0.5], [-6, 0.49, -0.49, 0.45]],
    glass: [[4.85, 0.14, -0.55, -0.42], [4.35, 0.33, -0.8, -0.4], [3.75, 0.42, -1.07, -0.35], [3, 0.44, -1.18, -0.35], [2.2, 0.42, -1.1, -0.35], [1.4, 0.32, -0.9, -0.4], [0.3, 0.1, -0.68, -0.5]],
    cabin: { front: 4.02, back: 1.75, sill: -0.58, scale: 0.8 }, eye: [3.1, 0, -0.95], size: 1.6, struts: false,
  },
  {
    id: 'airliner', name: 'OF-5 Airliner', role: 'Heavy twin jet, so plan ahead',
    mass: 66000, fuel: 11000, inertia: [1.4e6, 3.35e6, 4.5e6], drag: 1.1, oswald: 0.8,
    wing: { x: 3.2, z: 1, half: 17.9, root: 5.9, tip: 1.5, sweep: 7.6, dihedral: 5, inc: 3, twist: 3, thick: 0.13, camber: 0.022, a0: -3, hi: 18.5, lo: -13, flap: [2.1, 11.2], ail: [11.4, 16.4], flapGain: 1.95 },
    tail: { x: -16.6, z: -1.1, half: 6.2, root: 4.2, taper: 0.45, sweep: 0.6, inc: 1.2 }, fin: { x: -15.4, z: -1.9, h: 6, root: 5.8, taper: 0.62, sweep: 0.85 },
    engine: { kind: 'jet', x: 3, diameter: 1.8, newtons: 240000, fade: 0.0026, pods: { y: 5.75, z: 1.75 } },
    gear: { nose: 11.6, noseZ: 3.4, main: -1.15, y: 3.8, z: 3.4, tyre: 3.1, noseTyre: 2, psi: 200, twin: true, spats: false, folds: true }, agile: 0.35, slats: 0.32, stab: 10, deck: true,
    throw: deg({ aileron: 22, elevatorUp: 26, elevatorDown: 15, rudder: 25 }), flapSteps: [0, 10, 20, 38], stiff: 110,
    limits: [102, 139, 225, 320, 360], rotate: 136, alphaMax: 13.5, gMax: 2.5, cruise: 315, run: 1550, ceiling: 11000,
    body: [[17, 0.06, 0.26, 0.42], [16.7, 0.5, -0.15, 0.85], [16.2, 0.9, -0.5, 1.2], [15.4, 1.3, -0.95, 1.52], [14.4, 1.62, -1.6, 1.74], [13.2, 1.85, -1.98, 1.86], [11.5, 1.97, -2.1, 1.9], [8, 1.98, -2.1, 1.9], [0, 1.98, -2.1, 1.9], [-8, 1.98, -2.1, 1.86], [-11.5, 1.8, -2.1, 1.3], [-15, 1.32, -2.05, 0.35], [-18, 0.78, -1.9, -0.45], [-20.3, 0.25, -1.6, -1.05]],
    glass: [], cabin: { front: 15.18, back: 12.6, sill: -0.95, scale: 1 }, eye: [14.15, -0.53, -1.28], size: 3.9, struts: false,
  },
  {
    id: 'swift', name: 'OF-6 Swift', role: 'Fast turboprop for longer trips',
    mass: 4500, fuel: 900, inertia: [17500, 21500, 36500], drag: 0.36, oswald: 0.84,
    wing: { x: 0.1, z: 0.6, half: 8.14, root: 2.1, tip: 1.2, sweep: 0.12, dihedral: 6, inc: 1.6, twist: 2, thick: 0.15, camber: 0.024, a0: -2.4, hi: 18.6, lo: -14, flap: [0.9, 5.3], ail: [5.36, 7.7], flapGain: 1.7 },
    tail: { x: -7.5, z: -0.43, half: 2.6, root: 1.45, taper: 0.18, sweep: 0.06, inc: 0.6 }, fin: { x: -7.2, z: -0.4, h: 2.1, root: 2.1, taper: 0.55, sweep: 0.55 },
    engine: { kind: 'governed', x: 3.95, diameter: 2.67, blades: 4, watts: 980000 },
    gear: { nose: 2.6, noseZ: 1.95, main: -0.5, y: 2.2, z: 1.95, tyre: 1.45, noseTyre: 1.3, psi: 60, twin: false, spats: false, folds: true }, agile: 1,
    throw: deg({ aileron: 22, elevatorUp: 26, elevatorDown: 18, rudder: 26 }), flapSteps: [0, 15, 30, 40], stiff: 130,
    limits: [61, 81, 130, 236, 275], rotate: 78, alphaMax: 13, gMax: 4.2, cruise: 204, run: 370, ceiling: 7000,
    body: [[3.65, 0.355, -0.341, 0.355], [3.52, 0.54, -0.469, 0.54], [3.12, 0.653, -0.568, 0.667], [2.08, 0.767, -0.653, 0.795], [1.2, 0.824, -0.71, 0.852], [0, 0.852, -0.738, 0.88], [-1.44, 0.809, -0.753, 0.824], [-2.88, 0.639, -0.738, 0.639], [-4.8, 0.398, -0.653, 0.312], [-6.72, 0.213, -0.582, -0.028], [-8.16, 0.071, -0.511, -0.227]],
    glass: [[1.59, 0.426, -0.71, -0.426], [1.21, 0.71, -1.022, -0.284], [0.64, 0.809, -1.392, -0.213], [-0.07, 0.824, -1.562, -0.17], [-0.78, 0.809, -1.59, -0.17], [-1.56, 0.71, -1.42, -0.213], [-2.56, 0.483, -1.079, -0.355], [-3.41, 0.114, -0.781, -0.596]],
    cabin: { front: 0.94, back: -2.53, sill: -0.632, scale: 1.42 }, eye: [-0.43, -0.34, -1.18], size: 1.6, struts: false,
  },
  {
    id: 'narrow', name: 'OF-7 Shuttle', role: 'Light twin jet, easy to land', shell: true,
    mass: 58000, fuel: 10000, inertia: [1.15e6, 2.8e6, 3.8e6], drag: 1.15, oswald: 0.8,
    wing: { x: 3.2, z: 0.9, half: 17.9, root: 6.2, tip: 1.5, sweep: 7.4, dihedral: 5, inc: 3, twist: 3, thick: 0.13, camber: 0.022, a0: -3, hi: 18.5, lo: -13, flap: [2.1, 11.2], ail: [11.4, 16.4], flapGain: 1.95 },
    tail: { x: -13.6, z: -0.8, half: 6.4, root: 4.8, taper: 0.42, sweep: 0.6, inc: 1.2 }, fin: { x: -12.8, z: -1.9, h: 6, root: 6.2, taper: 0.62, sweep: 0.9 },
    engine: { kind: 'jet', x: 3, diameter: 1.9, newtons: 230000, fade: 0.0026, pods: { y: 5.7, z: 1.9 } },
    gear: { nose: 14.7, noseZ: 3.6, main: -1.77, y: 3.85, z: 3.6, tyre: 3.1, noseTyre: 2, psi: 200, twin: true, spats: false, folds: true }, agile: 0.4, slats: 0.32, stab: 12, deck: true,
    throw: deg({ aileron: 23, elevatorUp: 28, elevatorDown: 17, rudder: 26 }), flapSteps: [0, 10, 20, 38], stiff: 110,
    limits: [94, 128, 225, 340, 370], rotate: 126, alphaMax: 13.5, gMax: 2.5, cruise: 334, run: 1050, ceiling: 11500,
    body: [[20, 0.05, 0.38, 0.5], [18.6, 1.17, -1.01, 1.45], [16.6, 1.93, -2.03, 2.03], [15.3, 1.97, -2.06, 2.06], [0, 1.97, -2.06, 2.06], [-7.8, 1.97, -2.06, 2.0], [-10.8, 1.81, -2.02, 1.7], [-13.8, 1.27, -1.83, 0.75], [-16.1, 0.65, -1.53, -0.25], [-17.6, 0.07, -1.08, -0.92]],
    glass: [], cabin: { front: 18.0, back: 15.4, sill: -0.95, scale: 1 }, eye: [16.95, -0.53, -1.2], size: 3.9, struts: false,
  },
  {
    id: 'delta', name: 'OF-8 Delta', role: 'Supersonic, for long runways', shell: true, mmo: 2.04,
    mass: 118000, fuel: 42000, inertia: [1.9e6, 7e6, 8e6], drag: 0.7, oswald: 0.8, wave: 0.7,
    wing: { x: 5.4, z: 0.7, half: 12.8, root: 22.4, tip: 1.5, sweep: 15.1, dihedral: 0, inc: 3, twist: 2, thick: 0.03, camber: 0.008, a0: -4, hi: 28, lo: -17, flap: [0.9, 6], ail: [6.2, 12.2], flapGain: 1 },
    tail: { x: -18.5, z: 0.2, half: 10, root: 5.2, taper: 0.15, sweep: 0.05, inc: 0 }, fin: { x: -14.5, z: -1.4, h: 4.7, root: 9.5, taper: 1.1, sweep: 1.4 },
    engine: { kind: 'jet', x: -7, diameter: 1.9, newtons: 440000, fade: 0, pods: { y: 5.1, z: 1.7 } },
    gear: { nose: 24.8, noseZ: 5.5, main: -1.42, y: 2.43, z: 5.5, tyre: 3.2, noseTyre: 2, psi: 230, twin: true, spats: false, folds: true }, agile: 0.45, stab: 10, deck: true,
    throw: deg({ aileron: 20, elevatorUp: 25, elevatorDown: 18, rudder: 26 }), flapSteps: [0, 0, 0, 0], stiff: 170,
    limits: [123, 123, 270, 430, 480], rotate: 180, alphaMax: 20, gMax: 3, cruise: 427, run: 1300, ceiling: 10500,
    body: [[37.7, 0.03, 0.62, 0.72], [35.6, 0.29, 0.23, 0.87], [31.5, 0.78, -0.75, 1.1], [27, 1.2, -1.25, 1.35], [23, 1.4, -1.48, 1.48], [10, 1.43, -1.5, 1.5], [-6, 1.43, -1.5, 1.5], [-12, 1.3, -1.45, 1.3], [-18, 0.8, -1.2, 0.8], [-21.5, 0.47, -0.79, 0.39], [-23.9, 0.05, -0.3, -0.2]],
    glass: [], cabin: { front: 30.9, back: 28.3, sill: -0.5, scale: 1 }, eye: [29.85, -0.5, -0.75], size: 4.8, struts: false,
  },
];
export const typeAt = (i: number): AircraftType => TYPES[i] ?? TYPES[0];
