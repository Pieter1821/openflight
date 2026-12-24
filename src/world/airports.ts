import { DEG, EARTH_A, wrapPi } from '../sim/geo.ts';

export interface RunwayEnd { ident: string; lat: number; lon: number; elev: number }
/** `shift` is how far the landing threshold sits past each end of the pavement, in metres. */
export interface Runway { a: RunwayEnd; b: RunwayEnd; width: number; length: number; airport: string; shift: [number, number]; concrete: boolean; lit: boolean }
export interface Airport { id: string; name: string; place: string; note: string; runways: Runway[]; cloudBase: number; hour: number; /** Runway end for airfields that can only be landed on one way, usually because of a mountain. */ land?: string; /** Runway end to take off from, when it is not the first one. */ start?: string; /** Longest straight final in metres, where hills stand further out. */ final?: number }

const FT = 0.3048;
type Row = [string, number, number, number, string, number, number, number, number];
/** Displaced thresholds in feet at each end, and what the runway is built of. Anything not listed is lit asphalt with no displaced threshold. */
const BUILT: Record<string, [number, number, ('concrete' | 'unlit')?]> = {
  'NZQN 05': [196, 171], 'LOWI 08': [197, 0], 'LPMA 05': [480, 490], 'KSFO 10L': [0, 300], 'KSFO 10R': [0, 300], 'KSFO 1L': [645, 0], 'KSFO 1R': [560, 0], 'VNLK 06': [0, 0, 'unlit'], 'FALW 02L': [0, 980], 'NZWF 11': [0, 0, 'unlit'], 'NZNV 04': [591, 558],
  'LOIJ 13': [0, 98, 'unlit'], 'LIPB 01': [100, 910], 'EDDM 08L': [0, 0, 'concrete'], 'EDDM 08R': [0, 0, 'concrete'], 'LOWS 15': [977, 787, 'concrete'], 'LPPS 18': [0, 0, 'concrete'], 'KHAF 12': [763, 763], 'KOAK 12': [0, 114], 'KSJC 12L': [1307, 2537, 'concrete'], 'KSJC 12R': [1302, 2542, 'concrete'], 'VNKT 02': [890, 985],
};
const rw = (airport: string, r: Row): Runway => {
  const a = { ident: r[0], lat: r[1] * DEG, lon: r[2] * DEG, elev: r[3] * FT }, b = { ident: r[4], lat: r[5] * DEG, lon: r[6] * DEG, elev: r[7] * FT };
  const c = Math.cos((a.lat + b.lat) / 2), [sa, sb, kind] = BUILT[`${airport} ${r[0]}`] ?? [0, 0];
  return { a, b, airport, shift: [sa * FT, sb * FT], concrete: kind === 'concrete', lit: kind !== 'unlit', width: r[8] * FT, length: Math.hypot((b.lat - a.lat) * EARTH_A, (b.lon - a.lon) * EARTH_A * c) };
};
const ap = (id: string, name: string, place: string, note: string, hour: number, cloudBase: number, rows: Row[], land?: string, start?: string, final?: number): Airport =>
  ({ id, name, place, note, hour, cloudBase, land, start, final, runways: rows.map((r) => rw(id, r)) });

