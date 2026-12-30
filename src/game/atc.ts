import { DEG, EARTH_A, clamp, wrapPi } from '../sim/geo.ts';
import { runwayAt, runwayHeading, runwayPos, type Airport, type Runway } from '../world/airports.ts';
import { STATIONS, type Station } from '../world/radio.ts';
import { exitAhead, homeOf, route, stand, clearOf, type Footing, type Route } from '../world/airfield.ts';
import { GLIDE, approachTo, onPath, usedEnd, type Approach } from './landing.ts';

/**
 * Air traffic control. It talks and gives orders, but nothing here can stop, move or score a flight: a pilot can always do something else.
 * What it decides is kept in `orders`, apart from the words. The autopilot flies those, and radar controllers check them.
 * `tower` calls you first and expects one-key answers. `full` adds ground, departure and approach controllers who hand you over, and a route clearance before you leave.
 * `radio` has the same controllers but never speaks first: the player tunes the frequency and makes every call.
 */
export type AtcMode = 'off' | 'tower' | 'full' | 'radio';
export const ATC_MODES: readonly AtcMode[] = ['tower', 'full', 'radio', 'off'];

export interface Message { who: 'atc' | 'pilot' | 'hint' | /** The controller talking to somebody else. */ 'other'; from: string; text: string }
/** Something the pilot can say now. `text` is exactly what goes out over the radio. */
export interface Call { id: string; text: string }
export interface Plane { id: number; lat: number; lon: number; h: number; /** Speed over the ground in m/s, and where it is heading. */ speed: number; hdg: number; ground: boolean }

/** What a controller can see and measure right now. */
export interface Scene {
  /** Seconds flown. It stands still while the game is paused. */ now: number; call: string;
  lat: number; lon: number; h: number; agl: number; hdg: number; speed: number; ground: boolean; crashed: boolean;
  /** The runway end under the wheels, if any. */ on: Approach | null; /** The runway, taxiway or apron under the wheels. */ foot?: Footing | null; /** Half the wingspan, to choose a parking place. */ half?: number; /** From the middle to the nose, in metres. */ nose?: number; /** State of the runway, such as wet. */ surface?: string; braking?: string;
  /** The closest airfield. */ near: Airport;
  /** Where the player is about to land, and whether they are lined up with it. */ dest: Approach | null; joined: boolean;
  wind: { from: number; kt: number }; others: Plane[];
  /** How far a pilot can see near the ground, in metres. */ sees?: number; /** What is wrong with the aircraft, if anything. */ trouble?: string | null; /** False when the radio has no power. */ radio?: boolean;
  /** The closest runway long enough for this aircraft. */ safe?: Approach | null; /** A flock of birds ahead: where it is, and how many metres above you. */ birds?: { id: number; name: string; km: number; bearing: number; over: number } | null; /** A thunderstorm close to the airfield, for a warning. */ storm?: { km: number; bearing: number } | null;
  /** Climb in m/s, airspeed in knots, and the slowest speed a controller may ask for. Only fast aircraft are given speeds. */ vs?: number; kt?: number; least?: number;
  /** Heights a controller can give, in feet: for the way there, to start the approach, the lowest that clears the ground ahead, and the highest this aircraft reaches. */ level?: { way?: number; down: number; safe: number; top: number };
}
/** What the controller has decided. Null leaves it to the pilot. A new `n` means new orders, so they are acted on once and the pilot can still choose something else. */
export interface Orders { n: number; /** Feet above the sea, degrees, and the highest speed in knots. */ alt: number | null; hdg: number | null; kt: number | null; /** One full turn: 1 to the right, -1 to the left. */ turn: 0 | 1 | -1; /** Do not land, climb away. */ around: boolean }
/** A place on the airfield to steer towards. */
export interface Lead { name: string; lat: number; lon: number }
interface Taxi { p: Approach; route: Route; /** Next crossing on the way. */ next: number; /** Rolling out, waiting at the holding point, or told to line up. */ phase: 'go' | 'hold' | 'line'; /** Runways the pilot may be on now. */ may: Runway[]; held: boolean }
type Stage = 'parked' | 'rolling' | 'away' | 'inbound' | 'final' | 'rollout';

const MILE = 1852, FT = 3.28084, POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const three = (deg: number) => String(Math.round((((deg % 360) + 360) % 360) || 360)).padStart(3, '0');
const tens = (deg: number) => three(Math.round((((deg % 360) + 360) % 360) / 10) * 10);
export const mhz = (f: number) => f.toFixed(3);
const feet = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, ' ');
/** Still talking to the airfield itself, so not yet handed over. */
const local = (a: Station) => a.kind === 'tower' || a.kind === 'info' || a.kind === 'ground';
/** A transponder code: four digits up to 7, and none of the ones with a meaning of their own. */
export const squawk = (seed: string): string => { let h = [...seed].reduce((n, c) => (Math.imul(n, 31) + c.charCodeAt(0)) >>> 0, 17); const d = [1 + (h % 6)]; for (let i = 0; i < 3; i++) d.push((h = Math.imul(h ^ (h >>> 7), 2654435761) >>> 0) % 8); const n = d.join(''); return n === '1200' || n === '2000' || n === '1000' ? '4271' : n; };
/** Two airfields can share one controller. */
const same = (a: Station | null, b: Station | null) => !!a && !!b && a.name === b.name && a.mhz === b.mhz;
const middleHeight = (a: Airport) => (a.runways[0].a.elev + a.runways[0].b.elev) / 2;
const middle = (a: Airport) => { const r = a.runways[0]; return { lat: (r.a.lat + r.b.lat) / 2, lon: (r.a.lon + r.b.lon) / 2 }; };
const runwayPoint = (x: Route['spec'], s: number, y: number) => runwayAt(x.runway, s, y);
/** Metres between two places, and the bearing from the first to the second in radians. */
function toward(p: { lat: number; lon: number }, q: { lat: number; lon: number }): { d: number; b: number } { const n = (q.lat - p.lat) * EARTH_A, e = wrapPi(q.lon - p.lon) * EARTH_A * Math.cos((p.lat + q.lat) / 2); return { d: Math.hypot(n, e), b: Math.atan2(e, n) }; }
const miles = (m: number) => { const n = Math.max(1, Math.round(m / MILE)); return `${n} ${n === 1 ? 'mile' : 'miles'}`; };
const clockOf = (rel: number) => { const h = Math.round((((rel / DEG) % 360) + 360) % 360 / 30) % 12; return h || 12; };

const PHONETIC = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
/** Taxiway names as they are said: A3 becomes Alpha 3. */
export const taxiway = (n: string) => n.replace(/^[A-E]/, (c) => PHONETIC[c.charCodeAt(0) - 65]).replace(/([a-z])(\d)/, '$1 $2');
/** The runway end to leave from: the one with the main apron, into the wind unless the airfield only works one way. */
export function departure(a: Airport, windFrom: number): Approach { const r = homeOf(a).runway, first = r.b.ident === a.start, /* The usual direction, unless the wind clearly asks for the other one. */ usual = a.start && (a.land || Math.cos(windFrom - runwayHeading(r)) * (first ? -1 : 1) > -0.25), back = usual ? first : a.land ? approachTo(a, windFrom).flip : Math.cos(windFrom - runwayHeading(r)) < 0; return usedEnd(a, r, runwayHeading(r) + (back ? Math.PI : 0)); }

