/** Web Mercator tile maths. Positions are fractions 0..1 of the world map. */
export const mercX = (lon: number) => lon / (2 * Math.PI) + 0.5;
export const mercY = (lat: number) => 0.5 - Math.asinh(Math.tan(lat)) / (2 * Math.PI);
export const lonOf = (x: number) => (x - 0.5) * 2 * Math.PI;
export const latOf = (y: number) => Math.atan(Math.sinh((0.5 - y) * 2 * Math.PI));
export const EARTH_AROUND = 40075016.686;

/** Quads along one side of a terrain tile. */
export const GRID = 64;

export interface TileRequest { id: number; z: number; x: number; y: number }
export interface TileResult {
  id: number; ok: boolean;
  positions: Float32Array; heights: Float32Array;
  center: [number, number, number]; radius: number; minH: number; maxH: number;
  /** Tile the heights came from; its slope map is shared by every tile below it. */
  hz: number; hx: number; hy: number;
  slope: Uint8Array | null;
}
export const SLOPE_SIZE = 256;
