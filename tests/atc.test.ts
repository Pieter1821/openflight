import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEG } from '../src/sim/geo.ts';
import { FIELDS, runwayAt, runwayHeading, type Airport } from '../src/world/airports.ts';
import { footing, homeOf, route, stand, type Route } from '../src/world/airfield.ts';
import { STATIONS } from '../src/world/radio.ts';
import { approachTo, before, usedEnd, type Approach } from '../src/game/landing.ts';
import { Atc, aloud, departure, squawk, type AtcMode, type Lead, type Message, type Plane, type Scene } from '../src/game/atc.ts';

const field = (id: string): Airport => FIELDS.find((f) => f.id === id)!, wind = { from: 158, kt: 8 };
const towered = FIELDS.find((f) => STATIONS[f.id].main.kind === 'tower' && !STATIONS[f.id].approach) ?? field('FACT'), alone = FIELDS.find((f) => STATIONS[f.id].main.kind === 'traffic');

/** A flight told in steps: each one says what changed, then lets some seconds pass. */
class Story {
  atc = new Atc(); heard: Message[] = []; s: Scene;
  constructor(mode: AtcMode, a: Airport, others: Plane[] = []) {
    const p = approachTo(a, a.land ? 0 : wind.from * DEG), at = before(p, -60); this.atc.reset(mode); this.atc.onMessage = (m) => this.heard.push(m);
    this.s = { now: 0, call: 'Aerobat', lat: at.lat, lon: at.lon, h: p.elev, agl: 0, hdg: p.hdg, speed: 0, ground: true, crashed: false, on: p, near: a, dest: null, joined: false, wind, others };
  }
  go(secs: number, change: Partial<Scene> = {}): this { Object.assign(this.s, change); for (let t = 0; t < secs; t += 0.25) { this.s.now += 0.25; this.atc.update(this.s); } return this; }
  /** In the air, `out` metres before the runway and on the way down to it. */
  at(p: Approach, out: number, secs: number, change: Partial<Scene> = {}): this { const b = before(p, out); return this.go(secs, { lat: b.lat, lon: b.lon, h: b.h, agl: b.h - p.elev, hdg: p.hdg, speed: 40, ground: false, on: null, near: p.airport, ...change }); }
  press(id: string): this { assert.ok(this.atc.calls.some((c) => c.id === id), `"${id}" is not offered, only: ${this.atc.calls.map((c) => c.id).join(', ') || 'nothing'}`); this.atc.press(id); return this; }
  /** Waits for the controller to finish, then reads back. */
  reply(): this { for (let i = 0; i < 160 && !this.atc.calls.some((c) => c.id === 'answer'); i++) this.go(0.25); return this.press('answer'); }
  says(who: Message['who'] = 'atc'): string { return this.heard.filter((m) => m.who === who).map((m) => m.text).join('\n'); }
  clear(): this { this.heard.length = 0; return this; }
}
const plane = (p: Approach, out: number, change: Partial<Plane> = {}): Plane => { const b = before(p, out); return { id: 7, lat: b.lat, lon: b.lon, h: b.h, speed: 40, hdg: p.hdg, ground: false, ...change }; };

test('every airfield has a station on a real airband frequency', () => {
  for (const f of FIELDS) { const r = STATIONS[f.id]; assert.ok(r, f.id); for (const s of [r.ground, r.main, r.approach, r.departure]) if (s) { assert.ok(s.mhz >= 118 && s.mhz < 137, `${s.name} ${s.mhz}`); assert.equal(s.field, f); } }
});

test('the tower clears a take-off when asked, with the wind and the runway in use', () => {
  const t = new Story('tower', towered).go(1).press('ready').go(9), { ident } = t.s.on!; assert.match(t.says('pilot'), new RegExp(`ready for departure runway ${ident}`));
  assert.match(t.says(), new RegExp(`Aerobat, .*wind 160 degrees, 8 knots, runway ${ident}, cleared for take-off`)); t.press('answer').go(1); assert.match(t.says('pilot'), /Cleared for take-off runway .*, Aerobat/);
});

test('a beginner who says nothing is still cleared, once', () => { const t = new Story('tower', towered).go(40); assert.equal(t.says().match(/cleared for take-off/g)?.length, 1); });

