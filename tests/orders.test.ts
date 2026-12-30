import test from 'node:test';
import assert from 'node:assert/strict';
import { Aircraft, type Controls, type World } from '../src/sim/physics.ts';
import { Assist, type Stick } from '../src/sim/assist.ts';
import { DEG, EARTH_A, clamp, eulerFrom, nedBasis, wrapPi, dot } from '../src/sim/geo.ts';
import { TYPES, type AircraftType } from '../src/sim/types.ts';
import { AIRPORTS } from '../src/world/airports.ts';
import { approachLength, approachTo, before, linedUp, onPath, type Approach } from '../src/game/landing.ts';
import { givenUp as givenUpAt } from '../src/game/goaround.ts';
import { Autopilot, slowest, type Course } from '../src/game/autopilot.ts';
import { Atc, meet, type AtcMode, type Message, type Orders, type Plane, type Scene } from '../src/game/atc.ts';

const HZ = 120, DT = 1 / HZ, KT = 0.514444, FT = 3.28084, by = (id: string) => TYPES.find((T) => T.id === id)!, P = approachTo(AIRPORTS[0], 340 * DEG), wind = { from: 340, kt: 6 };
const flat = (p: Approach) => (la: number, lo: number) => { const t = clamp(-onPath(p, la, lo, 0).out / p.runway.length, 0, 1), e = p.flip ? [p.runway.b.elev, p.runway.a.elev] : [p.runway.a.elev, p.runway.b.elev]; return e[0] + (e[1] - e[0]) * t; };
type Setup = { mode?: AtcMode; out: number; side?: number; up?: number; turn?: number; kt: number; level?: Scene['level']; ground?: (la: number, lo: number) => number; goal?: Course['goal']; others?: (t: number, f: Flight) => Plane[]; speak?: (f: Flight, t: number) => void; trouble?: string };