/** Only mentioned when you cannot see far. */
const seeText = (s: Scene) => (s.sees === undefined || s.sees > 5000 ? '' : `, visibility ${s.sees >= 1000 ? `${Math.round(s.sees / 1000)} kilometres` : `${Math.max(50, Math.round(s.sees / 50) * 50)} metres`}`.replace(/\b1 kilometres/, '1 kilometre'));
/** Only mentioned when the runway is not simply dry. */
const groundText = (s: Scene) => seeText(s) + (!s.surface || s.surface === 'dry' ? '' : `, ${s.surface === 'standing water' ? 'standing water on the runway' : `runway ${s.surface}`}, braking ${s.braking}`);
export function windText({ from, kt }: Scene['wind']): string { return kt < 3 ? 'wind calm' : `wind ${tens(from)} degrees, ${Math.round(kt)} knots`; }

/** A height as an order, and the way it is read back. */
const height = (s: Scene, alt: number): [string, string] => { const by = alt - s.h * FT, n = `${feet(alt)} ft`; return Math.abs(by) < 150 ? [`Maintain ${n}`, `Maintaining ${n}`] : by > 0 ? [`Climb to ${n}`, `Climbing to ${n}`] : [`Descend to ${n}`, `Descending to ${n}`]; };
/** How close two aircraft get in the next minute and a half if neither turns, and in how many seconds. No seconds means they are moving apart. */
export function meet(s: Pick<Scene, 'lat' | 'lon' | 'hdg' | 'speed'>, o: Plane): { d: number; t: number } { const w = toward(s, o), n = Math.cos(w.b) * w.d, e = Math.sin(w.b) * w.d, vn = Math.cos(o.hdg) * o.speed - Math.cos(s.hdg) * s.speed, ve = Math.sin(o.hdg) * o.speed - Math.sin(s.hdg) * s.speed, t = clamp(-(n * vn + e * ve) / Math.max(vn * vn + ve * ve, 1), 0, 90); return { d: Math.hypot(n + vn * t, e + ve * t), t }; }

/** Why a runway cannot be given to this pilot now. Someone flying in close formation is part of the same flight, so they never count. */
export function blocked(p: Approach, s: Scene, landing: boolean): 'runway' | 'final' | null {
  const mine = onPath(p, s.lat, s.lon, s.h).out; let found: 'final' | null = null;
  for (const o of s.others) {
    if (toward(s, o).d < 200) continue; const at = onPath(p, o.lat, o.lon, o.h), over = at.out < 80 && at.out > -p.runway.length - 80 && Math.abs(at.side) < p.runway.width;
    // A parked aircraft does not count: someone who walked away from their desk must not close an airport.
    if (over && (o.ground ? o.speed > 3 : at.up < 60)) return 'runway';
    if (!o.ground && at.out > 0 && at.out < (landing ? mine - 200 : 4000) && Math.abs(at.side) < Math.max(150, at.out * 0.15) && at.up < Math.max(400, at.out * 0.08) && Math.abs(wrapPi(o.hdg - p.hdg)) < 45 * DEG) found = 'final';
  }
  return found;
}

export class Atc {
  mode: AtcMode = 'off'; /** Points out what the pilot does wrong. */ strict = true; station: Station | null = null; /** The controller to talk to next. */ next: Station | null = null;
  /** What the pilot can say now. The first one is the expected answer. */ calls: Call[] = [];
  readonly log: Message[] = [];
  onMessage: (m: Message) => void = () => {};
  /** The pilot asked to land somewhere. */ onLand: (a: Airport) => void = () => {};
  private stage: Stage = 'parked'; private since = 0; private free = 0; private queue: { m: Message; answer?: { text: string; then?: () => void }; order?: Partial<Orders> }[] = [];
  orders: Orders = { n: 0, alt: null, hdg: null, kt: null, turn: 0, around: false }; /** Since when the flight has been away from its orders. */ private drift = new Map<string, number>(); /** The last speed looked at, to see whether it is coming down. */ private pace = { at: -1e9, kt: 0, less: false }; /** Kept apart from this aircraft, and the height to go back to afterwards. */ private dodge: { id: number; alt: number | null; at: number } | null = null;
  private met = false; private tuned = 0; private cleared: 'none' | 'takeoff' | 'land' = 'none'; private waiting = false; private asked = false; private flown = false; private told = new Set<string>();
  private answer: { text: string; at: number; again: boolean; then?: () => void } | null = null; private last = ''; private lost = 0; private strayed = 0; private spoke = new Map<number, number>();
  private s: Scene | null = null; private taxi: Taxi | null = null; private exit = ''; private nagged = 0; /** An emergency was declared, so everyone else waits. */ urgent = false; private flocked = -1e9; private stormed = -1e9; private dark = false; /** The first height after take-off, from the route clearance. */ private first: number | null = null;
  /** Places to steer to on the ground, in order. An empty list clears them. */ onLead: (list: Lead[]) => void = () => {};

  /** A new flight: on the runway, or already in the air. */
  reset(mode: AtcMode): void {
    Object.assign(this, { mode, station: null, next: null, calls: [], stage: 'parked', since: 0, free: 0, queue: [], met: false, tuned: 0, cleared: 'none', waiting: false, asked: false, flown: false, answer: null, last: '', lost: 0, strayed: 0, s: null, taxi: null, exit: '', nagged: 0, urgent: false, stormed: -1e9, dark: false, first: null, dodge: null, orders: { n: 0, alt: null, hdg: null, kt: null, turn: 0, around: false } }); this.onLead([]);
    this.log.length = 0; this.told.clear(); this.spoke.clear(); this.drift.clear();
  }