test('on radio only, nobody speaks until the pilot does', () => { const t = new Story('radio', towered).go(60); assert.equal(t.says(), ''); t.press('ready').go(6); assert.match(t.says(), /cleared for take-off/); });

test('with control off, nothing is ever said', () => { const t = new Story('off', towered).go(60); assert.equal(t.heard.length, 0); assert.equal(t.atc.calls.length, 0); });

test('a moving aircraft on the runway holds the take-off until it has gone', () => {
  const p = approachTo(towered, wind.from * DEG), t = new Story('tower', towered, [plane(p, -900, { ground: true, speed: 25 })]).go(1).press('ready').go(10);
  assert.match(t.says(), /hold position. Traffic on the runway/); assert.doesNotMatch(t.says(), /cleared/); t.go(10, { others: [] }); assert.match(t.says(), /cleared for take-off/);
});

test('a parked aircraft, a wingman and someone landing far away do not close the runway', () => {
  const p = approachTo(towered, wind.from * DEG); for (const o of [plane(p, -900, { ground: true, speed: 0 }), plane(p, -90, { ground: true, speed: 20 }), plane(p, 9000)]) { const t = new Story('tower', towered, [o]).go(1).press('ready').go(6); assert.match(t.says(), /cleared for take-off/); }
  const t = new Story('tower', towered, [plane(p, 2500)]).go(1).press('ready').go(6); assert.match(t.says(), /Traffic on final/);
});

/** Joins the approach from the air, as landing practice does. */
const arriving = (mode: AtcMode, a: Airport, others: Plane[] = []): [Story, Approach] => { const p = approachTo(a, wind.from * DEG), t = new Story(mode, a, others); t.at(p, 5400, 1, { dest: p, joined: true }); return [t, p]; };

test('landing: first contact, a clearance, a read-back and a welcome', () => {
  const [t, p] = arriving('tower', towered); for (let out = 5400; out > 0; out -= 200) t.at(p, out, 5);
  assert.match(t.says(), new RegExp(`Runway ${p.ident} in use`)); assert.equal(t.says().match(/cleared to land/g)?.length, 1);
  t.at(p, -400, 6, { ground: true, on: p, speed: 14, agl: 0 }); assert.match(t.says(), new RegExp(`welcome to ${towered.name}`)); t.clear().go(60, { speed: 0 }); assert.doesNotMatch(t.says(), /cleared/, 'no take-off clearance until the pilot asks');
  t.press('ready').go(6); assert.match(t.says(), /cleared for take-off/, 'and one when they do');
});

test('after calling in, the next call waits for the reply', () => { const [t] = arriving('radio', towered); t.press('inbound'); t.s.now += 0.25; t.atc.update(t.s); assert.ok(!t.atc.calls.some((c) => c.id === 'final')); t.go(9); assert.ok(t.atc.calls.some((c) => c.id === 'final')); });

test('second in line waits its turn, then lands', () => {
  const [t, p] = arriving('tower', towered, [plane(approachTo(towered, wind.from * DEG), 2000)]); t.at(p, 5000, 20); assert.match(t.says(), /number two/); assert.doesNotMatch(t.says(), /cleared to land/); t.at(p, 3000, 8, { others: [] }); assert.match(t.says(), /cleared to land/);
});

test('someone still on the runway at the last moment means a go-around, and a new clearance next time', () => {
  const [t, p] = arriving('tower', towered); t.at(p, 4000, 20); assert.match(t.says(), /cleared to land/); t.at(p, 500, 8, { others: [plane(p, -600, { ground: true, speed: 12 })] }); assert.equal(t.says().match(/go around/g)?.length, 2, 'said twice in one message'); assert.equal(t.heard.filter((m) => /I say again/.test(m.text)).length, 1);
  t.clear().at(p, 9000, 10, { joined: false, others: [] }).at(p, 5000, 25, { joined: true }); assert.match(t.says(), /cleared to land/);
});

test('landing on radio only needs a call, and forgetting it gets a kind word', () => {
  const [t, p] = arriving('radio', towered); t.at(p, 3000, 30); assert.equal(t.says(), ''); t.press('inbound').go(8); assert.match(t.says(), /Continue approach/); t.press('final').go(8); assert.match(t.says(), /cleared to land/);
  const [u] = arriving('radio', towered); u.at(p, 300, 10).at(p, -400, 8, { ground: true, on: p, speed: 10, agl: 0 }); assert.match(u.says(), /landed without a clearance/);
});

