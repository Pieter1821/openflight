import { MOBILE, PICTURES, type Picture } from './device.ts';
import { FAULT_MODES, type FaultMode } from './faults.ts';

/** Time, weather and flying aids the player can change at any moment. Nothing here affects other pilots. */
export interface Settings { /** Fly in the weather the airfield last reported. Until there is a report the sliders count. */ live: boolean; /** Local solar time, or null for the airfield's own best light. */ hour: number | null; cloud: number; /** Cloud base in metres above sea level, or null for the airfield's own. */ base: number | null; haze: number; /** 0 is dry, 1 a downpour. */ rain: number; wind: number; /** Degrees the wind blows from, or null for straight down the runway. */ from: number | null; bumps: number; frames: boolean; fields: boolean; score: boolean; /** Smear the ground a little at very high speed. */ blur: boolean; /** Tanks that never empty. */ endless: boolean; /** Thunderstorms, 0 to 1. */ storm: number; fog: number; /** Degrees at the airfield, or null for the usual at this place and hour. */ temp: number | null; /** Flying past the limits damages the aircraft. */ damage: boolean; /** Computer pilots at the airfields. */ traffic: boolean; /** As many aircraft as the airfield can handle, instead of a few. */ busy: boolean; /** People and vehicles around parked aircraft. */ life: boolean; /** The engine stops a few seconds after you do. */ shut: boolean; /** Aircraft can touch and crash into each other. */ clash: boolean; /** A pilot in the seat, with hands on the controls. */ pilot: boolean; /** Warns when another aircraft gets too close. */ near: boolean; /** A very hard hit is the end of the aircraft: a fireball, or a splash and it sinks. Without it you can always fly on. */ wreck: boolean; /** Water is water: you can land on it once. */ ditch: boolean; /** Slow motion for a moment. */ slowly: boolean; /** The numbers of a crash. */ report: boolean; /** Flocks of birds, whether they do any harm, whether they leave a mark on the windscreen, and warnings about them. */ birds: boolean; strikes: boolean; marks: boolean; flockcall: boolean; /** How big a fire or splash is, 0 to 1. */ blast: number; /** Seconds that smoke and foam stay. */ smoke: number; /** How much the view shakes, 0 to 1. */ shake: number; /** How many birds, 0 to 1. */ flocks: number; /** Trees and scrub, only when you fly low. */ trees: boolean; /** Mountains throw shadows. */ shades: boolean; /** How quickly a finger steers and how quickly it turns the view, 0 to 1. Mouse, keys and joystick don't use these. */ steer: number; view: number; /** Sharp ground and living water close by. */ close: boolean; /** Soft glow around lamps. */ glow: boolean; /** Buildings throw shadows. */ cast: boolean; /** Lines and spray on water behind a low aircraft. */ wake: boolean; /** Thirty even pictures a second. */ steady: boolean; /** One flat sheet of cloud. */ flat: boolean; picture: Picture; /** Reflections, rain and ice on the canopy. */ glass: boolean; /** Buildings in the cities that have them. */ cities: boolean; /** The autopilot flies what the controller says. */ obey: boolean; /** Controllers point out mistakes. */ strict: boolean; faults: FaultMode }
export const FAIR: Settings = { live: false, hour: null, cloud: 0.5, base: null, haze: 0.2, rain: 0, wind: 8, from: null, bumps: 0.35, frames: true, fields: true, score: true, blur: true, endless: false, storm: 0, fog: 0, temp: null, damage: true, traffic: true, cities: true, obey: true, strict: true, busy: true, life: true, shut: true, pilot: true, clash: true, near: true, trees: true, shades: true, close: true, glass: true, glow: true, cast: true, wake: true, steady: false, flat: false, picture: 'medium', faults: 'off', steer: 0.35, view: 0.35, wreck: true, ditch: true, slowly: true, report: true, birds: true, strikes: true, marks: true, flockcall: true, blast: 0.5, smoke: 45, shake: 0.5, flocks: 0.4 };
/** What a phone or tablet starts with instead: everything that costs a lot and matters least is off. */
export const LIGHTER = { glow: false, cast: false, blur: false, glass: false, close: false, wake: false, life: false, busy: false, steady: true, smoke: 25, picture: 'mobile' } as const satisfies Partial<Settings>;
export const usual = (mobile: boolean): Settings => (mobile ? { ...FAIR, ...LIGHTER } : { ...FAIR });
export const SWITCHES = ['frames', 'fields', 'score', 'blur', 'endless', 'damage', 'traffic', 'busy', 'life', 'shut', 'pilot', 'clash', 'near', 'cities', 'obey', 'strict', 'trees', 'shades', 'close', 'glass', 'glow', 'cast', 'wake', 'steady', 'flat', 'wreck', 'ditch', 'slowly', 'report', 'birds', 'strikes', 'marks', 'flockcall'] as const;
/** Choices about crashes and birds that slide. They have nothing to do with the weather. */
export const EXTRAS = ['blast', 'smoke', 'shake', 'flocks'] as const;
const KEY = 'openflight-sky', MOVED = 'openflight-lighter';
/** Lowest and highest value that makes sense. Wider than the sliders, because field weather can be wilder than those. */
const RANGE = { hour: [0, 23.99], cloud: [0, 1], base: [0, 15000], haze: [0, 1], rain: [0, 1], wind: [0, 100], from: [0, 360], bumps: [0, 1], storm: [0, 1], fog: [0, 1], temp: [-60, 60], steer: [0, 1], view: [0, 1], blast: [0, 1], smoke: [5, 120], shake: [0, 1], flocks: [0, 1] } as const;
/** Reads stored settings. Anything missing, of the wrong kind or unknown gets its usual value, and numbers are kept within their range. */
export function readSettings(text: string | null, usual: Settings = FAIR): Settings {
  let raw: unknown; try { raw = JSON.parse(text ?? '{}'); } catch { return { ...usual }; } if (typeof raw !== 'object' || raw === null) return { ...usual }; const from = raw as Record<string, unknown>, out = { ...usual } as Settings & Record<string, unknown>;
  for (const [k, [lo, hi]] of Object.entries(RANGE)) { const v = from[k]; if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(Math.max(v, lo), hi); else if (v === null && FAIR[k as keyof Settings] === null) out[k] = null; }
  for (const k of ['live', ...SWITCHES] as const) if (typeof from[k] === 'boolean') out[k] = from[k]; if (FAULT_MODES.includes(from.faults as FaultMode)) out.faults = from.faults as FaultMode; if (PICTURES.includes(from.picture as Settings['picture'])) out.picture = from.picture as Settings['picture']; return out;
}
/** Someone who already played on a phone has the heavy choices stored. Those are replaced once, and from then on what the player chooses counts. */
export function loadSettings(mobile = MOBILE, store: () => Pick<Storage, 'getItem' | 'setItem'> = () => localStorage): Settings {
  try {
    const s = store(), set = readSettings(s.getItem(KEY), usual(mobile)); if (!mobile || s.getItem(MOVED)) return set;
    Object.assign(set, LIGHTER); s.setItem(KEY, JSON.stringify(set)); s.setItem(MOVED, '1'); return set;
  } catch { return usual(mobile); }
}
export function saveSettings(s: Settings): void { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* Private windows may refuse storage. */ } }

