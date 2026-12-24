import { DEG, EARTH_A, wrapPi } from '../sim/geo.ts';
import { runwayAt, runwayHeading, type Airport, type Runway } from '../world/airports.ts';
import { STATIONS, type Station } from '../world/radio.ts';
import { exitAhead, homeOf, route, stand, clearOf, type Footing, type Route } from '../world/airfield.ts';
import { approachTo, onPath, usedEnd, type Approach } from './landing.ts';

/**
 * Air traffic control. It only ever talks: nothing here can stop, move or score a flight.
 * `tower` calls you first and expects one-key answers. `full` adds departure and approach controllers who hand you over.
 * `radio` never speaks first: the player tunes the frequency and makes every call.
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
  /** The runway end under the wheels, if any. */ on: Approach | null; /** The runway, taxiway or apron under the wheels. */ foot?: Footing | null; /** Half the wingspan, to choose a parking place. */ half?: number; /** State of the runway, such as wet. */ surface?: string; braking?: string;
  /** The closest airfield. */ near: Airport;
  /** Where the player is about to land, and whether they are lined up with it. */ dest: Approach | null; joined: boolean;
  wind: { from: number; kt: number }; others: Plane[];
  /** How far a pilot can see near the ground, in metres. */ sees?: number; /** What is wrong with the aircraft, if anything. */ trouble?: string | null; /** False when the radio has no power. */ radio?: boolean;
  /** The closest runway long enough for this aircraft. */ safe?: Approach | null; /** A thunderstorm close to the airfield, for a warning. */ storm?: { km: number; bearing: number } | null;
}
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
const local = (a: Station) => a.kind === 'tower' || a.kind === 'info';
/** Two airfields can share one controller. */
const same = (a: Station | null, b: Station | null) => !!a && !!b && a.name === b.name && a.mhz === b.mhz;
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
export function departure(a: Airport, windFrom: number): Approach { const r = homeOf(a).runway, back = a.start ? r.b.ident === a.start : a.land ? approachTo(a, windFrom).flip : Math.cos(windFrom - runwayHeading(r)) < 0; return usedEnd(a, r, runwayHeading(r) + (back ? Math.PI : 0)); }

/** Only mentioned when you cannot see far. */
const seeText = (s: Scene) => (s.sees === undefined || s.sees > 5000 ? '' : `, visibility ${s.sees >= 1000 ? `${Math.round(s.sees / 1000)} kilometres` : `${Math.max(50, Math.round(s.sees / 50) * 50)} metres`}`.replace(/\b1 kilometres/, '1 kilometre'));
/** Only mentioned when the runway is not simply dry. */
const groundText = (s: Scene) => seeText(s) + (!s.surface || s.surface === 'dry' ? '' : `, ${s.surface === 'standing water' ? 'standing water on the runway' : `runway ${s.surface}`}, braking ${s.braking}`);
export function windText({ from, kt }: Scene['wind']): string { return kt < 3 ? 'wind calm' : `wind ${tens(from)} degrees, ${Math.round(kt)} knots`; }

/** Why a runway cannot be given to this pilot now. Someone flying in close formation is part of the same flight, so they never count. */
export function blocked(p: Approach, s: Scene, landing: boolean): 'runway' | 'final' | null {
  const mine = onPath(p, s.lat, s.lon, s.h).out; let found: 'final' | null = null;
  for (const o of s.others) {
    if (toward(s, o).d < 200) continue; const at = onPath(p, o.lat, o.lon, o.h), over = at.out < 80 && at.out > -p.runway.length - 80 && Math.abs(at.side) < p.runway.width;
    // A parked aircraft does not count: someone who walked away from their desk must not close an airport.
    if (over && (o.ground ? o.speed > 3 : at.up < 60)) return 'runway';
    if (!o.ground && at.out > 0 && at.out < (landing ? mine - 200 : 4000) && Math.abs(at.side) < Math.max(150, at.out * 0.15) && at.up < 400 && Math.abs(wrapPi(o.hdg - p.hdg)) < 45 * DEG) found = 'final';
  }
  return found;
}

