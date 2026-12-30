import { FIELDS, type Airport } from './airports.ts';

/** `ground` looks after the taxiways and gives the route clearance, `tower` clears runways, `info` only gives information, and on `traffic` pilots talk to each other. */
export interface Station { name: string; mhz: number; kind: 'ground' | 'tower' | 'info' | 'traffic' | 'approach' | 'departure'; field: Airport }
export interface Stations { /** Only where the airfield has a separate frequency for it. */ ground?: Station; /** The recorded airfield information, in MHz. Shown on the map. */ atis?: number; main: Station; approach?: Station; departure?: Station }

/**
 * Published call names and frequencies, checked against national aviation publications in December 2026.
 * Ground and ATIS frequencies come from OurAirports, where it lists them.
 * They are here so the radio feels real. They change often, so never use them for a real flight.
 */
const LIST: Record<string, { main: [Station['kind'], string, number]; approach?: [string, number]; departure?: [string, number]; ground?: number; atis?: number }> = {
  FACT: { main: ['tower', 'Cape Town Tower', 118.1], approach: ['Cape Town Approach', 119.7], ground: 121.9, atis: 127 },
  EGLL: { main: ['tower', 'Heathrow Tower', 118.5], approach: ['Heathrow Director', 119.725], ground: 121.9, atis: 128.075 },
  EGLC: { main: ['tower', 'City Tower', 118.075], approach: ['Thames Radar', 132.7], ground: 121.825, atis: 136.35 },
  EGKK: { main: ['tower', 'Gatwick Tower', 124.23], approach: ['Gatwick Director', 126.825], ground: 121.805, atis: 136.525 },
  EGKB: { main: ['tower', 'Biggin Tower', 134.805], approach: ['Thames Radar', 132.7], ground: 121.63, atis: 135.68 },
  FALW: { main: ['tower', 'Langebaan Tower', 128.8], approach: ['Langebaan Approach', 122.5], ground: 121.75 },
  FAOB: { main: ['tower', 'Overberg Tower', 119.8] },
  NZQN: { main: ['tower', 'Queenstown Tower', 118.1], approach: ['Queenstown Approach', 125.75], atis: 126.4 },
  NZWF: { main: ['traffic', 'Wanaka Traffic', 120.1] },
  NZNV: { main: ['tower', 'Invercargill Tower', 118.5] },
  LOWI: { main: ['tower', 'Innsbruck Tower', 120.1], approach: ['Innsbruck Radar', 128.975], atis: 126.025 },
  LOIJ: { main: ['traffic', 'St Johann Radio', 120.355] },
  LIPB: { main: ['info', 'Bolzano Information', 120.6] },
  EDDM: { main: ['tower', 'Munich Tower', 118.705], approach: ['Munich Director', 118.83], departure: ['Munich Radar', 123.905], ground: 121.83 },
  LOWS: { main: ['tower', 'Salzburg Tower', 118.1], approach: ['Salzburg Radar', 123.725], ground: 121.75 },
  LPMA: { main: ['tower', 'Madeira Tower', 124.66], approach: ['Madeira Approach', 119.605] },
  LPPS: { main: ['tower', 'Porto Santo Tower', 120.055], approach: ['Madeira Approach', 119.605] },
  KSFO: { main: ['tower', 'San Francisco Tower', 120.5], approach: ['NorCal Approach', 134.5], departure: ['NorCal Departure', 120.9], ground: 121.8, atis: 113.7 },
  KHAF: { main: ['traffic', 'Half Moon Bay Traffic', 122.8], approach: ['NorCal Approach', 135.1] },
  KOAK: { main: ['tower', 'Oakland Tower', 127.2], approach: ['NorCal Approach', 125.35], departure: ['NorCal Departure', 120.9], ground: 121.75 },
  KSJC: { main: ['tower', 'San Jose Tower', 124], approach: ['NorCal Approach', 120.1], departure: ['NorCal Departure', 121.3], ground: 121.7 },
  VNLK: { main: ['info', 'Lukla Information', 122.3] },
  VNKT: { main: ['tower', 'Kathmandu Tower', 118.1], approach: ['Kathmandu Approach', 120.6], ground: 121.9 },
  // From here on they come from the same public-domain airport dataset as the runways.
  FAGG: { main: ['tower', 'George Tower', 118.9], approach: ['George Approach', 128.2], atis: 126.225 },
  FAPG: { main: ['traffic', 'Plettenberg Bay Traffic', 124.8], approach: ['George Approach', 128.2] },
  FAPE: { main: ['tower', 'Gqeberha Tower', 118.1], approach: ['Gqeberha Approach', 120.4] },
  SBRJ: { main: ['tower', 'Rio Tower', 118.7], approach: ['Rio Approach', 119.35], ground: 121.7, atis: 132.65 },
  SBGL: { main: ['tower', 'Galeão Tower', 118], approach: ['Rio Approach', 119.35], ground: 121.65 },
  TNCM: { main: ['tower', 'Juliana Tower', 118.7], approach: ['Juliana Approach', 128.95] },
  TFFJ: { main: ['info', 'St Barths Information', 118.45] },
  TQPF: { main: ['tower', 'Anguilla Tower', 118.5], approach: ['Juliana Approach', 128.95] },
  TKPK: { main: ['tower', 'St Kitts Tower', 118.3], approach: ['St Kitts Approach', 119.6], ground: 121.9 },
  KGCN: { main: ['tower', 'Canyon Tower', 119], ground: 121.9, atis: 124.3 },
  KSEZ: { main: ['traffic', 'Sedona Traffic', 123] },
};

export const STATIONS: Record<string, Stations> = Object.fromEntries(FIELDS.map((field) => {
  const { main: [kind, name, mhz], approach: a, departure: d, ground, atis } = LIST[field.id];
  return [field.id, { ground: ground ? { kind: 'ground', name: name.replace(/Tower$/, 'Ground'), mhz: ground, field } : undefined, atis, main: { kind, name, mhz, field }, approach: a && { kind: 'approach', name: a[0], mhz: a[1], field }, departure: d && { kind: 'departure', name: d[0], mhz: d[1], field } }];
}));
