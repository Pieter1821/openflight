import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PICTURES, budgetOf, firstStep, handheld, sharpness } from '../src/game/device.ts';
import { CUTS, FULL, Keeper, Pacer, STEADY } from '../src/game/pace.ts';
import { sharedHelper } from '../src/world/helper.ts';
import { FAIR, LIGHTER, loadSettings, usual } from '../src/game/settings.ts';

test('phones and tablets are found by their touch screen, and the address can override that', () => {
  assert.equal(handheld('', true), true); assert.equal(handheld('', false), false); assert.equal(handheld('?mobile', false), true); assert.equal(handheld('?stats&mobile=1', false), true); assert.equal(handheld('?desktop', true), false); assert.equal(handheld('?desktop&mobile', true), false);
});
test('a phone draws about 400,000 pixels and never fewer than 240,000', () => {
  const { pixels } = budgetOf('mobile', true), steps = sharpness('mobile'); assert.equal(pixels, 400e3); assert.equal(steps[firstStep('mobile')], 1); for (const p of ['low', 'medium', 'high'] as const) assert.equal(firstStep(p), 0); assert.ok(pixels! * steps[0] ** 2 < 600e3, 'a strong phone gets up to 600,000'); const least = pixels! * steps[steps.length - 1] ** 2; assert.ok(least > 240e3 && least < 260e3, `${least}`);
  // Every better picture costs more, so a player who asks for more also gets more.
  const all = PICTURES.map((p) => budgetOf(p, true)); for (let i = 1; i < all.length; i++) { assert.ok(all[i].pixels! > all[i - 1].pixels!); assert.ok(all[i].trees >= all[i - 1].trees && all[i].city.all >= all[i - 1].city.all && all[i].ground >= all[i - 1].ground && all[i].lamps.far >= all[i - 1].lamps.far && all[i].lamps.most >= all[i - 1].lamps.most); }
});
test('a computer keeps the scenery it had', () => { for (const p of ['low', 'medium', 'high'] as const) assert.deepEqual(budgetOf(p, false), { pixels: null, trees: 1150, city: { all: 5000, far: 16000, low: 0 }, ground: 1.55, lamps: { near: 13000, far: 90000, most: 60000, map: 1024 } }); assert.deepEqual(usual(false), FAIR); });

const shelf = (had: Record<string, string> = {}) => { const m = new Map(Object.entries(had)); return { m, store: () => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }) }; };
test('someone who already played on a phone gets the light settings once, and keeps the rest', () => {
  const { m, store } = shelf({ 'openflight-sky': JSON.stringify({ ...FAIR, picture: 'high', glow: true, busy: true, wind: 22, faults: 'rare' }) }), first = loadSettings(true, store);
  for (const [k, v] of Object.entries(LIGHTER)) assert.equal(first[k as keyof typeof first], v, k); assert.deepEqual([first.wind, first.faults, first.traffic, first.clash], [22, 'rare', true, true]);
  // Then the player asks for more, and that stays.
  m.set('openflight-sky', JSON.stringify({ ...first, picture: 'high', glow: true })); const next = loadSettings(true, store); assert.equal(next.picture, 'high'); assert.equal(next.glow, true); assert.equal(next.cast, false);
});
test('a computer never has its settings changed, and storage that refuses gives the usual ones', () => {
  const saved = { ...FAIR, picture: 'high' as const, wind: 3 }, { m, store } = shelf({ 'openflight-sky': JSON.stringify(saved) }); assert.deepEqual(loadSettings(false, store), saved); assert.equal(m.size, 1);
  const no = (): never => { throw new Error('refused'); }; assert.deepEqual(loadSettings(true, no), usual(true)); assert.deepEqual(loadSettings(false, no), FAIR); assert.deepEqual(loadSettings(true, shelf().store), usual(true));
});

/** Refreshes a screen of so many hertz for some seconds, a little unevenly, and gives the times between pictures. */
function shown(hz: number, every: number, seconds = 8, shake = 0.4): number[] { const p = new Pacer(), out: number[] = []; let last = 0; for (let i = 1; i < hz * seconds; i++) { const now = (i * 1000) / hz + Math.sin(i * 7.3) * shake; if (p.due(now, every)) { out.push(now - last); last = now; } } return out.slice(20); }
test('thirty even pictures a second on every common screen', () => {
  for (const hz of [30, 60, 90, 120]) { const g = shown(hz, STEADY), mean = g.reduce((a, b) => a + b) / g.length; assert.ok(Math.abs(mean - STEADY) < 0.4, `${hz} Hz: ${mean}`); assert.ok(Math.max(...g) < STEADY + 1.5 && Math.min(...g) > STEADY - 1.5, `${hz} Hz: ${Math.min(...g)} to ${Math.max(...g)}`); }
  for (const hz of [75, 144]) { const g = shown(hz, STEADY); assert.ok(Math.max(...g) - Math.min(...g) < 1000 / hz + 2, `${hz} Hz`); }
});
test('without a limit every refresh gets a picture', () => { for (const hz of [60, 144]) assert.ok(shown(hz, 0).length > hz * 8 - 25); });

