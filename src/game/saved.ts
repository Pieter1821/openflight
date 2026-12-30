import { Aircraft } from '../sim/physics.ts';
import { Assist, type Stick } from '../sim/assist.ts';
import { TYPES } from '../sim/types.ts';
import { FIELDS, type Sight } from '../world/airports.ts';
import { isLeg, type Leg } from './logbook.ts';
import type { Autopilot } from './autopilot.ts';
import { isRound, type Round } from './goaround.ts';
import type { View } from '../render/camera.ts';

/** An unfinished flight, kept so that a refresh or a closed tab never costs you the way you have flown. Weather, name, radio and room are kept elsewhere. */
export interface SavedFlight {
  v: 1; /** Aircraft type and airfields by id, so a longer list never changes what was saved. */ type: string; livery: number; field: string;
  craft: ReturnType<Aircraft['save']>; stick: Stick; assist: ReturnType<Assist['save']>; auto: ReturnType<Autopilot['save']> | null;
  /** Wind along the runway, and where the wind blows from now, in degrees. */ wind: number; from: number;
  sight: Sight | null; later: Sight[]; dest: { field: string; ident: string; hdg: number } | null; route: { sight: Sight | null; field: string | null; more: Sight[] }; joined: boolean; practice: boolean; /** The way back round after a missed landing. */ round?: Round | null;
  view: View; trip: { airborne: number; sink: number; landed: boolean; topAgl: number; hits: number; hint: boolean };
  /** For the logbook. Flights kept before there was one do not have it. */ leg?: Leg; /** Kilograms of fuel used so far. */ used?: number;
}
const KEY = 'openflight-flight', VIEWS: View[] = ['chase', 'cockpit', 'free', 'flyby'];

/** True when `v` is built like `like`: the same fields, and every number a real one. Where the pattern has null or an empty list, anything goes. */
function same(like: unknown, v: unknown): boolean {
  if (like === null) return true; if (typeof like === 'number') return Number.isFinite(v); if (typeof like !== 'object') return typeof v === typeof like; if (typeof v !== 'object' || v === null) return false;
  if (Array.isArray(like)) return Array.isArray(v) && (!like.length || (v.length === like.length && like.every((x, i) => same(x, v[i])))); return Object.entries(like).every(([k, x]) => same(x, (v as Record<string, unknown>)[k]));
}
const PLACE = { name: '', lat: 0, lon: 0, h: 0 }, sights = (l: unknown): boolean => Array.isArray(l) && l.every((s) => same(PLACE, s)), known = (id: unknown): boolean => FIELDS.some((a) => a.id === id);

/** Reads a saved flight, or gives null for anything that could not be flown on from. */
export function readFlight(text: string | null): SavedFlight | null {
  try {
    const f = JSON.parse(text ?? 'null') as SavedFlight | null, T = TYPES.find((t) => t.id === f?.type); if (!f || f.v !== 1 || !T || !known(f.field)) return null;
    const ok = same({ livery: 0, wind: 0, from: 0, joined: true, practice: true, craft: new Aircraft(0, 0, 0, 0, 0, 0, T).save(), assist: new Assist().save(), stick: { roll: 0, pitch: 0, yaw: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }, trip: { airborne: 0, sink: 0, landed: true, topAgl: 0, hits: 0, hint: true } }, f)
      && VIEWS.includes(f.view) && (f.sight === null || same(PLACE, f.sight)) && sights(f.later) && (f.route.sight === null || same(PLACE, f.route.sight)) && sights(f.route.more) && (f.route.field === null || known(f.route.field))
      && (f.dest === null || (Number.isFinite(f.dest.hdg) && !!FIELDS.find((a) => a.id === f.dest!.field)?.runways.some((r) => r.a.ident === f.dest!.ident || r.b.ident === f.dest!.ident)))
      && (f.leg === undefined || isLeg(f.leg)) && (f.used === undefined || Number.isFinite(f.used)) && (f.auto === null || same({ follow: true, hdg: 0, alt: 0, kt: 0, landing: true, brisk: true, own: true, base: 0, low: 0, kept: true }, f.auto));
    if (!isRound(f.round)) f.round = null; return ok ? f : null;
  } catch { return null; }
}
export function loadFlight(): SavedFlight | null { try { return readFlight(localStorage.getItem(KEY)); } catch { return null; } }
export function keepFlight(f: SavedFlight): void { try { localStorage.setItem(KEY, JSON.stringify(f)); } catch { /* Private windows may refuse storage. */ } }
export function dropFlight(): void { try { localStorage.removeItem(KEY); } catch { /* As above. */ } }
