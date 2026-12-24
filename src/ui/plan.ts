import type { AircraftType } from '../sim/types.ts';

/** A square frame that fits the aircraft. Small ones share a scale, so their sizes compare honestly. */
export function frameOf(T: AircraftType): string { const top = -T.body[0][0], tail = -T.body[T.body.length - 1][0] + 0.6, k = Math.max(6, T.wing.half * 1.04, (tail - top) / 1.84); return `${-k} ${(top + tail) / 2 - k * 0.92} ${2 * k} ${k * 1.84}`; }

/** Seen from above, nose up, drawn from the aircraft's own measurements. One unit is one metre. */
export function topView(T: AircraftType): string {
  const W = T.wing, H = T.tail, n = (v: number) => v.toFixed(2), poly = (p: [number, number][]) => `M${p.map(([y, x]) => `${n(y)} ${n(-x)}`).join('L')}Z`;
  const body = [...T.body.map(([x, w]): [number, number] => [w, x]), ...[...T.body].reverse().map(([x, w]): [number, number] => [-w, x])];
  const pods = T.engine.kind === 'jet' && T.engine.pods ? [-1, 1].map((s) => { const E = T.engine as { x: number; pods: { y: number } }, y = E.pods.y * s; return poly([[y - 1.1, E.x + 1.6], [y + 1.1, E.x + 1.6], [y + 0.8, E.x - 2.4], [y - 0.8, E.x - 2.4]]); }).join('') : '';
  const surface = (x: number, half: number, root: number, tip: number, sweep: number): [number, number][] => [[0, x + root / 4], [half, x - sweep + tip / 4], [half, x - sweep - tip * 0.75], [0, x - root * 0.75], [-half, x - sweep - tip * 0.75], [-half, x - sweep + tip / 4]];
  return poly(body) + pods + poly(surface(W.x, W.half, W.root, W.tip, W.sweep)) + poly(surface(H.x, H.half, H.root, H.root - H.taper * H.half, H.sweep * H.half));
}