export class Atc {
  mode: AtcMode = 'off'; station: Station | null = null; /** The controller to talk to next. */ next: Station | null = null;
  /** What the pilot can say now. The first one is the expected answer. */ calls: Call[] = [];
  readonly log: Message[] = [];
  onMessage: (m: Message) => void = () => {};
  /** The pilot asked to land somewhere. */ onLand: (a: Airport) => void = () => {};
  private stage: Stage = 'parked'; private since = 0; private free = 0; private queue: { m: Message; answer?: { text: string; then?: () => void } }[] = [];
  private met = false; private tuned = 0; private cleared: 'none' | 'takeoff' | 'land' = 'none'; private waiting = false; private asked = false; private flown = false; private told = new Set<string>();
  private answer: { text: string; at: number; again: boolean; then?: () => void } | null = null; private last = ''; private lost = 0; private strayed = 0; private spoke = new Map<number, number>();
  private s: Scene | null = null; private taxi: Taxi | null = null; private exit = ''; private nagged = 0; /** An emergency was declared, so everyone else waits. */ urgent = false; private stormed = -1e9; private dark = false;
  /** Places to steer to on the ground, in order. An empty list clears them. */ onLead: (list: Lead[]) => void = () => {};

  /** A new flight: on the runway, or already in the air. */
  reset(mode: AtcMode): void {
    Object.assign(this, { mode, station: null, next: null, calls: [], stage: 'parked', since: 0, free: 0, queue: [], met: false, tuned: 0, cleared: 'none', waiting: false, asked: false, flown: false, answer: null, last: '', lost: 0, strayed: 0, s: null, taxi: null, exit: '', nagged: 0, urgent: false, stormed: -1e9, dark: false }); this.onLead([]);
    this.log.length = 0; this.told.clear(); this.spoke.clear();
  }

  /** The pilot has been cleared to use a runway. */ get granted(): boolean { return this.cleared !== 'none'; }
  private get auto(): boolean { return this.mode !== 'radio'; }
  private send(who: Message['who'], text: string, answer?: { text: string; then?: () => void }): void { this.queue.push({ m: { who, from: who === 'atc' ? this.station!.name : who === 'pilot' ? 'You' : '', text }, answer }); }
  /** The controller speaks. `answer` is what the pilot should read back. */
  private say(text: string, answer?: string, then?: () => void): void {
    this.last = text; this.answer = null; this.send('atc', `${this.s!.call}, ${text}`, answer ? { text: `${answer}, ${this.s!.call}`, then } : undefined);
  }
  private once(key: string): boolean { if (this.told.has(key)) return false; this.told.add(key); return true; }
  private enter(stage: Stage): void { this.stage = stage; this.since = this.s!.now; this.waiting = this.asked = false; }
  tune(to: Station): void { if (same(to, this.station)) { this.station = to; return; } this.station = to; this.met = false; this.tuned = this.s?.now ?? 0; this.answer = null; this.waiting = this.asked = false; if (same(this.next, to)) this.next = null; }
  /** Stations worth offering on the dial: the ones around you and the one you are flying to. */
  dial(): Station[] { const s = this.s; if (!s) return []; const list = [s.near, s.dest?.airport].flatMap((a) => (a ? [STATIONS[a.id]?.main, STATIONS[a.id]?.approach, STATIONS[a.id]?.departure] : [])); if (this.station) list.push(this.station); return list.filter((x, i): x is Station => !!x && list.findIndex((y) => same(y ?? null, x)) === i); }

  /** Who the pilot should be talking to at this moment. */
  private right(s: Scene): Station | null {
    // In an emergency you stay with the controller you have.
    if (this.urgent && this.station && this.station.kind !== 'traffic') return this.stage === 'final' && s.dest && STATIONS[s.dest.airport.id]?.main.kind === 'tower' ? STATIONS[s.dest.airport.id].main : this.station;
    const home = STATIONS[s.near.id], to = s.dest ? STATIONS[s.dest.airport.id] : null;
    if (this.stage === 'parked' || this.stage === 'rolling' || this.stage === 'rollout') return s.on || s.foot ? home?.main ?? null : null;
    if (this.stage === 'final') return to?.main ?? null;
    const far = s.dest ? toward(s, middle(s.dest.airport)).d : Infinity;
    if (this.stage === 'inbound' && (this.mode !== 'full' || !to?.approach || far < 11000)) return to?.main ?? null;
    if (this.mode !== 'full') return null; const half = s.dest && far < toward(s, middle(s.near)).d + 1; return (half ? to?.approach : null) ?? (this.station && this.station.kind !== 'tower' && this.station.kind !== 'info' && this.station.kind !== 'traffic' ? this.station : home?.departure ?? home?.approach ?? null);
  }