/** Runway ends and elevations come from a public-domain airport dataset. `hour` is local solar time at the start. */
export const AIRPORTS: Airport[] = [
  ap('FACT', 'Cape Town', 'South Africa', 'Table Mountain to the west', 8.2, 1500, [
    ['01', -33.987701416, 18.60890007, 144, '19', -33.95980072, 18.60000038, 147, 200],
    ['16', -33.961399078, 18.59749985, 143, '34', -33.97230148, 18.61039925, 151, 151]]),
  ap('NZQN', 'Queenstown', 'New Zealand', 'Lake between steep ridges', 16.4, 2300, [
    ['05', -45.020123, 168.734924, 1160, '23', -45.016441, 168.758362, 1171, 148]]),
  ap('LOWI', 'Innsbruck', 'Austria', 'Deep alpine valley', 9.5, 2700, [
    ['08', 47.258801, 11.330922, 1913, '26', 47.261632, 11.357028, 1900, 148]], undefined, undefined, 7800),
  ap('LPMA', 'Madeira', 'Portugal', 'Clifftop over the Atlantic', 17.2, 1300, [
    ['05', 32.688999176, -16.784799575, 147, '23', 32.706798553, -16.763999938, 192, 148]]),
  ap('KSFO', 'San Francisco', 'United States', 'Four runways on the bay', 17.6, 1500, [
    ['10L', 37.628742, -122.39341, 5, '28R', 37.613538, -122.35716, 13, 200],
    ['10R', 37.626298, -122.393124, 6, '28L', 37.61172, -122.358367, 13, 200],
    ['1L', 37.607898, -122.38295, 10, '19R', 37.626476, -122.37063, 9, 200],
    ['1R', 37.606333, -122.381061, 12, '19L', 37.627346, -122.367124, 10, 200]], undefined, '28R'),
  ap('VNLK', 'Lukla', 'Nepal', 'Steep strip at 2 800 m', 8.0, 4600, [
    ['06', 27.685678, 86.727219, 9134, '24', 27.688025, 86.731718, 9334, 98]], '06', '24', 4600),
];

/** Airfields to land at, by the airfield you start from. */
const REACH: Record<string, Airport[]> = {
  FACT: [
    ap('FALW', 'Langebaanweg', 'South Africa', 'Long runways on the west coast', 8.2, 1500, [['02R', -32.979698181, 18.166000366, 108, '20L', -32.9589004517, 18.1665000916, 102, 150], ['02L', -32.979598999, 18.162000656, 104, '20R', -32.9584999084, 18.1625003815, 108, 150]]),
    ap('FAOB', 'Overberg', 'South Africa', 'Near Cape Agulhas', 8.2, 1500, [['17', -34.554167, 20.250278, 52, '35', -34.577222, 20.269444, 37, 151], ['10', -34.55925, 20.229028, 52, '28', -34.554506, 20.251242, 45, 131]])],
  NZQN: [
    ap('NZWF', 'Wanaka', 'New Zealand', 'Over the ranges to the next lake', 16.4, 2300, [['11', -44.718078, 169.241285, 1142, '29', -44.726122, 169.251371, 1120, 98]]),
    ap('NZNV', 'Invercargill', 'New Zealand', 'South to the coast', 16.4, 1500, [['04', -46.4188003540, 168.300994873, 5, '22', -46.4104003906, 168.326995850, 3, 148]])],
  LOWI: [
    ap('LOIJ', 'St Johann', 'Austria', 'Short strip in the next valley', 9.5, 2700, [['13', 47.522557, 12.445662, 2178, '31', 47.518089, 12.453071, 2198, 59]], '31', '13'),
    ap('LIPB', 'Bolzano', 'Italy', 'Over the Alps to the south', 9.5, 2900, [['01', 46.451786, 11.324205, 771, '19', 46.466959, 11.328162, 788, 148]], '01', '19'),
    ap('EDDM', 'Munich', 'Germany', 'Two long runways on the plain', 9.5, 1800, [['08L', 48.3628005981, 11.7676000595, 1467, '26R', 48.3669013977, 11.8212003708, 1449, 197], ['08R', 48.3406982422, 11.7510004044, 1486, '26L', 48.3447990417, 11.8045997620, 1470, 197]]),
    ap('LOWS', 'Salzburg', 'Austria', 'At the edge of the Alps', 9.5, 2300, [['15', 47.8056297302, 12.9961891174, 1411, '33', 47.7820587158, 13.0110893250, 1411, 148]], '15', '33')],
  LPMA: [ap('LPPS', 'Porto Santo', 'Portugal', 'Across the sea to the next island', 17.2, 1300, [['18', 33.0870018005, -16.3505001068, 240, '36', 33.0598983765, -16.3493995667, 338, 148]], '36')],
  KSFO: [
    ap('KHAF', 'Half Moon Bay', 'United States', 'Over the hills to the Pacific', 17.6, 1500, [['12', 37.518501, -122.507004, 59, '30', 37.50842, -122.495278, 36, 150]]),
    ap('KOAK', 'Oakland', 'United States', 'Across the bay', 17.6, 1500, [['12', 37.720063, -122.242115, 8, '30', 37.701493, -122.214258, 9, 150], ['10R', 37.7286987305, -122.2259979248, 8, '28L', 37.7223014832, -122.2060012817, 8, 150]]),
    ap('KSJC', 'San Jose', 'United States', 'South end of the bay', 17.6, 1500, [['12L', 37.375, -121.940002, 38, '30R', 37.352259, -121.915256, 55, 150], ['12R', 37.3736991882, -121.9420013428, 38, '30L', 37.3510017395, -121.9169998169, 57, 150]])],
  VNLK: [ap('VNKT', 'Kathmandu', 'Nepal', 'Down the valleys to the capital', 8.0, 4000, [['02', 27.6838, 85.353401, 4313, '20', 27.7094, 85.364799, 4387, 148]], '02', '20')],
};
export const FIELDS: Airport[] = [...AIRPORTS, ...Object.values(REACH).flat()];
/** The main airfield of the area an airfield belongs to. */
export const areaOf = (a: Airport): Airport => (REACH[a.id] ? a : AIRPORTS.find((x) => REACH[x.id].includes(a))!);
/** Every airfield you can start from in that area, the main one first. */
export const startsIn = (area: Airport): Airport[] => [area, ...(REACH[area.id] ?? [])];
/** Where you can land on a flight from here. */
export const reach = (a: Airport): Airport[] => startsIn(areaOf(a)).filter((x) => x !== a);
/** Sights near an airfield, shared by the airfields around it. */
export const sightsNear = (a: Airport): Sight[] => SIGHTS[areaOf(a).id];

