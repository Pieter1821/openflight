import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FAIR, SWITCHES, readSettings } from '../src/game/settings.ts';

const read = (o: unknown) => readSettings(JSON.stringify(o));
test('good settings come back as they were', () => { const s = { ...FAIR, live: true, hour: 6.5, cloud: 0.9, base: null, wind: 22, from: 270, temp: -4, faults: 'rare' as const, damage: false }; assert.deepEqual(read(s), s); });
test('the picture quality is kept, and an unknown one becomes the normal one', () => { assert.equal(read({ picture: 'high' }).picture, 'high'); for (const p of ['ultra', 3, null, undefined]) assert.equal(read({ picture: p }).picture, 'medium'); assert.deepEqual([read({ glow: false }).glow, read({ cast: false }).cast, read({}).glow, read({}).cast], [false, false, true, true]); });
test('nothing stored, or something unreadable, gives fair weather', () => { for (const t of [null, '', '{', 'null', '7', '"x"', '[]']) assert.deepEqual(readSettings(t), FAIR); });
test('wrong kinds and unknown choices get their usual value', () => { assert.deepEqual(read({ live: 'yes', hour: 'noon', cloud: null, base: {}, rain: '1', wind: [], frames: 0, faults: 'always', extra: 1 }), FAIR); });
test('numbers are kept within their range', () => { const s = read({ hour: 99, cloud: -3, base: 1e9, rain: 7, wind: 1e6, from: -20, fog: 2, temp: -400 }); assert.deepEqual([s.hour, s.cloud, s.base, s.rain, s.wind, s.from, s.fog, s.temp], [23.99, 0, 15000, 1, 100, 0, 1, -60]); });

test('every name in the page is used once, and every switch has its box', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8'), ids = [...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]); assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), []); for (const k of SWITCHES) assert.ok(ids.includes(`o-${k}`), k);
});