  /** Call a few times a second. */
  update(s: Scene): void {
    if (this.mode === 'off') return; const first = !this.s; this.s = s;
    if (first) { this.stage = s.ground ? 'parked' : 'away'; this.since = s.now; this.flown = !s.ground; if (!s.ground) this.told.add('left'); }
    if (s.crashed) { if (this.once('crash')) { this.queue.length = 0; this.answer = null; if (this.station?.kind === 'tower' && this.auto) this.send('atc', `${s.call}, ${this.station.name}. Rescue vehicles are on the way.`); } this.calls = []; this.flush(s); return; }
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
    if (s.ground && (tower || info) && this.surface(s, st)) return;
    if (this.stage === 'parked' && s.on && this.auto && tower && !this.flown && wait > 9 && !this.asked && this.cleared === 'none') this.asked = true;
    if (this.stage === 'rolling' && s.on && tower && this.auto && this.cleared === 'none' && !this.waiting) this.asked = true;
    if ((this.stage === 'parked' || this.stage === 'rolling') && this.asked && s.on && this.cleared !== 'takeoff') this.release(s, s.on);
    if (this.stage === 'away' && s.agl > 130 && (tower || info) && this.once('left') && !this.urgent) {
      if (tower && this.cleared !== 'takeoff' && !this.auto) this.say('you left without a clearance. Next time, call me when you are ready.');
      else if (this.mode !== 'full' || !STATIONS[s.near.id]?.approach) this.say(s.dest && s.dest.airport !== st.field ? `airborne. Turn on course for ${s.dest.airport.name}. Frequency change approved, good flight.` : 'airborne. Turn when ready, and call me when you want to land.', 'Turning on course');
      this.cleared = 'none';
    }
    if (st.kind === 'approach' || st.kind === 'departure') { if (!this.met && ((this.auto && quiet > 8) || this.asked)) { this.met = true; this.asked = false; this.say(`${st.name}, identified. ${s.dest ? `${this.where(s)}. ` : ''}Own navigation, keep clear of the hills.`, 'Own navigation'); } else if (this.met) this.watch(s); return; }
    if (this.stage === 'inbound' || this.stage === 'final') this.receive(s, st, quiet, wait);
    if (this.stage === 'rollout' && s.speed < 18 && this.once(`down ${st.name} ${Math.round(this.since)}`)) { this.say(`${tower && !this.auto && this.cleared !== 'land' ? 'you landed without a clearance. Call me on final next time. ' : ''}${this.cleared === 'land' || info ? 'welcome' : 'Welcome'} to ${st.field.name}.${this.vacate(s)} Call me when you are ready to go again.`, this.exit ? `Vacate via ${this.exit}` : 'Thank you'); }
  }

  /** Which exit to take after landing, if there is a taxiway. */
  private vacate(s: Scene): string {
    const x = s.on && s.foot ? s.foot.spec : null, e = x && exitAhead(x, s.foot!.s, s.on!.flip, s.speed); this.exit = ''; if (!x?.taxi || !e) return ''; const right = x.taxi.side > 0 !== s.on!.flip, w = runwayPoint(x, e.s, x.taxi.side * (x.taxi.hold + 8)); this.exit = taxiway(e.name);
    this.onLead([{ name: `Exit ${e.name}`, ...w }]); return ` Vacate ${right ? 'right' : 'left'} via ${this.exit}.`;
  }

