import './style.css';
import { inject } from '@vercel/analytics';
import { Gauge, RATE, levelOf, needFor, reach, sip, startFuel, timeText, weightText } from './game/fuel.ts';
import { ready, rescue } from './ui/trouble.ts';
import * as THREE from 'three';
import { PHYSICS_HZ, TERRAIN } from './config.ts';
import { DEG, EARTH_A, add, airDensity, clamp, ecefToLla, dot, eulerFrom, lerp, len, llaToEcef, nedBasis, qToMat, qslerp, scale, smoothstep, sub, wrapPi, type Q4, type V3 } from './sim/geo.ts';
import { Aircraft, type Controls, type Impact } from './sim/physics.ts';
import { litBy } from './render/lights.ts';
import { Assist, BACK_BELOW, TAXI_POWER, keyPull } from './sim/assist.ts';
import { Weather, soak } from './sim/weather.ts';
import { fail, freeze, over, partsOf, peck, type Part } from './sim/health.ts';
import { Autopilot, levelFor, skillsOf, slowest, type Course } from './game/autopilot.ts';
import { topBetween } from './game/highground.ts';
import { Bots, type Me } from './game/bots.ts';
import { Lookout, hard, hourOf, touch as touches, type Seen, type Solid } from './game/clash.ts';
import { BULK, GroundCrew, type Item } from './game/ground.ts';
import { Starter } from './game/starter.ts';
import { Faults, PART_NAMES, advice, trouble, warnings } from './game/faults.ts';
import { AutoPanel } from './ui/autopanel.ts';
import { TYPES, typeAt } from './sim/types.ts';
import { restOf } from './sim/physics.ts';
import { FIELDS, runwayHeading, runwayPos, type Airport, type Sight } from './world/airports.ts';
import { flatten, footing, homeOf, onRunway, route as taxiRoute, skinAt, stand, taxiing } from './world/airfield.ts';
import { CONDITION, Film, SEA, wetness } from './sim/surface.ts';
import { Rain } from './render/rain.ts';
import { shared } from './render/shared.ts';
import { WorldView } from './render/world.ts';
import { AircraftModel, prepare } from './render/aircraftModel.ts';
import { Rig } from './render/camera.ts';
import { loadNoise } from './render/noise.ts';
import { Input } from './ui/input.ts';
import { Screens, routeOf } from './ui/screens.ts';
import { Sound } from './ui/audio.ts';
import { Meter } from './ui/meter.ts';
import { FlightMap, fieldOf } from './ui/map.ts';
import { givenUp, goRound, roundDone, roundOn, roundTip, roundTo, type Round } from './game/goaround.ts';
import { GLIDE, Steady, advise, approachLength, approachSpeed, approachTo, before, linedUp, onPath, rate, usedEnd, type Approach, type OnPath, stopped } from './game/landing.ts';
import { Gates } from './render/gates.ts';
import { Effects, type Ground } from './render/effects.ts';
import { Blaze, blastOf } from './render/blaze.ts';
import { Birds, SPECIES, activity, dodgeText, strikeText, type Flock, type Flyer, type Hit } from './game/birds.ts';
import { BirdView, Marks } from './render/birds.ts';
import { liveryFor } from './render/aircraftModel.ts';
import { Options } from './ui/options.ts';
import { MOBILE, PICTURES, firstStep, sharpness } from './game/device.ts';
import { FULL, Keeper, Pacer, STEADY, loadPace, savePace } from './game/pace.ts';
import { daylight, coverageOf, hazeOf, liftOf, loadSettings, saveSettings, sky as skyName, usualTemp, visibility, type Settings } from './game/settings.ts';
import { fetchReport, weatherOf, type Report } from './game/metar.ts';
import { dropFlight, keepFlight, loadFlight } from './game/saved.ts';
import { legFrom, logFlight, spoken } from './game/logbook.ts';
import { FIGURES, Figures, keepBest } from './game/figures.ts';
import { drawDeck, drawPanel, type Readings } from './ui/instruments.ts';
import { Net } from './net/client.ts';
import { Traffic } from './net/traffic.ts';
import { Atc, departure, taxiway, type Lead, type Scene } from './game/atc.ts';
import { Radio } from './ui/radio.ts';
import { Voice } from './ui/voice.ts';

inject({ mode: import.meta.env.PROD ? 'production' : 'development' });

const tunnel = document.querySelector<HTMLElement>('#tunnel')!;
const DT = 1 / PHYSICS_HZ, KT = 0.514444, FT = 3.28084;
const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const query = new URLSearchParams(location.search), bench = Number(query.get('bench') ?? 0);
/** Fixed scenes for measuring, with traffic and ground activity: `?bench=60&spot=city`. Heights are above the ground, or above the cloud base for the cloud. */
const SCENES: Record<string, { lat: number; lon: number; hdg: number; up: number; cloud?: boolean } | { field: string }> = { heathrow: { field: 'EGLL' }, city: { lat: -33.935, lon: 18.44, hdg: -30, up: 260 }, forest: { lat: 47.215, lon: 11.385, hdg: 250, up: 90 }, cloud: { lat: -33.97, lon: 18.5, hdg: 270, up: 350, cloud: true } };
const spot = bench ? SCENES[query.get('spot') ?? ''] : undefined, alone = bench > 0 && !spot && !query.has('traffic');
const touch = matchMedia('(pointer: coarse)').matches || query.has('touch'); document.body.classList.toggle('touch', touch);
const ui = new Screens(), world = new WorldView(canvas), rig = new Rig(), input = new Input(canvas), assist = new Assist(), sound = new Sound(), meter = new Meter(), net = new Net(), traffic = new Traffic();
const lever = document.querySelector<HTMLElement>('.lever')!; input.bindTouch(document.querySelector<HTMLElement>('.stick')!, lever, document.querySelector<HTMLElement>('.acts')!);
type Mode = 'start' | 'flying' | 'paused';
const atc = new Atc(), voice = new Voice(), radio = new Radio(atc, !touch && innerWidth >= 740);

const figures = new Figures();
let mode: Mode = 'start', airport: Airport = ui.choice.airport, ac!: Aircraft, prevPos: V3 = [0, 0, 0], prevQ: Q4 = [1, 0, 0, 0], acc = 0, last = 0, frameNo = 0, bump = 0, showStats = bench > 0 || query.has('stats');
const groundAt = (lat: number, lon: number) => world.terrain.heightAt(lat, lon) ?? flatten(lat, lon, airport.runways[0].a.elev);
const weather = new Weather({ fromDeg: 160, speedKt: 8, gust: 0.35, seed: 7 }, groundAt);
/** Sea or a lake, but never the levelled ground around a runway: a picture of water there is only a pond in the grass. */
const openWater = (la: number, lo: number): boolean => world.terrain.waterAt(la, lo) && flatten(la, lo, -1000) < -500;
const film = new Film(), place = { ground: groundAt, paved: (la: number, lo: number) => footing(la, lo) !== null, skin: (la: number, lo: number) => { const s = skinAt(la, lo, film.mm); return settings.ditch && !s.paved && openWater(la, lo) ? SEA : s; }, air: weather.air.bind(weather) };
let model = new AircraftModel(ui.choice.kind, ui.choice.livery, true), kind = ui.choice.kind; world.addAircraft(model); world.scene.add(traffic.group);
const panel = document.createElement('canvas'); panel.width = 1024; panel.height = 420; const pctx = panel.getContext('2d', { willReadFrequently: true })! /* Drawn by the processor. Copying it from the graphics chip made that wait, up to 15 ms a picture. */, ptex = new THREE.CanvasTexture(panel); ptex.colorSpace = THREE.SRGBColorSpace; ptex.generateMipmaps = false; ptex.minFilter = THREE.LinearFilter; model.addPanel(ptex);
const map = new FlightMap(), gates = new Gates(), fx = new Effects(), blaze = new Blaze(), birds = new Birds(), birdView = new BirdView(), marks = new Marks(), rain = new Rain(); world.scene.add(gates.mesh, fx.mesh, blaze.mesh, blaze.group, birdView.mesh, rain.mesh);
/** Time, weather and aids. Settings the player has not touched follow the airfield and its runway. */
const settings = loadSettings(); let runwayWind = 0, bakedAt = 0;
const auto = new Autopilot(), autoStrip = new AutoPanel(), bots = new Bots(), faults = new Faults();
/** Everyone else in this sky: real pilots and the computer ones at the airfield. */
const everyone = () => (bots.others.size ? { others: new Map([...net.others, ...bots.others]) } : net);
/** The airfield's own weather report, when you asked for it. It is read once for each start, so the wind never jumps in flight. */
let report: Report | null = null, asked = ''; const reports = new Map<string, { report: Report; got: number }>(), air = (): Settings => weatherOf(settings, report);
function observe(a: Airport): void {
  asked = settings.live ? a.id : ''; const have = asked ? reports.get(a.id) : undefined, tell = () => options.note(!asked ? '' : report ? `Reported at ${a.name}, ${new Date(report.at).toISOString().slice(11, 16)} UTC. Moving a weather slider switches this off.` : `No report from ${a.name} right now, so your own weather stays.`);
  report = have && Date.now() - have.got < 300_000 ? have.report : null; if (!asked || report) { tell(); return; } options.note(`Asking for the weather at ${a.name}`);
  void fetchReport(a.id).then((r) => { if (asked !== a.id) return; report = r; tell(); if (!r) return; reports.set(a.id, { report: r, got: Date.now() }); applySky(); options.draw(); if (parkedAt && !trip.airborne && ac.t.tas < 1) showWay(a, parkedAt); });
}
function applySky(done = true): void {
  const elev = airport.runways[0].a.elev, hour = settings.hour ?? airport.hour, base = air().base ?? airport.cloudBase; world.sky(hour, base, coverageOf(air()), hazeOf(air()), air().storm >= 0.05, air().fog, elev);
  Object.assign(weather.set, { speedKt: air().wind, gust: air().bumps, fromDeg: air().from ?? runwayWind, storm: air().storm, lift: liftOf(air(), hour), base, field: elev, warm: air().temp ?? usualTemp(airport.runways[0].a.lat, elev, hour) }); bots.on = settings.traffic; bots.crowd = settings.busy ? 'busy' : 'quiet'; faults.set(settings.faults); if (ac) ac.wears = settings.damage;
  if (mode === 'start') film.settle(air().rain); if (!settings.fields) ui.fields([], () => {}); if (ac && (done || performance.now() - bakedAt > 300)) { bakedAt = performance.now(); world.bakeReflections(add(ac.s.pos, scale(ac.t.ned.d, -3)), Date.now() / 1000); }
}
const options = new Options(settings, () => ({ hour: airport.hour, base: airport.cloudBase, lat: airport.runways[0].a.lat, from: Math.round(runwayWind / 5) * 5 % 360, temp: usualTemp(airport.runways[0].a.lat, airport.runways[0].a.elev, settings.hour ?? airport.hour) }), (_, done) => applySky(done));
options.seen = air; options.onLive = () => observe(airport);
/** Swaps the aircraft being flown, or just its paint when the type is unchanged. */
let paint = ui.choice.livery;
function dress(k: number, livery: number): void { paint = livery; if (k !== kind) { world.removeAircraft(model); model.dispose(); model = new AircraftModel(k, livery, true); model.group.add(marks.group); model.addPanel(ptex); world.addAircraft(model); kind = k; listParts(); } else model.repaint(livery); }

/** Where this flight is going: a sight first if one was chosen, then always a runway, unless the player wants free flight. */
let route: { sight: Sight | null; field: Airport | null; more: Sight[] } = { sight: null, field: null, more: [] }, /** Sights still to come after this one. */ later: Sight[] = [], goal: Sight | null = null, sight: Sight | null = null, dest: Approach | null = null, joined = false, practice = false, /** Coming back round after a missed landing, always to the same runway. */ round: Round | null = null, /** The runway you are trying to land on without having picked one. */ trying: Approach | null = null, quit = 0, stay = -99;
const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** Kilometres. Anything further away is a jump rather than a flight. */
const FAR = 400;
function aim(s: Sight | null, field: Airport | null, quiet = false, more: Sight[] = []): void {
  route = { sight: s, field, more }; sight = s; later = [...more]; dest = field ? approachTo(field, weather.set.fromDeg * DEG) : null; joined = false; round = trying = null; gates.set(sight ? null : dest, ac.type); refocus();
  if (quiet || mode !== 'flying') return; if (!goal) { ui.say(`Free flight. Go anywhere, land anywhere. ${touch ? 'Tap Nearest runway' : 'Press N'} when you want to land.`, 6000); return; }
  const w = toward(goal); if (sight && w.km > FAR) { ui.say(`${sight.name} is ${Math.round(w.km).toLocaleString('en').replaceAll(',', ' ')} km away. Press Start here in the air to go there now.`, 9000); return; }
  ui.say(`${sight ? sight.name : `${dest!.airport.name}, runway ${dest!.ident},`} is ${w.km < 10 ? w.km.toFixed(1) : Math.round(w.km)} km to the ${POINTS[Math.round(w.bearing / 45) % 8]}. ${later.length ? `It is the first of ${later.length + 1} sights.` : sight ? 'Then come back and land.' : 'Land there.'}`, 9000);
}
/** The marker sits on the sight, then where the approach begins, then the runway itself. */
function refocus(): void { goal = sight ?? (dest ? { name: `${dest.airport.name} ${dest.ident}`, ...(joined ? { lat: dest.lat, lon: dest.lon, h: dest.elev } : round ? roundTo(dest, round, ac.type) : before(dest, approachLength(ac.type, dest.airport) * 1.08)) } : null); if (!goal) ui.goal(null); }
function toward(p: { lat: number; lon: number }): { km: number; bearing: number } { const { lat, lon } = ac.t.lla, n = (p.lat - lat) * EARTH_A, x = wrapPi(p.lon - lon) * EARTH_A * Math.cos((lat + p.lat) / 2); return { km: Math.hypot(n, x) / 1000, bearing: ((Math.atan2(x, n) / DEG) + 360) % 360 }; }
map.onGoal = (s, field) => { ui.landed(null); practice = false; aim(field ? null : s, s ? field ?? dest?.airport ?? airport : null); };
const controls: Controls = { aileron: 0, elevator: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, trim: 0 };

/** This flight for the logbook. Skipping ahead starts the aircraft anew but stays the same flight, so it is kept apart from `trip`. */
let leg = legFrom('air');
/** What has happened on this flight, for the coach and the landing report. */
const trip = { airborne: 0, sink: 0, landed: false, topAgl: 0, hits: 0, /** Told how to shorten a long way. */ hint: false, taught: localStorage.getItem('openflight-taught') === '1', done: 0 };

