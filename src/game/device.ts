/** Phones and tablets get their own, lighter game. This is the only place that decides which one this is. `?mobile` and `?desktop` in the address override it, for testing. */
export function handheld(search: string, coarse: boolean): boolean { const q = new URLSearchParams(search); return q.has('desktop') ? false : q.has('mobile') || coarse; }
export const MOBILE = typeof matchMedia === 'function' && typeof location === 'object' && handheld(location.search, matchMedia('(pointer: coarse)').matches);

export const PICTURES = ['mobile', 'low', 'medium', 'high'] as const;
export type Picture = (typeof PICTURES)[number];
/** What one picture may cost. `pixels` is the most that are drawn, or null to follow the screen. Trees and buildings are drawn up to so many metres away, `low` leaves out buildings below that height, and `ground` is how soon the ground gets sharper. */
export interface Budget { pixels: number | null; trees: number; city: { all: number; far: number; low: number }; ground: number; /** The lights of towns: how far every street has its own, how far they go at all, how many one piece of the map may have, and how many points across the map of their light on the ground is. */ lamps: { near: number; far: number; most: number; map: number } }
const DESKTOP: Budget = { pixels: null, trees: 1150, city: { all: 5000, far: 16000, low: 0 }, ground: 1.55, lamps: { near: 13000, far: 90000, most: 60000, map: 1024 } };
const LIGHT: Budget = { pixels: 400e3, trees: 500, city: { all: 1500, far: 5000, low: 15 }, ground: 0.9, lamps: { near: 7000, far: 50000, most: 9000, map: 512 } };
const PHONE: Budget = { pixels: 0, trees: 800, city: { all: 3000, far: 9000, low: 15 }, ground: 1.25, lamps: { near: 9000, far: 65000, most: 16000, map: 512 } };
export function budgetOf(picture: Picture, mobile: boolean): Budget {
  if (picture === 'mobile') return LIGHT; return mobile ? { ...PHONE, pixels: { low: 550e3, medium: 900e3, high: 1500e3 }[picture] } : DESKTOP;
}
/** Shares of the full width and height that are drawn when a phone cannot keep up. The last one of the light picture is a quarter of a million pixels. The light picture starts at its second step: a phone that keeps up easily for a while earns the first, with half as many pixels again. */
export const sharpness = (picture: Picture): number[] => (picture === 'mobile' ? [1.22, 1, 0.89, 0.79] : [1, 0.89, 0.79, 0.65, 0.5]);
export const firstStep = (picture: Picture): number => sharpness(picture).indexOf(1);