  /** The pilot has been cleared to use a runway. */ get granted(): boolean { return this.cleared !== 'none'; }
  /** The runway the pilot is taxiing out to. */ get outbound(): Runway | null { return this.taxi?.p.runway ?? null; }
  /** The pilot touched somebody on the ground. */ touched(): void { const st = this.station; if (this.mode === 'off' || this.dark || !this.s || !this.auto || (st?.kind !== 'ground' && st?.kind !== 'tower')) return; this.queue.length = 0; this.answer = null; this.say('stop there. You have touched another aircraft. Check for damage before you move again.', 'Stopping'); }
  /** Whether the pilot may land where they are going. Null when there is no tower to ask, or when something is wrong with the aircraft: then landing comes first. */ get mayLand(): boolean | null { const to = this.s?.dest && STATIONS[this.s.dest.airport.id]?.main; return this.mode === 'off' || this.dark || this.urgent || this.s?.trouble || to?.kind !== 'tower' ? null : this.cleared === 'land'; }
  private get auto(): boolean { return this.mode !== 'radio'; }
  private order(o: Partial<Orders>): void { this.orders = { ...this.orders, turn: 0, around: false, ...o, n: this.orders.n + 1 }; this.drift.clear(); }
  private send(who: Message['who'], text: string, answer?: { text: string; then?: () => void }, order?: Partial<Orders>): void { this.queue.push({ m: { who, from: who === 'atc' ? this.station!.name : who === 'pilot' ? 'You' : '', text }, answer, order }); }
  /** The controller speaks. `answer` is what the pilot should read back, and `order` counts from the moment it is said. */
  private say(text: string, answer?: string, then?: () => void, order?: Partial<Orders>): void {
    this.last = text; this.answer = null; this.send('atc', `${this.s!.call}, ${text}`, answer ? { text: `${answer}, ${this.s!.call}`, then } : undefined, order);
  }
  private once(key: string): boolean { if (this.told.has(key)) return false; this.told.add(key); return true; }
  private enter(stage: Stage): void { this.stage = stage; this.since = this.s!.now; this.waiting = this.asked = false; }
  tune(to: Station): void { if (same(to, this.station)) { this.station = to; return; } this.station = to; this.met = false; this.tuned = this.s?.now ?? 0; this.answer = null; this.waiting = this.asked = false; if (same(this.next, to)) this.next = null; if (to.kind !== 'approach' && to.kind !== 'departure') { this.dodge = null; this.order({ alt: null, hdg: null, kt: null }); } }
  /** Stations worth offering on the dial: the ones around you and the one you are flying to. */
  dial(): Station[] { const s = this.s; if (!s) return []; const list = [s.near, s.dest?.airport].flatMap((a) => (a ? [STATIONS[a.id]?.ground, STATIONS[a.id]?.main, STATIONS[a.id]?.approach, STATIONS[a.id]?.departure] : [])); if (this.station) list.push(this.station); return list.filter((x, i): x is Station => !!x && list.findIndex((y) => same(y ?? null, x)) === i); }

  /** Ground control, while the aircraft is on its taxiways: up to the holding point, and again once it is clear of the runway. */
  private desk(s: Scene): Station | null { const G = this.mode === 'tower' ? null : STATIONS[s.near.id]?.ground; if (!G || !s.foot) return null; return (this.taxi ? this.taxi.phase === 'go' : !s.on && clearOf(s.foot)) ? G : null; }
  /** Who the pilot should be talking to at this moment. */
  private right(s: Scene): Station | null {
    // In an emergency you stay with the controller you have.
    if (this.urgent && this.station && this.station.kind !== 'traffic') return this.stage === 'final' && s.dest && STATIONS[s.dest.airport.id]?.main.kind === 'tower' ? STATIONS[s.dest.airport.id].main : this.station;
    const home = STATIONS[s.near.id], to = s.dest ? STATIONS[s.dest.airport.id] : null;
    if (this.stage === 'parked' || this.stage === 'rolling' || this.stage === 'rollout') return this.desk(s) ?? (s.on || s.foot ? home?.main ?? null : null);
    if (this.stage === 'final') return to?.main ?? null;
    const far = s.dest ? toward(s, middle(s.dest.airport)).d : Infinity;
    if (this.stage === 'inbound' && (this.mode !== 'full' || !to?.approach || far < 11000)) return to?.main ?? null;
    if (this.mode !== 'full') return null; const half = s.dest && far < toward(s, middle(s.near)).d + 1; return (half ? to?.approach : null) ?? (this.station && !local(this.station) && this.station.kind !== 'traffic' ? this.station : home?.departure ?? home?.approach ?? null);
  }

  /** Call a few times a second. */
  update(s: Scene): void {
    if (this.mode === 'off') return; const first = !this.s; this.s = s;
    if (first) { this.stage = s.ground ? 'parked' : 'away'; this.since = s.now; this.flown = !s.ground; if (!s.ground) this.told.add('left'); }
    if (s.crashed) { if (this.once('crash')) { this.queue.length = 0; this.answer = null; if ((this.station?.kind === 'tower' || this.station?.kind === 'ground') && this.auto) this.send('atc', `${s.call}, ${this.station.name}. Rescue vehicles are on the way.`); } this.calls = []; this.flush(s); return; }
    if (!s.ground && s.agl > 25 && (this.taxi || this.exit)) { this.taxi = null; this.exit = ''; this.onLead([]); }
    // Without electrics nobody hears you, so the tower uses its lamp.
    if (s.radio === false) { if (!this.dark) { this.dark = true; this.queue.length = 0; this.answer = null; this.send('hint', 'The radio is dead. The tower will use light signals.'); } this.calls = []; this.move(s); if (this.station?.kind === 'tower' && this.stage === 'final' && this.cleared !== 'land') { this.cleared = 'land'; this.send('hint', 'Steady green light from the tower: you are cleared to land.'); } this.flush(s); return; }
    if (this.dark) { this.dark = false; this.met = false; } if (s.trouble && !s.ground && !this.station) { const near = STATIONS[s.near.id]; if (near) this.tune(this.mode === 'full' && near.approach ? near.approach : near.main); }
    if (this.urgent && s.ground && s.speed < 3) { this.urgent = false; if (this.station?.kind === 'tower' && this.once(`safe ${Math.round(this.since)}`)) this.say('well done, you are down safely. Rescue vehicles are with you.', 'Thank you, everyone is fine'); }
    this.move(s); this.follow(s);
    if (this.station) this.talk(s); this.chase(s); this.calls = this.offer(s); this.flush(s);
  }

  /** Works out the part of the flight from where the aircraft is, whatever has been said. */
  private move(s: Scene): void {
    const st = this.stage, near = s.dest ? toward(s, s.dest).d : Infinity;
    if (s.ground) { if (st === 'final' || st === 'inbound' || (st === 'away' && this.flown)) this.enter('rollout'); else if (st === 'rollout' && s.speed < 3) { this.enter('parked'); this.cleared = 'none'; } else if (st === 'parked' && s.speed > 9) this.enter('rolling'); else if (st === 'rolling' && s.speed < 2) this.enter('parked'); return; }
    if (st === 'rollout') { if (s.agl > 40) { this.cleared = 'none'; this.enter('away'); } return; }
    if (st === 'parked' || st === 'rolling') { if (s.agl > 25) { this.flown = true; this.enter('away'); } return; }
    if (st === 'away' && s.dest && (s.joined || near < 15000) && (this.told.has('left') || s.now - this.since > 45)) this.enter('inbound');
    else if (st === 'inbound') { if (!s.dest) this.enter('away'); else if (s.joined) this.enter('final'); }
    else if (st === 'final' && (!s.dest || !s.joined)) { const was = this.cleared; this.cleared = 'none'; this.told.delete('around'); this.enter(s.dest ? 'inbound' : 'away'); if (was === 'land' && this.station?.kind === 'tower') { this.say('roger, going around. Climb straight ahead, then come back round and report final.', 'Going around, will report final'); this.asked = true; } }
  }

