import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOST, duration, spoken, isLeg, legFrom, readLog, totals, withEntry, type Entry } from '../src/game/logbook.ts';

const entry = (at: number, more: Partial<Entry> = {}): Entry => ({ ...legFrom('FACT'), at, type: 'tourer', to: 'FASH', score: 80, sky: 'clear', secs: 600, ...more });
test('a logbook reads back what was written', () => { const log = [entry(1), entry(2, { from: 'air', skipped: true })]; assert.deepEqual(readLog(JSON.stringify(log)), log); });
test('only the newest flights are kept', () => { let log: Entry[] = []; for (let i = 0; i < MOST + 5; i++) log = withEntry(log, entry(i)); assert.equal(log.length, MOST); assert.equal(log[0].at, 5); assert.equal(log.at(-1)!.at, MOST + 4); });
test('damaged entries are left out and the rest stay', () => {
  for (const bad of [null, '', '{', '{}', '7']) assert.deepEqual(readLog(bad), []);
  const good = entry(3); assert.deepEqual(readLog(JSON.stringify([null, 5, {}, entry(NaN), { ...good, secs: -1 }, { ...good, to: 4 }, good, { ...good, score: '90' }])), [good]);
});
test('totals add up', () => { assert.deepEqual(totals([]), { flights: 0, secs: 0, best: 0 }); assert.deepEqual(totals([entry(1), entry(2, { score: 91, secs: 60 }), entry(3, { score: 12 })]), { flights: 3, secs: 1260, best: 91 }); });
test('times read naturally', () => { assert.equal(duration(20), 'Under 1 min'); assert.equal(duration(1440), '24 min'); assert.equal(duration(3599), '1 h 00 min'); assert.equal(duration(3900), '1 h 05 min'); });
test('a flight time can be said in full', () => { assert.equal(spoken(20), '1 minute'); assert.equal(spoken(1500), '25 minutes'); assert.equal(spoken(3600), '1 hour'); assert.equal(spoken(5700), '1 hour 35 minutes'); assert.equal(spoken(7260), '2 hours 1 minute'); });
test('flight details are checked', () => { assert.ok(isLeg(legFrom('air'))); for (const bad of [null, 1, {}, { from: 'air', secs: null, skipped: false }]) assert.ok(!isLeg(bad)); });