/** Crash effects: seconds of slow motion left, how hard the camera shakes, and whether the card has been shown for this one. */
/** Closes the list of keys, to leave room for what matters now. The / key brings it back. */
const tidy = () => document.body.classList.remove('keys');
let slow = 0, quake = 0, crashed = false, dusty = 0; /** The first touch of water, and what happens a moment later. */ let touched: { sink: number; kt: number } | null = null, soon: { in: number; go: () => void } | null = null; /** Hit somebody in the air, and is still coming down. When the last knock was told, and how long the aircraft stands still. */ let midair = false, knocked = -99, stood = 0;
let touchdown: { fpm: number; side: number; past: number; p: Approach; hits: number; kt: number; from: { lat: number; lon: number } } | null = null; const steady = new Steady(); let lead: Lead[] = [];
/** True airspeed in m/s for a reading in knots. Thin air up high needs more speed for the same reading. */
const trueSpeed = (kt: number, h: number) => (kt * KT) / Math.sqrt(airDensity(h) / 1.225);
/** What the engine uses, how far the planned route is, and the fuel that goes along when a flight is moved on. */
const gauge = new Gauge(), burning = (): number => RATE[settings.burn]; let planned: number | null = null, carry: { fuel: number; used: number } | null = null, spilt = 0, coughed = 1, filling = false, scarce: unknown = null, dripped = 0;
/** A new aircraft with the fuel you asked for. */
const fuelled = (...a: ConstructorParameters<typeof Aircraft>): Aircraft => { const c = new Aircraft(...a); c.s.fuel = carry ? carry.fuel : startFuel(c.type, settings.endless ? 'full' : settings.tanks, planned, burning()); return c; };
type Spot = { lat: number; lon: number }; /** Kilometres along these places, one after the other. */
const wayOf = (from: Spot, stops: (Spot | null | undefined)[]): number => { let at = from, km = 0; for (const s of stops) if (s) { km += apart(at, s); at = s; } return km; };
/** The way of a flight before it starts. Without a place to land it counts the way back, and without anywhere to go there is nothing to count. */
const plan = (a: Airport, s: Sight | null, more: Sight[], field: Airport | null): number | null => (s || field ? Math.max(15, wayOf(middle(a), [s, ...more, middle(field ?? a)])) : null);
function begin(a: Airport, craft: Aircraft, flaps: number, throttle: number, hdg: number, trim = 0): void {
  gauge.reset(craft.s.fuel, carry?.used ?? 0); carry = scarce = null; spilt = dripped = 0; coughed = 1; filling = false; tank(craft); document.body.classList.toggle('dumps', !!craft.type.deck); figures.reset(); parkedAt = landfall = null; observe(a);
  low = null; airport = a; ac = craft; rig.eye = ac.type.eye; rig.size = ac.type.size; rig.room = Math.max(ac.type.size, ac.type.body[0][0] / 6); rig.shape = { nose: ac.type.body[0][0], tail: ac.type.body.at(-1)![0], half: ac.type.wing.half, top: ac.type.fin.z - ac.type.fin.h }; map.forget(); quake = slow = 0; crashed = midair = false; touched = null; soon = null; birds.clear(); marks.clear(); flewFrom = null; drill = null; birdSaid = cautioned = -99; model.group.add(marks.group); blaze.clear(); model.group.visible = true; knocked = -99; stood = 0; auto.off(); bots.clear(); lookout.clear(); crew.clear(); starter.reset(); queued = true; homeField = null; faults.reset(); warned = ''; fuelSaid = craft.s.fuel < (craft.type.fuel ?? 0) * 0.3 ? 1 : 0; hotSaid = false; wasUp = craft.t.up; wasFlaps = flaps; called = 9999; prevPos = ac.s.pos; prevQ = ac.s.q; acc = 0; bump = 0; ui.landed(null);
  Object.assign(input.stick, { roll: 0, pitch: 0, yaw: 0, throttle, flaps, brake: 0, trim }); Object.assign(trip, { airborne: 0, sink: 0, landed: false, topAgl: 0, done: 0, hits: 0, hint: false }); touchdown = null; steady.reset(); skimSaid = -99; atc.reset(ui.choice.atc); radio.clear(); voice.hush(); flown = heard = quit = 0; stay = -99; round = trying = null;
  runwayWind = (hdg / DEG + 366) % 360; assist.reset(craft.type.stab || craft.type.combat ? trim : 0); rig.reset(); input.look.x = input.look.y = 0; const { lat, lon } = ac.t.lla;
  film.settle(air().rain); world.setPlace(a); world.anchor(lat, lon); applySky(); options.draw();
}
/** Where you stand when you start parked, until you start again somewhere else. */
let parkedAt: ReturnType<typeof stand> = null;
/** The way to the runway shows at once, with or without a tower to describe it. */
function showWay(a: Airport, spot: NonNullable<ReturnType<typeof stand>>): void {
  const p = departure(a, weather.set.fromDeg * DEG), way = taxiRoute(homeOf(a), spot, p.flip); if (way) lead = [...way.points.map((q, i) => ({ name: i === way.points.length - 1 ? `Holding point ${p.ident}` : `Taxiway ${way.via}`, lat: q.lat, lon: q.lon })), { name: `Line up ${p.ident}`, ...before(p, -40) }];
}
function spawn(a: Airport, parked = false): void {
  const spot = parked ? stand(a, typeAt(kind).wing.half, typeAt(kind).body[0][0]) : null; if (spot) { const T = typeAt(kind), rest = restOf(T); begin(a, fuelled(spot.lat, spot.lon, groundAt(spot.lat, spot.lon) + rest.height, spot.hdg, 0, rest.pitch, T), T.flapSteps[1] ? 1 : 0, 0, departure(a, (air().from ?? 0) * DEG).hdg);
    parkedAt = spot; if (settings.shut) { ac.off = true; ac.s.rpm = 0; } showWay(a, spot); return; }
  const r = a.runways[0], T = typeAt(kind), rest = restOf(T), back = (a.start ?? a.land) === r.b.ident, hdg = runwayHeading(r) + (back ? Math.PI : 0), k = Math.min(55 + (T.size - 1) * 12, r.length * 0.05) / r.length, t = back ? 1 - k : k;
  const lat = lerp(r.a.lat, r.b.lat, t), lon = lerp(r.a.lon, r.b.lon, t); begin(a, fuelled(lat, lon, flatten(lat, lon, lerp(r.a.elev, r.b.elev, t)) + rest.height, hdg, 0, rest.pitch, T), T.flapSteps[1] ? 1 : 0, 0, hdg);
}
/** Starts in the air, lined up with the runway, about two minutes from landing. */
function onFinal(p: Approach): void {
  const T = typeAt(kind), b = before(p, approachLength(T, p.airport)), high = Math.max(b.h, groundAt(b.lat, b.lon) + 90), craft = fuelled(b.lat, b.lon, high, p.hdg, trueSpeed(approachSpeed(T) * 1.03, high), 0, T), flaps = T.flapSteps[3] ? 2 : 0; craft.t.up = false; const even = craft.settle(-GLIDE, flaps);
  begin(p.airport, craft, flaps, even.throttle, p.hdg, even.trim); practice = true; sight = null; later = []; dest = p; joined = true; round = trying = null; gates.set(p, T); refocus();
}
/** What to do once the ground at a faraway place has loaded. */
let landfall: (() => void) | null = null;
/** Goes to a place far away. The height of the ground there is only known once it has loaded, so the flight waits behind the cover, then starts a little way before the place with room below. */
function visit(g: Sight): void {
  const T = ac.type, hdg = eulerFrom(ac.s.q, ac.t.ned).hdg, back = Math.max(4200, T.cruise * 0.75 * KT * 45), at = { lat: g.lat - (Math.cos(hdg) * back) / EARTH_A, lon: wrapPi(g.lon - (Math.sin(hdg) * back) / (EARTH_A * Math.cos(g.lat))) };
  const start = (over: number, high: number) => { inAir(at.lat, at.lon, hdg, over, high); leg = legFrom('air'); practice = false; aim(g, null, true); };
  start(g.h, 900); cold = true; coldEnd = performance.now() + 20000; document.body.classList.add('cold');
  landfall = () => { const here = groundAt(at.lat, at.lon), top = Math.max(0, here, topBetween(at, g, groundAt)), h = top + 600; start(here, h - here); ui.say(`${g.name} is right ahead`, 6000); };
}
/** Starts in the air at a place, well above the ground, at an easy cruise. */
function inAir(lat: number, lon: number, hdg: number, over = 0, high = 900): void {
  const T = typeAt(kind), kt = Math.max(approachSpeed(T) * 1.3, T.cruise * 0.75), near = closest({ lat, lon })[0], ground = Math.max(over, world.terrain.heightAt(lat, lon) ?? near.runways[0].a.elev);
  const craft = fuelled(lat, lon, ground + high, hdg, trueSpeed(kt, ground + high), 0, T), even = craft.settle(0, 0); begin(near, craft, 0, even.throttle, hdg, even.trim); trip.topAgl = high;
}
const middle = (a: Airport) => { const r = a.runways[0]; return { lat: (r.a.lat + r.b.lat) / 2, lon: (r.a.lon + r.b.lon) / 2 }; }, longest = (a: Airport) => Math.max(...a.runways.map((r) => r.length));
const apart = (p: { lat: number; lon: number }, q: { lat: number; lon: number }) => Math.hypot(p.lat - q.lat, wrapPi(p.lon - q.lon) * Math.cos(p.lat)) * EARTH_A / 1000;
/** Airfields by distance, long enough for this aircraft first. */
const closest = (p: { lat: number; lon: number }): Airport[] => { const T = typeAt(kind), tight = (a: Airport) => (longest(a) < T.run * 1.15 ? 1 : 0); return [...FIELDS].sort((a, b) => tight(a) - tight(b) || apart(p, middle(a)) - apart(p, middle(b))); };
/** One press leads to the closest runway that is long enough. Pressing again offers the next one. In the middle of a landing or a go-around you stay with your airport, unless you press twice. */
function nearestRunway(): void {
  if (dest && !sight && (joined || round) && !ac.t.wheels && flown - stay > 10) { stay = flown; ui.say(`${round ? 'Going around at' : 'You are landing at'} ${dest.airport.name}, runway ${dest.ident}. ${touch ? 'Tap Nearest runway' : 'Press N'} again to go somewhere else instead.`, 6000); return; }
  const list = closest(ac.t.lla).slice(0, 3), at = dest && !sight ? list.indexOf(dest.airport) : -1; practice = false; aim(null, list[(at + 1) % list.length]);
}

/** R always goes back to a runway. T goes back to the approach. Neither ever happens by itself. */
function restart(): void { const { sight: s, field, more } = route; practice = false; planned = plan(airport, s, more, field ?? null); spawn(airport); leg = legFrom(airport.id); aim(s, field ?? null, true, more); go('flying'); }
/** Minutes left to a place at the speed over the ground, or at an easy cruise while you are still slow. */
const minutes = (km: number): number => (km * 1000) / Math.max(Math.hypot(...ac.s.vel), ac.type.cruise * KT * 0.6) / 60;
/** Fuel for a part that is skipped, as if it had been flown. A little always stays. */
function spend(km: number): void { const T = ac.type, went = settings.endless ? 0 : Math.max(0, Math.min((sip(T, burning()) * km * 1000) / (T.cruise * 0.9 * KT), ac.s.fuel - (T.fuel ?? 0) * 0.05)); carry = { fuel: ac.s.fuel - went, used: gauge.used + went }; }
/** Flies the boring part for you: to just before the next sight, or to the start of the approach. Only ever because the player asked. */
function skip(): void {
  if (mode === 'start') return; const s = sight; if (!s || crashed) { if (!dest || joined || trip.landed || crashed) { retryApproach(); return; } const on = auto.on, km = toward(goal ?? dest).km; leg.skipped = true; spend(km); onFinal(dest); practice = false; arrive(on, `Skipped ${Math.round(km)} km. Runway ${dest.ident} is straight ahead.`); return; }
  const w = toward(s), T = ac.type, far = Math.max(4200, T.cruise * 0.75 * KT * 45), b = w.bearing * DEG; if (w.km * 1000 < far * 1.4) { ui.say(`${s.name} is right ahead. Follow the amber marker.`, 5000); return; }
  const at = { lat: s.lat - (Math.cos(b) * far) / EARTH_A, lon: s.lon - (Math.sin(b) * far) / (EARTH_A * Math.cos(s.lat)) }, { field } = route, more = later, on = auto.on, land = Math.max(s.h, topBetween(at, s, groundAt));
  // Below the clouds when there is room, so the place is in sight.
  spend(w.km - far / 1000); inAir(at.lat, at.lon, b, land, Math.max(260, Math.min(T.deck || T.combat ? 600 : 350, (air().base ?? airport.cloudBase) - 180 - land))); leg.skipped = true; practice = false; aim(s, field, true, more); arrive(on, `Skipped ${Math.round(w.km - far / 1000)} km. ${s.name} is straight ahead.`);
}
function arrive(on: boolean, text: string): void { map.toggle(false); go('flying'); ui.say(text, 6000); if (on) requestAnimationFrame(() => requestAnimationFrame(() => { if (mode === 'flying' && !auto.on) { autopilot(); ui.say(text, 6000); } })); }
function retryApproach(): void { leg = legFrom('air'); onFinal(dest ?? approachTo(closest(ac.t.lla)[0], weather.set.fromDeg * DEG)); go('flying'); }

/** Puts you in formation with the closest pilot, or on the runway nearest to them if they are still on the ground. */
function join(): void {
  const o = [...net.others.values()].filter((x) => x.s).sort((a, b) => len(sub(a.pos, ac.s.pos)) - len(sub(b.pos, ac.s.pos)))[0]; if (!o?.s) { ui.say('Nobody else is in this sky yet. Invite copies a link for your friends.', 6000); return; }
  const speed = len(o.s.vel), f = scale(o.s.vel, 1 / Math.max(speed, 1)), T = typeAt(kind); if (o.s.ground || speed < 25) { spawn(closest(o.s)[0]); leg = legFrom(airport.id); aim(null, null, true); ui.say(`${o.name} is still on the ground, so you are at the nearest runway.`, 6000); return; }
  const b = nedBasis(o.s.lat, o.s.lon), hdg = Math.atan2(dot(f, b.e), dot(f, b.n)), gap = 24 * Math.max(T.size, typeAt(o.kind).size), right = add(scale(b.e, Math.cos(hdg)), b.n, -Math.sin(hdg)), l = ecefToLla(add(add(o.pos, right, gap), f, -gap * 1.4));
  const craft = new Aircraft(l.lat, l.lon, l.h + 4, hdg, Math.min(Math.max(speed, trueSpeed(approachSpeed(T) * 1.1, l.h)), trueSpeed(T.cruise, l.h)), 0, T), even = craft.settle(0, 0); begin(closest(l)[0], craft, 0, even.throttle, hdg, even.trim); trip.topAgl = 900; leg = legFrom('air'); practice = false; aim(null, null, true); lookout.company.join(o.id); go('flying'); ui.say(`You are beside ${o.name}. While you fly together you pass through each other, so come as close as you like.`, 7000);
}
/** Copies a link to your sky. From the public sky it opens a private room first. */
function invite(): void {
  let { room } = ui.choice; const fresh = !room; if (!room) { const pick = (s: string) => s[Math.floor(Math.random() * s.length)]; room = [0, 1, 2].map(() => pick('bdfgklmnprstvz') + pick('aeiou')).join(''); ui.joinRoom(room); const c = ui.choice; net.fly(c.name, paint, kind, room); }
  const start = closest(ac.t.lla).find((a) => ui.starts.includes(a)) ?? airport, link = `${location.origin}${location.pathname}?room=${encodeURIComponent(room)}&ap=${start.id}`, said = `${fresh ? `You are now in room ${room}. ` : ''}`;
  navigator.clipboard?.writeText(link).then(() => ui.say(`${said}Link copied. Anyone who opens it flies with you.`, 8000), () => ui.say(`${said}Share this link: ${link}`, 15000)) ?? ui.say(`${said}Share this link: ${link}`, 15000);
}