  /** Ground traffic: taxi out, cross other runways, wait at the holding point, and taxi in after landing. True while it has the conversation. */
  private surface(s: Scene, st: Station): boolean {
    const f = s.foot, T = this.taxi, tower = st.kind === 'tower'; if (!f) return false;
    if (s.on && T && !T.may.includes(s.on.runway) && this.once(`entered ${s.on.runway.a.ident} ${Math.round(this.since)}`)) { if (s.on.runway === T.p.runway) { this.taxi = null; this.onLead([]); } if (tower) this.say(`you entered runway ${s.on.ident} without a clearance. Stop there and wait for my call.`, 'Holding position'); return true; }
    if (s.on && (!T || (s.on.runway === T.p.runway && T.phase !== 'line'))) {
      if (T && this.cleared === 'takeoff') { this.taxi = null; this.onLead([]); }
      // Somebody is about to land on the runway you are still standing on.
      if (tower && this.flown && this.stage === 'parked' && this.cleared === 'none' && s.now - this.nagged > 40 && blocked(s.on, s, false) === 'final') { this.nagged = s.now; this.say('vacate the runway, please. Traffic on final.', 'Vacating'); } return false;
    }
    if (this.exit && !s.on && clearOf(f)) {
      this.exit = ''; const p = stand(s.near, s.half ?? 6); this.say(`runway vacated. ${f.kind === 'apron' || f.spec.taxi?.kind !== 'full' ? 'Park where you like on the apron.' : `Taxi to parking via ${taxiway(f.spec.taxi.letter)}.`} Good day.`, 'To parking, good day'); this.onLead(p ? [{ name: 'Parking', lat: p.lat, lon: p.lon }] : []); return true;
    }
    if (!T) {
      if (this.stage === 'rollout') return true; if (this.auto && !this.flown && s.now - this.since > 9) this.asked = true; if (!this.asked) return true; this.asked = false;
      const p = departure(s.near, s.wind.from * DEG), way = route(homeOf(s.near), f, p.flip); if (!way || f.spec !== way.spec) { this.say(`taxi as you like to runway ${p.ident}, and watch for other aircraft.`, `Runway ${p.ident}`); this.told.add('own'); this.met = true; this.taxi = null; return true; }
      this.taxi = { p, route: way, next: 0, phase: 'go', may: [], held: false }; const c = way.crosses[0]; this.say(`${this.met ? '' : `${st.name}, `}${windText(s.wind)}${groundText(s)}. Taxi to holding point runway ${p.ident} via taxiway ${taxiway(way.spec.taxi!.kind === 'full' ? way.via : way.exit.name)}${c ? `, hold short of runway ${c.runway.a.ident}` : ''}.`, `Holding point runway ${p.ident} via ${taxiway(way.spec.taxi!.kind === 'full' ? way.via : way.exit.name)}`);
      this.met = true; this.onLead(way.points.map((q, i) => ({ name: i === way.points.length - 1 ? `Holding point ${p.ident}` : `Taxiway ${way.via}`, lat: q.lat, lon: q.lon }))); return true;
    }
    const X = T.route.spec, t = X.taxi!, c = T.route.crosses[T.next];
    if (c && f.spec === X) {
      const q = Math.abs((f.s - c.s) * c.dy - (f.y - t.side * t.at) * c.ds), ahead = (c.s - f.s) * (T.route.exit.s - f.s) > 0; if (!ahead && q > c.hold) { T.next++; T.held = false; T.may = []; return true; }
      if (ahead && q < c.hold + 130 && !T.may.includes(c.runway)) { const busy = [0, Math.PI].some((d) => blocked(usedEnd(s.near, c.runway, runwayHeading(c.runway) + d), s, false)); if (!busy && (this.auto || this.asked)) { this.asked = false; T.may = [c.runway]; this.say(`cross runway ${c.runway.a.ident}.`, `Crossing runway ${c.runway.a.ident}`); } else if (busy && !T.held) { T.held = true; this.say(`hold short of runway ${c.runway.a.ident}. Traffic on it.`, `Holding short of runway ${c.runway.a.ident}`); } return true; }
    }
    const end = T.route.points[T.route.points.length - 1], near = toward(s, end).d; if (T.phase === 'go') { if (near > 75) return true; T.phase = 'hold'; this.waiting = false; }
    if (T.phase === 'hold') {
      if (this.cleared === 'takeoff' || (!this.auto && !this.asked)) return true; if (this.auto && near > 45 && s.speed > 4 && !this.asked) return true; const why = blocked(T.p, s, false);
      if (why && tower) { if (!this.waiting) { this.waiting = true; this.say(`hold short of runway ${T.p.ident}. ${why === 'runway' ? 'Traffic on the runway.' : 'Traffic on final.'}`, `Holding short of runway ${T.p.ident}`); } return true; }
      this.waiting = false; T.may = [T.p.runway]; if (tower && (T.route.backtrack || this.mode === 'full')) { this.asked = false; T.phase = 'line'; const r = T.p.runway, far = runwayPoint(X, T.p.flip ? r.length - 40 : 40, 0); this.say(`${T.route.backtrack ? 'backtrack' : ''}${T.route.backtrack ? ' ' : ''}runway ${T.p.ident}, line up and wait.`, `Lining up runway ${T.p.ident}`); this.onLead([{ name: `Line up ${T.p.ident}`, ...far }]); return true; }
      this.asked = true; this.release(s, T.p); this.onLead([]); return true;
    }
    if (s.on && s.on.runway === T.p.runway && s.on.ident === T.p.ident && Math.abs(wrapPi(s.hdg - T.p.hdg)) < 25 * DEG && s.speed < 6) { this.taxi = null; this.onLead([]); this.asked = true; return false; }
    return true;
  }