  /** Keeps the player on the right frequency, or tells them which one it is when they tune for themselves. */
  private follow(s: Scene): void {
    const to = this.right(s); if (!to || same(to, this.station)) { if (to) this.station = to; if (to || this.stage !== 'away') this.next = null; return; } if (!this.station) { this.tune(to); return; } if (same(this.next, to) || (this.stage === 'away' && s.agl < 150 && local(this.station))) return; this.next = to;
    const here = this.station, leaving = this.mode === 'full' && here.kind !== 'traffic' && (this.met || this.cleared !== 'none'); if (this.mode === 'radio') { this.send('hint', `Next: ${to.name} on ${mhz(to.mhz)}. Tune it when you are ready.`); return; }
    if (leaving && s.now - this.tuned > 5) this.say(`contact ${to.name}, ${mhz(to.mhz)}. Good day.`, mhz(to.mhz), () => this.tune(to)); else this.tune(to);
  }

  private talk(s: Scene): void {
    const st = this.station!, tower = st.kind === 'tower', info = st.kind === 'info', wait = s.now - this.since, quiet = s.now - this.tuned;
    if (st.kind === 'traffic') { if (this.auto && this.once(`none ${st.name}`)) this.send('hint', 'No tower here. Say what you are doing, so other pilots know.'); if (this.stage === 'away') this.told.add('left'); return; }
    if (s.ground && local(st) && this.surface(s, st)) return;
    if (this.stage === 'parked' && s.on && this.auto && tower && !this.flown && wait > 9 && !this.asked && this.cleared === 'none') this.asked = true;
    if (this.stage === 'rolling' && s.on && tower && this.auto && this.cleared === 'none' && !this.waiting) this.asked = true;
    if ((this.stage === 'parked' || this.stage === 'rolling') && this.asked && s.on && this.cleared !== 'takeoff') this.release(s, s.on);
    if (this.stage === 'away' && s.agl > 130 && (tower || info) && this.once('left') && !this.urgent) {
      if (tower && this.cleared !== 'takeoff' && !this.auto && this.strict) this.say('you left without a clearance. Next time, call me when you are ready.');
      else if (this.mode !== 'full' || !STATIONS[s.near.id]?.approach) this.say(s.dest && s.dest.airport !== st.field ? `airborne. Turn on course for ${s.dest.airport.name}. Frequency change approved, good flight.` : 'airborne. Turn when ready, and call me when you want to land.', 'Turning on course', undefined, { alt: null });
      this.cleared = 'none';
    }
    if (st.kind === 'approach' || st.kind === 'departure') { if (!this.met && ((this.auto && quiet > 8) || this.asked)) { this.met = true; this.asked = false; const now = this.due(s), alt = (now ? s.level!.down : s.level?.way) ?? null, kt = now ? this.limit(s) : null, [to, back] = alt ? height(s, alt) : ['', '']; this.say(`${st.name}, identified. ${alt ? `${to}${kt ? `, ${kt} knots or less` : ''}. ` : ''}${s.dest ? `${this.where(s)}. ` : ''}Own navigation${alt ? '' : ', keep clear of the hills'}.`, alt ? back : 'Own navigation', undefined, { alt, kt, hdg: null }); } else if (this.met) this.watch(s); return; }
    if (this.stage === 'inbound' || this.stage === 'final') this.receive(s, st, quiet, wait);
    if (this.stage === 'rollout' && s.speed < 18 && this.once(`down ${st.name} ${Math.round(this.since)}`)) { this.say(`${tower && this.strict && (!this.auto || this.told.has('around')) && this.cleared !== 'land' ? 'you landed without a clearance. Call me on final next time. ' : ''}${this.cleared === 'land' || info ? 'welcome' : 'Welcome'} to ${st.field.name}.${this.vacate(s)} Call me when you are ready to go again.`, this.exit ? `Vacate via ${this.exit}` : 'Thank you'); }
  }

  /** Which exit to take after landing, if there is a taxiway. */
  private vacate(s: Scene): string {
    const x = s.on && s.foot ? s.foot.spec : null, e = x && exitAhead(x, s.foot!.s, s.on!.flip, s.speed); this.exit = ''; if (!x?.taxi || !e) return ''; const right = x.taxi.side > 0 !== s.on!.flip, w = runwayPoint(x, e.s, x.taxi.side * (x.taxi.hold + 8)); this.exit = taxiway(e.name);
    this.onLead([{ name: `Exit ${e.name}`, ...w }]); return ` Vacate ${right ? 'right' : 'left'} via ${this.exit}.`;
  }