/** Air traffic control sees the flight as it really is: where you are, the wind, and everyone else in this sky. */
let flown = 0, heard = 0;
function scene(): Scene {
  const t = ac.t, { lat, lon, h } = t.lla, hdg = eulerFrom(ac.s.q, t.ned).hdg, r = t.wheels ? onRunway(lat, lon) : null, near = [...FIELDS].sort((a, b) => apart(t.lla, middle(a)) - apart(t.lla, middle(b)))[0];
  const { sees, safe, storm } = outlook(near), others = [...everyone().others.values()].flatMap((o) => { if (!o.s) return []; const [e, n] = east(o.s); return [{ id: o.id, lat: o.s.lat, lon: o.s.lon, h: o.s.h, speed: Math.hypot(e, n), hdg: Math.atan2(e, n), ground: o.s.ground }]; });
  return { now: flown, call: ui.choice.name || ac.type.name.replace(/^\S+ /, ''), lat, lon, h, agl: t.agl - ac.rest.height, hdg, speed: len(ac.s.vel), ground: t.wheels > 0, crashed, half: ac.type.wing.half, nose: ac.type.body[0][0], foot: t.wheels ? footing(lat, lon) : null, surface: CONDITION[wetness(film.mm)].runway, braking: CONDITION[wetness(film.mm)].braking, on: r ? usedEnd(FIELDS.find((x) => x.id === r.airport)!, r, hdg) : null, near, dest: sight ? null : dest, joined, wind: weather.field(middle(near)), others, sees, safe, storm, birds: flockNear(hdg), trouble: crashed ? null : trouble(ac, settings.hurry && !settings.endless && !t.wheels && levelOf(ac.s.fuel / ac.type.fuel!) === 2), radio: ac.h.electrics, vs: t.vs, kt: t.ias / KT, least: ac.type.deck || ac.type.combat ? slowest(ac.type) : undefined, level: atc.mode === 'tower' ? undefined : levels(hdg, near) };
}
/** Heights a controller can give this aircraft. The land is looked up every few seconds, or as soon as the flight goes somewhere else. */
let given: Scene['level'], givenAt = 0, givenFor: unknown = null;
function levels(hdg: number, near: Airport): Scene['level'] {
  const l = ac.t.lla, T = ac.type, to = goal ?? (sight ? null : dest); if (given && givenFor === to && flown >= givenAt && flown - givenAt < 8) return given; givenAt = flown; givenFor = to;
  const big = !!(T.deck || T.combat), gap = big ? 330 : 170, up = (m: number, step = 100) => Math.ceil((m * FT) / step) * step, base = up(near.runways[0].a.elev + (big ? 1500 : 760), 500), start = dest && before(dest, approachLength(T, dest.airport)), ahead = { lat: l.lat + (Math.cos(hdg) * 9000) / EARTH_A, lon: l.lon + (Math.sin(hdg) * 9000) / (EARTH_A * Math.cos(l.lat)) };
  return (given = { way: to ? levelFor(T, l, to, groundAt, base).alt : undefined, down: start ? up(Math.max(start.h, topBetween(l, start, groundAt) + gap * 0.6)) : base, safe: up(topBetween(l, ahead, groundAt) + gap), top: Math.floor((T.ceiling * 0.94 * FT) / 500) * 500 });
}
/** What the controller sees beyond the aircraft itself: how thick the weather is, the closest storm, and the closest long runway. */
function outlook(near: Airport): Pick<Scene, 'sees' | 'safe' | 'storm'> {
  const l = ac.t.lla, m = middle(near), far = weather.cells.map((c) => ({ c, km: apart(l, c) })).sort((a, b) => a.km - b.km)[0], w = far && toward(far.c);
  return { sees: visibility(air(), Math.max(air().rain, soak(weather.cells, m))), safe: approachTo(closest(l)[0], weather.set.fromDeg * DEG), storm: w ? { km: w.km, bearing: w.bearing * DEG } : null };
}
/** Where the autopilot can go. */
const course = (): Course => ({ goal, runway: sight ? null : dest });
bots.onCall = (name, text, back, desk) => { if (bots.home) atc.overhear(name, text, bots.home, back, desk); };
auto.onOff = (why) => ui.say(why, 6000); auto.onNote = (text) => ui.say(text, 6000);
autoStrip.onPress = (what, by) => { if (what === 'skip') skip(); else if (what === 'off') auto.off('Autopilot off. You have control.'); else if (what === 'land') { const no = auto.land(!auto.landing, ac.type, dest); if (no) ui.say(no, 6000); } else if (what === 'way') { auto.vector = null; auto.follow = !auto.follow; if (!auto.follow) { auto.landing = false; auto.hdg = Math.round(((eulerFrom(ac.s.q, ac.t.ned).hdg / DEG + 360) % 360) / 10) * 10 % 360; } } else auto.change(what, by, ac.type); };
function autopilot(): void {
  if (auto.on) { auto.off('Autopilot off. You have control.'); return; } const no = auto.engage(ac, input.stick, course()); if (no) { ui.say(no, 5000); return; } set0 = input.stick.throttle;
  const S = skillsOf(ac.type)!; ui.say(`Autopilot on. ${S.route && goal ? 'It follows your route' : 'It holds your heading'}, your height${S.speed ? ' and your speed' : '. You set the power, and it adds more when it has to'}. Move the stick to take over.`, 7000);
}
let set0 = 0;
/** The autopilot moves the same stick you have. Moving yours takes over. */
function hands(): typeof input.stick {
  if (!auto.on) return input.keyed && !assist.on ? { ...input.stick, pitch: keyPull(input.stick.pitch, input.stick.yaw, ac) } : input.stick; const k = input.stick, S = skillsOf(ac.type)!; if (Math.abs(k.roll) > 0.3 || Math.abs(k.pitch) > 0.3 || Math.abs(k.yaw) > 0.45 || (k.brake > 0.4 && !ac.t.wheels)) { auto.off('Autopilot off. You have control.'); return k; }
  // With automatic power your lever sets the speed instead.
  if (S.speed) { const by = k.throttle - set0; if (Math.abs(by) > 1e-5 && !auto.landing) auto.brisk = false, auto.kt = clamp(auto.kt + by * 90, slowest(ac.type), ac.type.limits[3] * 0.97); } const flaps = k.flaps, c = course(); const told = settings.obey && atc.mode !== 'off' && !bench; auto.obey(told ? atc.orders : null, told ? atc.mayLand : null, ac, c.runway); auto.update(DT, ac, k, c, groundAt); if (!auto.on) return k; if (S.speed) { k.throttle = set0 = auto.stick.throttle; k.flaps = auto.landing ? auto.stick.flaps : flaps; } else if (auto.lifting || auto.stick.throttle !== k.throttle) k.throttle = auto.stick.throttle; return auto.stick;
}
function control(dt: number): void {
  const on = atc.mode !== 'off' && !bench; if (mode === 'flying' && !cold) { flown += dt; if (on && flown - heard > 0.2) { heard = flown; atc.strict = settings.strict; atc.update(scene()); } } radio.update(on && mode === 'flying');
}
atc.onMessage = (m) => { radio.add(m); if (m.who !== 'hint' && !sound.muted) voice.say(m.text, m.from, m.who === 'pilot'); };
atc.onLead = (l) => { lead = l; }; atc.onLand = (a) => { practice = false; aim(null, a); }; radio.onCall = (id) => atc.press(id); voice.onKey = (talking) => sound.radio(talking);
radio.onVoice = (on) => { voice.on = on; if (!on) voice.hush(); ui.speak(on); };

function go(m: Mode, title = '', detail = ''): void { mode = m; if (m !== 'flying') voice.hush(); input.enabled = m !== 'start'; ui.show(m, title, detail); last = performance.now(); if (m !== 'flying') ui.tag([]); }
/** What every flight needs before it starts, new or continued. */
function board(k: number, livery: number): void {
  const c = ui.choice; voice.on = c.voice; radio.voice(c.voice, voice.ready); document.body.classList.toggle('atc-off', c.atc === 'off'); dress(k, livery); options.toggle(false); sound.start(); net.fly(c.name, livery, k, c.room);
  // The list of keys opens by itself only where there is room beside the flight. The / key shows it anywhere.
  document.body.classList.toggle('keys', !trip.taught && innerWidth >= 1100 && innerHeight >= 720);
}
function fly(): void {
  coldEnd = Math.min(coldEnd, performance.now() + 9000);
  const c = ui.choice; assist.on = c.assist; board(c.kind, c.livery); rig.view = 'chase'; const to = routeOf(c); practice = to.practice; planned = practice ? 20 : plan(c.airport, to.sight, to.more, to.field); if (to.air) { const r = c.airport.runways[0]; inAir(r.a.lat, r.a.lon, runwayHeading(r), r.a.elev); } else spawn(c.airport, c.park && !practice); if (practice) onFinal(approachTo(c.airport, weather.set.fromDeg * DEG)); leg = legFrom(practice || to.air ? 'air' : airport.id); go('flying'); if (!practice) aim(to.sight, to.field, false, to.more);
}
/** Stops the flight until the player goes on. */
function pause(why: string): void { if (mode !== 'flying') return; go('paused', 'Paused', why); keep(); }
/** Keeps the flight in the browser. A wreck is not worth going back to, and a flight that is still loading has nothing new. */
let keptAt = 0;
function keep(): void {
  if (mode === 'start' || bench || cold || crashed || ac.tumble > 0) return; keptAt = performance.now(); const { airborne, sink, landed, topAgl, hits, hint } = trip;
  keepFlight({ v: 1, type: ac.type.id, livery: paint, field: airport.id, craft: ac.save(), stick: { ...input.stick }, assist: assist.save(), auto: auto.on ? auto.save() : null, wind: runwayWind, from: weather.set.fromDeg, sight, later, dest: dest && { field: dest.airport.id, ident: dest.ident, hdg: dest.hdg }, route: { ...route, field: route.field?.id ?? null }, joined, practice, round, view: rig.view, trip: { airborne, sink, landed, topAgl, hits, hint }, leg, used: gauge.used });
}
/** Shows the kept flight on the start screen, by aircraft and closest airfield. */
function offer(): void { const f = loadFlight(); ui.offer(f ? `${TYPES.find((T) => T.id === f.type)!.name.replace(/^\S+ /, '')} near ${FIELDS.reduce((a, b) => (apart(f.craft.t.lla, middle(b)) < apart(f.craft.t.lla, middle(a)) ? b : a)).name}` : ''); }
/** Goes on with the kept flight. The cover stays down until the ground is there, so nobody falls through a hill that is still loading. */
function resumeFlight(): void {
  const f = loadFlight(); if (!f) { offer(); return; } const field = (id: string | null) => FIELDS.find((a) => a.id === id) ?? null, k = TYPES.findIndex((T) => T.id === f.type), { lat, lon, h } = f.craft.t.lla, craft = new Aircraft(lat, lon, h, 0, 0, 0, TYPES[k]);
  const near = f.craft.t.agl < 60; cold = true; coldEnd = performance.now() + (near ? 30000 : 15000); document.body.classList.add('cold'); board(k, f.livery); craft.load(f.craft); carry = { fuel: f.craft.s.fuel, used: f.used ?? 0 };
  begin(field(f.field)!, craft, f.stick.flaps, f.stick.throttle, (f.wind - 6) * DEG, f.stick.trim); if (near) low = f.craft.t.agl; assist.load(f.assist); Object.assign(trip, f.trip); leg = f.leg ?? { from: f.field, secs: f.trip.airborne, skipped: false }; lead = []; if (air().from === null) weather.set.fromDeg = f.from; rig.view = f.view;
  const at = f.dest && field(f.dest.field)!; sight = f.sight; later = f.later; route = { ...f.route, field: field(f.route.field) }; dest = at && usedEnd(at, at.runways.find((r) => r.a.ident === f.dest!.ident || r.b.ident === f.dest!.ident)!, f.dest!.hdg); joined = f.joined; practice = f.practice; round = (dest && !joined && f.round) || null; trying = null; gates.set(sight ? null : dest, ac.type); refocus();
  go('flying'); const no = f.auto && auto.load(f.auto, ac, input.stick, course()); if (auto.on) set0 = input.stick.throttle; ui.say(no ? 'Your flight goes on. The autopilot is off, so you have control.' : auto.on ? 'Your flight goes on, with the autopilot flying.' : 'Your flight goes on. You have control.', 6000);
}
function menu(): void { keep(); dress(ui.choice.kind, ui.choice.livery); map.toggle(false); goal = sight = dest = round = trying = null; later = []; gates.set(null, ac.type); ui.goal(null); rig.view = 'parade'; spawn(ui.choice.airport); ui.teach(''); go('start'); offer(); }

function nearest(): { name: string; km: number; bearing: number } {
  let best = { name: '', km: Infinity, bearing: 0 }; for (const a of FIELDS) { const r = a.runways[0], w = toward({ lat: (r.a.lat + r.b.lat) / 2, lon: (r.a.lon + r.b.lon) / 2 }); if (w.km < best.km) best = { name: a.name, ...w }; } return best;
}
/** Points at the chosen place, and says so when you get there. */
const NEAR = new THREE.Vector3();
function guide(): { name: string; km: number; bearing: number } {
  const t = ac.t;
  if (sight && toward(sight).km < (ac.type.deck || ac.type.combat ? 4.5 : 2.5)) { const was = sight.name; sight = later.shift() ?? null; gates.set(sight ? null : dest, ac.type); refocus(); const w = sight && toward(sight); ui.say(sight && w ? `${was}. Next is ${sight.name}, ${Math.round(w.km)} km to the ${POINTS[Math.round(w.bearing / 45) % 8]}.` : dest ? `${was}. Now head for ${dest.airport.name} and land on runway ${dest.ident}.` : `You reached ${was}.`, 9000); }
  if (dest && !sight && !t.wheels) {
    const at = onPath(dest, t.lla.lat, t.lla.lon, t.lla.h), hdg = eulerFrom(ac.s.q, t.ned).hdg;
    quit = joined && givenUp(at, input.stick.throttle, t.vs) ? quit || flown : 0;
    if (!joined && (round ? roundDone(dest, round, at, hdg, ac.type) : at.out > 400 && linedUp(dest, at, hdg, ac.type))) { joined = true; round = null; if (dest.airport.land) weather.set.fromDeg = (dest.hdg / DEG + 366) % 360; refocus(); }
    else if (joined && (at.out < -dest.runway.length - 250 || Math.abs(at.side) > Math.max(900, at.out * 0.6) || (quit && flown - quit > 1.5))) around(at);
    else if (round && roundOn(dest, round, at, t.lla.h, ac.type)) refocus();
  } else if (!dest && !sight) attempt();
  return goal ? { name: goal.name, ...toward(goal) } : nearest();
}
/** A missed landing never changes the airport: the marker leads straight up, back beside the runway and in again. */
function around(at: OnPath): void {
  joined = false; quit = 0; round = goRound(dest!, at, ac.type, groundAt); refocus(); ui.say(`Going around at ${dest!.airport.name}. ${auto.on ? `The autopilot comes back to runway ${dest!.ident}.` : `Climb straight ahead, then follow the marker back to runway ${dest!.ident}.`}`, 8000);
}
/** In free flight nothing says where you mean to land, so it is read from how you fly: wheels down, slow, low and lined up. If that landing fails, its runway becomes the place to go. */
function attempt(): void {
  const t = ac.t, { lat, lon, h } = t.lla; if (t.wheels || t.up || crashed) { trying = null; return; }
  if (!trying) {
    if (frameNo % 20 || t.agl > 350 || t.vs > 0.5 || t.ias / KT > approachSpeed(ac.type) * 1.5) return; const hdg = eulerFrom(ac.s.q, t.ned).hdg, a = FIELDS.reduce((x, y) => (apart(t.lla, middle(y)) < apart(t.lla, middle(x)) ? y : x));
    for (const r of a.runways) { const p = usedEnd(a, r, hdg), at = onPath(p, lat, lon, h); if (at.out > 0 && at.out < 2500 && at.up < 40 + at.out * 0.1 && Math.abs(at.side) < Math.max(60, at.out * 0.12) && linedUp(p, at, hdg, ac.type)) trying = p; } return;
  }
  const at = onPath(trying, lat, lon, h); quit = givenUp(at, input.stick.throttle, t.vs) ? quit || flown : 0; if (at.out > 3500 || (at.out > 1000 && Math.abs(at.side) > 900)) { trying = null; return; }
  if (at.out < -trying.runway.length - 250 || Math.abs(at.side) > 900 || (quit && flown - quit > 1.5)) { dest = trying; trying = null; practice = false; route = { sight: null, field: dest.airport, more: [] }; gates.set(dest, ac.type); around(at); }
}
/** Where the way down lies, for the approach pointers. */
function ils(): Readings['ils'] {
  if (!dest || !joined || ac.t.wheels) return null; const at = onPath(dest, ac.t.lla.lat, ac.t.lla.lon, ac.t.lla.h); if (at.out < 0) return null;
  return { side: -Math.atan2(at.side, at.out + dest.runway.length) / DEG / 2.5, up: -(Math.atan2(at.up, at.out + dest.aim) / DEG - 3) / 1.1 };
}
/** Signs in the sky over airfields you could land at. */
const SPOTS = FIELDS.map((a) => { const m = middle(a), h = a.runways[0].a.elev + 40; return { a, ...m, pos: llaToEcef(m.lat, m.lon, h) }; });
let labelled = new Set<string>();
function signs(): void {
  if (!settings.fields || mode !== 'flying') { ui.fields([], () => {}); return; } const cam = world.frame.camera, me = ac.t.lla, out: { a: Airport; x: number; y: number; km: number; short: boolean }[] = [];
  for (const s of SPOTS.map((s) => ({ ...s, km: apart(me, s) })).filter((s) => s.km > 2.6 && s.km < 160 && (s.a !== dest?.airport || !!sight)).sort((x, y) => x.km - y.km)) {
    const d = sub(s.pos, rig.pos), p = NEAR.set(d[0], d[1], d[2]).applyMatrix4(cam.matrixWorldInverse); if (p.z > 0) continue; p.applyMatrix4(cam.projectionMatrix); const x = (p.x * 0.5 + 0.5) * innerWidth, y = ui.clear(x, (0.5 - p.y * 0.5) * innerHeight, 80, 58), k = labelled.has(s.a.id) ? 0.86 : 1; // One that is already there may stay a little longer, so it never comes and goes on the edge.
    if (x < 90 * k || x > innerWidth * (1 - rig.beside) - 90 * k || y < ui.headroom + 78 * k || y > innerHeight - 200 * k || out.some((o) => Math.abs(o.x - x) < 190 * k && Math.abs(o.y - y) < 62 * k)) continue; out.push({ a: s.a, x, y, km: s.km, short: longest(s.a) < ac.type.run * 1.15 }); if (out.length > 4) break;
  }
  labelled = new Set(out.map((o) => o.a.id)); ui.fields(out, (a) => { practice = false; aim(null, a); });
}
function marker(): void {
  // On the ground the marker shows the way along the taxiways, one place at a time.
  if (lead.length && mode === 'flying' && ac.t.wheels) {
    const w = toward(lead[0]).km * 1000; if (w < (lead.length > 1 ? 32 : 14) || (lead.length > 1 && toward(lead[1]).km * 1000 < w)) { lead.shift(); ui.goal(null); return; }
    const l = lead[0], d = sub(llaToEcef(l.lat, l.lon, groundAt(l.lat, l.lon) + 5), rig.pos), p = NEAR.set(d[0], d[1], d[2]).applyMatrix4(world.frame.camera.matrixWorldInverse), ahead = p.z < 0, right = p.x > 0; p.applyMatrix4(world.frame.camera.projectionMatrix); const x = (p.x * 0.5 + 0.5) * innerWidth, on = ahead && x > 30 && x < innerWidth * (1 - rig.beside) - 30;
    ui.goal({ name: l.name, km: w / 1000, side: on ? 0 : right ? 1 : -1, x, y: on ? (0.5 - p.y * 0.5) * innerHeight : innerHeight * 0.4 }); return;
  }
  if (!goal || mode !== 'flying') return; const cam = world.frame.camera, h = sight ? (world.terrain.heightAt(goal.lat, goal.lon) ?? goal.h) + 90 : goal.h + (joined ? 25 : 0), d = sub(llaToEcef(goal.lat, goal.lon, h), rig.pos), p = NEAR.set(d[0], d[1], d[2]).applyMatrix4(cam.matrixWorldInverse), ahead = p.z < 0, right = p.x > 0; p.applyMatrix4(cam.projectionMatrix);
  if (joined && toward(goal).km < 1.1) { ui.goal(null); return; }
  const x = (p.x * 0.5 + 0.5) * innerWidth, y = (0.5 - p.y * 0.5) * innerHeight, on = ahead && x > 30 && x < innerWidth * (1 - rig.beside) - 30, w = toward(goal);
  ui.goal({ name: goal.name, km: w.km, min: ac.t.wheels ? 0 : minutes(w.km), side: on ? 0 : right ? 1 : -1, x, y: on ? y : innerHeight * 0.4 });
}