  /** Take-off clearance, once nobody is in the way. */
  private release(s: Scene, p: Approach): void {
    const st = this.station!, why = blocked(p, s, false); if (st.kind === 'info') { this.asked = false; this.cleared = 'takeoff'; this.say(`${windText(s.wind)}. ${why ? 'Traffic reported near the runway.' : 'No reported traffic.'} Take off at your discretion.`, `Taking off runway ${p.ident}`); return; }
    if (why) { if (!this.waiting) { this.waiting = true; this.say(`hold position. ${why === 'runway' ? 'Traffic on the runway.' : 'Traffic on final.'}`, 'Holding position'); } return; }
    this.asked = this.waiting = false; if (this.exit) { this.exit = ''; this.onLead([]); } this.cleared = 'takeoff'; this.say(`${this.met ? '' : `${st.name}, `}${windText(s.wind)}${this.taxi ? '' : groundText(s)}, runway ${p.ident}, cleared for take-off.`, `Cleared for take-off runway ${p.ident}`); this.met = true;
  }

  /** First contact, then the landing clearance, or a go-around if someone is still on the runway. */
  private receive(s: Scene, st: Station, quiet: number, wait: number): void {
    if (this.urgent) { if (this.stage === 'final' && this.cleared !== 'land') { this.met = true; this.asked = this.waiting = false; this.cleared = 'land'; this.say(`${windText(s.wind)}${groundText(s)}, runway ${s.dest!.ident}, cleared to land. Rescue vehicles are beside the runway.`, `Cleared to land runway ${s.dest!.ident}`); } return; }
    const p = s.dest!, out = onPath(p, s.lat, s.lon, s.h).out, tower = st.kind === 'tower';
    if (!this.met) { if ((this.auto && quiet > (this.stage === 'final' ? 3 : 8)) || this.asked) { this.met = true; this.asked = false; this.since = s.now; this.say(`${st.name}. Runway ${p.ident} in use, ${windText(s.wind)}${groundText(s)}. ${this.stage === 'final' ? 'Continue approach.' : 'Report final.'}`, this.stage === 'final' ? `Continue approach runway ${p.ident}` : `Runway ${p.ident}, will report final`); } return; }
    if (this.stage !== 'final' || !tower) { if (this.stage === 'final' && (this.asked || (this.auto && wait > 9)) && this.cleared !== 'land') { this.asked = false; this.cleared = 'land'; this.say(`${blocked(p, s, true) ? 'traffic reported near the runway' : 'runway is free'}, ${windText(s.wind)}. Land at your discretion.`, `Landing runway ${p.ident}`); } return; }
    const why = blocked(p, s, true);
    if (why === 'runway' && out < 700 && out > 0) { if (this.once('around')) { this.cleared = 'none'; this.waiting = true; this.say('go around. I say again, go around. Traffic on the runway.', 'Going around'); } return; }
    if (this.cleared === 'land' || this.told.has('around')) return; if (!this.asked && !(this.auto && wait > 9)) return; this.asked = true;
    if (why === 'final' && out > 4500 && this.crowd(p, s) < 1700 && this.once(`orbit ${Math.round(this.since)}`)) { this.waiting = true; this.say(`you are number two and close behind the traffic ahead. Make one full turn to the ${p.airport.runways[0].b.ident.endsWith('L') ? 'left' : 'right'} for spacing, then report final again.`, 'One full turn for spacing'); return; }
    if (why) { if (!this.waiting) { this.waiting = true; this.say(why === 'final' ? 'continue approach, you are number two. Traffic ahead on final.' : 'continue approach. Traffic on the runway.', 'Continue approach'); } return; }
    this.cleared = 'land'; this.asked = this.waiting = false; this.say(`${windText(s.wind)}, runway ${p.ident}, cleared to land.`, `Cleared to land runway ${p.ident}`);
  }