  /** Ground traffic: taxi out, cross other runways, wait at the holding point, and taxi in after landing. True while it has the conversation. */
  private surface(s: Scene, st: Station): boolean {
    const f = s.foot, T = this.taxi, desk = st.kind === 'ground', tower = desk || st.kind === 'tower', name = () => (this.met ? '' : `${st.name}, `); if (!f) return false;
    if (s.on && T && !T.may.includes(s.on.runway) && this.once(`entered ${s.on.runway.a.ident} ${Math.round(this.since)}`)) { if (s.on.runway === T.p.runway) { this.taxi = null; this.onLead([]); } if (tower && this.strict) this.say(`you entered runway ${s.on.ident} without a clearance. Stop there and wait for my call.`, 'Holding position'); return true; }
    // Straight from the apron onto a runway, without having asked anybody.
    if (!s.on && !this.flown) this.told.add('off'); else if (s.on && !T && !this.flown && this.mode !== 'tower' && this.strict && this.cleared === 'none' && tower && this.told.has('off') && !this.told.has('own') && this.once('loose on')) { this.say(`${name()}you are on runway ${s.on.ident} without a clearance. Stop there and wait for my call.`, 'Holding position'); this.met = true; return true; }
    if (s.on && (!T || (s.on.runway === T.p.runway && T.phase !== 'line'))) {
      if (T && this.cleared === 'takeoff') { this.taxi = null; this.onLead([]); }
      // Somebody is about to land on the runway you are still standing on.
      if (tower && this.flown && this.stage === 'parked' && this.cleared === 'none' && s.now - this.nagged > 40 && blocked(s.on, s, false) === 'final') { this.nagged = s.now; this.say('vacate the runway, please. Traffic on final.', 'Vacating'); } return false;
    }
    // The next controller takes it from here.
    if (this.next && !same(this.next, st)) return true;
    if (this.exit && !s.on && clearOf(f)) {
      if (desk && !this.auto && !this.asked) return true; this.exit = ''; this.asked = false; const hello = name(); this.met = true; const p = stand(s.near, s.half ?? 6, s.nose); this.say(`${hello}${hello ? '' : 'runway vacated. '}${f.kind === 'apron' || f.spec.taxi?.kind !== 'full' ? 'Park where you like on the apron.' : `${hello ? 't' : 'T'}axi to parking via ${taxiway(f.spec.taxi.letter)}.`} Good day.`, 'To parking, good day'); this.onLead(p ? [{ name: 'Parking', lat: p.lat, lon: p.lon }] : []); return true;
    }
    if (!T) {
      if (this.stage === 'rollout') return true; if (this.auto && !this.flown && s.now - this.since > 9 && !this.answer && !this.queue.length) this.asked = true; if (this.mode !== 'tower' && this.strict && !this.flown && !this.asked && s.speed > 5 && tower && this.once(`loose ${s.near.id}`)) { this.say(`${name()}stop there, please. You have no taxi clearance yet.`, 'Stopping'); this.met = true; return true; }
      if (!this.asked) return true; this.asked = false; if (tower && this.route(s, name())) return true;
      const p = departure(s.near, s.wind.from * DEG), way = route(homeOf(s.near), f, p.flip); if (!way || f.spec !== way.spec) { this.say(`taxi as you like to runway ${p.ident}, and watch for other aircraft.`, `Runway ${p.ident}`); this.told.add('own'); this.met = true; this.taxi = null; return true; }
      this.taxi = { p, route: way, next: 0, phase: 'go', may: [], held: false }; const c = way.crosses[0]; this.say(`${this.met ? '' : `${st.name}, `}${windText(s.wind)}${groundText(s)}. Taxi to holding point runway ${p.ident} via taxiway ${taxiway(way.spec.taxi!.kind === 'full' ? way.via : way.exit.name)}${c ? `, hold short of runway ${c.runway.a.ident}` : ''}.`, `Holding point runway ${p.ident} via ${taxiway(way.spec.taxi!.kind === 'full' ? way.via : way.exit.name)}`);
      this.met = true; this.onLead(way.points.map((q, i) => ({ name: i === way.points.length - 1 ? `Holding point ${p.ident}` : `Taxiway ${way.via}`, lat: q.lat, lon: q.lon }))); return true;
    }
    if (this.mode !== 'tower' && this.strict && s.speed > 17 && tower && this.once('fast')) { this.say('slow down, please. 20 knots or less on the taxiway.', 'Slowing down'); return true; }
    const X = T.route.spec, t = X.taxi!, c = T.route.crosses[T.next];
    if (c && f.spec === X) {
      const q = Math.abs((f.s - c.s) * c.dy - (f.y - t.side * t.at) * c.ds), ahead = (c.s - f.s) * (T.route.exit.s - f.s) > 0; if (!ahead && q > c.hold) { T.next++; T.held = false; T.may = []; return true; }
      if (ahead && q < c.hold + 130 && !T.may.includes(c.runway)) { const busy = [0, Math.PI].some((d) => blocked(usedEnd(s.near, c.runway, runwayHeading(c.runway) + d), s, false)); if (!busy && (this.auto || this.asked)) { this.asked = false; T.may = [c.runway]; this.say(`cross runway ${c.runway.a.ident}.`, `Crossing runway ${c.runway.a.ident}`); } else if (busy && !T.held) { T.held = true; this.say(`hold short of runway ${c.runway.a.ident}. Traffic on it.`, `Holding short of runway ${c.runway.a.ident}`); } return true; }
    }
    const end = T.route.points[T.route.points.length - 1], near = toward(s, end).d; if (T.phase === 'go') { if (near > 75) return true; T.phase = 'hold'; this.waiting = false; }
    if (desk) return true;
    if (T.phase === 'hold') {
      if (this.cleared === 'takeoff' || (!this.auto && !this.asked)) return true; if (this.auto && near > 45 && s.speed > 4 && !this.asked) return true; /* Somebody is in front in the queue. */ const ahead = s.others.filter((o) => o.ground && toward(o, end).d < Math.min(near - 9, 90) && toward(s, o).d < 130 && Math.abs(runwayPos(T.p.runway, o.lat, o.lon).across) > T.p.runway.width / 2 + 8).length; if (ahead) { if (tower && !this.waiting) { this.waiting = true; this.say(`${name()}hold short of runway ${T.p.ident}. You are number ${ahead > 1 ? 'three' : 'two'} for departure.`, `Holding short, number ${ahead > 1 ? 'three' : 'two'}`); this.met = true; } return true; } const why = blocked(T.p, s, false);
      if (why && tower) { if (!this.waiting) { this.waiting = true; this.say(`${name()}hold short of runway ${T.p.ident}. ${why === 'runway' ? 'Traffic on the runway.' : 'Traffic on final.'}`, `Holding short of runway ${T.p.ident}`); this.met = true; } return true; }
      this.waiting = false; T.may = [T.p.runway]; if (tower && (T.route.backtrack || this.mode === 'full')) { this.asked = false; T.phase = 'line'; const r = T.p.runway, far = runwayPoint(X, T.p.flip ? r.length - 40 : 40, 0); this.say(`${name()}${T.route.backtrack ? 'backtrack ' : ''}runway ${T.p.ident}, line up and wait.`, `Lining up runway ${T.p.ident}`); this.met = true; this.onLead([{ name: `Line up ${T.p.ident}`, ...far }]); return true; }
      this.asked = true; this.release(s, T.p); this.onLead([]); return true;
    }
    if (s.on && s.on.runway === T.p.runway && s.on.ident === T.p.ident && Math.abs(wrapPi(s.hdg - T.p.hdg)) < 25 * DEG && s.speed < 6) { this.taxi = null; this.onLead([]); this.asked = true; return false; }
    return true;
  }

  /** Take-off clearance, once nobody is in the way. */
  private release(s: Scene, p: Approach): void {
    const plan = this.plan(s);
    const st = this.station!, why = blocked(p, s, false); if (st.kind === 'info') { this.asked = false; this.cleared = 'takeoff'; this.say(`${windText(s.wind)}. ${why ? 'Traffic reported near the runway.' : 'No reported traffic.'} Take off at your discretion.`, `Taking off runway ${p.ident}`); return; }
    if (why) { if (!this.waiting) { this.waiting = true; this.say(`hold position. ${why === 'runway' ? 'Traffic on the runway.' : 'Traffic on final.'}`, 'Holding position'); } return; }
    this.asked = this.waiting = false; if (this.exit) { this.exit = ''; this.onLead([]); } this.cleared = 'takeoff'; this.say(`${this.met ? '' : `${st.name}, `}${windText(s.wind)}${this.taxi ? '' : groundText(s)}${s.birds && s.birds.km < 2.5 ? `, ${s.birds.name} near the runway` : ''}, runway ${p.ident}, cleared for take-off.${plan ? ` ${plan[0].toUpperCase()}${plan.slice(1)}.` : ''}`, `Cleared for take-off runway ${p.ident}${plan ? `, ${plan}` : ''}`, undefined, this.first === null ? undefined : { alt: this.first }); this.met = true;
  }

  /** What an aircraft must know before it leaves: the first height and its code. Said once for each flight, and only by a full set of controllers. */
  private plan(s: Scene): string { const L = s.level, way = L?.way, to = s.dest?.airport; if (this.mode === 'tower' || this.station?.kind === 'info' || !this.once(`plan ${s.near.id} ${to?.id}`)) return ''; this.first = L && way ? Math.min(way, Math.max(L.safe, Math.ceil((middleHeight(s.near) * FT + 4000) / 1000) * 1000)) : null; return `${this.first ? `climb to ${feet(this.first)} ft first, ` : ''}squawk ${squawk(`${s.call}${s.near.id}${to?.id}`)}`; }
  /** The route clearance, before the taxi clearance. True when it was given now. */
  private route(s: Scene, hello: string): boolean {
    const plan = this.plan(s); if (!plan) return false; const to = s.dest?.airport, way = to && to !== s.near ? `cleared to ${to.name}` : 'cleared for a local flight';
    this.say(`${hello}${way}, ${plan}.`, `${way[0].toUpperCase()}${way.slice(1)}, ${plan}`, () => { this.asked = true; }); this.met = true; return true;
  }