function engine(lever: number): void {
  starter.on = settings.shut && !bench; const was = ac.off; ac.off = starter.update(DT, was, { ground: ac.t.wheels > 0 || ac.t.agl < ac.rest.height + 0.5, speed: Math.hypot(...ac.s.vel), throttle: Math.max(lever, controls.throttle), waiting: queued, crashed }); if (ac.off && !was && !crashed && shutSaid++ < 2) ui.say('Engine off. Add power to start it again.', 4500);
}
function step(): void {
  prevPos = ac.s.pos; prevQ = ac.s.q; const wheels = ac.t.wheels, vs = ac.t.vs;
  assist.taxi = wheels > 0 && taxiing(assist.taxi, ac.t.lla.lat, ac.t.lla.lon, eulerFrom(ac.s.q, ac.t.ned).hdg); if (assist.on && assist.taxi) input.stick.throttle = Math.min(input.stick.throttle, TAXI_POWER); // So it does not leap away once it is on the runway.
  if (bench) pilot(); const k = hands(), manual = !assist.on; if (auto.on) assist.on = true; assist.update(DT, k, ac, controls); if (manual) assist.on = false; engine(k.throttle); ac.step(DT, controls, place); if (ac.h.news.length) broke();
  const fig = bench || crashed ? null : figures.watch(DT, ac); if (fig) { const best = keepBest(ac.type, fig); ui.say(`${FIGURES[fig.id].name}, ${fig.points} points${best ? ', your best yet' : ''}. ${fig.notes.length ? `${fig.notes.join(', ').replace(/^./, (c) => c.toUpperCase())}.` : 'Clean.'}`, 6000); }
  const t = ac.t; if (!t.wheels) { trip.sink = vs; if (!crashed) leg.secs += DT; if (wheels && leg.from === 'ground') leg.from = onRunway(t.lla.lat, t.lla.lon)?.airport ?? 'ground'; if (t.agl > 12) { if (trip.airborne < 3 && trip.airborne + DT >= 3 && leg.from !== 'air') tidy(); trip.airborne += DT; } trip.topAgl = Math.max(trip.topAgl, t.agl); }
  if (t.wheels > wheels) { bump = Math.min(1, Math.abs(trip.sink) * 0.4); if (trip.airborne > 0.5 || Math.abs(trip.sink) > 0.6) sound.hit(Math.abs(trip.sink) / 3 + 0.2); if (trip.sink < -3.05 && !ac.impact) thump(-trip.sink); else if (trip.sink < -0.5 && t.tas > 15) fx.puff(add(ac.s.pos, t.ned.d, ac.type.gear.z), ac.s.vel, scale(t.ned.d, -1), 5, surface(), Math.sqrt(ac.type.size)); }
  if (!t.wheels && t.agl > 30) { trip.hits = ac.hits; touchdown = null; }
  if (t.wheels && trip.airborne > 4) {
    const r = onRunway(t.lla.lat, t.lla.lon), fpm = -trip.sink * 196.85; trip.airborne = 0; trip.landed = true;
    if (r) { const p = usedEnd(FIELDS.find((x) => x.id === r.airport)!, r, eulerFrom(ac.s.q, t.ned).hdg), at = onPath(p, t.lla.lat, t.lla.lon, t.lla.h); touchdown = { fpm, side: at.side, past: -at.out, p, hits: trip.hits, kt: t.ias / KT, from: { lat: t.lla.lat, lon: t.lla.lon } }; if (fpm < 600) { const off = Math.round(Math.abs(at.side)); ui.say(`${Math.round(fpm / 10) * 10} ft/min, ${off < 1 ? 'on the centreline' : `${off} m ${at.side < 0 ? 'left' : 'right'} of the centreline`}`, 5000); } }
    else if (!crashed) ui.say(`Down off the runway at ${Math.round(fpm / 10) * 10} ft/min`, 6000);
  } else if (touchdown && t.wheels > wheels && wheels === 0) touchdown.fpm = Math.max(touchdown.fpm, -trip.sink * 196.85);
  if (touchdown && (stopped(ac) || left())) finish(touchdown);
  if (dest && !sight && !t.wheels && (watched += DT) > 0.2) { watched = 0; const p = onPath(dest, t.lla.lat, t.lla.lon, t.lla.h); if (joined) steady.watch(p, t.ias / KT, eulerFrom(ac.s.q, t.ned).roll, ac.type); else steady.reset(); }
  // A crash is seen, heard and felt, never a stop or a reset. Only the player decides to go back.
  if (ac.impact) { const i = ac.impact; ac.impact = null; if (i.tier === 1) thump(i.sink); else crash(i); }
  if (t.agl > 25) touched = null; if (ac.scrape && !touched && !t.skin) touched = { sink: Math.max(0, -vs), kt: t.ias / KT }; if (ac.afloat && !crashed) afloat();
  if (ac.scrape && ac.scrape.speed > 3 && (dusty += DT) > 0.03) { dusty = 0; const up = scale(t.ned.d, -1), on = surface(); if (on === 'water' && !t.skin && settings.ditch) { fx.plough(ac.scrape.at, ac.s.vel, qToMat(ac.s.q)[1], up, ac.type.size ** 0.7 * clamp(ac.scrape.speed / 32, 0.35, 1.5)); quake = Math.max(quake, 0.3); sound.slosh(ac.scrape.speed / 40); }
    else { if (on === 'runway') fx.sparks(ac.scrape.at, ac.s.vel, up, 5); fx.puff(ac.scrape.at, ac.s.vel, up, 1, on, ac.type.size ** 0.6); quake = Math.max(quake, 0.25); sound.scrape(ac.scrape.speed / 40); } }
  if (frameNo % 15 === 0 && acc < DT) engineWatch(); if ((tended += DT) > 0.25) { tend(tended); tended = 0; }
  if (crashed && !midair && !ac.lost && !ac.afloat && t.agl > 90 && ac.tumble <= 0) { crashed = false; ui.card(null); }
}