export const rainName = (r: number) => (r < 0.02 ? 'dry' : r < 0.35 ? 'light rain' : r < 0.7 ? 'rain' : 'heavy rain');
export const clock = (h: number) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${String(Math.round((h % 1) * 60) % 60).padStart(2, '0')}`;
export const sky = (s: Settings) => (s.storm >= 0.05 ? 'thunderstorms' : s.fog >= 0.25 ? 'fog' : s.rain >= 0.02 ? rainName(s.rain) : s.cloud < 0.12 ? 'clear' : s.cloud < 0.4 ? 'few clouds' : s.cloud < 0.7 ? 'scattered clouds' : 'overcast');
/** Local solar times of good dawn and evening light: a hand's width of sun above the horizon. Same season as the sky uses. */
export function daylight(lat: number): { dawn: number; noon: number; sunset: number; night: number } {
  const dec = 0.4091 * Math.sin((2 * Math.PI * ((lat < 0 ? 340 : 170) - 80)) / 365), half = (Math.acos(Math.max(-1, Math.min(1, -Math.tan(lat) * Math.tan(dec)))) * 12) / Math.PI, near = (h: number) => Math.round(h * 4) / 4;
  return { dawn: near(12 - half + 0.4), noon: 12, sunset: near(12 + half - 0.4), night: 22.5 };
}
/** Slider positions to what the renderer needs. */
export const coverageOf = (s: Settings) => Math.max(s.cloud * 0.84, s.rain >= 0.02 ? 0.78 + 0.16 * s.rain : 0);
export const hazeOf = (s: Settings) => 0.45 * Math.exp(s.haze * 4) + (s.rain >= 0.02 ? 1.5 + 11 * s.rain : 0);
/** Metres you can see near the ground. */
export const visibility = (s: Settings, rain = s.rain) => Math.min(s.fog < 0.02 ? 99999 : 12000 * Math.exp(-4.6 * s.fog), rain < 0.02 ? 99999 : 11000 * Math.exp(-1.6 * rain));
/** The usual temperature for a summer's day at this place, warmest in the middle of the afternoon. */
export const usualTemp = (lat: number, elev: number, hour: number) => Math.round(33 - 0.36 * Math.abs((lat * 180) / Math.PI) - 0.0065 * elev + 4 * Math.cos(((hour - 15) * Math.PI) / 12));
/** How strongly the sun lifts warm air: a calm, dry day in the middle of the day is best. */
export const liftOf = (s: Settings, hour: number) => Math.max(0, Math.sin(((hour - 7.5) * Math.PI) / 11)) * (hour > 7.5 && hour < 18.5 ? 1 : 0) * Math.min(1, s.bumps * 1.35) * (1 - Math.min(1, s.rain * 2)) * (1 - 0.7 * Math.max(0, s.cloud - 0.5) * 2) * (1 - s.fog);
/** Room names are short and forgiving: "Friday Crew" and "friday-crew" are the same room. */
export const roomOf = (raw: unknown): string => String(raw ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 16);