test('a call on the wrong frequency gets no answer, and a hint with the right one', () => {
  const a = field('FACT'), other = STATIONS.KSFO.main, t = new Story('radio', a).go(1); t.atc.tune(other); t.go(1).press('ready').go(8); assert.equal(t.says(), ''); assert.match(t.says('hint'), new RegExp(`${STATIONS.FACT.main.name} is on ${STATIONS.FACT.main.mhz.toFixed(3)}`));
});

test('full control hands you over, spots traffic, and brings you back to a tower', () => {
  const a = field('LOWI'), b = field('LOWS'); assert.ok(STATIONS.LOWI.approach && STATIONS.LOWS.approach); const p = approachTo(b, wind.from * DEG), t = new Story('full', a).go(1, { dest: p }).press('ready').go(14).press('answer').go(6);
  t.go(3, { speed: 40 }).go(8, { ground: false, on: null, agl: 400, h: 1000, speed: 60 }); const next = STATIONS.LOWI.departure ?? STATIONS.LOWI.approach!; assert.match(t.says(), new RegExp(`contact ${next.name}, ${next.mhz.toFixed(3)}`)); t.press('answer').go(2); assert.equal(t.atc.station, next);
  t.go(14); assert.match(t.says(), /identified\. Salzburg is \d+ miles, heading \d{3}/);
  t.go(20).go(8, { others: [{ id: 3, lat: t.s.lat + (Math.cos(t.s.hdg) * 3000) / 6378137, lon: t.s.lon + (Math.sin(t.s.hdg) * 3000) / (6378137 * Math.cos(t.s.lat)), h: 1100, speed: 60, hdg: 0, ground: false }] }); assert.match(t.says(), /traffic, 12 o'clock, 2 miles, 300 ft above/);
  t.at(p, 14000, 40, { others: [], near: b, agl: 800 }); assert.equal(t.atc.station, STATIONS.LOWS.approach); t.at(p, 5000, 40, { joined: true }); assert.equal(t.atc.station, STATIONS.LOWS.main); assert.match(t.says(), /cleared to land/);
});

test('with no tower the pilot announces, and nobody clears anything', { skip: !alone }, () => {
  const t = new Story('tower', alone!).go(2); assert.match(t.says('hint'), /No tower here/); t.press('ready').go(20); assert.equal(t.says(), ''); assert.match(t.says('pilot'), /Traffic, Aerobat, taking off runway/);
});

test('a pilot never reads back something the controller has not said yet', () => {
  for (const mode of ['tower', 'full'] as const) {
    const p = approachTo(towered, wind.from * DEG), t = new Story(mode, towered); let k = 0; const eager = () => { if (++k % 2) return; const c = t.atc.calls[0]; if (c && c.id !== 'again') t.atc.press(c.id); };
    for (let i = 0; i < 12; i++) { t.go(1); eager(); } for (let out = 5400; out > 0; out -= 40) { t.at(p, out, 1, { dest: p, joined: true }); eager(); }
    t.heard.forEach((m, i) => { const said = m.who === 'pilot' && /^Cleared (to land|for take-off)/.exec(m.text); if (said) assert.ok(t.heard.slice(0, i).some((x) => x.who === 'atc' && x.text.includes(`cleared ${said[1]}`)), `${mode}: "${m.text}" came first`); });
    assert.match(t.says('pilot'), /Cleared to land/);
  }
});

test('after a crash the calls stop', () => { const t = new Story('tower', towered).go(2).go(3, { crashed: true }); assert.match(t.says(), /Rescue vehicles/); assert.equal(t.atc.calls.length, 0); t.clear().go(60); assert.equal(t.heard.length, 0); });

test('numbers are spoken the way pilots say them', () => {
  assert.equal(aloud('runway 28R, cleared to land.'), 'runway two eight right, cleared to land.'); assert.equal(aloud('wind 090 degrees, 8 knots'), 'wind zero niner zero degrees, eight knots'); assert.equal(aloud('contact Salzburg Radar, 123.725'), 'contact Salzburg Radar, one two three decimal seven two five');
  assert.equal(aloud('118.100'), 'one one eight decimal one'); assert.equal(aloud('passing 4 500 ft'), 'passing four thousand five hundred feet'); assert.equal(aloud('300 ft above'), 'three hundred feet above'); assert.equal(aloud("traffic, 12 o'clock, 2 miles"), "traffic, 12 o'clock, two miles");
});

/** On the ground of an airfield, away from the runway. */
const parked = (mode: AtcMode, id: string, others: Plane[] = [], change: Partial<Scene> = {}): [Story, Route, Approach] => {
  const a = field(id), at = stand(a, 6)!, p = departure(a, wind.from * DEG), way = route(homeOf(a), at, p.flip)!, t = new Story(mode, a, others); t.go(0, { lat: at.lat, lon: at.lon, on: null, foot: footing(at.lat, at.lon), hdg: at.hdg, half: 6, ...change }); return [t, way, p];
};
/** Drives to a place `s` along and `y` across the home runway. */
const drive = (t: Story, way: Route, s: number, y: number, secs: number, change: Partial<Scene> = {}) => { const g = runwayAt(way.spec.runway, s, y), f = footing(g.lat, g.lon); return t.go(secs, { lat: g.lat, lon: g.lon, foot: f, on: f?.kind === 'runway' ? usedEnd(t.s.near, f.spec.runway, change.hdg ?? t.s.hdg) : null, speed: 6, ...change }); };
const holding = (t: Story, way: Route, secs: number) => { const h = way.points[way.points.length - 1]; return drive(t, way, h.s, h.y, secs, { speed: 0 }); };

test('from parking: taxi clearance with the taxiway, a read-back, then take-off from the holding point', () => {
  const [t, way, p] = parked('tower', 'FACT'); let lead: Lead[] = []; t.atc.onLead = (l) => { lead = l; }; t.go(1).press('taxi').go(12);
  assert.match(t.says(), new RegExp(`Taxi to holding point runway ${p.ident} via taxiway Alpha`)); t.press('answer').go(2); assert.match(t.says('pilot'), new RegExp(`Holding point runway ${p.ident} via Alpha, Aerobat`)); assert.ok(lead.length >= 2 && lead[lead.length - 1].name === `Holding point ${p.ident}`);
  assert.doesNotMatch(t.says(), /cleared for take-off/); holding(t, way, 14); assert.match(t.says(), way.backtrack ? /line up and wait/ : new RegExp(`runway ${p.ident}, cleared for take-off`)); assert.equal(lead.length, way.backtrack ? 1 : 0);
});

test('a beginner who says nothing at parking still gets a taxi clearance', () => { const [t] = parked('tower', 'FACT'); t.go(30); assert.equal(t.says().match(/Taxi to holding point/g)?.length, 1); });

test('with traffic on the runway you hold short, and go when it has left', () => {
  const [t, way, p] = parked('tower', 'FACT', [], {}); t.go(1).press('taxi').go(12); t.s.others = [plane(p, -1200, { ground: true, speed: 30 })]; holding(t, way, 14); assert.match(t.says(), /hold short of runway .*Traffic on the runway/); assert.doesNotMatch(t.says(), /cleared for take-off/);
  t.go(12, { others: [] }); assert.match(t.says(), /cleared for take-off|line up and wait/);
});

test('full control lines you up first and clears you once you are straight', () => {
  const [t, way, p] = parked('full', 'FACT'); t.go(1).press('taxi').reply().reply(); holding(t, way, 1); t.reply(); holding(t, way, 14); assert.match(t.says(), new RegExp(`runway ${p.ident}, line up and wait`)); assert.doesNotMatch(t.says(), /cleared for take-off/);
  const L = way.spec.runway.length; drive(t, way, p.flip ? L - 30 : 30, 0, 14, { hdg: p.hdg, speed: 0 }); assert.match(t.says(), new RegExp(`runway ${p.ident}, cleared for take-off`)); assert.doesNotMatch(t.says(), /without a clearance/);
});

test('ground control: a route clearance with a code, the taxi route, and then the tower', () => {
  const to = approachTo(field('FALW'), wind.from * DEG), [t, way, p] = parked('full', 'FACT', [], { dest: to, level: { way: 7000, down: 2500, safe: 2000, top: 13000 } }), { ground, main, approach } = STATIONS.FACT; t.go(2); assert.equal(t.atc.station, ground);
  t.go(12); assert.match(t.says(), new RegExp(`Cape Town Ground, cleared to ${to.airport.name}, climb to 5 000 ft first, squawk [1-6][0-7]{3}\\.`)); assert.doesNotMatch(t.says(), /Taxi to/); assert.ok(!t.atc.calls.some((c) => c.id === 'taxi'), 'read back first'); t.reply().go(14); assert.match(t.says('pilot'), /Cleared to .*, climb to 5 000 ft first, squawk \d{4}, Aerobat/); assert.match(t.says(), /Taxi to holding point/); assert.equal(t.atc.station, ground);
  holding(t, way, 30); assert.match(t.says(), /contact Cape Town Tower, 118\.100/); assert.equal(t.atc.station, main); assert.match(t.says(), new RegExp(`Aerobat, Cape Town Tower, runway ${p.ident}, line up and wait`)); assert.equal(t.atc.orders.alt, null, 'no height before the take-off clearance');
  const L = way.spec.runway.length; drive(t, way, p.flip ? L - 30 : 30, 0, 14, { hdg: p.hdg, speed: 0 }); assert.match(t.says(), /cleared for take-off/); assert.equal(t.says().match(/squawk/g)?.length, 1, 'the code is given once'); assert.equal(t.atc.orders.alt, 5000);
  t.go(30, { ground: false, on: null, foot: null, agl: 500, h: 550, speed: 60 }); assert.equal(t.atc.station, approach); assert.equal(t.atc.orders.alt, 7000);
});

test('starting on the runway, the code comes with the take-off clearance', () => { const t = new Story('full', field('FACT')).go(30); assert.match(t.says(), /cleared for take-off\. Squawk \d{4}\./); assert.equal(t.atc.station, STATIONS.FACT.main); });

test('the simple mode keeps one controller, without codes', () => { const [t] = parked('tower', 'FACT'); t.go(40); assert.equal(t.atc.station, STATIONS.FACT.main); assert.doesNotMatch(t.says(), /squawk|Ground/); });

test('codes are four digits up to 7, and never one with a meaning of its own', () => { const seen = new Set<string>(); for (let i = 0; i < 4000; i++) { const c = squawk(`Pilot ${i}FACT`); assert.match(c, /^[1-6][0-7]{3}$/); assert.ok(!['1000', '1200', '2000'].includes(c)); seen.add(c); } assert.ok(seen.size > 1500, `${seen.size} different codes`); });

test('after landing the tower hands you to ground control, which takes you to parking', () => {
  for (const mode of ['full', 'radio'] as const) {
    const [t, p] = arriving(mode, field('FACT')), x = homeOf(field('FACT')), way = route(x, stand(field('FACT'), 6)!, p.flip)!, L = x.runway.length; t.atc.tune(STATIONS.FACT.main); t.go(1); if (mode === 'radio') t.press('inbound'); for (let out = 5400; out > 0; out -= 200) { t.at(p, out, 5); if (mode === 'radio' && t.atc.calls.some((c) => c.id === 'final')) t.press('final'); }
    let lead: Lead[] = []; t.atc.onLead = (l) => { lead = l; }; drive(t, way, p.flip ? L * 0.6 : L * 0.4, 0, 14, { ground: true, speed: 15, agl: 0, hdg: p.hdg, joined: true }); assert.match(t.says(), /Vacate (left|right) via Alpha \d/, mode); assert.equal(t.atc.station, STATIONS.FACT.main);
    const off = () => drive(t, way, way.exit.s, x.taxi!.side * (x.taxi!.hold + 10), 20, { dest: null, joined: false }); off(); if (mode === 'radio') { assert.match(t.says('hint'), /Next: Cape Town Ground on 121\.900/); t.atc.tune(STATIONS.FACT.ground!); t.go(1).press('park'); off(); }
    assert.equal(t.atc.station, STATIONS.FACT.ground); assert.match(t.says(), /Cape Town Ground, taxi to parking via Alpha/, mode); assert.equal(lead[0]?.name, 'Parking');
  }
});

test('moving off without a clearance is mentioned, unless the player switched that off', () => {
  for (const strict of [true, false]) {
    const [t, way] = parked('radio', 'FACT'); t.atc.strict = strict; t.go(2).go(12, { speed: 8 }); drive(t, way, way.exit.s, 0, 12, { speed: 6 }); if (strict) { assert.match(t.says(), /stop there, please\. You have no taxi clearance/); assert.match(t.says(), /on runway \d+ without a clearance/); } else assert.equal(t.says(), '');
  }
});

test('others are heard on their own frequency, with what they read back', () => {
  const a = field('FACT'), [t] = parked('full', 'FACT'); t.reply().reply().go(8).clear(); t.atc.overhear('Heron 12', 'taxi to parking via Alpha.', a, 'Taxi to parking via Alpha', true); t.go(12); assert.equal(t.says('other'), 'Heron 12, taxi to parking via Alpha.\nTaxi to parking via Alpha, Heron 12'); assert.deepEqual(t.heard.map((m) => m.from), ['Cape Town Ground', 'Heron 12']);
  t.clear(); t.atc.overhear('Heron 12', 'runway 19, cleared to land.', a, 'Cleared to land'); t.go(6); assert.equal(t.says('other'), '', 'the tower is on another frequency');
});

test('entering the runway without a clearance is noticed, and nothing is blocked', () => {
  const [t, way, p] = parked('radio', 'FACT'); t.go(1).press('taxi').go(12).press('answer').go(12); drive(t, way, way.exit.s, 0, 10, { hdg: p.hdg }); assert.match(t.says(), /entered runway .* without a clearance/); t.go(20, { speed: 0 }); t.atc.tune(STATIONS.FACT.main); t.go(1).press('ready').go(8); assert.match(t.says(), /cleared for take-off/);
});

test('a runway on the way is crossed only with permission', () => {
  const f = FIELDS.find((a) => { const x = homeOf(a), at = stand(a, 6); return !!at && STATIONS[a.id].main.kind === 'tower' && [0, 180].some((d) => route(x, at, departure(a, d * DEG).flip)?.crosses.length); }); assert.ok(f, 'no airfield has a crossing');
  const from = [0, 180].find((d) => route(homeOf(f), stand(f, 6)!, departure(f, d * DEG).flip)!.crosses.length)!, at = stand(f, 6)!, p = departure(f, from * DEG), way = route(homeOf(f), at, p.flip)!, c = way.crosses[0], t = new Story('tower', f), dir = Math.sign(way.exit.s - at.s), T = way.spec.taxi!;
  t.go(1, { lat: at.lat, lon: at.lon, on: null, foot: footing(at.lat, at.lon), wind: { from, kt: 8 } }).press('taxi').go(14); assert.match(t.says(), new RegExp(`hold short of runway ${c.runway.a.ident}`));
  const busy = usedEnd(f, c.runway, runwayHeading(c.runway)); t.s.others = [plane(busy, -600, { ground: true, speed: 30 })]; drive(t, way, c.s - dir * (c.hold + 20) / Math.max(0.4, Math.abs(c.dy)), T.side * T.at, 12); assert.match(t.says(), /hold short of runway .*Traffic on it/); assert.doesNotMatch(t.says(), /cross runway/);
  t.go(12, { others: [] }); assert.match(t.says(), new RegExp(`cross runway ${c.runway.a.ident}`)); drive(t, way, c.s, T.side * T.at, 8); assert.doesNotMatch(t.says(), /without a clearance/);
});

test('after landing you are told which exit to take, and where to park', () => {
  const [t, p] = arriving('tower', field('FACT')); for (let out = 5400; out > 0; out -= 200) t.at(p, out, 5); const x = homeOf(field('FACT')), way = route(x, stand(field('FACT'), 6)!, p.flip)!, L = x.runway.length, s = p.flip ? L * 0.6 : L * 0.4;
  let lead: Lead[] = []; t.atc.onLead = (l) => { lead = l; }; drive(t, way, s, 0, 8, { ground: true, speed: 15, agl: 0, hdg: p.hdg, joined: true }); assert.match(t.says(), /Vacate (left|right) via Alpha \d/); assert.match(lead[0]?.name ?? '', /^Exit A\d/);
  drive(t, way, way.exit.s, x.taxi!.side * (x.taxi!.hold + 10), 8, { dest: null, joined: false }); assert.match(t.says(), /runway vacated\. Taxi to parking via Alpha/); assert.equal(lead[0]?.name, 'Parking');
});

test('the tower mentions a wet runway, and says nothing about a dry one', () => {
  const wet = new Story('tower', towered).go(0, { surface: 'wet', braking: 'medium' }).go(1).press('ready').go(8); assert.match(wet.says(), /runway wet, braking medium, runway .*cleared for take-off/); const dry = new Story('tower', towered).go(0, { surface: 'dry', braking: 'good' }).go(1).press('ready').go(8); assert.doesNotMatch(dry.says(), /braking/);
});

test('mayday: help at once, the closest runway, a clearance without asking, and a kind word after', () => {
  const p = approachTo(towered, wind.from * DEG), t = new Story('tower', towered); t.at(p, 9000, 60, { safe: p }); let to: Airport | null = null; t.atc.onLand = (a) => { to = a; }; assert.ok(!t.atc.calls.some((c) => c.id === 'mayday')); t.go(1, { trouble: 'engine failure' }).press('mayday').go(20);
  assert.match(t.says('pilot'), /Mayday, mayday, mayday\. .*engine failure/); assert.match(t.says(), /mayday received\..*runway/i); assert.equal(to, towered); t.clear().at(p, 5000, 12, { dest: p, joined: true, others: [plane(p, 2500)] }); assert.match(t.says(), /cleared to land\. Rescue vehicles/); assert.doesNotMatch(t.says(), /number two/);
  t.at(p, -500, 4, { ground: true, on: p, speed: 14, agl: 0, others: [] }).go(12, { speed: 0 }); assert.match(t.says(), /down safely/); assert.ok(!t.atc.urgent);
});
test('mayday works in every mode, and never appears twice for one problem', () => { for (const mode of ['tower', 'full', 'radio'] as const) { const p = approachTo(towered, wind.from * DEG), t = new Story(mode, towered); t.at(p, 6000, 30, { safe: p, trouble: 'fuel leak' }); if (!t.atc.station) t.atc.tune(STATIONS[towered.id].main); t.go(1).press('mayday').go(20); assert.match(t.says(), /mayday received/, mode); assert.ok(!t.atc.calls.some((c) => c.id === 'mayday')); } });
test('with a dead radio the tower uses its lamp', () => { const [t, p] = arriving('tower', towered); t.go(1, { radio: false }); for (let out = 5000; out > 1000; out -= 400) t.at(p, out, 5, { radio: false }); assert.match(t.says('hint'), /radio is dead/); assert.match(t.says('hint'), /green light/); assert.equal(t.says(), ''); assert.equal(t.atc.calls.length, 0); });
test('close behind someone on final you are asked for one turn', () => { const [t, p] = arriving('tower', towered); t.at(p, 5300, 6, { others: [plane(p, 4300)] }); for (let i = 0; i < 6; i++) t.at(p, 5200 - i * 40, 4, { others: [plane(p, 4200 - i * 40)] }); assert.match(t.says(), /number two.*full turn/); assert.doesNotMatch(t.says(), /cleared to land/); });
test('poor visibility and storms are reported', () => { const [t] = arriving('tower', towered); t.s.sees = 380; t.go(9); assert.match(t.says(), /visibility 400 metres/); });
test('the tower tells you once about birds ahead, and where they are', () => {
  const [t, p] = arriving('tower', towered), flock = (over: number) => ({ id: 1, name: 'gulls', km: 2, bearing: p.hdg + 30 * DEG, over }); t.go(6).reply().clear(); t.go(12, { birds: flock(0) }); assert.match(t.says(), /caution, gulls 1 o'clock, 1 mile, at your height/); assert.equal(t.says().match(/caution/g)?.length, 1);
  const [u, q] = arriving('tower', towered); u.go(6).reply().clear(); u.go(12, { birds: { id: 2, name: 'geese', km: 2, bearing: q.hdg, over: 90 } }); assert.match(u.says(), /caution, geese 12 o'clock, 1 mile, above you/); const [quiet] = arriving('tower', towered); quiet.go(30, { birds: null }); assert.doesNotMatch(quiet.says(), /caution/);
});
test('calls to others are heard on the same frequency only', () => { const t = new Story('tower', towered).go(1); t.atc.overhear('Heron 12', 'cleared to land.', field(towered.id)); t.go(3); assert.match(t.says('other'), /Heron 12, cleared to land/); const other = FIELDS.find((f) => f !== towered)!; t.clear().atc.overhear('Heron 12', 'x', other); t.go(3); assert.equal(t.says('other'), ''); });