let watched = 0, tended = 0, warned = '', wasUp = true, wasFlaps = 0, called = 9999, terrain = false, heavy = 0, lit = 0, nextFlash = 6, bolt = { e: 0, n: 0, shape: 0 };
/** Says what broke and what to do about it, once for each problem. */
function broke(): void {
  for (const part of ac.h.news.splice(0)) { ui.say(advice(part, ac), 10000); quake = Math.max(quake, part === 'birds' || part === 'frame' ? 0.7 : 0.35); if (part === 'birds' || part === 'frame' || part === 'tyre') { sound.knock(); fx.puff(add(ac.s.pos, qToMat(ac.s.q)[0], ac.type.body[0][0]), ac.s.vel, scale(ac.t.ned.d, -1), part === 'birds' ? 14 : 8, 'land', 0.6); } }
}
/** Real birds instead of sudden damage, so you can get out of the way. Not when they are switched off. */
function sendFlock(): boolean { if (!settings.birds || ac.t.agl < 25 || Math.hypot(...ac.s.vel) < 20 || crashed) return false; drill = birds.ahead(flyer(), birdLand); ui.say('Birds are about to cross your way. Climb or turn to miss them.', 6000); return true; }
faults.flock = sendFlock;
/** Breaks one thing now, for practice. */
function practise(part: Part): void { if (mode !== 'flying') return; if (ac.t.wheels && part !== 'tyre' && part !== 'brakes') { ui.say('Take off first, then start it again.', 4000); return; } if (part === 'birds' && sendFlock()) return; fail(ac.h, ac.type, part, Math.random()); }
/** Four times a second: ice, surprises, repairs, warnings and the cockpit voice. */
function tend(dt: number): void {
  const t = ac.t, h = ac.h, S = ac.type, kt = t.ias / KT, wet = Math.max(world.inCloud, 0.8 * soak(weather.cells, t.lla), t.lla.h < weather.set.base! ? 0.75 * air().rain : 0, 0.55 * smoothstep(0.1, 0.6, air().fog) * (t.agl < 200 ? 1 : 0)); freeze(h, S, weather.temp(t.lla.h), wet, input.stick.throttle, dt);
  pumps(dt); if (faults.update(dt, ac)) { marks.clear(); ui.say('Everything is repaired. Ready to go again.', 5000); }
  // The ground ahead of a fast aircraft with its wheels up.
  terrain = false; if (t.up && !crashed && (S.deck || S.combat)) { const { lat, lon, h: alt } = t.lla, b = t.ned, n = dot(ac.s.vel, b.n), e = dot(ac.s.vel, b.e); for (const s of S.deck ? [10, 18, 26] : [3, 5]) { const la = lat + (n * s) / EARTH_A, lo = lon + (e * s) / (EARTH_A * Math.cos(lat)); if ((world.terrain.heightAt(la, lo) ?? -1e4) + 25 > alt + t.vs * s) terrain = true; } }
  const list = alarms(), top = list.filter((w) => w.red).map((w) => w.text).join(), all = list.map((w) => w.text).join(); if (all !== warned) { const fresh = list.find((w) => !warned.includes(w.text)); if (fresh && mode === 'flying') sound.chime(fresh.red && !!top); warned = all; }
  if (S.deck && !crashed) { const ft = Math.max(0, t.agl - ac.rest.height) * FT, mark = [1000, 500, 100, 50, 30, 20, 10].find((m) => ft < m && called > m && ft > m * 0.6); if (mark && t.vs < -0.5 && !t.wheels) voice.call(String(mark)); called = ft; if (terrain) voice.call('Terrain. Pull up'); else if (over(S, kt, t.mach) > 1) voice.call('Overspeed'); }
  if (t.up !== wasUp) { wasUp = t.up; if (S.gear.folds) sound.motor(S.deck ? 2.6 : 1.5, true); } if (input.stick.flaps !== wasFlaps) { wasFlaps = input.stick.flaps; if (S.flapSteps[3] && h.flaps) sound.motor(1.3, false); }
}
const alarms = () => ac.lost || ac.afloat ? [] : [...(terrain ? [{ text: 'Terrain ahead', red: true }] : []), ...warnings(ac, input.stick.flaps).filter((w) => settings.fuelcall || w.text !== 'Fuel low')];
/** Storms you can see and hear: rain under the clouds, lightning, and thunder that arrives late. */
function stormwork(dt: number): number {
  weather.scan(ac.t.lla); const cells = weather.cells; world.storms(cells); const here = soak(cells, ac.t.lla); if (air().storm >= 0.05) world.haze(hazeOf({ ...air(), rain: Math.max(air().rain, here) }));
  if (!cells.length || !dt) { world.flash(0, 1, 0, 0); return here; } lit += dt;
  if (lit > nextFlash) { const c = cells[Math.floor(Math.random() * cells.length)], w = toward(c), a = w.bearing * DEG, r = (c.r / 2600) * (Math.random() - 0.5), km = Math.max(w.km, 0.4); bolt = { e: Math.sin(a) * km + r, n: Math.cos(a) * km + r * 0.6, shape: Math.random() * 90 }; lit = 0; nextFlash = 1.5 + (Math.random() * 26) / cells.length + Math.random() * 5; if (km < 14 && mode === 'flying') setTimeout(() => { if (mode === 'flying') sound.thunder(clamp(1.15 - km / 12, 0.08, 1)); }, Math.min(km / 0.34, 30) * 1000); }
  world.flash(bolt.e, bolt.n, lit < 0.5 ? Math.max(0, 1 - lit * 2.2) * (0.35 + 0.65 * Math.abs(Math.sin(lit * 31))) : 0, bolt.shape); return here;
}
/** The exit that was used, once the aircraft has rolled off the runway onto a taxiway. */
const left = (): string => { const f = ac.t.wheels ? footing(ac.t.lla.lat, ac.t.lla.lon) : null; return f && f.kind !== 'runway' && touchdown && f.spec.field === touchdown.p.airport ? taxiway(f.spec.taxi!.exits.reduce((a, b) => (Math.abs(a.s - f.s) < Math.abs(b.s - f.s) ? a : b)).name) : ''; };
const surface = (): Ground => { const { lat, lon } = ac.t.lla; return footing(lat, lon) ? 'runway' : world.terrain.waterAt(lat, lon) ? 'water' : 'land'; };
/** Tier one: a hard landing. Sparks, a screech and a shake, and you keep rolling. */
/** What the military jet leaves behind it: bent light from the heat, and a faint haze when it works hard without the burner. */
let hazed = 0;
function exhaust(pos: V3, q: Q4, dt: number): void {
  const hot = world.frame.hot, T = ac.type; if (!T.combat || crashed) { hot.at.value.w = 0; return; }
  const back = scale(qToMat(q)[0], -1), from = add(pos, back, 0.78 - T.engine.x), c = rig.pos, n = clamp((ac.s.rpm / 3000 - 0.5) * 2, 0, 1);
  hot.at.value.set(from[0] - c[0], from[1] - c[1], from[2] - c[2], mode === 'start' ? 0 : n * (0.35 + 0.65 * ac.t.burner)); hot.dir.value.set(...back);
  if (dt && ac.t.tas > 20 && n > 0.55 && (hazed += dt) > 0.045) { fx.trail(from, back, (ac.t.tas * hazed) / 2 + 0.6, 0.055 * n * (1 - 0.75 * ac.t.burner)); hazed = 0; }
  // Hard turns squeeze water out of the air: thin lines from the wingtips, then a flicker of cloud over the wing.
  const g = ac.t.g, damp = 1 - smoothstep(3500, 7000, ac.t.lla.h); if (!dt || g < 3.6 || !damp || (misted += dt) < 0.03) return;
  const m = qToMat(q), run = ac.t.tas * misted, thick = clamp((g - 3.6) / 4, 0, 1) * damp, W = T.wing, spot = (x: number, y: number, z: number): V3 => add(add(add(pos, m[0], x), m[1], y), m[2], z); misted = 0;
  for (const s of [-1, 1]) { fx.trail(spot(W.x - W.sweep - 1, W.half * s, W.z), back, run / 2 + 0.4, 0.62 * thick, true); if (g > 5.5) for (let i = 0; i < 4; i++) { const y = 0.9 + Math.random() * 3; fx.vapour(spot(W.x - 0.55 * y - Math.random() * 1.4, y * s, W.z - 0.25), ac.s.vel, 0.55 * clamp((g - 5) / 2, 0, 1)); } }
}
/** Flying just above water stirs it up: two lines run outwards behind the aircraft, and spray hangs in the air. */
const wakes: { at: V3; t: number }[] = []; let stirred = 0, stirring = 0, sprayed = 0;
function stir(dt: number, pos: V3): void {
  const t = ac.t, W = ac.type.wing.half, U = shared.uWake.value, over = settings.wake && mode !== 'start' && t.agl < W * 2.2 + 8 && t.tas > 20 && world.terrain.waterAt(t.lla.lat, t.lla.lon), k = over ? (1 - smoothstep(W * 0.5 + 2, W * 2 + 7, t.agl)) * smoothstep(20, 45, t.tas) : 0;
  stirring += (k - stirring) * Math.min(1, dt * (k > stirring ? 3 : 0.5)); if (stirring < 0.02) { if (wakes.length) { wakes.length = 0; for (const u of U) u.w = -1; shared.uWakeSize.value.y = 0; } return; }
  const back = scale(ac.s.vel, -1 / Math.max(1, len(ac.s.vel))), low = add(add(pos, t.ned.d, t.agl), back, ac.type.size * 0.9); if (k > 0.02 && (stirred += dt) > 0.75) { stirred = 0; wakes.unshift({ at: low, t: flown }); if (wakes.length > 9) wakes.pop(); } while (wakes.length && flown - wakes[wakes.length - 1].t > 8) wakes.pop();
  const c = rig.pos, from = k > 0.02 ? [{ at: low, t: flown }, ...wakes] : wakes; U.forEach((u, i) => { const w = from[i]; if (w) u.set(w.at[0] - c[0], w.at[1] - c[1], w.at[2] - c[2], flown - w.t); else u.w = -1; }); shared.uWakeSize.value.set(W * 0.6, stirring);
  if (dt && k > 0.1 && (sprayed += dt) > 0.03) { sprayed = 0; const side = qToMat(ac.s.q)[1], up = scale(t.ned.d, -1); for (const s of [-1, 1]) fx.mist(add(low, side, s * W * (0.15 + 0.5 * Math.random())), ac.s.vel, up, k, 1.3 * Math.sqrt(W / 5)); }
}
/** The glass gets wet within seconds and takes longer to dry, faster in a strong airflow. */
let damp = 0;
function canopy(dt: number, q: Q4, inside: boolean): void {
  const g = world.frame.glass, b = qToMat(q), fall = shared.uRain.value, run = smoothstep(15, 75, ac.t.tas); damp += (fall - damp) * Math.min(1, dt * (fall > damp ? 0.9 : 0.12 + 0.35 * run));
  g.k.value.set(inside && settings.glass ? 1 : 0, damp, ac.h.ice, run); if (inside) { g.f.value.set(...b[0]); g.r.value.set(...b[1]); g.u.value.set(...scale(b[2], -1)); }
}
let misted = 0, before0 = 0, splashed = 0, skimSaid = 0;
/** Rain, wet ground, spray behind the wheels, windsocks and the landing light. */
function weatherwork(dt: number, pos: V3, q: Q4, inside: boolean): void {
  const wetness1 = Math.max(air().rain, stormwork(dt)); if (dt) film.update(dt, wetness1); const t = ac.t, up = scale(t.ned.d, -1), m = qToMat(q), sp = len(ac.s.vel), S = ac.type, base = air().base ?? airport.cloudBase, camUp = t.lla.h + dot(sub(rig.pos, ac.s.pos), up), g = clamp(wetness1, 0, 1), blow = weather.now();
  world.weather(film.mm, wetness1 * (1 - smoothstep(base - 60, base + 200, camUp)), blow.from, blow.kt); rain.update(dt || 1e-4, rig.pos, up, t.wind, wetness1, base - camUp, inside); sound.rain(mode === 'flying' ? g * (1 - smoothstep(base, base + 300, t.lla.h)) : 0, t.tas, inside);
  const c = sub(pos, rig.pos), nose = add(add(c, m[0], S.body[0][0] + 0.2), m[2], 0.4), low = 1 - smoothstep(120, 400, t.agl), creep = assist.taxi && t.wheels > 0, dip = creep ? 0.16 : 0.09; world.lamp(nose, add(scale(m[0], Math.cos(dip)), m[2], Math.sin(dip)), mode !== 'start' && !crashed && !t.up ? low * (creep ? 0.55 : 1) : 0, creep);
  if (!dt || !t.wheels || !t.skin?.paved || t.skin.water < 0.3 || sp < 9) return; const k = clamp(t.skin.water / 2.5, 0.25, 1) * clamp((sp - 6) / 30, 0, 1), size = S.size ** 0.75;
  if ((splashed += dt) > 0.028) { splashed = 0; for (const y of [-S.gear.y, S.gear.y]) fx.spray(add(add(add(pos, m[0], S.gear.main - 0.5), m[1], y), m[2], S.gear.z - 0.1), ac.s.vel, up, k, size); if (S.gear.nose > 0 && Math.random() < 0.6) fx.spray(add(add(pos, m[0], S.gear.nose - 0.4), m[2], S.gear.noseZ - 0.1), ac.s.vel, up, k * 0.7, size * 0.8); }
  if (t.skim && input.stick.brake > 0.3 && flown - skimSaid > 25) { skimSaid = flown; ui.say('The tyres are riding on water. Brakes will bite again as you slow down', 5000); }
}
/** How fast it feels: the view widens and the ground smears. The view stays steady, because a real fighter is smooth when it is fast. Only the edge of a stall and the speed of sound are felt. */
function rush(dt: number, live: boolean): number {
  const t = ac.t, fast = live && !crashed ? smoothstep(110, 330, t.tas) : 0, sp = len(ac.s.vel); if (dt > 0) rig.push = live ? (sp - before0) / dt / 9.81 : 0; before0 = sp; rig.rush = fast;
  if (ac.type.combat && live && !t.wheels) { bump = Math.max(bump, 0.12 * smoothstep(14, 20, t.alpha / DEG) + 0.06 * smoothstep(0.95, 0.98, t.mach) * (1 - smoothstep(1.02, 1.06, t.mach))); }
  // Close to breaking it shakes, and the harder it pulls the more it shakes.
  const strain = ac.h.strain; if (live && !t.wheels && strain > 0.3) bump = Math.max(bump, 0.35 * smoothstep(0.3, 1, strain)); const load = live && !crashed ? Math.max(0, t.g - 4.3) : 0; heavy += (load - heavy) * Math.min(1, dt / (load > heavy ? 1.1 : 0.5)); tunnel.style.opacity = `${clamp(heavy / 4.5, 0, 0.85).toFixed(3)}`;
  // Fuel that leaks from one wing, or is dumped from both.
  if (dt && live && settings.mist && !t.wheels && ac.s.fuel > 0 && (ac.h.leak || ac.dump) && !ac.lost && !ac.afloat && (dripped += dt) > (MOBILE ? 0.09 : 0.045)) { const m = qToMat(ac.s.q), W = ac.type.wing, v = Math.max(1, len(ac.s.vel)), out = ac.dump ? 0.8 : 0.35; for (const s of ac.dump ? [-1, 1] : [1]) fx.leak(add(add(add(ac.s.pos, m[0], W.x - W.sweep * out - 0.8), m[1], W.half * out * s), m[2], W.z), scale(ac.s.vel, -1 / v), v * dripped + 0.3, clamp(ac.type.size ** 0.6, 0.8, 3), Math.min(9, Math.ceil(((v * dripped) / clamp(ac.type.size ** 0.6, 0.8, 3)) * 1.9)), MOBILE ? 0.5 : 1); dripped = 0; }
  // The engine coughs on the last drops.
  if (live && dt && ac.feed !== coughed) { coughed = ac.feed; if (ac.feed < 1) { sound.cough(clamp(ac.type.size ** 0.4, 0.8, 1.6)); const E = ac.type.engine; fx.fumes(add(ac.s.pos, qToMat(ac.s.q)[0], E.x * (E.kind === 'jet' ? 1 : 0.8)), scale(ac.s.vel, -1 / Math.max(1, len(ac.s.vel))), 1.5, ac.s.vel, MOBILE ? 2 : 4); } }
  // Broken engines and torn skin leave a trail.
  if (dt && live && !t.wheels && !ac.lost && !ac.afloat && Math.min(...ac.h.power) < 0.9) { const m = qToMat(ac.s.q), E = ac.type.engine, pod = E.kind === 'jet' && E.pods ? E.pods : null, side = ac.h.power[0] < ac.h.power[1] ? -1 : 1, run = len(ac.s.vel) * dt; fx.fumes(add(add(ac.s.pos, m[0], pod ? E.x : 0.2), m[1], pod ? pod.y * side : 0), scale(ac.s.vel, -1 / Math.max(1, len(ac.s.vel))), run, ac.s.vel, clamp(Math.round(run / 0.9), 1, 4)); }
  const b = world.frame.blur; b.k.value = settings.blur && dt > 0 ? 0.42 * fast * clamp(0.011 / dt, 0.3, 1.4) : 0; b.from.value = len(sub(ac.s.pos, rig.pos)) + ac.type.size * 5.5; return fast;
}
/** Your choices about fuel, handed to the aircraft. */
function tank(a: Aircraft): void { a.thirst = burning(); a.limp = settings.empty === 'limp'; a.coughs = settings.sputter && !settings.endless; a.fills = settings.refill === 'stop' || (settings.refill === 'field' && !!footing(a.t.lla.lat, a.t.lla.lon)); }
/** Kilometres still to fly to the place where you want to land, or to the last sight. */
const wayLeft = (): number => wayOf(ac.t.lla, [sight, ...later, dest && middle(dest.airport)]);
/** Looks after the tanks a few times a second: the gauge, filling up, and whether the fuel lasts to where you are going. */
function pumps(dt: number): void {
  const T = ac.type, full = T.fuel ?? 0, l = ac.t.lla; if (!full) return; tank(ac); if (settings.endless) { ac.s.fuel = full; ac.dump = false; gauge.reset(full, gauge.used); return; }
  const had = ac.s.fuel, wheels = ac.t.wheels > 0; gauge.update(dt, had, T, burning(), !wheels, ac.spilt - spilt); spilt = ac.spilt; if (crashed || ac.lost || ac.afloat) return;
  const still = ac.t.wheels === 3 && len(ac.s.vel) < 1; if (!still) filling = false; else if (!filling && trip.landed && had < full * 0.95) { filling = true; if (settings.fuelcall && ac.fills) ui.say(`Filling the tanks, about ${Math.ceil((1 - had / full) * 50)} seconds until they are full.`, 5000); else if (settings.fuelcall && settings.refill === 'field') ui.say('There is no fuel here. The tanks fill up at airfields.', 6000); }
  if (!settings.fuelcall || wheels || !goal || scarce === goal || flown < 20 || had <= 0) return; const way = wayLeft(), far = reach(T, had, burning()); if (far > way * 1.05 + 2) return;
  scarce = goal; const near = closest(l)[0]; sound.chime(false); ui.say(`The fuel lasts for about ${Math.round(far)} km, and it is ${Math.round(way)} km to ${dest && sight ? `the end at ${dest.airport.name}` : goal.name}. ${near.name} is ${Math.round(apart(l, middle(near)))} km away.`, 9000);
}
/** One line for the map: how far the fuel goes, and what the way there takes. */
function fuelLine(): { text: string; short: boolean; ring: number | null } | null {
  const T = ac.type; if (!T.fuel || settings.endless) return null; const far = reach(T, ac.s.fuel, burning()), near = Math.max(0, Math.floor(far / 5) * 5), ring = settings.ring ? far : null; if (!goal) return { text: `Fuel for ${near} km`, short: false, ring };
  const way = wayLeft(), kg = needFor(T, way, burning()) - sip(T) * 1800, short = far < way * 1.05 + 2; return { text: short ? `Not enough fuel: it lasts ${near} km, and the way there is ${Math.round(way)} km` : `Fuel for ${near} km. The ${Math.round(way)} km there use ${weightText(kg)} of ${weightText(ac.s.fuel)}`, short, ring };
}
/** Lets fuel go from the wings of an airliner, to be lighter for a landing. */
function dumping(): void {
  const T = ac.type; if (mode !== 'flying') return; if (!T.deck) { ui.say('Only the airliners can dump fuel.', 3500); return; } if (ac.dump) { ac.dump = false; ui.say(`Dumping stopped. ${weightText(ac.s.fuel)} left.`, 4000); return; }
  if (ac.t.wheels) { ui.say('Fuel can only be dumped in the air.', 3500); return; } if (settings.endless) { ui.say('Fuel is endless, so there is nothing to dump. You can change that in the settings.', 5000); return; } if (ac.s.fuel < T.fuel! * 0.26) { ui.say('Only a quarter is left, so nothing is dumped.', 4000); return; }
  ac.dump = true; ui.say(`Dumping fuel to get lighter. It stops by itself with a quarter left, or when you ${touch ? 'tap Dump fuel' : 'press Y'} again.`, 6000);
}
/** Fuel, and engine heat on the fighter. It only ever tells you; nothing stops the game. */
let fuelSaid = 0, hotSaid = false;
function lowFuel(at: number): void {
  const near = nearest(), away = `${near.name} is ${Math.round(near.km)} km away`; if (at === 1) { ui.say(`A quarter of your fuel is left. ${away}`, 7000); return; } sound.chime(true); voice.call(at === 2 ? 'Fuel low' : 'Fuel empty');
  if (at === 3) ui.say(`Out of fuel. ${settings.empty === 'limp' ? `A little power is left. ${away}` : `Glide to a runway${settings.refill === 'never' ? '' : ', the tanks fill up when you stop'}`}`, 8000);
  else ui.say(`Fuel is nearly gone${ac.type.combat ? ', so the afterburner is off' : ''}. ${away}.${settings.hurry && atc.mode !== 'off' && !ac.t.wheels ? ' Tell the tower on the radio, and you may land first.' : ''}`, 8000);
}
function engineWatch(): void {
  const S = ac.type, t = ac.t; if (!S.fuel) return; const left = ac.s.fuel / S.fuel, at = levelOf(left);
  if (left > 0.97 && (fuelSaid || filling)) { if (settings.fuelcall && filling && fuelSaid >= 0) ui.say('Tanks are full again', 4000); fuelSaid = 0; }
  if (at > fuelSaid) { fuelSaid = at; if (settings.fuelcall && !crashed) lowFuel(at); }
  if (t.hot !== hotSaid) { hotSaid = t.hot; ui.say(t.hot ? 'Engine too hot. The afterburner is off until it cools' : 'Engine has cooled. The afterburner is ready', 5000); }
}
function thump(sink: number): void { const up = scale(ac.t.ned.d, -1), at = add(ac.s.pos, ac.t.ned.d, ac.type.gear.z), on = surface(); if (on === 'runway') fx.sparks(at, ac.s.vel, up, 26); fx.puff(at, ac.s.vel, up, 12, on, Math.sqrt(ac.type.size)); sound.screech(); quake = crashed ? 0.3 : 0.7; if (!crashed) ui.say(`Hard landing, ${Math.round(sink * 19.685) * 10} ft/min. Keep rolling, or go round with full power.`, 6000); }
/** Tiers two and three: a wing strike tumbles in dust; a fast hit adds smoke, loose panels and a moment of slow motion. */
function crash(i: Impact, who?: { title: string; text: string; rows: [string, string][] }): void {
  const on = midair && ac.t.agl > 20 ? 'runway' : surface(), size = ac.type.size ** 0.7, base = new THREE.Color(liveryFor(ac.type, ui.choice.livery).base); quake = i.tier === 3 ? 1 : 0.6; sound.hit(1, true);
  const gone = i.tier === 3 && settings.wreck && !(midair && ac.t.agl > 20); if (gone) ruin(i, on === 'water' ? 'water' : 'land', [base.r, base.g, base.b]);
  else if (i.tier === 3) { fx.burst(i.at, i.vel, i.up, on, size, [base.r, base.g, base.b]); if (settings.slowly) slow = 2; sound.boom(); } else { fx.puff(i.at, i.vel, i.up, 22, on, size); if (on === 'runway') fx.sparks(i.at, i.vel, i.up, 30); }
  input.stick.throttle = 0; if (crashed) return; crashed = true; auto.off(); dropFlight(); leg = legFrom('ground'); touchdown = null; const bank = Math.abs(i.bank / DEG), dive = i.angle / DEG;
  const [title, text] = i.steep ? ['Into the hillside', 'The ground rose faster than you climbed. Turn away early, or cross ridges with room to spare.'] : bank > 70 ? ['Upside down', 'Roll level first, then pull up.'] : dive > 20 ? ['The nose was too low', 'Raise the nose and add power before you get close to the ground.'] : bank > 12 ? ['A wing hit first', 'Keep the wings level close to the ground, and finish turning higher up.'] : on === 'water' ? ['Into the water', 'Watch the height reading when there is nothing below to judge by.'] : ['Down too fast', 'Aim for less than 300 ft/min. Add power if you are sinking.'];
  const show = () => ui.card({ title: who?.title ?? title, text: who?.text ?? text, rows: !settings.report ? [] : who?.rows ?? [['Sink rate', `${Math.round(i.sink * 19.685) * 10} ft/min`], ['Airspeed', `${Math.round(i.ias / KT)} kt`], ['Impact angle', `${Math.round(dive)}°`], ['Bank', `${Math.round(bank)}°`]], acts: [['Retry approach', retryApproach], ['Reset to runway', restart]] });
  // First you see what happened, then why.
  if (gone) soon = { in: 2.6, go: show }; else show();
}
/** The end of this aircraft: it burns where it fell, or breaks up on the water and sinks. The view stays with it, and nothing starts again until you say so. */
function ruin(i: Impact, on: 'land' | 'water', paint: [number, number, number]): void {
  const S = ac.type, k = blastOf(S.size, len(i.vel), S.fuel ? ac.s.fuel / S.fuel : 0.6, settings.blast), l = ecefToLla(i.at), at = llaToEcef(l.lat, l.lon, groundAt(l.lat, l.lon)); ac.lose(on, on === 'land' ? add(at, i.up, ac.rest.height) : ac.s.pos); prevPos = ac.s.pos; prevQ = ac.s.q;
  blaze.start({ at, up: i.up, vel: i.vel, size: k, on, smoke: settings.smoke, paint }, groundAt); if (on === 'land') { fx.sparks(i.at, i.vel, i.up, 40); sound.explode(k); } else sound.splash(k); rig.hold = { at, far: Math.max(20 * k + 14, S.size * 13) }; if (settings.slowly) slow = 1.6; ui.teach(''); map.toggle(false);
}
/** Down on the water in one piece: it floats for a while, and there is time to look around. */
function afloat(): void {
  crashed = true; auto.off(); input.stick.throttle = 0; dropFlight(); leg = legFrom('ground'); touchdown = null; const l = ac.t.lla, w = touched ?? { sink: 0, kt: 0 }, at = llaToEcef(l.lat, l.lon, groundAt(l.lat, l.lon)); blaze.start({ at, up: scale(ac.t.ned.d, -1), vel: [0, 0, 0], size: ac.type.size ** 0.8, on: 'water', calm: true, smoke: Math.max(70, settings.smoke), paint: [1, 1, 1] }, groundAt); ui.teach('');
  soon = { in: 2.5, go: () => ui.card({ title: 'Down on the water', text: 'Flat and slow, just as it should be. It floats for most of a minute, so everybody gets out.', rows: settings.report ? [['Speed at first touch', `${Math.round(w.kt)} kt`], ['Sink rate', `${Math.round(w.sink * 19.685) * 10} ft/min`]] : [], acts: [['Retry approach', retryApproach], ['Reset to runway', restart]] }) };
}
/** Fire, smoke and foam in every picture, and the view that stays with a wreck. `dt` is 0 while nothing moves. */
function aftermath(dt: number, real: number): void {
  if (soon && real && (soon.in -= real) < 0) { const { go: f } = soon; soon = null; f(); } if (ac.afloat && !ac.lost) { const l = ac.t.lla, at = llaToEcef(l.lat, l.lon, groundAt(l.lat, l.lon)); blaze.follow(at); if (ac.flood > 0.3 && !rig.hold) rig.hold = { at, far: ac.type.size * 17 }; else if (rig.hold) rig.hold.at = at; }
  blaze.update(dt, rig.pos, scale(ac.t.ned.d, -1), ac.t.wind, shared.uRain.value); const { at, k } = blaze.glow, d = len(sub(at, rig.pos)); if (k > 0.01 && shared.uLamp.value.w < 0.01) world.fire(sub(at, rig.pos), k); sound.crackle(mode === 'flying' ? Math.min(1, k) / (1 + (d / 140) ** 2) : 0, real);
  // It disappears inside the fire, not before.
  model.group.visible = !(ac.lost === 'land' && blaze.age > 0.3);
}

