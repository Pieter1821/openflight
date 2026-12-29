import type { Sight } from './airports.ts';

/** A famous place anywhere in the world. `list` says why it is on the map, and `unesco` is its number on the World Heritage List. */
export interface Pin extends Sight { kind: 'wonder' | 'heritage'; list: string; unesco?: number }
const DEG = Math.PI / 180;
const wonder = (list: string, name: string, lat: number, lon: number, unesco?: number): Pin => ({ kind: 'wonder', list, name, lat: lat * DEG, lon: lon * DEG, h: 0, unesco });
const WORLD = 'New 7 Wonders of the World', NATURE = 'New 7 Wonders of Nature', CLASSIC = 'Seven Natural Wonders';
/** There is no single official list, so these are the best known ones together. Places come from Wikidata (CC0). The northern lights have no fixed place. */
export const WONDERS: Pin[] = [
  wonder(WORLD, 'Great Wall of China', 40.4314, 116.5644, 438), wonder(WORLD, 'Petra', 30.3289, 35.4403, 326), wonder(WORLD, 'Colosseum', 41.8903, 12.4922, 91), wonder(WORLD, 'Chichén Itzá', 20.6831, -88.5686, 483),
  wonder(WORLD, 'Machu Picchu', -13.1633, -72.5456, 274), wonder(WORLD, 'Taj Mahal', 27.175, 78.0419, 252), wonder(WORLD, 'Christ the Redeemer', -22.9519, -43.2105), wonder('Last of the ancient wonders', 'Pyramids of Giza', 29.9761, 31.1328, 86),
  wonder(NATURE, 'Amazon, Meeting of Waters', -3.137, -59.9), wonder(NATURE, 'Hạ Long Bay', 20.9, 107.2, 672), wonder(NATURE, 'Iguazu Falls', -25.6953, -54.4367, 303), wonder(NATURE, 'Jeju Island', 33.3667, 126.5333, 1264),
  wonder(NATURE, 'Komodo', -8.55, 119.4833, 609), wonder(NATURE, 'Puerto Princesa Underground River', 10.1925, 118.9267, 652), wonder(NATURE, 'Table Mountain', -33.9622, 18.4135),
  wonder(CLASSIC, 'The Grand Canyon', 36.0975, -112.0953, 75), wonder(CLASSIC, 'Great Barrier Reef', -16.4, 145.8, 154), wonder(CLASSIC, 'Harbour of Rio de Janeiro', -22.93, -43.147), wonder(CLASSIC, 'Mount Everest', 27.9881, 86.925),
  wonder(CLASSIC, 'Parícutin', 19.4931, -102.2514), wonder(CLASSIC, 'Victoria Falls', -17.9248, 25.8581, 509), wonder('Landmark', 'Eiffel Tower', 48.8583, 2.2945),
];
type Row = [id: number, name: string, lat: number, lon: number];
/** World Heritage properties, one pin each (Victoria Falls is only in the list above), without those already on the map as a wonder. */
export const heritageOf = (rows: Row[]): Pin[] => { const had = new Set(WONDERS.map((w) => w.unesco)); return rows.filter(([id]) => !had.has(id)).map(([unesco, name, lat, lon]) => ({ kind: 'heritage', list: 'World Heritage', name, lat: lat * DEG, lon: lon * DEG, h: 0, unesco })); };
/** About 80 kB, so it is fetched when the map first opens. Without it the map still works. */
export const loadHeritage = async (): Promise<Pin[]> => { try { return heritageOf((await import('./heritage.json')).default as Row[]); } catch { return []; } };
