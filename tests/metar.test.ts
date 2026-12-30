import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAIR, coverageOf, visibility } from '../src/game/settings.ts';
import { fetchReport, metresOf, readMetar, weatherOf } from '../src/game/metar.ts';
import { AIRPORTS, FIELDS } from '../src/world/airports.ts';
import { NAVAIDS, dialOf } from '../src/world/navaids.ts';
import { STATIONS } from '../src/world/radio.ts';
import { GET } from '../api/metar.ts';

const OBS = 1798548960, NOW = OBS * 1000 + 600_000;
/** Real answers of the weather service from 29 December 2026, with the fields the game does not read left out. */
const SFO = { icaoId: 'KSFO', obsTime: OBS, temp: 10, wdir: 170, wspd: 6, visib: 9, wxString: '-RA', elev: 2, cover: 'BKN', clouds: [{ cover: 'FEW', base: 800 }, { cover: 'SCT', base: 2600 }, { cover: 'BKN', base: 4200 }] };
const CPT = { icaoId: 'FACT', obsTime: OBS, temp: 24, wdir: 310, wspd: 17, visib: '6+', elev: 48, cover: 'CAVOK', clouds: [] };
const answer = (body: unknown, status = 200) => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as typeof fetch;

test('a report becomes wind, rain, cloud and temperature', () => {
  const s = readMetar([CPT, SFO], 'KSFO', NOW)!.set; assert.equal(s.wind, 6); assert.equal(s.from, 170); assert.equal(s.temp, 10); assert.equal(s.rain, 0.2); assert.equal(s.storm, 0); assert.equal(s.fog, 0);
  assert.equal(s.cloud, 0.76); assert.equal(s.base, Math.round(2 + 4200 * 0.3048)); assert.ok(coverageOf({ ...FAIR, ...s }) > 0.7);
});
test('a clear, windy day has no cloud, no fog and a rougher ride than a calm one', () => {
  const s = readMetar([CPT], 'FACT', NOW)!.set, calm = readMetar([{ ...CPT, wspd: 0, wdir: 0 }], 'FACT', NOW)!.set, gusty = readMetar([{ ...CPT, wgst: 30 }], 'FACT', NOW)!.set;
  assert.deepEqual([s.cloud, s.fog, s.rain, s.wind, s.from], [0, 0, 0, 17, 310]); assert.equal('base' in s, false); assert.ok(calm.bumps! < s.bumps! && s.bumps! < gusty.bumps!); assert.equal(calm.from, null);
});
test('low visibility becomes fog that hides about as much', () => {
  assert.ok(Math.abs(metresOf('1 1/2')! - 2414) < 1); assert.ok(Math.abs(metresOf('1/4')! - 402) < 1); assert.equal(metresOf('10+'), null); assert.equal(metresOf(''), null); assert.equal(metresOf('?'), null);
  for (const miles of [0.25, 0.5, 1, 3]) { const s = { ...FAIR, ...readMetar([{ ...CPT, visib: miles, wxString: 'FG' }], 'FACT', NOW)!.set }, sees = visibility(s); assert.ok(Math.abs(sees / (miles * 1609) - 1) < 0.05, `${miles} mi: ${sees.toFixed(0)} m`); }
});
test('variable wind follows the runway, and storms are recognised', () => {
  const s = readMetar([{ ...CPT, wdir: 'VRB', wspd: 3, wxString: '+TSRA BR' }], 'FACT', NOW)!.set; assert.equal(s.from, null); assert.equal(s.wind, 3); assert.equal(s.rain, 0.9); assert.equal(s.storm, 0.85);
  const near = readMetar([{ ...CPT, wxString: 'VCTS' }], 'FACT', NOW)!.set; assert.equal(near.rain, 0); assert.equal(near.storm, 0.2);
});
test('nothing usable gives no report, and odd fields are left to the sliders', () => {
  for (const bad of [null, {}, [], 'x', [null], [{ ...CPT, icaoId: 'KSFO' }], [{ icaoId: 'FACT' }], [{ ...CPT, obsTime: OBS - 4 * 3600 }]]) assert.equal(readMetar(bad, 'FACT', NOW), null);
  const s = readMetar([{ icaoId: 'FACT', obsTime: OBS, wspd: 'x', temp: null, clouds: [null, { cover: '??' }] }], 'FACT', NOW)!.set; for (const k of ['wind', 'from', 'temp', 'cloud', 'base', 'fog']) assert.equal(k in s, false, k);
});
test('without an answer your own weather stays', async () => {
  const down = (async () => { throw new Error('offline'); }) as typeof fetch, live = { ...FAIR, live: true, wind: 21 };
  for (const get of [down, answer([], 502), answer('<html>'), answer([])]) { const r = await fetchReport('VNLK', get, NOW); assert.equal(r, null); assert.equal(weatherOf(live, r), live); }
  const r = await fetchReport('FACT', answer([CPT]), NOW); assert.equal(weatherOf(live, r).wind, 17); assert.equal(weatherOf({ ...live, live: false }, r).wind, 21); assert.equal(live.wind, 21);
});
test('the relay asks once, remembers the answer and refuses anything but an airfield code', async (t) => {
  let asked = 0; t.mock.method(globalThis, 'fetch', async () => { asked++; return new Response(JSON.stringify([CPT])); });
  const ask = (id: string) => GET(new Request(`http://x/api/metar?ids=${id}`)); assert.equal((await ask('FACT')).status, 200); assert.equal(((await (await ask('FACT')).json()) as unknown[]).length, 1); assert.equal(asked, 1);
  for (const id of ['', 'fact', 'FACT,KSFO', '../x']) assert.equal((await ask(encodeURIComponent(id))).status, 400); assert.equal(asked, 1);
});
test('every beacon stands near its airfield on a real frequency', () => {
  for (const n of NAVAIDS) {
    const a = FIELDS.find((f) => f.id === n.field)!.runways[0].a, km = Math.hypot(n.lat - a.lat, (n.lon - a.lon) * Math.cos(a.lat)) * 6371; assert.ok(km < 30, `${n.ident} is ${km.toFixed(0)} km away`);
    const dial = Number(dialOf(n)); assert.ok(n.kind === 'VOR' ? dial >= 108 && dial < 118 : dial >= 190 && dial <= 1750, `${n.ident} ${dial}`);
  }
  for (const { id } of AIRPORTS) { const { ground, atis } = STATIONS[id]; for (const f of [ground?.mhz, atis]) assert.ok(f === undefined || (f >= 108 && f < 137)); }
});