/** Birds around you: where they are, what they hit and who warns you. `drill` is a flock made for practice. */
let flewFrom: V3 | null = null, birdSaid = -99, cautioned = -99, drill: Flock | null = null, looked = 0; const spotted = new Set<number>();
const birdLand = { ground: groundAt, place: (lat: number, lon: number) => ({ water: world.terrain.waterAt(lat, lon), field: Math.min(...FIELDS.map((a) => apart({ lat, lon }, middle(a)))) }) };
const flyer = (): Flyer => ({ T: ac.type, pos: ac.s.pos, was: flewFrom && len(sub(flewFrom, ac.s.pos)) < 400 ? flewFrom : ac.s.pos, q: ac.s.q, vel: ac.s.vel, agl: ac.t.agl });
function flyBirds(dt: number): void {
  birds.light = MOBILE; birds.amount = settings.birds ? settings.flocks : 0; const { dawn, sunset } = daylight(ac.t.lla.lat), hour = settings.hour ?? airport.hour, me = flyer(), done = !!ac.lost || ac.afloat, hits = birds.update(dt, me, birdLand, activity(hour, dawn, sunset, air().rain, air().storm, air().fog), Math.exp(-(((hour - sunset) / 1.2) ** 2))); flewFrom = ac.s.pos; marks.update(dt, shared.uRain.value, rig.view === 'cockpit' && !rig.hold); if (done || bench) return;
  if (hits.length) birdHit(hits); if (drill?.past) { if (!drill.hits) ui.say('You missed them all. Well flown.', 5000); drill = null; }
  if ((looked += dt) > 0.35 && settings.flockcall && !crashed) { looked = 0; const w = birds.watch(me, 11); if (w && !spotted.has(w.flock.id) && (flown - cautioned > 20 || w.flock === drill)) { cautioned = flown; spotted.add(w.flock.id); voice.call('Birds ahead'); sound.chime(false); if (w.flock !== drill) ui.say(dodgeText(w.flock.kind, w.over), 5000); } }
}
/** Birds hit the aircraft. Where they hit decides what breaks. */
function birdHit(hits: Hit[]): void {
  const S = ac.type, up = scale(ac.t.ned.d, -1), wide = Math.max(...S.body.map((b) => b[1])); let told = hits[0], harm = false;
  for (const h of hits) { fx.feathers(h.at, ac.s.vel, up, clamp(Math.round(5 + 5 * Math.sqrt(h.force)), 5, 14), h.kind === 'gull' ? [0.82, 0.83, 0.85] : h.kind === 'goose' ? [0.36, 0.31, 0.26] : [0.07, 0.07, 0.08]); const hurt = settings.strikes && peck(ac.h, S, h.spot, h.side, h.force); if ((hurt && !harm) || (hurt === harm && h.force > told.force)) told = h; harm ||= hurt; if (h.spot === 'glass' && settings.marks) marks.hit(S.eye, h.body[1] / wide, 0.6 + h.force); }
  sound.smack(clamp(0.3 + 0.45 * Math.sqrt(told.force), 0.25, 1), told.spot === 'engine'); quake = Math.max(quake, clamp(0.12 + 0.3 * told.force, 0.12, 0.7)); if (flown - birdSaid > 4 || harm) { birdSaid = flown; ui.say(strikeText(told, harm, S.engine.kind === 'jet' && !!S.engine.pods), 7000); }
}
/** The closest flock ahead, for the tower to mention. */
function flockNear(hdg: number): Scene['birds'] {
  if (!settings.birds || !settings.flockcall || ac.t.agl > 700) return null; let best: NonNullable<Scene['birds']> | null = null; const l = ac.t.lla;
  for (const f of birds.flocks) { const w = ecefToLla(f.at), km = apart(l, w), bearing = Math.atan2(wrapPi(w.lon - l.lon) * Math.cos(l.lat), w.lat - l.lat); if (km > 2.8 || km < 0.5 || Math.abs(wrapPi(bearing - hdg)) > 1.1 || (best && km > best.km)) continue; best = { id: f.id, name: SPECIES[f.kind].name, km, bearing, over: w.h - l.h }; } return best;
}

/** Everybody else, and what happens when you touch them. Slow on the ground both stop, and the flight goes on. Fast, or in the air, it is a crash. */
const lookout = new Lookout();
/** Stops and starts the engine. `queued` is true while you wait for the tower or stand lined up. */
const starter = new Starter(); let queued = false, shutSaid = 0;
/** People and vehicles on the apron, and who comes to help after a crash. */
const crew = new GroundCrew(); let staff: Item[] = [], bumpedAt = -99;
function apron(dt: number): void {
  crew.on = settings.life && settings.traffic; const l = ac.t.lla, near = bots.home && apart(l, middle(bots.home)) < 7 && ac.t.agl < 1500, wheels = ac.t.wheels > 0 || ac.lost === 'land'; staff = near ? crew.update(dt, { gates: bots.gates, pushed: bots.pushed, field: bots.home, me: { lat: l.lat, lon: l.lon, hdg: eulerFrom(ac.s.q, ac.t.ned).hdg, T: ac.type, ground: wheels, speed: Math.hypot(...ac.s.vel) }, trouble: crashed && wheels && !world.terrain.waterAt(l.lat, l.lon) ? { lat: l.lat, lon: l.lon } : bots.wreck }) : [];
  world.life.update(staff, rig.pos, groundAt); if (!wheels || crashed || !settings.clash || Math.hypot(...ac.s.vel) < 0.3) return;
  // Vehicles are solid. People step aside by themselves.
  const me: Solid = { T: ac.type, pos: ac.s.pos, q: ac.s.q, vel: ac.s.vel, ground: true }; for (const i of staff) { const b = BULK[i.kind]; if (!b || i.size < 0.5 || Math.abs(i.lat - l.lat) * EARTH_A > 45) continue; const at = llaToEcef(i.lat, i.lon, groundAt(i.lat, i.lon) + 1.1); if (len(sub(at, me.pos)) > 45) continue; const f = qToNorth(i.hdg), hit = [-1, 0, 1].map((k) => touches(me, add(at, f, k * (b[0] - b[1])), b[1])).find(Boolean); if (!hit) continue; const first = ac.bumped(hit.away, hit.deep, hit.speed); if (!first || flown - bumpedAt < 4) continue; bumpedAt = flown; sound.hit(clamp(hit.speed / 14, 0.2, 0.8)); quake = Math.max(quake, 0.3); input.stick.throttle = 0; ui.say(`You bumped into ${WHAT[i.kind] ?? 'a vehicle'}. ${touch ? 'Hold Reverse' : 'Hold Z'} to back away.`, 5000); }
}
const WHAT: Record<string, string> = { tug: 'the pushback tug', tractor: 'a baggage tractor', cart: 'a baggage cart', loader: 'the baggage belt', stairs: 'the stairs', bus: 'a bus', tender: 'the fire engine', ambulance: 'the ambulance', heli: 'a helicopter' };
/** A direction on the ground here, as a step of one metre. */
const qToNorth = (h: number): V3 => add(scale(ac.t.ned.n, Math.cos(h)), ac.t.ned.e, Math.sin(h));
function watchOut(dt: number): void {
  if (ac.lost || ac.afloat) return;
  const others = everyone().others, me: Solid = { T: ac.type, pos: ac.s.pos, q: ac.s.q, vel: ac.s.vel, ground: ac.t.wheels > 0 }, l = ac.t.lla, all: Seen[] = []; if (!others.size) return;
  // Someone who paused in the air hangs still there, and is nobody's fault.
  for (const o of others.values()) { if (!settings.clash) o.mate = true; else if (o.s && len(sub(o.pos, me.pos)) < 3500 && (o.s.ground || len(o.s.vel) > 20)) all.push({ id: o.id, name: o.name, real: !bots.others.has(o.id), solid: { T: typeAt(o.kind), pos: o.pos, q: o.q, vel: o.s.vel, ground: o.s.ground } }); } if (!settings.clash) return;
  const { news, mates } = lookout.look(me, all, dt, ac.t.agl > 900 && (!homeField || apart(l, middle(homeField)) > 12)); for (const o of others.values()) o.mate = mates.has(o.id);
  for (const { it, hit } of news) {
    const up = scale(ac.t.ned.d, -1), both = me.ground && it.solid.ground; if (!hit) { if (!settings.near || crashed) continue; const at = `Traffic, ${hourOf(me, it.solid.pos, up)} o'clock`, over = dot(sub(it.solid.pos, me.pos), up); voice.call(at); sound.chime(true); ui.say(`${at}. ${both ? 'Slow down or stop.' : over > 15 ? 'Turn away or go down.' : over < -15 ? 'Turn away or climb.' : 'Turn away now.'}`, 4000); continue; }
    if (crashed || !hard(me, it.solid, hit)) {
      const first = ac.bumped(hit.away, hit.deep, hit.speed) || hit.speed > 0.6; bots.hit(it.id, crashed); if (!first || flown - knocked < 5) continue; knocked = flown; sound.hit(clamp(hit.speed / 14, 0.25, 0.9)); sound.scrape(clamp(hit.speed / 14, 0.2, 0.8)); fx.sparks(hit.at, scale(me.vel, 0.5), up, 24); quake = Math.max(quake, 0.4); if (crashed) continue; input.stick.throttle = 0; auto.off();
      ui.say(`You touched ${it.name}. Both aircraft stopped. ${touch ? 'Hold Reverse' : 'Hold Z'} to back away.`, 7000); atc.touched(); continue;
    }
    const inUse = me.ground && !!onRunway(l.lat, l.lon) && !atc.granted, kt = (v: number) => `${Math.round(v / KT)} kt`; midair = !me.ground; bots.hit(it.id, true); lookout.forgive(it.id); crash(ac.struck(hit.at, hit.away, hit.speed), { title: 'You hit another aircraft', text: inUse ? 'The runway was in use. Wait at the holding point until the tower clears you.' : me.ground ? 'Keep your speed down near other aircraft, and stop when one is in your way.' : 'Look where the tower says the traffic is, and keep well away from it.', rows: [['Hit', it.name], ['Speed between you', kt(hit.speed)], ['Airspeed', kt(ac.t.ias)], ['Height', `${Math.max(0, Math.round((ac.t.agl * FT) / 10) * 10)} ft`]] }); return;
  }
}
bots.onFell = (o) => { const d = len(sub(o.pos, rig.pos)), c = new THREE.Color(liveryFor(typeAt(o.kind), o.livery).base); if (!o.s || d > 15000) return; const wet = world.terrain.waterAt(o.s.lat, o.s.lon); if (settings.wreck && d < 6000) { const at = llaToEcef(o.s.lat, o.s.lon, groundAt(o.s.lat, o.s.lon)), k = blastOf(typeAt(o.kind).size, 60, 0.6, settings.blast); blaze.start({ at, up: scale(ac.t.ned.d, -1), vel: scale(o.s.vel, 0.6), size: k, on: wet ? 'water' : 'land', smoke: settings.smoke, paint: [c.r, c.g, c.b] }, groundAt); const near = 1 / (1 + d / 900); if (wet) sound.splash(k, near); else sound.explode(k, near); return; } fx.burst(o.pos, scale(o.s.vel, 0.4), scale(ac.t.ned.d, -1), wet ? 'water' : 'land', 1.5 * typeAt(o.kind).size ** 0.7, [c.r, c.g, c.b]); if (d < 5000) sound.boom(); };

/** Stopped after a landing: show the score beside the flight and finish the route if this was the place. */
function finish({ fpm, side, past, p, hits, kt, from }: NonNullable<typeof touchdown>): void {
  const exit = left(); touchdown = null; const name = p.airport.name, score = rate({ fpm, side, past, knocked: ac.hits > hits, stoppedOn: !!exit || onRunway(ac.t.lla.lat, ac.t.lla.lon) === p.runway, kt, want: approachSpeed(ac.type), steady: steady.share, roll: apart(from, ac.t.lla) * 1000, surface: CONDITION[wetness(film.mm)].runway, exit }, p), key = `${p.airport.id}:${ac.type.id}`;
  let all: Record<string, number> = {}; try { all = JSON.parse(localStorage.getItem('openflight-best') ?? '{}') as Record<string, number>; } catch { /* Start a new list if storage is unreadable. */ } const best = all[key] ?? 0; if (score.points > best) { all[key] = score.points; try { localStorage.setItem('openflight-best', JSON.stringify(all)); } catch { /* Private windows may refuse storage. */ } }
  if (!settings.score) { ui.say(`Landed at ${name}.`, 6000); } else ui.landed({ name: `${name}, runway ${p.ident}`, score, best, fuel: settings.spent && !settings.endless && ac.type.fuel ? `${weightText(gauge.used)}, ${Math.round((ac.s.fuel / ac.type.fuel) * 100)}% left` : '' }, () => { leg = legFrom('air'); onFinal(p); go('flying'); }, () => { map.toggle(true); ui.say('Pick where to fly next on the map', 5000); });
  if (dest?.airport === p.airport) { dest = null; joined = false; gates.set(null, ac.type); } round = trying = null; refocus(); airport = p.airport; steady.reset();
  if (!bench && !crashed) { logFlight({ ...leg, at: Date.now(), type: ac.type.id, to: p.airport.id, score: score.points, sky: skyName(settings) }); leg = legFrom(p.airport.id); gauge.used = 0; keep(); }
}