/** The real controller, autopilot and aircraft in one sky, joined up the way the game does it. */
class Flight {
  atc = new Atc(); ap = new Autopilot(); as = new Assist(); ac: Aircraft; heard: Message[] = []; notes: string[] = []; orders: Orders[] = []; why = ''; t = 0; joined = false; low = Infinity; private quit = 0; private c: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 }; private k: Stick = { roll: 0, pitch: 0, yaw: 0, throttle: 0.62, flaps: 0, brake: 0, trim: 0 }; private world: World; T: AircraftType; o: Setup;
  constructor(id: string, o: Setup) {
    this.T = by(id); this.o = o; const b = before(P, o.out), s = (o.side ?? 0) / EARTH_A, h = o.up === undefined ? b.h : P.elev + o.up, ground = o.ground ?? flat(P); this.world = { ground, paved: () => true, air: () => ({ wind: [0, 0, 0], gustRoll: 0 }) };
    this.ac = new Aircraft(b.lat - Math.sin(P.hdg) * s, b.lon + (Math.cos(P.hdg) * s) / Math.cos(b.lat), h, P.hdg + (o.turn ?? 0) * DEG, o.kt * KT * Math.sqrt(1 + h / 9000), 1 * DEG, this.T); this.ac.step(DT, this.c, this.world);
    this.atc.reset(o.mode ?? 'tower'); this.atc.onMessage = (m) => this.heard.push(m); this.ap.onNote = (n) => this.notes.push(n); this.ap.onOff = (w) => { this.why = w; }; assert.equal(this.ap.engage(this.ac, this.k, this.course), null);
  }
  /** Without a place to go it heads for the start of the approach, like the marker in the game. */ private mark?: Course['goal'];
  get course(): Course { this.mark ??= this.o.goal ?? before(P, approachLength(this.T, P.airport)); return { goal: this.mark, runway: this.o.goal ? null : P }; }
  get h(): number { return this.ac.t.lla.h; }
  get hdg(): number { return eulerFrom(this.ac.s.q, this.ac.t.ned).hdg; }
  get at() { const l = this.ac.t.lla; return onPath(P, l.lat, l.lon, l.h); }
  said(what: RegExp): boolean { return this.heard.some((m) => m.who === 'atc' && what.test(m.text)); }
  private scene(): Scene {
    const t = this.ac.t, at = this.at, v = this.ac.s.vel, n = nedBasis(t.lla.lat, t.lla.lon); this.quit = this.joined && givenUpAt(at, this.k.throttle, t.vs) ? this.quit || this.t : 0;
    if (!this.joined) this.joined = at.out > 1200 && linedUp(P, at, this.hdg, this.T); else if (at.out < -P.runway.length - 250 || Math.abs(at.side) > Math.max(900, at.out * 0.6) || (this.quit && this.t - this.quit > 1.5)) this.joined = false;
    return { now: this.t, call: 'Heron', lat: t.lla.lat, lon: t.lla.lon, h: t.lla.h, agl: t.agl - this.ac.rest.height, hdg: this.hdg, speed: Math.hypot(dot(v, n.n), dot(v, n.e)), ground: t.wheels > 0, crashed: false, on: t.wheels > 0 ? P : null, near: P.airport, dest: this.o.goal ? null : P, joined: this.joined, wind, others: this.o.others?.(this.t, this) ?? [], vs: t.vs, kt: t.ias / KT, least: this.T.deck ? slowest(this.T) : undefined, level: this.o.level, trouble: this.o.trouble };
  }
  /** Flies until something is true, or the time is up. Says whether it became true. */
  until(secs: number, done: (f: Flight) => boolean): boolean {
    for (const end = this.t + secs; this.t < end;) {
      for (let i = 0; i < 24 && this.ap.on; i++) { this.ap.obey(this.atc.orders, this.atc.mayLand, this.ac, this.course.runway); this.ap.update(DT, this.ac, this.k, this.course, this.world.ground); this.k.throttle = this.ap.stick.throttle; this.k.flaps = this.ap.stick.flaps; if (!this.ap.on) break; this.as.update(DT, this.ap.stick, this.ac, this.c); this.ac.step(DT, this.c, this.world); }
      this.t += 0.2; this.low = Math.min(this.low, this.ac.t.wheels ? 0 : this.ac.t.agl - this.ac.rest.height); const n = this.atc.orders.n; this.atc.update(this.scene()); if (this.atc.orders.n !== n) this.orders.push(this.atc.orders); this.o.speak?.(this, this.t); if (done(this)) return true; if (!this.ap.on) return false;
    }
    return false;
  }
  /** What happened, for when a test fails. */
  get story(): string { return `${this.t.toFixed(0)} s, ${this.at.out.toFixed(0)} m out, ${this.h.toFixed(0)} m high, "${this.why}"\n${this.heard.map((m) => `${m.who}: ${m.text}`).join('\n')}\n${this.notes.join('\n')}`; }
}
const landed = (f: Flight) => /slowed down/.test(f.why), spot = (out: number, o: Partial<Plane> = {}): Plane => { const b = before(P, out); return { id: 7, lat: b.lat, lon: b.lon, h: b.h, speed: 5, hdg: P.hdg, ground: true, ...o }; };

for (const id of ['airliner', 'jet']) test(`${id}: goes around when the tower says so, and lands once the runway is free`, () => {
  let free = false; const f = new Flight(id, { out: 9000, kt: 165, others: () => (free ? [] : [spot(-600)]) }), told = f.until(200, (x) => x.orders.some((o) => o.around)); assert.ok(told, f.story); assert.ok(f.said(/go around/)); assert.ok(f.until(60, (x) => x.h > P.elev + 250), f.story); assert.ok(f.low > 15, `came down to ${f.low.toFixed(0)} m\n${f.story}`); free = true;
  f.until(900, () => false); assert.ok(id === 'jet' ? /land by hand/.test(f.why) : landed(f), f.story); assert.equal(f.ac.hits, 0); assert.ok(f.said(/cleared to land/), f.story);
});