  /** First contact, then the landing clearance, or a go-around if someone is still on the runway. */
  private receive(s: Scene, st: Station, quiet: number, wait: number): void {
    if (this.urgent) { if (this.stage === 'final' && this.cleared !== 'land') { this.met = true; this.asked = this.waiting = false; this.cleared = 'land'; this.say(`${windText(s.wind)}${groundText(s)}, runway ${s.dest!.ident}, cleared to land. Rescue vehicles are beside the runway.`, `Cleared to land runway ${s.dest!.ident}`); } return; }
    const p = s.dest!, out = onPath(p, s.lat, s.lon, s.h).out, tower = st.kind === 'tower';
    if (!this.met) { if ((this.auto && quiet > (this.stage === 'final' ? 3 : 8)) || this.asked) { this.met = true; this.asked = false; this.since = s.now; this.say(`${st.name}. Runway ${p.ident} in use, ${windText(s.wind)}${groundText(s)}. ${this.stage === 'final' ? 'Continue approach.' : 'Report final.'}`, this.stage === 'final' ? `Continue approach runway ${p.ident}` : `Runway ${p.ident}, will report final`); } return; }
    if (this.stage !== 'final' || !tower) { if (this.stage === 'final' && (this.asked || (this.auto && wait > 9)) && this.cleared !== 'land') { this.asked = false; this.cleared = 'land'; this.say(`${blocked(p, s, true) ? 'traffic reported near the runway' : 'runway is free'}, ${windText(s.wind)}. Land at your discretion.`, `Landing runway ${p.ident}`); } return; }
    const why = blocked(p, s, true);
    if (why && out > 0 && out < Math.max(why === 'runway' ? 700 : 1000, s.speed * 18)) { if (this.once('around')) { this.cleared = 'none'; this.waiting = true; const because = why === 'runway' ? 'Traffic on the runway' : 'You are too close to the traffic ahead'; if (s.trouble) this.say(`go around if you are able. ${because}.`, 'We have to land'); else this.say(`go around. I say again, go around. ${because}.`, 'Going around', undefined, { around: true }); } return; }
    if (this.told.has('around') || (s.birds && out > 900 && this.flock(s)) || this.cleared === 'land') return; if (!this.asked && !(this.auto && wait > 9)) return; this.asked = true;
    if (why === 'final' && out > 4500 && s.speed * s.speed < out * 1.3 && this.crowd(p, s) < 1700 && this.once(`orbit ${Math.round(this.since)}`)) { const left = p.airport.runways[0].b.ident.endsWith('L'); this.waiting = true; this.say(`you are number two and close behind the traffic ahead. Make one full turn to the ${left ? 'left' : 'right'} for spacing, then report final again.`, 'One full turn for spacing', undefined, { turn: left ? -1 : 1 }); return; }
    if (why) { if (!this.waiting) { this.waiting = true; this.say(why === 'final' ? 'continue approach, you are number two. Traffic ahead on final.' : 'continue approach. Traffic on the runway.', 'Continue approach'); } return; }
    this.cleared = 'land'; this.asked = this.waiting = false; this.say(`${windText(s.wind)}, runway ${p.ident}, cleared to land.`, `Cleared to land runway ${p.ident}`);
  }

  /** Metres to the closest aircraft ahead on final. */
  private crowd(p: Approach, s: Scene): number { const mine = onPath(p, s.lat, s.lon, s.h).out; return s.others.reduce((m, o) => { const at = onPath(p, o.lat, o.lon, o.h); return o.ground || at.out > mine || at.out < 0 || Math.abs(at.side) > Math.max(150, at.out * 0.15) ? m : Math.min(m, mine - at.out); }, Infinity); }
  /** What a controller tells somebody else, and what they read back. Only heard on that frequency, and never on top of a call to you. */
  overhear(name: string, text: string, field: Airport, back = '', desk = false): void { const st = this.station; if (this.mode === 'off' || !this.s || this.dark || st?.kind !== (desk && this.mode !== 'tower' && STATIONS[field.id]?.ground ? 'ground' : 'tower') || st.field !== field || this.queue.length || this.answer || this.s.now < this.free || this.urgent) return; this.queue.push({ m: { who: 'other', from: st.name, text: `${name}, ${text}` } }); if (back) this.queue.push({ m: { who: 'other', from: name, text: `${back}, ${name}` } }); }
  /** Declares an emergency: straight to the closest runway that is long enough, ahead of everyone. */
  private mayday(s: Scene): void {
    const p = s.safe ?? null, st = this.station!; this.urgent = true; this.dodge = null; this.order({ alt: null, hdg: null, kt: null }); this.asked = this.waiting = false; this.cleared = 'none'; this.told.delete('around'); this.queue = this.queue.filter((q) => q.m.who === 'pilot'); if (p) this.onLand(p.airport);
    if (st.kind === 'traffic') { this.send('hint', `No tower here, but other pilots heard you.${p ? ` ${p.airport.name} is the closest long runway.` : ''}`); this.urgent = false; return; } this.met = true;
    if (!p) { this.say('mayday received. Land where you can, we are sending help.', 'Landing where I can'); return; } const w = toward(s, p); this.say(`mayday received. ${p.airport.name}, runway ${p.ident}, is ${miles(w.d)}, heading ${three(w.b / DEG)}. ${windText(s.wind).replace(/^w/, 'W')}. All other traffic is being kept clear. Rescue vehicles are standing by.${this.mode === 'tower' ? '' : ' Squawk 7700.'}`, `Runway ${p.ident}, heading ${three(w.b / DEG)}`);
  }