/** One hint at a time, from standing still to 500 ft. Shown on the first flight only. */
function coach(): void {
  if (!bench && !crashed && !trip.hint && goal && !joined && !ac.t.wheels && ac.t.agl > 250) { trip.hint = true; const { km } = toward(goal), m = minutes(km); if (m >= 3.5) ui.say(`${goal.name} is ${Math.round(km)} km away, about ${spoken(m * 60)}. ${touch ? 'Tap Menu, then Skip ahead or Autopilot.' : 'Press T to skip ahead, or X for the autopilot.'}`, 9000); }
  if (bench || crashed || (auto.on && (skillsOf(ac.type)?.speed || !joined))) { ui.teach(''); return; }
  if (touchdown && ac.t.wheels && Math.hypot(...ac.s.vel) > 4) { ui.teach(touch ? 'Power off and hold Brake' : 'Power off with [Z], then hold [Space] to brake'); return; }
  if (dest && round && !sight && !ac.t.wheels) { const l = ac.t.lla; ui.teach(roundTip(dest, round, onPath(dest, l.lat, l.lon, l.h), ac.type, eulerFrom(ac.s.q, ac.t.ned).hdg, l.h, touch, ac.type.flapSteps[3] ? input.stick.flaps : 0)); return; }
  if (dest && !sight && !ac.t.wheels) { const l = ac.t.lla, at = onPath(dest, l.lat, l.lon, l.h); if (joined ? at.out > -dest.runway.length : trip.topAgl > 150 && toward(dest).km < approachLength(ac.type, dest.airport) / 600) { ui.teach(advise(at, ac.t.ias / KT, ac.t.agl, ac.type, input.stick.flaps, joined, touch, dest.runway.length, settings.frames)); return; } }
  if (trip.taught) { ui.teach(''); return; }
  const t = ac.t, kt = t.ias / KT, s = input.stick;
  if (trip.done) { if (performance.now() - trip.done > 14000) { trip.taught = true; localStorage.setItem('openflight-taught', '1'); tidy(); } ui.teach(touch ? 'You are flying. Follow the amber marker, or tap Map to pick a place.' : 'You are flying. [M] opens the map, [C] changes the view.'); return; }
  if (t.wheels && lead.length && !onRunway(t.lla.lat, t.lla.lon)) { ui.teach(touch ? 'Follow the marker. A little power, and steer with the stick' : 'Follow the marker: a little [Shift] to roll, [Q] and [E] to steer, [Space] to stop, [Z] to back up'); return; }
  if (t.wheels) ui.teach(s.throttle < 0.9 ? (touch ? 'Slide the lever up for full power' : 'Hold [Shift] for full power') : kt < ac.type.rotate ? (touch ? 'Keep it straight with the stick' : 'Keep it straight with [Q] and [E]') : touch ? 'Pull the stick down to lift off' : 'Hold [S] to lift off');
  else if (t.agl < 90) ui.teach(assist.on ? (touch ? 'Climbing. Let go and it holds this attitude' : 'Climbing. Let go of [S] and it holds this attitude') : 'Climbing. Keep the nose just above the horizon');
  else if (s.flaps) ui.teach(touch ? 'Tap Flaps up' : 'Raise the flaps with [V]'); else trip.done = performance.now();
}

/** Repeatable benchmark flight: take off, climb away and weave over fresh scenery. */
let benchT = 0, benchStart: ReturnType<Meter['report']> | null = null;
function pilot(): void {
  benchT += DT; const s = input.stick, t = ac.t; if (spot && 'field' in spot) return; s.throttle = spot ? 0.8 : 1; s.flaps = 0;
  if (t.wheels) { s.pitch = t.ias > (ac.type.rotate + 4) * KT ? 0.5 : 0; s.roll = 0; return; }
  const want = !spot || 'field' in spot ? 850 : spot.cloud ? world.cloudBase + spot.up : t.lla.h - t.agl + spot.up, e = eulerFrom(ac.s.q, t.ned); s.pitch = Math.max(-0.4, Math.min(0.4, (want - t.lla.h) * 0.004 - t.vs * 0.08)); s.roll = Math.max(-0.6, Math.min(0.6, (Math.sin(benchT / 9) * 32 * DEG - e.roll) * 2));
}

function readings(): Readings {
  const t = ac.t, e = eulerFrom(ac.s.q, t.ned), S = ac.type, steps = S.flapSteps, at = input.stick.flaps;
  return { ias: t.ias / KT, alt: t.lla.h * FT, vs: t.vs * 196.85, hdg: e.hdg / DEG, pitch: e.pitch, roll: e.roll, rpm: ac.s.rpm, throttle: input.stick.throttle, flaps: input.stick.flaps, turn: ((ac.s.w[2] * Math.cos(e.roll) + ac.s.w[1] * Math.sin(e.roll)) / DEG), slip: t.slip, agl: Math.max(0, t.agl - ac.rest.height) * FT, stall: t.stall > 0.12 && !t.wheels, brake: input.stick.brake > 0.3, back: !!controls.push, assist: assist.on, limits: S.limits, jet: S.engine.kind === 'jet', flapName: !steps[3] ? 'None' : at === 0 ? 'Up' : at === 3 ? 'Full' : `${steps[at]}°`, trackTo: ac.h.electrics ? guide() : (guide(), null), ils: ac.h.electrics ? ils() : null, warn: alarms(), auto: auto.on ? { alt: auto.alt, kt: skillsOf(S)?.speed ? auto.kt : null, hdg: auto.follow ? null : auto.hdg } : null, dark: !ac.h.electrics, gear: S.gear.folds ? (ac.t.up ? 'Up' : 'Down') : null, fuel: S.fuel ? { share: ac.s.fuel / S.fuel, text: settings.endless ? 'Endless' : timeText(gauge.secs(ac.s.fuel)), level: levelOf(ac.s.fuel / S.fuel), kg: weightText(ac.s.fuel) } : null, fighter: S.combat ? { mach: t.mach, g: t.g, burner: t.burner, hot: t.hot, heat: t.heat } : null };
}

/** East and north speed, for pointing another pilot's symbol on the map. */
function east(s: { lat: number; lon: number; vel: V3 }): [number, number] { const b = nedBasis(s.lat, s.lon); return [dot(s.vel, b.e), dot(s.vel, b.n)]; }

/** The very first view stays covered until there is something to see. A flight started before that begins when the cover lifts. */
let cold = true, coldEnd = 20000;
/** True once ground is drawn with its picture in every direction: sharp close by, coarser towards the horizon. */
function settled(): boolean {
  const { lat, lon } = ac.t.lla; if (low !== null && world.terrain.drawnZoom(lat, lon) < TERRAIN.heightMaxZoom) return false; for (const [km, z] of mode === 'start' ? [[0, 13], [1.5, 12], [5, 11], [18, 8]] : [[0, 11], [2, 10], [8, 8]]) for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, k = km / 6371; if (world.terrain.drawnZoom(lat + Math.cos(a) * k, lon + (Math.sin(a) * k) / Math.cos(lat)) < z) return false; } return true;
}
/** Height above the ground of a continued flight that is close to it. Rough ground can be far off the real height on a mountain, so this waits for the sharpest there is. */
let low: number | null = null;
/** Sets a continued flight down at the height it had, in case the ground was drawn differently when it was kept. */
function setDown(): void { if (low === null) return; const l = ac.t.lla, by = groundAt(l.lat, l.lon) + low - l.h; ac.s.pos = prevPos = add(ac.s.pos, ac.t.ned.d, -by); l.h += by; low = null; }
/** The closest airfield. It changes slowly, so it is looked up once a second. */
let homeField: Airport | null = null; const closestField = (): Airport => { let best = FIELDS[0], d = Infinity; for (const a of FIELDS) { const k = apart(ac.t.lla, middle(a)); if (k < d) { d = k; best = a; } } return best; };
/** The player as the computer traffic sees them: where they are, and which runway is theirs. */
function pilotAt(dt: number): Me {
  const l = ac.t.lla, ground = ac.t.wheels > 0 || ac.lost === 'land', on = ground ? onRunway(l.lat, l.lon) : null, home = bots.home && homeOf(bots.home), q = home && runwayPos(home.runway, l.lat, l.lon), still = ground && !crashed && Math.hypot(...ac.s.vel) < 2.5; stood = still ? stood + dt : 0;
  // Waiting at the holding point counts, but not for ever: someone who walked away must not close the airport.
  const waits = still && !on && stood < 150 && !!home?.taxi && Math.abs(q!.across) < home.taxi.hold + 30 && q!.along > -60 && q!.along < home.runway.length + 60;
  queued = stood < 150 && (!!atc.outbound || (trip.airborne < 3 && (!!on || waits)));
  return { lat: l.lat, lon: l.lon, h: l.h, ground, claim: atc.granted || !!on || (joined && !!dest && onPath(dest, l.lat, l.lon, l.h).out < 5000), runway: on ?? (ground ? atc.outbound ?? (waits ? home!.runway : null) : dest?.runway ?? null), waits, hdg: eulerFrom(ac.s.q, ac.t.ned).hdg, T: ac.type };
}
/** What the card of a crash covers, so the wreck stays in the middle of the rest. */ let hidden = { side: 0, below: 0 };
let judged = 0, judgedAt = 0, readAt = 0, drawnAt = 0, touchedAt = 0, unseen = 0, moved = 0; const pacer = new Pacer(); let keeper = new Keeper(1);
/** Brings everything in line with the picture quality. A phone starts at the load that worked the last time. */
function fit(): void { if (!world.fit(settings.picture) || !MOBILE) return; const steps = sharpness(settings.picture); keeper = new Keeper(steps.length, loadPace(settings.picture) ?? { sharp: firstStep(settings.picture) }); lighten(); }
/** What the player chose for the lights of towns. */
function townlight(): void { const t = world.streets; t.on = settings.lamps && mode !== 'start'; t.bright = 2 ** ((settings.bright - 0.5) * 3); t.many = settings.many; t.range = settings.afar / 0.7; t.late = settings.asleep; t.cars = settings.cars; t.mirror = settings.mirror; t.clouds = settings.skyglow; t.hue = settings.hue; world.city.beacons = settings.lamps && settings.beacons; }
/** Hands the phone's load to everything that can do with less. */
function lighten(): void { const { scenery, ground, models } = keeper.cut; world.terrain.thin(ground); traffic.sparing = true; world.frame.scale(sharpness(settings.picture)[keeper.load.sharp]); world.trees.share = world.city.share = world.streets.share = scenery; traffic.full = models; }
/** The one judge of speed. On a phone it walks down a list of cuts, and there 30 pictures a second are always enough: a phone that saves its battery never gets more. */
function judge(live: boolean, dt: number, m: ReturnType<Meter['report']>): void {
  if (MOBILE) { if (live && !cold && !world.terrain.rush && keeper.judge({ gap: m.gap[0], cpu: m.cpu[0], gpu: world.frame.gpuMs }, STEADY, dt)) { lighten(); savePace(settings.picture, keeper.load); } return; }
  const every = settings.steady ? STEADY : FULL; world.frame.govern(bench && query.has('fixed') ? 1e9 : every, live ? m.gap[0] : 0, m.cpu[0]);
  if (live && !world.terrain.rush) { world.terrain.ease(m.cpu[0], m.gap[0], every); world.city.ease(m.gap[0], world.frame.gpuMs, every); world.trees.ease(m.gap[0], world.frame.gpuMs, every); world.streets.ease(m.gap[0], world.frame.gpuMs, every); }
}
for (const e of ['pointerdown', 'pointermove', 'keydown', 'input', 'resize', 'visibilitychange', 'wheel']) window.addEventListener(e, () => { touchedAt = performance.now(); }, { passive: true, capture: true });
/** Whether anybody moves within so many metres. Those are followed in every picture, and never less than the wheels need to touch them. */
const close = (m: number): boolean => { for (const o of everyone().others.values()) if (o.s && !(o.parked && m > 1000) && Math.abs(o.pos[0] - ac.s.pos[0]) < m && Math.abs(o.pos[1] - ac.s.pos[1]) < m && Math.abs(o.pos[2] - ac.s.pos[2]) < m) return true; return false; };
function tick(now: number): void {
  requestAnimationFrame(tick); if (!pacer.due(now, settings.steady ? STEADY : 0)) return;
  const t0 = performance.now(), gap = now - last, dt = Math.min(gap / 1000, 0.1); last = now; if (dt <= 0) return;
  frameNo++; input.grounded = ac.t.wheels > 0; if (frameNo % 15 === 0) { const b = document.body.classList; b.toggle('aloft', !ac.t.wheels); b.toggle('parked', ac.t.wheels > 0 && Math.hypot(...ac.s.vel) < BACK_BELOW); b.toggle('airbrake', !!ac.type.combat); b.toggle('noflaps', !ac.type.flapSteps[3]); } input.update(mode === 'flying' ? dt : 0); input.keen.steer = settings.steer; input.keen.view = settings.view; input.turn(dt);
  const pace = slow > 0 ? 1 - 0.7 * Math.min(1, slow / 0.7) : 1; if (mode === 'flying' && !cold) { slow = Math.max(0, slow - dt); acc += dt * pace; while (acc >= DT && mode === 'flying') { acc -= DT; step(); } }
  const f = acc / DT, pos = add(prevPos, sub(ac.s.pos, prevPos), f), q = qslerp(prevQ, ac.s.q, f), live = mode === 'flying', inside = rig.view === 'cockpit' && !rig.hold;
  quake *= Math.exp(-dt * 2.2); bump = Math.max(bump * Math.exp(-dt * 9), quake); if (ac.t.stall > 0.12 && !ac.t.wheels) bump = Math.max(bump, 0.3);
  const lit = litBy({ engine: mode !== 'start' && !crashed && !ac.off, taxiing: assist.taxi && ac.t.wheels > 0, height: ac.t.lla.h }); model.pose({ lit, aileron: ac.s.aileron, elevator: ac.s.elevator, rudder: ac.s.rudder, flaps: ac.s.flaps, rpm: live ? ac.s.rpm : mode === 'start' ? 0 : ac.s.rpm * 0.3, dt: mode === 'paused' ? 0 : dt, gear: ac.t.gear, steer: ac.t.wheels ? controls.rudder * 0.4 : 0, up: ac.t.up, burner: live ? ac.t.burner : 0, glow: mode === 'start' ? 0 : clamp((ac.s.rpm / 3000 - 0.4) * 1.8, 0, 1), airbrake: ac.s.airbrake, collar: smoothstep(0.93, 0.975, ac.t.mach) * (1 - smoothstep(1, 1.045, ac.t.mach)) * (1 - smoothstep(2500, 5500, ac.t.lla.h)), day: world.daylight }); model.cockpit = inside; model.man(mode === 'paused' ? 0 : dt, settings.pilot, { roll: controls.aileron, pitch: controls.elevator, power: controls.throttle, ground: ac.t.wheels > 0, inside }); world.frame.near(inside);
  const fast = rush(live ? dt * pace : 0, live);
  ui.beside = map.cover; rig.beside = rig.hold ? Math.max(map.cover, hidden.side) : map.cover; rig.update(dt, world.frame.camera, pos, q, ac.s.vel, input.look, groundAt, bump * settings.shake * 2); ui.plane = rig.box && mode === 'flying' ? { l: rig.box.l * innerWidth, r: rig.box.r * innerWidth, t: rig.box.t * innerHeight, b: rig.box.b * innerHeight } : null; if (mode !== 'paused') { const up = scale(ac.t.ned.d, -1); fx.update(dt * pace, rig.pos, up, dot(sub(ac.s.pos, rig.pos), up) - ac.t.agl); } world.put(model, pos, q, rig.pos);
  control(dt); marker(); signs(); gates.mesh.visible = !!dest && !sight && settings.frames; if (dest && mode !== 'start') { const l = ac.t.lla; gates.update(rig.pos, joined || sight ? onPath(dest, l.lat, l.lon, l.h).out : 1e9); } if (mode === 'flying' && (map.open || frameNo % 15 === 0)) { const e = eulerFrom(ac.s.q, ac.t.ned), l = ac.t.lla; map.update(now, { lat: l.lat, lon: l.lon, hdg: e.hdg, goal, fuel: map.open ? fuelLine() : null, route: [...(sight ? [sight, ...later] : []), ...(dest ? [...(joined ? [] : [before(dest, approachLength(ac.type) * 1.08)]), dest] : [])], storms: map.open ? weather.cells : [], others: map.open ? [...everyone().others.values()].filter((o) => o.s && !o.parked).map((o) => ({ name: o.name, lat: o.s!.lat, lon: o.s!.lon, hdg: Math.atan2(...east(o.s!)) })) : [] }); }
  if (mode === 'flying' && !cold && !alone) { if (!homeField || frameNo % 60 === 0) homeField = closestField(); moved += dt * pace; if (!MOBILE || moved > 0.07 || close(2500)) { bots.update(moved, homeField, weather.set.fromDeg * DEG, pilotAt(moved), groundAt); moved = 0; } }
  net.animate(now); if (mode === 'flying' && !cold && !alone) { unseen += dt * pace; if (!MOBILE || unseen > 0.08 || close(600)) { watchOut(unseen); unseen = 0; } } if (mode === 'flying' && !cold && !alone) flyBirds(dt * pace); birdView.update(birds.flocks, rig.pos, (2 * Math.tan((world.frame.camera.fov * DEG) / 2)) / Math.max(1, world.frame.size[1])); if (!alone) { if (mode === 'flying' && !cold) apron(dt * pace); else world.life.update(mode === 'start' ? [] : staff, rig.pos, groundAt); } const tags = traffic.update(everyone(), pos, ac.type.wing.half, rig.pos, world.frame.camera, dt);
  if (mode === 'flying' || mode === 'paused') net.send(now, () => ({ lat: ac.t.lla.lat, lon: ac.t.lla.lon, h: ac.t.lla.h, vel: mode === 'paused' ? [0, 0, 0] : ac.s.vel, q: ac.s.q, w: ac.s.w, aileron: ac.s.aileron, elevator: ac.s.elevator, rudder: ac.s.rudder, throttle: input.stick.throttle, flaps: ac.s.flaps / (42 * DEG), ground: ac.t.wheels > 0 }));
  if (live && mode === 'flying') ui.tag(tags); // For every picture, or the names shiver beside the aircraft they belong to.
  if (live && (MOBILE ? now - readAt > 60 : (frameNo & 1) === 0)) { readAt = now; const d = readings(); ui.readings(d, !inside && mode === 'flying'); if (touch) { const at = `${Math.round(input.stick.throttle * 100)}`; if (at !== lever.ariaValueNow) { lever.style.setProperty('--power', input.stick.throttle.toFixed(2)); lever.ariaValueNow = at; lever.ariaValueText = `${at}%`; } } if (inside) { (ac.type.deck ? drawDeck : drawPanel)(pctx, d); ptex.needsUpdate = true; } if (mode === 'flying') { coach(); autoStrip.update(auto, ac.type, sight ? sight.name : dest ? dest.airport.name : '', !!dest && !sight, Math.round(Math.hypot(...ac.s.vel) * 0.36) * 10, !!goal && !joined); } }
  sound.update(ac.s.rpm, input.stick.throttle, ac.t.tas, ac.t.stall > 0.12 && !ac.t.wheels, inside, mode === 'flying', ac.type.engine.kind !== 'jet' ? 0 : ac.type.deck ? 0.55 : 1, live ? ac.t.burner : 0, ac.type.combat ? fast : 0);
  exhaust(pos, q, live ? dt * pace : 0); weatherwork(live ? dt * pace : 0, pos, q, inside); aftermath(live ? dt * pace : 0, live ? dt : 0); stir(live ? dt * pace : 0, pos);
  world.city.on = settings.cities && mode !== 'start'; world.trees.on = settings.trees && mode !== 'start'; world.ridges.on = settings.shades; townlight(); world.city.shades = world.frame.shade = settings.cast; world.frame.rain = rain.mesh.visible; world.frame.flat = settings.flat || (MOBILE && keeper.cut.flat); world.frame.bloomOn = settings.glow; fit(); shared.uClose.value = settings.close ? 1 : 0; canopy(live ? dt * pace : 0, q, inside); // The start screen should load as quickly as it always did.
  // Nothing moves in a paused flight, so a phone rests until you touch something, and looks once a second in case more scenery has come in.
  if (!MOBILE || mode !== 'paused' || now - touchedAt < 700 || now - drawnAt > 1000) { drawnAt = now; world.render(rig.pos, Date.now() / 1000, model, ac.t.agl, [traffic.group, gates.mesh, fx.mesh, blaze.mesh, blaze.group, birdView.mesh, marks.group, rain.mesh]); }
  const cpu = performance.now() - t0; if (mode === 'flying' && gap < 2000) meter.push(gap, cpu);
  if (live && now - keptAt > 5000) keep();
  // Judged by time, not by frames: a slow phone needs help soonest, and 90 of its frames take many seconds.
  judged++; if (now - judgedAt > (MOBILE ? 500 : 1500) && judged >= (MOBILE ? 8 : 12)) { const m = meter.report(Math.min(judged, 90)), dt = (now - judgedAt) / 1000; judged = 0; judgedAt = now; judge(live, Math.min(dt, 3), m); }
  if (frameNo % 20 === 0 || (cold && frameNo % 4 === 0)) { hidden = rig.hold ? ui.covered() : { side: 0, below: 0 }; rig.lift = mode === 'start' ? 0 : rig.hold ? hidden.below / 2 : ui.lift(); document.body.classList.toggle('over', !!rig.hold);
    // The first view lifts its cover once the ground and the hills around it are there, so nobody sees half a mountain.
    if (cold && (now > coldEnd || settled())) { setDown(); landfall?.(); cold = false; document.body.classList.remove('cold'); }
    const ts = world.terrain.stats, bare = world.terrain.drawnZoom(ac.t.lla.lat, ac.t.lla.lon) < 11; world.terrain.rush = cold || bare; const lost = world.terrain.missed > 7; ui.loading((mode === 'flying' ? bare : cold) || lost, lost ? 'No answer from the scenery server. Trying again.' : 'Loading scenery');
    if (showStats) { const m = meter.report(600), i = world.frame.renderer.info; ui.stats(`${m.fps} fps   frame ${m.gap[0]} ms   p99 ${m.gap[2]}   p99.9 ${m.gap[3]}\ncpu ${m.cpu[0]} ms   p99 ${m.cpu[2]}   gpu ${world.frame.gpuMs.toFixed(1)} ms   scale ${Math.round(world.frame.dynamicScale * 100)}%   ${world.frame.size.join(' x ')} = ${Math.round((world.frame.size[0] * world.frame.size[1]) / 1000)}k   ${settings.picture}${MOBILE ? `   cuts ${keeper.load.sharp}/${keeper.load.less}` : ''}\ntiles ${ts.drawn} drawn, ${ts.tiles} held, ${ts.loading} loading   draws ${i.render.calls}   ${Math.round(i.render.triangles / 1000)}k triangles   textures ${i.memory.textures}\npilots ${net.others.size}   down ${((net.stats.inRate * 8) / 1000).toFixed(1)} kbps   up ${((net.stats.outRate * 8) / 1000).toFixed(1)} kbps`); }
  }
  // Getting ready and flying are judged apart, so a slow start can't hide in the average or spoil it.
  if (bench && !benchStart && benchT > 3) { benchStart = meter.report(); meter.reset(); world.frame.gpuLog.length = 0; }
  if (bench && meter.report(1).frames && benchT > bench && !Object.hasOwn(window, 'benchResult')) { const g = Float64Array.from(world.frame.gpuLog).sort(); Object.assign(window, { benchResult: { ...meter.report(), start: benchStart, gpu: [0.5, 0.95, 0.99, 0.999].map((p) => +(g[Math.floor(g.length * p)] ?? 0).toFixed(2)), scale: world.frame.dynamicScale, size: world.frame.size, tiles: world.terrain.stats, km: +(len(sub(ac.s.pos, llaToEcef(airport.runways[0].a.lat, airport.runways[0].a.lon, 0))) / 1000).toFixed(1) } }); }
}