test('without a clearance it goes around, and with one it lands', () => {
  let call = false; const f = new Flight('narrow', { mode: 'radio', out: 9000, kt: 165, speak: (x) => { if (call) for (const c of x.atc.calls) if (c.id === 'inbound' || c.id === 'final') { x.atc.press(c.id); break; } } });
  assert.ok(f.until(200, (x) => x.notes.some((n) => /No landing clearance, so/.test(n))), f.story); assert.ok(f.notes.some((n) => /No landing clearance yet/.test(n))); assert.ok(f.until(60, (x) => x.h > P.elev + 250), f.story); assert.ok(f.low > 40, `came down to ${f.low.toFixed(0)} m`);
  call = true; f.until(900, () => false); assert.ok(landed(f), f.story); assert.ok(f.said(/cleared to land/)); assert.equal(f.ac.hits, 0);
});

test('an aircraft in trouble is never sent around: not for traffic, and not for want of a clearance', () => {
  const busy = new Flight('narrow', { out: 9000, kt: 165, trouble: 'engine failure', others: () => [spot(-600)] }); busy.until(400, () => false); assert.ok(landed(busy), busy.story); assert.ok(busy.said(/go around if you are able\. Traffic on the runway/), busy.story); assert.ok(!busy.orders.some((o) => o.around)); assert.equal(busy.ac.hits, 0);
  const silent = new Flight('narrow', { mode: 'radio', out: 9000, kt: 165, trouble: 'out of fuel' }); silent.until(400, () => false); assert.ok(landed(silent), silent.story); assert.ok(!silent.notes.some((n) => /clearance/.test(n)), silent.story);
});

test('one full turn for spacing: all the way round, at the same height, and then it lands', () => {
  const f = new Flight('airliner', { out: 11000, kt: 150, others: (_, x) => (x.orders.some((o) => o.turn) ? [] : [spot(x.at.out - 1200, { ground: false, speed: 70 })]) });
  assert.ok(f.until(120, (x) => x.orders.some((o) => o.turn)), f.story); const side = f.orders.find((o) => o.turn)!.turn, h = f.h; let last = f.hdg, sum = 0, off = 0;
  f.until(200, (x) => { sum += wrapPi(x.hdg - last) * side; last = x.hdg; off = Math.max(off, Math.abs(x.h - h)); return sum > 330 * DEG; }); assert.ok(sum > 330 * DEG, `turned ${(sum / DEG).toFixed(0)} degrees\n${f.story}`); assert.ok(off < 70, `${off.toFixed(0)} m off its height`); f.until(900, () => false); assert.ok(landed(f), f.story); assert.equal(f.ac.hits, 0);
});

test('airliner: a whole trip on radar orders, from the climb to the landing', () => {
  const f = new Flight('airliner', { mode: 'full', out: 95000, side: 9000, up: 1500, kt: 240, level: { way: 6000, down: 2500, safe: 1500, top: 39000 } }), high = () => f.h * FT;
  assert.ok(f.until(60, (x) => x.atc.orders.alt === 6000), f.story); assert.ok(f.said(/identified\. Climb to 6 000 ft/)); assert.ok(f.until(300, () => Math.abs(high() - 6000) < 120), f.story);
  let worst = 0; assert.ok(f.until(900, (x) => { if (x.atc.orders.alt === 6000) worst = Math.max(worst, Math.abs(high() - 6000)); return x.atc.orders.alt === 2500; }), f.story); assert.ok(worst < 250, `${worst.toFixed(0)} ft off before it was told to go down`); assert.ok(f.said(/descend when ready to 2 500 ft\. Expect runway/), f.story); assert.ok(f.at.out < 52000 && f.at.out > 40000, `told to go down ${f.at.out.toFixed(0)} m out`);
  assert.ok(f.until(400, (x) => x.atc.orders.kt === 220), f.story); assert.ok(f.until(160, (x) => x.ac.t.ias / KT < 225), `${(f.ac.t.ias / KT).toFixed(0)} kt\n${f.story}`); f.until(1500, () => false); assert.ok(landed(f), f.story); assert.ok(f.said(/contact .*Tower/)); assert.ok(f.said(/cleared to land/)); assert.ok(!f.said(/you are .* your height|reduce speed|turn (left|right) heading/), `it was corrected\n${f.story}`); assert.equal(f.ac.hits, 0);
});