  private where(s: Scene): string { const w = toward(s, s.dest!); return `${s.dest!.airport.name} is ${miles(w.d)}, heading ${three(w.b / DEG)}`; }
  /** Time to go down for the approach, with half a minute to spare. */
  private due(s: Scene): boolean { return !!s.dest && !!s.level && toward(s, s.dest).d < 8000 + s.speed * 30 + Math.max(0, s.h - s.dest.elev) / (GLIDE * 0.9); }
  /** The highest speed close to the airfield, for aircraft fast enough to need one. */
  private limit(s: Scene): number | null { return s.least && s.dest && toward(s, s.dest).d < 40000 ? Math.max(220, Math.ceil((s.least * 1.15) / 10) * 10) : null; }
  /** Looks a minute and a half ahead and keeps the flight away from others: by height, or by heading when there is no room above or below. */
  private separate(s: Scene): boolean {
    const L = s.level, D = this.dodge; if (!L) return false;
    if (D) {
      const o = s.others.find((x) => x.id === D.id); if (o && !o.ground && s.now - D.at < 240 && (toward(s, o).d < 3500 || meet(s, o).t > 0)) return false;
      const [to, back] = D.alt ? height(s, D.alt) : ['Own navigation', 'Own navigation']; this.dodge = null; this.say(`clear of traffic. ${to}${D.alt && this.orders.hdg !== null ? ', own navigation' : ''}.`, back, undefined, { alt: D.alt, hdg: null }); return true;
    }
    for (const o of s.others) {
      const w = toward(s, o), up = o.h - s.h, m = meet(s, o); if (o.ground || w.d < 400 || w.d > 15000 || Math.abs(up) > 230 || m.t <= 0 || m.d > 1500) continue;
      const over = Math.ceil((o.h * FT + 900) / 500) * 500, under = Math.floor((o.h * FT - 900) / 500) * 500, alt = (up > 0 ? [under, over] : [over, under]).find((a) => a >= L.safe && a <= L.top) ?? null, turn = Number(tens(s.hdg / DEG + 50)), [to, back] = alt ? height(s, alt) : [`Turn right heading ${three(turn)}`, `Right heading ${three(turn)}`];
      this.dodge = { id: o.id, alt: this.orders.alt, at: s.now }; this.spoke.set(o.id, s.now); this.answer = null; this.say(`traffic, ${clockOf(wrapPi(w.b - s.hdg))} o'clock, ${miles(w.d)}, on your way. ${to} now.`, back, undefined, alt ? { alt } : { hdg: turn }); return true;
    }
    return false;
  }
  /** Compares the flight with its orders. A little off is left alone, and so is a height that is changing the right way. */
  private check(s: Scene): boolean {
    const o = this.orders, far = (key: string, wrong: boolean, secs: number): boolean => { if (!wrong) { this.drift.delete(key); return false; } const from = this.drift.get(key); if (from === undefined) { this.drift.set(key, s.now); return false; } if (s.now - from < secs) return false; this.drift.set(key, s.now + 40); return true; };
    if (s.trouble || !this.strict) return false; const line = s.dest ? s.dest.elev + toward(s, s.dest).d * GLIDE : -Infinity, over = o.alt === null ? 0 : s.h * FT - o.alt, off = o.hdg === null ? 0 : wrapPi(s.hdg - o.hdg * DEG);
    // Higher than ordered is right when the ground asks for it, or while there is still plenty of room to come down.
    if (far('alt', Math.abs(over) > 300 && over * (s.vs ?? 0) > -Math.abs(over) * 0.8 && !(over > 0 && (o.alt! < (s.level?.safe ?? 0) || (!this.dodge && this.due(s) && s.h < line))), this.dodge ? 8 : 25)) { const n = Math.round(Math.abs(over) / 100) * 100, [to, back] = height(s, o.alt!); this.say(`you are ${feet(n)} ft ${over > 0 ? 'above' : 'below'} your height. ${to}${this.dodge ? ' now, there is traffic' : ''}.`, back); return true; }
    if (far('hdg', Math.abs(off) > 20 * DEG, 20)) { this.say(`turn ${off > 0 ? 'left' : 'right'} heading ${three(o.hdg!)}.`, `Heading ${three(o.hdg!)}`); return true; }
    const kt = s.kt ?? 0, q = this.pace; if (Math.abs(s.now - q.at) > 5) this.pace = { at: s.now, kt, less: q.kt - kt > 1.5 };
    if (far('kt', o.kt !== null && kt > o.kt + 20 && !this.pace.less, 30)) { this.say(`reduce speed to ${o.kt} knots or less.`, `Slowing to ${o.kt} knots`); return true; }
    return false;
  }
  /** Radar service on the way: other aircraft close by, the way down, and a nudge when you have turned away from where you are going. */
  private watch(s: Scene): void {
    if (this.queue.length || s.now < this.free || this.next || this.separate(s) || this.answer) return;
    if (!this.dodge && this.orders.alt !== null && this.due(s) && this.orders.alt > s.level!.down + 200) { const alt = s.level!.down, kt = this.limit(s), [to, back] = height(s, alt); this.say(`${to.replace(/^\w+/, (w) => `${w.toLowerCase()}${w === 'Descend' ? ' when ready' : ''}`)}${kt ? `, ${kt} knots or less` : ''}. Expect runway ${s.dest!.ident}.`, `${back}${kt ? `, ${kt} knots or less` : ''}`, undefined, { alt, kt, hdg: null }); return; }
    if (this.orders.alt !== null && this.orders.kt === null) { const kt = this.limit(s); if (kt) { this.say(`speed ${kt} knots or less.`, `${kt} knots or less`, undefined, { kt }); return; } }
    if (this.check(s)) return;
    for (const o of s.others) { const w = toward(s, o), up = o.h - s.h; if (o.ground || w.d < 300 || w.d > 6000 || Math.abs(up) > 450 || s.now - (this.spoke.get(o.id) ?? -1e9) < 90) continue; this.spoke.set(o.id, s.now); const ft = Math.round((Math.abs(up) * FT) / 100) * 100; this.say(`traffic, ${clockOf(wrapPi(w.b - s.hdg))} o'clock, ${miles(w.d)}, ${ft < 200 ? 'same height' : `${feet(ft)} ft ${up > 0 ? 'above' : 'below'}`}.`, 'Looking'); return; }
    if (s.storm && s.storm.km < 14 && s.now - this.stormed > 150) { this.stormed = s.now; this.say(`thunderstorm ${clockOf(wrapPi(s.storm.bearing - s.hdg))} o'clock, ${miles(s.storm.km * 1000)}. Go around it, do not fly under it.`, 'Keeping clear of the storm'); return; }
    if (this.flock(s) || !s.dest) return; const w = toward(s, s.dest), off = Math.abs(wrapPi(w.b - s.hdg)); if (off < 45 * DEG || w.d < 9000) { this.strayed = s.now; return; }
    if (s.now - this.strayed > 25) { this.strayed = s.now + 60; this.say(`${this.where(s)}. It is ${wrapPi(w.b - s.hdg) > 0 ? 'to your right' : 'to your left'}.`, `Heading ${three(w.b / DEG)}`); }
  }

  /** Birds ahead, told once in a while. True when something was said. */
  private flock(s: Scene): boolean {
    if (!s.birds || s.now - this.flocked < 100 || this.queue.length || s.now < this.free || this.answer) return false; this.flocked = s.now; const { over, name, bearing, km } = s.birds;
    this.say(`caution, ${name} ${clockOf(wrapPi(bearing - s.hdg))} o'clock, ${miles(km * 1000)}, ${over > 40 ? 'above you' : over < -40 ? 'below you' : 'at your height'}.`, 'Looking out for birds'); return true;
  }
  /** Waits for a read-back, asks for it once, and then lets it go. */
  private chase(s: Scene): void {
    if (this.lost && s.now > this.lost) { this.lost = 0; const to = this.right(s); if (to) this.send('hint', `No answer. ${to.name} is on ${mhz(to.mhz)}.`); }
    const a = this.answer; if (!a || s.now < a.at + 9) return;
    if (a.then) { this.answer = null; a.then(); return; }
    if (this.mode === 'tower' || a.again || this.station?.kind !== 'tower') { if (s.now > a.at + (a.again ? 9 : 14)) this.answer = null; return; } a.again = true; a.at = s.now; this.send('atc', `${s.call}, read back, please.`);
  }

