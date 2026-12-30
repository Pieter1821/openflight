/** Radio beacons near the main airfields, from OurAirports (public domain). For the game only: they change, so never use them for a real flight. */
export interface Navaid { ident: string; name: string; kind: 'VOR' | 'NDB'; /** Kilohertz, as published for an NDB. */ khz: number; lat: number; lon: number; /** The airfield it belongs to. */ field: string }
const DEG = Math.PI / 180;
const nav = (field: string, ident: string, name: string, kind: Navaid['kind'], khz: number, lat: number, lon: number): Navaid => ({ field, ident, name, kind, khz, lat: lat * DEG, lon: lon * DEG });
/** Lukla has none. */
export const NAVAIDS: Navaid[] = [
  nav('FACT', 'CTV', 'Cape Town', 'VOR', 115700, -33.9695, 18.605), nav('FACT', 'CB', 'Cape Town', 'NDB', 463, -33.8761, 18.5733),
  nav('EGLL', 'LON', 'London', 'VOR', 113600, 51.4872, -0.4667), nav('EGLL', 'OCK', 'Ockham', 'VOR', 115300, 51.305, -0.4472), nav('EGLL', 'BNN', 'Bovingdon', 'VOR', 113750, 51.7261, -0.5497), nav('EGLC', 'LAM', 'Lambourne', 'VOR', 115600, 51.6461, 0.1517), nav('EGKB', 'BIG', 'Biggin', 'VOR', 115100, 51.3309, 0.0348),
  nav('NZQN', 'SH', 'Slope Hill', 'VOR', 113600, -44.9841, 168.783),
  nav('LOWI', 'INN', 'Innsbruck', 'NDB', 420, 47.23, 11.4019), nav('LOWI', 'KTI', 'Kühtai', 'NDB', 413, 47.2155, 11.0278),
  nav('LPMA', 'FUN', 'Madeira', 'VOR', 112200, 32.747, -16.7057), nav('LPMA', 'MAD', 'Madeira', 'NDB', 318, 32.7481, -16.7065),
  nav('KSFO', 'SFO', 'San Francisco', 'VOR', 115800, 37.6195, -122.374), nav('KSFO', 'SF', 'Brijj', 'NDB', 379, 37.5722, -122.26),
  nav('FAGG', 'GGV', 'George', 'VOR', 112500, -34.0073, 22.3776), nav('FAGG', 'GG', 'George', 'NDB', 260, -34.002, 22.4856),
  nav('SBRJ', 'PP', 'Paiol', 'NDB', 415, -22.8702, -43.1652),
  nav('TNCM', 'PJM', 'Sint Maarten', 'VOR', 113000, 18.0381, -63.1183), nav('TNCM', 'PJD', 'Sint Maarten', 'NDB', 284, 18.0385, -63.1172),
  nav('KGCN', 'GCN', 'Grand Canyon', 'VOR', 113100, 35.9603, -112.146),
];
/** The number a pilot would dial: megahertz for a VOR, kilohertz for an NDB. */
export function dialOf(n: Navaid): string {
  switch (n.kind) {
    case 'VOR': return (n.khz / 1000).toFixed(1);
    case 'NDB': return `${n.khz}`;
    default: { const none: never = n.kind; return none; }
  }
}