const partPick = document.querySelector<HTMLSelectElement>('#o-part')!, breakBtn = document.querySelector<HTMLButtonElement>('#break')!, listParts = () => { const was = partPick.value; partPick.replaceChildren(...partsOf(typeAt(kind)).map((p) => new Option(PART_NAMES[p], p))); if ([...partPick.options].some((o) => o.value === was)) partPick.value = was; };
breakBtn.addEventListener('click', () => { breakBtn.blur(); if (mode === 'flying') practise(partPick.value as Part); else ui.say('Take off first', 3000); }); listParts();
/** Finds the part of the window the start screen leaves free and puts the parked aircraft in the middle of it. */
const frameParade = () => {
  if (mode !== 'start') return; const box = (s: string) => document.querySelector<HTMLElement>(s)!.getBoundingClientRect(), dock = box('#dock'), column = dock.width < innerWidth * 0.62, open = document.querySelector<HTMLElement>('.pane:not([hidden])') ?? (options.open ? document.querySelector<HTMLElement>('#sky') : null), r = open?.getBoundingClientRect(), beside = !!r && r.width < innerWidth * 0.62;
  rig.aside = (beside ? r.right : column ? dock.right : 0) / innerWidth; rig.below = column ? 0 : Math.max(0, innerHeight - (r && !beside ? r.top : beside ? dock.top : box('#hero > div').top + 10) - 60) / innerHeight;
}; ui.onLayout = frameParade; ui.onSky = (on) => { if (on !== options.open) options.toggle(on); }; options.onClose = () => { if (mode === 'start') ui.pane(''); }; frameParade(); void document.fonts.ready.then(frameParade);
window.addEventListener('resize', () => { world.frame.resize(); frameParade(); });
// On a phone a tap swaps the slim readout for the full instruments, and another swaps back.
for (const id of ['#mini', '#display']) document.querySelector(id)!.addEventListener('click', () => { document.body.classList.toggle('panel'); window.dispatchEvent(new Event('resize')); });
document.querySelector('#show')!.addEventListener('click', () => input.onAction('hud'));
for (const b of document.querySelectorAll<HTMLButtonElement>('#bar [data-act]')) b.addEventListener('click', () => { b.blur(); more(false); input.onAction(b.dataset.act as Parameters<typeof input.onAction>[0]); });
const moreBtn = document.querySelector<HTMLElement>('#more')!, more = (on: boolean) => { document.body.classList.toggle('more', on); moreBtn.setAttribute('aria-expanded', `${on}`); }; moreBtn.addEventListener('click', () => { moreBtn.blur(); more(!document.body.classList.contains('more')); });
document.querySelector('#view')!.addEventListener('pointerdown', () => more(false));
map.onJump = (g) => { const f = fieldOf(g); if (toward(g).km > FAR && f?.name !== g.name) { map.toggle(false); go('flying'); visit(g); return; } const { sight: s, field, more } = route; inAir(g.lat, g.lon, eulerFrom(ac.s.q, ac.t.ned).hdg, g.h); leg = legFrom('air'); practice = false; aim(s === g ? more[0] ?? null : s, f ?? field, true, s === g ? more.slice(1) : more); map.toggle(false); go('flying'); ui.say(`You are above ${g.name}`, 4000); };
// The flight never pauses itself. A hidden tab gets no frames, so only the sound needs switching off. The flight is kept here too, because the tab may never come back.
window.addEventListener('pagehide', keep);
rescue.keep = keep; rescue.lighter = () => { const i = PICTURES.indexOf(settings.picture); if (i > (MOBILE ? 0 : 1)) settings.picture = PICTURES[i - 1]; else if (MOBILE) savePace(settings.picture, { sharp: 9, less: 9 }); saveSettings(settings); };
document.addEventListener('visibilitychange', () => { if (document.hidden) { keep(); sound.update(0, 0, 0, false, false, false); voice.hush(); } });
input.onAction = (a) => {
  if (a === 'pause') { if (mode === 'flying') pause(`${airport.name}. Your aircraft holds its place in the sky.`); else if (mode === 'paused') go('flying'); return; }
  if (a === 'restart') { restart(); return; } if (a === 'approach') { skip(); return; } if (a === 'sky') { map.toggle(false); if (mode === 'start') ui.pane(options.open ? '' : 'sky'); else options.toggle(); return; }
  if (mode !== 'flying') return;
  // The flight is kept, so the start screen offers to continue it.
  if (a === 'leave') { menu(); return; }
  if (a === 'map') { map.toggle(); return; }
  if (a === 'camera' && rig.hold) return; if (a === 'camera') { const v = rig.next(); input.look.x = input.look.y = 0; input.look.zoom = 1; ui.say({ chase: 'Chase view', cockpit: 'Cockpit', free: touch ? 'Free camera: drag to look around' : 'Free camera: drag to look around, scroll to zoom', flyby: 'Fly-by', parade: '' }[v], 2500); }
  else if (a === 'nearest') nearestRunway(); else if (a === 'join') join(); else if (a === 'invite') invite();
  else if (a === 'frames') { settings.frames = !settings.frames; options.sync(); ui.say(settings.frames ? 'Approach frames on' : 'Approach frames off', 2500); }
  else if (a === 'assist') { assist.on = !assist.on; const { stab } = ac.type; if (assist.on) assist.reset(stab || ac.type.combat ? controls.trim : 0); else input.stick.trim = Math.min(1, Math.max(-1, stab ? controls.trim : controls.trim + controls.elevator / 0.45)); ui.say(assist.on ? 'Assist on: it holds your bank and pitch' : 'Assist off: you have the raw controls. Trim with Home and End', 5000); }
  else if (a === 'flapsDown') { if (ac.type.flapSteps[3]) input.stick.flaps = Math.min(3, input.stick.flaps + 1); else ui.say('This aircraft has no flaps', 2500); } else if (a === 'flapsUp') input.stick.flaps = Math.max(0, input.stick.flaps - 1);
  else if (a === 'auto') autopilot(); else if (a === 'dump') dumping(); else if (a === 'heat') { ac.h.heating = !ac.h.heating; ui.say(ac.h.heating ? 'Anti-ice heating on' : 'Anti-ice heating off', 2500); }
  else if (a === 'radio') { if (atc.mode === 'off') ui.say('Air traffic control is off. Turn it on from the start screen.', 4000); else radio.toggle(); }
  else if (a === 'call1' || a === 'call2' || a === 'call3') { const c = atc.calls[Number(a[4]) - 1]; if (c) atc.press(c.id); }
  else if (a === 'mute') { sound.muted = !sound.muted; if (sound.muted) voice.hush(); ui.say(sound.muted ? 'Sound off' : 'Sound on', 2000); }
  else if (a === 'hud') document.body.classList.toggle('clean'); else if (a === 'help') document.body.classList.toggle('keys');
  else if (a === 'stats') { showStats = !showStats; if (!showStats) ui.stats(''); }
};
ui.onChange = (c) => { const other = c.kind !== kind; dress(c.kind, c.livery); if (other || c.airport !== airport) spawn(c.airport); };
ui.onFly = fly; ui.onContinue = resumeFlight; ui.onResume = () => go('flying'); ui.onRestart = restart; ui.onMenu = menu;
net.onRefused = (why) => ui.say(why, 9000); net.onOnline = (n) => ui.online(n, net.hello?.room ?? ''); document.body.classList.toggle('solo', !net.connect());

rig.view = 'parade'; spawn(airport); offer();
fit(); await Promise.all([loadNoise(), world.warm()]);
last = performance.now(); requestAnimationFrame(tick); ready();
// Shapes the aircraft other pilots fly while nothing else is going on.
traffic.warm = (o) => world.frame.ready(o, world.scene);
if (!MOBILE) TYPES.forEach((_, i) => setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(() => prepare(i)) : prepare(i)), 900 + i * 350));
if (bench) {
  input.enabled = false; assist.on = true; fly(); benchT = 0;
  if (spot && 'field' in spot) spawn(FIELDS.find((a) => a.id === spot.field)!, true); else if (spot) { inAir(spot.lat * DEG, spot.lon * DEG, spot.hdg * DEG, 0, spot.cloud ? world.cloudBase + spot.up : spot.up); }
}
if (import.meta.env.DEV || import.meta.env.MODE === 'profile') Object.assign(window, { of: { gauge, blaze, ruin, birds, marks, flyer, birdLand, birdHit, auto, autopilot, bots, faults, practise, weather, film, atc, radio, voice, scene, fx, options, settings, applySky, crash, restart, retryApproach, nearestRunway, join, invite, inAir, get slow() { return slow; }, world, map, aim, gates, onFinal, get dest() { return dest; }, get joined() { return joined; }, get round() { return round; }, get place() { return airport; }, get goal() { return goal; }, get model() { return model; }, rig, input, assist, net, traffic, sound, meter, ui, get ac() { return ac; }, get mode() { return mode; }, ecefToLla, fly, menu, teleport(lat: number, lon: number, h: number, hdg: number, spd = 55, roll = 0) { ac = new Aircraft(lat * DEG, lon * DEG, h, hdg * DEG, spd, 2 * DEG, typeAt(kind)); void roll; prevPos = ac.s.pos; prevQ = ac.s.q; rig.reset(); assist.reset(); input.stick.throttle = 0.7; input.stick.flaps = 0; } } });