  private offer(s: Scene): Call[] {
    const list: Call[] = [], st = this.station, add = (id: string, text: string) => { list.push({ id, text }); }; if (!st) return list; const me = s.call, T = st.name, traffic = st.kind === 'traffic';
    if (s.trouble && !s.ground && !this.urgent && !this.told.has(`mayday ${s.trouble}`)) add('mayday', `Mayday, mayday, mayday. ${T}, ${me}, ${s.trouble}, request immediate landing`);
    if (this.answer && s.now >= this.answer.at - 2.5) add('answer', this.answer.text);
    // Nothing new to say while the controller is about to reply.
    if (this.queue.some((q) => q.m.who === 'atc')) return list;
    if (st.kind === 'ground' && !this.auto && !this.met && this.exit && !this.asked && s.foot && !s.on && clearOf(s.foot)) add('park', `${T}, ${me}, runway vacated, request taxi to parking`);
    const X = this.taxi; if ((this.stage === 'parked' || this.stage === 'rolling') && !s.on && s.foot && !this.asked && !this.waiting && !traffic) {
      if (!X) { if (!this.exit && (this.mode === 'tower' || !this.answer)) add('taxi', `${T}, ${me}, ${s.foot.kind === 'apron' ? 'on the apron' : 'on the taxiway'}, request ${this.mode === 'tower' || this.told.has(`plan ${s.near.id} ${s.dest?.airport.id}`) ? '' : `${s.dest && s.dest.airport !== s.near ? `clearance to ${s.dest.airport.name}` : 'a local flight'} and `}taxi`); } else if (X.phase === 'hold' && this.cleared !== 'takeoff') add('ready', `${this.met ? '' : `${T}, `}${me}, holding point runway ${X.p.ident}, ready for departure`); else if (!this.auto && X.route.crosses[X.next] && !X.may.length) add('cross', `${me}, request crossing runway ${X.route.crosses[X.next].runway.a.ident}`);
    }
    if ((this.stage === 'parked' || this.stage === 'rolling') && s.on && (!X || X.may.includes(s.on.runway)) && X?.phase !== 'line' && this.cleared !== 'takeoff' && !this.asked && !this.waiting) add('ready', traffic ? `${T}, ${me}, taking off runway ${s.on.ident}` : `${T}, ${me}, ready for departure runway ${s.on.ident}`);
    if ((st.kind === 'approach' || st.kind === 'departure') && !this.met && !this.asked) add('hello', `${T}, ${me}, passing ${feet(Math.round((s.h * FT) / 100) * 100)} ft`);
    if ((this.stage === 'inbound' || this.stage === 'final') && !this.asked && (st.kind === 'tower' || st.kind === 'info' || traffic)) {
      const f = middle(st.field), w = toward(f, s); if (!this.met && !(traffic && this.told.has('in'))) add('inbound', `${T}, ${me}, ${miles(w.d)} ${POINTS[Math.round(((w.b / DEG + 360) % 360) / 45) % 8]}, inbound to land`);
      else if (this.stage === 'final' && this.cleared !== 'land' && !this.waiting) add('final', `${traffic ? `${T}, ` : ''}${me}, final runway ${s.dest?.ident ?? ''}`);
    }
    if (this.stage === 'away' && !s.dest && STATIONS[s.near.id]) add('land', `${me}, request landing at ${s.near.name}`);
    if (this.last && !list.some((c) => c.id === 'ready' || c.id === 'taxi')) add('again', `Say again, ${me}`);
    return list.slice(0, 3);
  }

  /** The pilot presses to talk. */
  press(id: string): void {
    const s = this.s, c = this.calls.find((x) => x.id === id), st = this.station; if (!s || !c || !st) return; this.calls = this.calls.filter((x) => x !== c); this.send('pilot', c.text); this.flush(s, true);
    if (id === 'mayday') { this.told.add(`mayday ${s.trouble}`); this.answer = null; this.mayday(s); return; }
    if (id === 'answer') { const a = this.answer; this.answer = null; a?.then?.(); return; }
    if (id === 'land') { this.onLand(s.near); return; }
    const to = this.right(s); if (to && !same(to, st) && id !== 'again') { this.lost = s.now + 5; return; }
    if (id === 'again') { this.send('atc', `${s.call}, ${this.last}`); return; }
    if (st.kind === 'traffic') { if (id === 'ready') this.cleared = 'takeoff'; if (id === 'final') this.cleared = 'land'; if (id === 'inbound') { this.met = true; this.told.add('in'); } return; }
    this.answer = null; this.asked = true;
  }

  /** How long a controller needs before answering. With more aircraft around it takes longer. */
  private pause(s: Scene): number { return this.mode === 'tower' ? 0 : 0.5 + 0.35 * Math.min(4, s.others.filter((o) => (o.speed > 3 || !o.ground) && toward(s, o).d < 25000).length); }
  /** One voice at a time: the next message waits until the last one has been spoken. */
  private flush(s: Scene, now = false): void {
    if (now && this.queue.length > 1) { const mine = this.queue.pop()!; this.queue.unshift(mine); }
    while (this.queue.length && (now || s.now >= this.free)) { const { m, answer, order } = this.queue.shift()!; now = false; if (order) this.order(order); this.free = s.now + (m.who === 'hint' ? 0.5 : 1.2 + m.text.length * 0.062 + (m.who === 'pilot' ? this.pause(s) : 0)); if (m.who === 'atc') this.answer = answer ? { ...answer, at: this.free, again: false } : this.answer; this.log.push(m); if (this.log.length > 40) this.log.shift(); this.onMessage(m); }
  }
}

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'niner'], SIDES: Record<string, string> = { L: ' left', R: ' right', C: ' centre' };
const spell = (n: string) => [...n].map((d) => DIGITS[Number(d)]).join(' ');
/** Turns written radio text into the way it is spoken: "runway 28R" becomes "runway two eight right". */
export function aloud(text: string): string {
  return text
    .replace(/(\d{1,3})\.(\d{1,3})/g, (_, a: string, b: string) => `${spell(a)} decimal ${spell(b.replace(/(?<=\d)0+$/, ''))}`)
    .replace(/((?:\d{1,3} )?\d{1,3}) ft/g, (_, n: string) => { const v = Number(n.replace(' ', '')), k = Math.floor(v / 1000), h = Math.round((v % 1000) / 100); return `${[k ? `${spell(String(k))} thousand` : '', h ? `${spell(String(h))} hundred` : ''].filter(Boolean).join(' ') || spell(String(v))} feet`; })
    .replace(/(\d{2})([LRC])\b/g, (_, n: string, side: string) => spell(n) + SIDES[side])
    .replace(/(\d+) o'clock/g, (_, n: string) => `${Number(n)} o'clock`).replace(/\d+(?!\d| o'clock)/g, (n) => spell(n));
}
