import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WONDERS, heritageOf } from '../src/world/wonders.ts';
import { FIELDS } from '../src/world/airports.ts';

const rows = JSON.parse(readFileSync(new URL('../src/world/heritage.json', import.meta.url), 'utf8')) as [number, string, number, number][], pins = [...WONDERS, ...heritageOf(rows)], DEG = Math.PI / 180;
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat)) * 6371;
test('every World Heritage property has one pin with a name and a real place', () => {
  assert.ok(rows.length > 1250, `${rows.length}`); assert.equal(new Set(rows.map(([id]) => id)).size, rows.length);
  for (const p of pins) { assert.ok(p.name.length > 1 && !/^Q\d+$/.test(p.name), p.name); assert.ok(Math.abs(p.lat) < 90 * DEG && Math.abs(p.lon) <= 180 * DEG && Math.abs(p.lat) + Math.abs(p.lon) > 0.01, p.name); }
});
test('a wonder is where UNESCO has it, and is not on the map twice', () => {
  for (const w of WONDERS) if (w.unesco && w.unesco !== 509) { const r = rows.find(([id]) => id === w.unesco); assert.ok(r, w.name); const d = km(w, { lat: r[2] * DEG, lon: r[3] * DEG }); console.log(w.name, '=', r[1], `${d.toFixed(0)} km`); assert.ok(d < (w.unesco === 438 ? 900 : 60), `${w.name}: ${r[1]} is ${d.toFixed(0)} km away`); assert.equal(pins.filter((p) => p.unesco === w.unesco).length, 1); }
});
test('no pin is mistaken for an airfield', () => { const names = new Set(FIELDS.map((f) => f.name)); assert.deepEqual(pins.filter((p) => names.has(p.name)).map((p) => p.name), []); });