  /** Metres to the closest aircraft ahead on final. */
  private crowd(p: Approach, s: Scene): number { const mine = onPath(p, s.lat, s.lon, s.h).out; return s.others.reduce((m, o) => { const at = onPath(p, o.lat, o.lon, o.h); return o.ground || at.out > mine || at.out < 0 || Math.abs(at.side) > Math.max(150, at.out * 0.15) ? m : Math.min(m, mine - at.out); }, Infinity); }
  /** What the tower tells somebody else. Only heard on its own frequency, and never on top of a call to you. */
  overhear(name: string, text: string, field: Airport): void { const st = this.station; if (this.mode === 'off' || !this.s || this.dark || st?.kind !== 'tower' || st.field !== field || this.queue.length || this.answer || this.s.now < this.free || this.urgent) return; this.queue.push({ m: { who: 'other', from: st.name, text: `${name}, ${text}` } }); }
  /** Declares an emergency: straight to the closest runway that is long enough, ahead of everyone. */
  private mayday(s: Scene): void {
    const p = s.safe ?? null, st = this.station!; this.urgent = true; this.asked = this.waiting = false; this.cleared = 'none'; this.told.delete('around'); this.queue = this.queue.filter((q) => q.m.who === 'pilot'); if (p) this.onLand(p.airport);
    if (st.kind === 'traffic') { this.send('hint', `No tower here, but other pilots heard you.${p ? ` ${p.airport.name} is the closest long runway.` : ''}`); this.urgent = false; return; } this.met = true;
    if (!p) { this.say('mayday received. Land where you can, we are sending help.', 'Landing where I can'); return; } const w = toward(s, p); this.say(`mayday received. ${p.airport.name}, runway ${p.ident}, is ${miles(w.d)}, heading ${three(w.b / DEG)}. ${windText(s.wind).replace(/^w/, 'W')}. All other traffic is being kept clear. Rescue vehicles are standing by.`, `Runway ${p.ident}, heading ${three(w.b / DEG)}`);
  }

  private where(s: Scene): string { const w = toward(s, s.dest!); return `${s.dest!.airport.name} is ${miles(w.d)}, heading ${three(w.b / DEG)}`; }
  /** Radar service on the way: other aircraft close by, and a nudge when you have turned away from where you are going. */
  private watch(s: Scene): void {
    if (this.answer || this.queue.length || s.now < this.free || this.next) return;
    for (const o of s.others) { const w = toward(s, o), up = o.h - s.h; if (o.ground || w.d < 300 || w.d > 6000 || Math.abs(up) > 450 || s.now - (this.spoke.get(o.id) ?? -1e9) < 90) continue; this.spoke.set(o.id, s.now); const ft = Math.round((Math.abs(up) * FT) / 100) * 100; this.say(`traffic, ${clockOf(wrapPi(w.b - s.hdg))} o'clock, ${miles(w.d)}, ${ft < 200 ? 'same height' : `${feet(ft)} ft ${up > 0 ? 'above' : 'below'}`}.`, 'Looking'); return; }
    if (s.storm && s.storm.km < 14 && s.now - this.stormed > 150) { this.stormed = s.now; this.say(`thunderstorm ${clockOf(wrapPi(s.storm.bearing - s.hdg))} o'clock, ${miles(s.storm.km * 1000)}. Go around it, do not fly under it.`, 'Keeping clear of the storm'); return; }
    if (!s.dest) return; const w = toward(s, s.dest), off = Math.abs(wrapPi(w.b - s.hdg)); if (off < 45 * DEG || w.d < 9000) { this.strayed = s.now; return; }
    if (s.now - this.strayed > 25) { this.strayed = s.now + 60; this.say(`${this.where(s)}. It is ${wrapPi(w.b - s.hdg) > 0 ? 'to your right' : 'to your left'}.`, `Heading ${three(w.b / DEG)}`); }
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
    const X = this.taxi; if ((this.stage === 'parked' || this.stage === 'rolling') && !s.on && s.foot && !this.asked && !this.waiting && !traffic) {
      if (!X) { if (!this.exit) add('taxi', `${T}, ${me}, ${s.foot.kind === 'apron' ? 'on the apron' : 'on the taxiway'}, request taxi`); } else if (X.phase === 'hold' && this.cleared !== 'takeoff') add('ready', `${me}, holding point runway ${X.p.ident}, ready for departure`); else if (!this.auto && X.route.crosses[X.next] && !X.may.length) add('cross', `${me}, request crossing runway ${X.route.crosses[X.next].runway.a.ident}`);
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

  /** One voice at a time: the next message waits until the last one has been spoken. */
  private flush(s: Scene, now = false): void {
    if (now && this.queue.length > 1) { const mine = this.queue.pop()!; this.queue.unshift(mine); }
    while (this.queue.length && (now || s.now >= this.free)) { const { m, answer } = this.queue.shift()!; now = false; this.free = s.now + (m.who === 'hint' ? 0.5 : 1.2 + m.text.length * 0.062); if (m.who === 'atc') this.answer = answer ? { ...answer, at: this.free, again: false } : this.answer; this.log.push(m); if (this.log.length > 40) this.log.shift(); this.onMessage(m); }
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