for (const id of ['tourer', 'airliner']) test(`${id}: is kept clear of someone coming the other way`, () => {
  const v = id === 'tourer' ? 60 : 120, f = new Flight(id, { mode: 'full', out: 60000, up: 1500, kt: id === 'tourer' ? 110 : 240, goal: before(P, 0), level: { way: 5000, down: 2500, safe: 2000, top: 13000 }, others: (t, x) => { const b = before(P, 60000 - 30000 + v * t - (id === 'tourer' ? 0 : 6000)); return [{ id: 9, lat: b.lat, lon: b.lon, h: x.t < 60 ? 5000 / FT : 5000 / FT, speed: v, hdg: wrapPi(P.hdg + Math.PI), ground: false }]; } });
  let close = Infinity; f.until(420, (x) => { const o = x.o.others!(x.t, x)[0], l = x.ac.t.lla, d = Math.hypot((o.lat - l.lat) * EARTH_A, wrapPi(o.lon - l.lon) * EARTH_A * Math.cos(l.lat)); if (d < 1000) close = Math.min(close, Math.abs(o.h - x.h)); return x.said(/clear of traffic/); });
  assert.ok(f.said(/traffic, 12 o'clock, .*on your way/), f.story); assert.ok(close > 150 && close < 1e9, `passed ${close.toFixed(0)} m above or below\n${f.story}`); assert.ok(f.said(/clear of traffic/), f.story); assert.equal(f.atc.orders.alt, 5000);
});

test('the ground comes before an order: it never flies into a ridge to keep a height', () => {
  const ridge = (la: number, lo: number) => { const at = onPath(P, la, lo, 0); return P.elev + 900 * Math.exp(-(((at.out - 25000) / 2500) ** 2)); }, goal = before(P, 0), f = new Flight('airliner', { out: 45000, up: 1500, kt: 230, goal, ground: ridge, mode: 'off' }), low: Orders = { n: 5, alt: 1500, hdg: null, kt: null, turn: 0, around: false };
  Object.defineProperty(f.atc, 'orders', { get: () => low }); f.until(900, (x) => x.at.out < 14000); assert.ok(f.at.out < 14000, f.story); assert.ok(f.low > 120, `${f.low.toFixed(0)} m above the ridge`); f.until(200, (x) => x.at.out < 3000); assert.ok(Math.abs(f.h * FT - 1500) < 500, `back at ${(f.h * FT).toFixed(0)} ft`);
});

test('a heading is flown until the controller lets go, and the pilot can always choose something else', () => {
  const f = new Flight('narrow', { out: 60000, up: 1500, kt: 230, goal: before(P, 0), mode: 'off' }); let o: Orders = { n: 1, alt: 6000, hdg: 90, kt: 220, turn: 0, around: false }; Object.defineProperty(f.atc, 'orders', { get: () => o });
  f.until(150, () => false); assert.ok(Math.abs(wrapPi(f.hdg - 90 * DEG)) < 4 * DEG, `${(f.hdg / DEG).toFixed(0)}`); assert.ok(Math.abs(f.h * FT - 6000) < 80); assert.ok(f.ac.t.ias / KT < 228);
  f.ap.change('alt', 1, f.T); f.until(60, () => false); assert.ok(f.h * FT > 6700, 'the button counts, although the order still stands'); f.ap.change('hdg', 1, f.T); assert.equal(f.ap.vector, null);
  f.ap.follow = true; o = { ...o, n: 2, alt: null, hdg: null, kt: null }; f.until(120, () => false); const g = f.o.goal!, l = f.ac.t.lla, b = Math.atan2(wrapPi(g.lon - l.lon) * Math.cos(l.lat), g.lat - l.lat); assert.ok(Math.abs(wrapPi(f.hdg - b)) < 5 * DEG, 'back on its way');
});

/** A controller alone, watching somebody who does what the test says. */
function radar(change: Partial<Scene> = {}) {
  const a = new Atc(), heard: string[] = [], b = before(P, 90000), s: Scene = { now: 0, call: 'Heron', lat: b.lat, lon: b.lon, h: 5000 / FT, agl: 1400, hdg: P.hdg, speed: 60, ground: false, crashed: false, on: null, near: P.airport, dest: P, joined: false, wind, others: [], vs: 0, kt: 110, level: { way: 5000, down: 2500, safe: 2000, top: 13000 }, ...change };
  a.reset('full'); a.onMessage = (m) => { if (m.who === 'atc') heard.push(m.text); }; const go = (secs: number, c: Partial<Scene> = {}) => { Object.assign(s, c); heard.length = 0; for (let i = 0; i < secs * 5; i++) { s.now += 0.2; a.update(s); } return heard.join(' | '); }; return { a, s, go };
}
test('it corrects a pilot who strays, but not one who is a little off or already on the way back', () => {
  const r = radar(); assert.match(r.go(20), /Maintain 5 000 ft/); assert.equal(r.a.orders.alt, 5000); assert.doesNotMatch(r.go(60, { h: 5200 / FT }), /your height/); assert.doesNotMatch(r.go(60, { h: 6200 / FT, vs: -3 }), /your height/); assert.match(r.go(40, { vs: 0 }), /you are 1 200 ft above your height\. Descend to 5 000 ft/);
  const fast = radar({ least: 180, kt: 300 }); fast.go(20); const near = before(P, 36000); assert.match(fast.go(20, { lat: near.lat, lon: near.lon }), /220 knots or less/); let kt = 300, said = ''; for (let i = 0; i < 60; i++) said += fast.go(1, { kt: (kt -= 1) }); assert.doesNotMatch(said, /reduce speed/, 'already slowing'); assert.match(fast.go(60, { kt: 270 }), /reduce speed to 220/);
  assert.match(r.go(80, { h: 4000 / FT }), /1 000 ft below your height\. Climb to 5 000 ft/); assert.doesNotMatch(r.go(90, { h: 7000 / FT, level: { way: 5000, down: 2500, safe: 6500, top: 13000 } }), /your height/, 'high ground is a good reason to be high');
});
test('it uses a heading when there is no room above or below', () => {
  const b = before(P, 82000), r = radar({ level: { way: 5000, down: 2500, safe: 4800, top: 5200 } }); r.go(20); const said = r.go(8, { others: [{ id: 3, lat: b.lat, lon: b.lon, h: 5000 / FT, speed: 60, hdg: wrapPi(P.hdg + Math.PI), ground: false }] }); assert.match(said, /Turn right heading \d{3} now/); assert.notEqual(r.a.orders.hdg, null);
  assert.match(r.go(30, { others: [] }), /clear of traffic/); assert.equal(r.a.orders.hdg, null); assert.equal(r.a.orders.alt, 5000);
});
test('an order counts from the moment it is said, and the tower lets go of radar orders', () => {
  const r = radar(); let first = -1; r.a.onMessage = () => { if (first < 0) first = r.a.orders.n; }; r.go(20); assert.ok(first > 0); r.go(60, { joined: true, ...(({ lat, lon, h }) => ({ lat, lon, h }))(before(P, 6000)) }); assert.equal(r.a.station?.kind, 'tower'); assert.deepEqual([r.a.orders.alt, r.a.orders.hdg, r.a.orders.kt], [null, null, null]);
});
test('two aircraft moving apart are no conflict', () => { const s = { lat: 0, lon: 0, hdg: 0, speed: 60 }, o = (north: number, hdg: number): Plane => ({ id: 1, lat: north / EARTH_A, lon: 0, h: 0, speed: 60, hdg, ground: false }); assert.equal(meet(s, o(-3000, Math.PI)).t, 0); const m = meet(s, o(6000, Math.PI)); assert.ok(Math.abs(m.t - 50) < 1 && m.d < 20); });