const run = (k: Keeper, t: { gap: number; cpu?: number; gpu?: number }, seconds: number, every = STEADY): number => { let n = 0; for (let i = 0; i < seconds * 2; i++) if (k.judge({ cpu: 10, gpu: 0, ...t }, every, 0.5)) n++; return n; };
test('thirty pictures a second on a phone is never seen as falling behind', () => { const k = new Keeper(3); assert.equal(run(k, { gap: 33.3 }, 600), 0); assert.equal(run(k, { gap: 34.9 }, 600), 0); assert.deepEqual(k.load, { sharp: 0, less: 0 }); });
test('the same time is falling behind where sixty are wanted', () => { const k = new Keeper(3); assert.ok(run(k, { gap: 33.3 }, 3, FULL) > 0); });
test('a slow graphics chip loses resolution first, then scenery, then aircraft, then clouds', () => {
  const k = new Keeper(3), seen: string[] = []; for (let i = 0; i < 60; i++) if (k.judge({ gap: 50, cpu: 12, gpu: 0 }, STEADY, 0.5)) seen.push(`${k.load.sharp}/${k.load.less}`);
  assert.deepEqual(seen, ['1/0', '2/0', '2/1', '2/2', '2/3', '2/4', '2/5']); assert.equal(k.cut.flat, true); assert.equal(CUTS[3].models < CUTS[2].models, true);
});
test('a slow processor loses scenery first', () => { const k = new Keeper(3); run(k, { gap: 50, cpu: 40 }, 1); assert.deepEqual(k.load, { sharp: 0, less: 1 }); });
test('it cuts within a second and a half and takes a cut back only after a long calm time', () => {
  const k = new Keeper(3); assert.equal(run(k, { gap: 45 }, 1), 1); assert.equal(run(k, { gap: 33.3 }, 11), 0); assert.equal(run(k, { gap: 33.3 }, 2), 1); assert.deepEqual(k.load, { sharp: 0, less: 0 });
});
test('a step that is too much is tried less and less often', () => {
  const k = new Keeper(3); let flips = 0; for (let i = 0; i < 1200; i++) if (k.judge({ gap: k.load.sharp ? 33.3 : 45, cpu: 10, gpu: 0 }, STEADY, 0.5)) flips++; assert.ok(flips < 16, `${flips} changes in ten minutes`); assert.equal(k.load.sharp, 1);
});
test('a kept load is taken up again, and nonsense is not', () => { assert.deepEqual(new Keeper(3, { sharp: 2, less: 3 }).load, { sharp: 2, less: 3 }); assert.deepEqual(new Keeper(3, { sharp: 99, less: -4 }).load, { sharp: 2, less: 0 }); assert.deepEqual(new Keeper(3, { sharp: NaN }).load, { sharp: 0, less: 0 }); });
test('trees and hill shadows share one helper, and each gets its own answers', () => {
  const made: { asked: unknown[]; ended: boolean; onmessage: ((e: MessageEvent) => void) | null; onerror: ((e: ErrorEvent) => void) | null }[] = [], h = sharedHelper(() => { const w = { asked: [] as unknown[], ended: false, onmessage: null, onerror: null, postMessage(m: unknown) { w.asked.push(m); }, terminate() { w.ended = true; } }; made.push(w); return w; });
  const trees = h.trees(), hills = h.hills(), got: string[] = []; trees.onmessage = () => got.push('trees'); hills.onmessage = () => got.push('hills'); assert.equal(made.length, 0, 'none before there is work'); trees.postMessage(1); hills.postMessage(2); assert.equal(made.length, 1);
  for (const data of [{ key: 'a', grove: null }, { lat: 0 }, null]) made[0].onmessage!({ data } as MessageEvent); assert.deepEqual(got, ['trees', 'hills', 'hills']);
  trees.onerror = () => got.push('x'); hills.onerror = () => got.push('y'); made[0].onerror!({} as ErrorEvent); assert.deepEqual(got.slice(3), ['x', 'y']); assert.ok(made[0].ended); hills.postMessage(3); assert.equal(made.length, 2, 'a new one after a crash');
});