/** Places worth flying to from each airfield. `h` is the ground height in metres, used until the terrain there has loaded. */
export interface Sight { name: string; lat: number; lon: number; h: number }
const at = (name: string, lat: number, lon: number, h: number): Sight => ({ name, lat: lat * DEG, lon: lon * DEG, h });
export const SIGHTS: Record<string, Sight[]> = {
  FACT: [at('Table Mountain', -33.9628, 18.4098, 1060), at('Cape Point', -34.3568, 18.4972, 200), at('Robben Island', -33.8076, 18.3712, 15), at('Hout Bay', -34.0465, 18.3525, 5), at('Hermanus', -34.4187, 19.2345, 20), at('Cape Agulhas', -34.8326, 20.001, 10)],
  NZQN: [at('The Remarkables', -45.0647, 168.8106, 2250), at('Coronet Peak', -44.92, 168.735, 1600), at('Milford Sound', -44.6414, 167.8974, 5), at('Glenorchy', -44.8506, 168.387, 320), at('Mount Aspiring', -44.3839, 168.7281, 3033), at('Te Anau', -45.4144, 167.718, 210)],
  LOWI: [at('Nordkette', 47.3128, 11.3865, 2250), at('Zugspitze', 47.4211, 10.9863, 2900), at('Patscherkofel', 47.2087, 11.4607, 2200), at('Achensee', 47.45, 11.71, 929), at('Neuschwanstein Castle', 47.5576, 10.7498, 960), at('Grossglockner', 47.0745, 12.6939, 3798), at('Hallstatt', 47.5622, 13.6493, 511)],
  LPMA: [at('Funchal', 32.6496, -16.9086, 40), at('Pico do Arieiro', 32.7356, -16.9289, 1780), at('Ponta de São Lourenço', 32.743, -16.699, 60), at('Cabo Girão', 32.6563, -17.0047, 560), at('Porto Moniz', 32.867, -17.17, 10), at('Pico Ruivo', 32.7589, -16.9431, 1861)],
  KSFO: [at('Golden Gate Bridge', 37.8199, -122.4783, 5), at('Alcatraz', 37.8267, -122.423, 20), at('Mount Diablo', 37.8816, -121.9142, 1150), at('Mount Tamalpais', 37.9236, -122.5966, 784), at('Point Reyes', 37.9959, -123.0213, 80), at('Santa Cruz', 36.9626, -122.0236, 5), at('Monterey', 36.6002, -121.8947, 10)],
  VNLK: [at('Namche Bazaar', 27.8056, 86.713, 3450), at('Tengboche', 27.8362, 86.7641, 3860), at('Gokyo Lakes', 27.953, 86.694, 4790), at('Ama Dablam', 27.8611, 86.8611, 6812), at('Everest Base Camp', 28.0026, 86.8528, 5364), at('Mount Everest', 27.9881, 86.925, 8849)],
};

/** Flights past several sights in a row, before landing where you started. */
export interface Tour { name: string; stops: Sight[] }
const tour = (area: string, name: string, ...stops: string[]): Tour => ({ name, stops: stops.map((n) => SIGHTS[area].find((s) => s.name === n)!) });
const TOURS: Record<string, Tour[]> = {
  FACT: [tour('FACT', 'Cape Peninsula', 'Table Mountain', 'Hout Bay', 'Cape Point'), tour('FACT', 'Southern tip of Africa', 'Cape Point', 'Hermanus', 'Cape Agulhas')],
  NZQN: [tour('NZQN', 'Lakes and fiords', 'Glenorchy', 'Milford Sound', 'Te Anau')],
  LOWI: [tour('LOWI', 'Peaks and castles', 'Zugspitze', 'Neuschwanstein Castle', 'Nordkette'), tour('LOWI', 'High Alps', 'Achensee', 'Hallstatt', 'Grossglockner')],
  LPMA: [tour('LPMA', 'Round Madeira', 'Funchal', 'Cabo Girão', 'Porto Moniz', 'Ponta de São Lourenço')],
  KSFO: [tour('KSFO', 'Around the bay', 'Alcatraz', 'Golden Gate Bridge', 'Mount Tamalpais', 'Mount Diablo'), tour('KSFO', 'Pacific coast', 'Golden Gate Bridge', 'Santa Cruz', 'Monterey')],
  VNLK: [tour('VNLK', 'Everest valley', 'Namche Bazaar', 'Tengboche', 'Everest Base Camp')],
};
export const toursNear = (a: Airport): Tour[] => TOURS[areaOf(a).id];

export const ALL_RUNWAYS: Runway[] = FIELDS.flatMap((a) => a.runways);

export interface RunwayPos { along: number; across: number }
/** Metres along the runway from end `a`, and metres right of its centreline. */
export function runwayPos(r: Runway, lat: number, lon: number): RunwayPos {
  const c = Math.cos(r.a.lat);
  const n = (lat - r.a.lat) * EARTH_A, e = wrapPi(lon - r.a.lon) * EARTH_A * c;
  const rn = ((r.b.lat - r.a.lat) * EARTH_A) / r.length, re = ((r.b.lon - r.a.lon) * EARTH_A * c) / r.length;
  return { along: n * rn + e * re, across: e * rn - n * re };
}

/** The reverse: a place `along` the runway and `across` it. */
export function runwayAt(r: Runway, along: number, across: number): { lat: number; lon: number } {
  const c = Math.cos(r.a.lat), rn = ((r.b.lat - r.a.lat) * EARTH_A) / r.length, re = ((r.b.lon - r.a.lon) * EARTH_A * c) / r.length;
  return { lat: r.a.lat + (along * rn - across * re) / EARTH_A, lon: r.a.lon + (along * re + across * rn) / (EARTH_A * c) };
}

/** Heading from end `a` to end `b`, radians true. */
export const runwayHeading = (r: Runway) => Math.atan2((r.b.lon - r.a.lon) * Math.cos(r.a.lat), r.b.lat - r.a.lat);
