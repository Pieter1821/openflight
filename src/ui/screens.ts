import { liveryOf, paintsOf } from '../render/aircraftModel.ts';
import { roomOf } from '../game/settings.ts';
import { ATC_MODES, type AtcMode } from '../game/atc.ts';
import { EARTH_A, clamp } from '../sim/geo.ts';
import { TYPES, type AircraftType } from '../sim/types.ts';
import { FIGURES, bestOf, figuresOf } from '../game/figures.ts';
import { TERRAIN } from '../config.ts';
import { AIRPORTS, FIELDS, areaOf, reach, sightsNear, startsIn, toursNear, type Airport, type Sight } from '../world/airports.ts';
import type { Score } from '../game/landing.ts';
import { clearLog, duration, loadLog, totals } from '../game/logbook.ts';
import { SIZE, drawDisplay, type Layout, type Readings } from './instruments.ts';
import { frameOf, topView } from './plan.ts';

export interface Choice { kind: number; airport: Airport; /** `land:ID`, `see:Name`, `tour:Name`, `practice`, `air` or `free`. */ plan: string; /** Empty for the public sky. */ room: string; name: string; livery: number; assist: boolean; atc: AtcMode; voice: boolean; /** Start on the apron and taxi out, instead of on the runway. */ park: boolean }
/** Every plan ends on a runway, except free flight. */
export function routeOf({ plan, airport }: Choice): { sight: Sight | null; /** Sights after the first one. */ more: Sight[]; tour: string; field: Airport | null; practice: boolean; air: boolean } {
  const [what, id] = plan.split(/:(.*)/), none = { sight: null, more: [], tour: '', field: null, practice: false, air: what === 'air' }; if (what === 'free' || what === 'air') return none;
  if (what === 'land') return { ...none, field: reach(airport).find((a) => a.id === id) ?? airport };
  if (what === 'tour') { const t = toursNear(airport).find((x) => x.name === id); if (t) return { ...none, sight: t.stops[0], more: t.stops.slice(1), tour: t.name, field: airport }; }
  return { ...none, sight: what === 'see' ? sightsNear(airport).find((s) => s.name === id) ?? null : null, field: airport, practice: what === 'practice' };
}
const ATC_HELP: Record<AtcMode, string> = { tower: 'A good first choice. The tower clears you to take off and land, and you answer with one key.', full: 'Tower, departure and approach. They hand you over and warn you about other aircraft.', radio: 'Nobody calls first. You tune the frequency and make every call yourself.', off: 'No radio. Just you and the sky.' };
/** Keeps a plan only if it can be flown from here, so a link to another airfield never offers a flight to where you already are. */
const fits = (plan: string | undefined, a: Airport): string => { const { sight, field, tour } = plan ? routeOf({ plan, airport: a } as Choice) : { sight: null, field: a, tour: '' }, what = plan?.split(':')[0]; return plan && (what === 'see' || what === 'tour' ? sight || tour : what !== 'land' || field !== a) ? plan : first(a); };
const first = (a: Airport) => (sightsNear(a)[0] ? `see:${sightsNear(a)[0].name}` : 'practice');
interface Saved { name?: string; livery?: number; /** Paint for the military jet, kept apart from the others. */ service?: number; assist?: boolean; /** What one version kept instead of `assist`. */ help?: string; ap?: string; kind?: number; plan?: string; atc?: AtcMode; voice?: boolean; park?: boolean }
const $ = <T extends Element>(s: string) => document.querySelector<T>(s)!;
const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const metres = (n: number) => `${Math.round(n).toLocaleString('en-ZA').replace(/[,\u00a0]/g, ' ')} m`;

const longest = (a: Airport) => Math.max(...a.runways.map((r) => r.length));

/** Runways drawn from real coordinates, all airfields at the same scale. */
function plan(a: Airport): string {
  const pts = a.runways.flatMap((r) => [r.a, r.b]), la = pts.reduce((s, p) => s + p.lat, 0) / pts.length, lo = pts.reduce((s, p) => s + p.lon, 0) / pts.length, k = 1 / 62;
  const at = (p: { lat: number; lon: number }) => [(p.lon - lo) * EARTH_A * Math.cos(la) * k, -(p.lat - la) * EARTH_A * k].map((v) => v.toFixed(1));
  return `<svg viewBox="-28 -28 56 56" aria-hidden="true">${a.runways.map((r) => { const [x, y] = at(r.a), [u, v] = at(r.b); return `<line x1="${x}" y1="${y}" x2="${u}" y2="${v}"/>`; }).join('')}</svg>`;
}

export class Screens {
  onChange: (c: Choice) => void = () => {};
  onFly: (c: Choice) => void = () => {};
  onResume = () => {}; /** Goes on with the flight that was kept. */ onContinue = () => {}; onRestart = () => {}; onMenu = () => {}; /** The start screen was laid out anew, so the camera has to frame the aircraft again. */ onLayout = () => {}; /** Opens or closes time and weather, which lives outside this form. */ onSky: (on: boolean) => void = () => {};
  readonly choice: Choice; readonly starts = FIELDS;
  private display = $<HTMLCanvasElement>('#display'); private dctx: CanvasRenderingContext2D; private note = $<HTMLElement>('#note'); private noteTimer = 0; private coach = $<HTMLElement>('#coach'); private coachText = ''; private coachTimer = 0; private lay: Layout = 'wide';
  /** Where the clear part of the picture starts, in pixels from the top. */
  headroom = 72;
  private tags = new Map<number, HTMLElement>(); private signs = new Map<string, HTMLElement>(); private mark = $<HTMLElement>('#goal'); private markText = ''; private markHalf = 60; private over: DOMRect[] = []; private edge = 0; private low = 0; private stick: DOMRect | null = null;
  /** The last paint picked for civil aircraft and for the military jet. */ private worn = { civil: 0, service: 0 }; private swatches = ''; private listed = '';

  constructor() {
    let saved: Saved = {}; try { saved = JSON.parse(localStorage.getItem('openflight') ?? '{}') as Saved; } catch { /* Start fresh if storage is unreadable. */ }
    const wanted = new URLSearchParams(location.search).get('ap') ?? saved.ap, airport = FIELDS.find((a) => a.id === wanted) ?? AIRPORTS[0];
    const kind = TYPES[saved.kind ?? 0] ? saved.kind ?? 0 : 0; this.worn = { civil: saved.livery ?? 0, service: saved.service ?? 0 };
    this.choice = { kind, airport, plan: fits(saved.plan, airport), room: this.invited(), name: saved.name ?? '', livery: this.wearing(kind), assist: saved.assist ?? saved.help !== 'full', atc: ATC_MODES.includes(saved.atc!) ? saved.atc! : 'tower', voice: saved.voice ?? true, park: saved.park ?? false };
    this.dctx = this.display.getContext('2d')!; this.fit(); window.addEventListener('resize', () => this.fit()); const seen = new ResizeObserver(() => this.measure()); for (const s of ['#tell', '#radio', '#touch .acts', '#touch .stick']) seen.observe($(s)); new ResizeObserver(([e]) => { this.shows = e.contentRect.height > 0; }).observe(this.display);
    $('#hangar').innerHTML = TYPES.map((T, i) => `<label class="pick"><input type="radio" name="kind" value="${i}"${i === this.choice.kind ? ' checked' : ''}><svg viewBox="${frameOf(T)}" aria-hidden="true"><path d="${topView(T)}"/></svg><span><b>${T.name.replace(/^\S+ /, '')}</b><span>${T.role}</span></span><em><i>Cruise ${T.cruise} kt</i> <i>Take-off ${T.run} m</i></em></label>`).join('');
    $('#fields').innerHTML = AIRPORTS.map((a) => `<label class="pick field" title="${a.place}. ${a.note}"><input type="radio" name="ap" value="${a.id}"${a === areaOf(airport) ? ' checked' : ''}>${plan(a)}<span><b>${a.name}</b><span><abbr title="Airport code">${a.id}</abbr>${metres(longest(a))} runway</span></span></label>`).join('');
    this.paints();
    $<HTMLInputElement>('#pilot').value = this.choice.name; $<HTMLInputElement>('#room').value = this.choice.room; $<HTMLInputElement>(`input[name=mode][value=${this.choice.assist ? 'assist' : 'full'}]`).checked = true; $<HTMLInputElement>(`input[name=atc][value=${this.choice.atc}]`).checked = true; $<HTMLInputElement>('input[name=voice]').checked = this.choice.voice; $<HTMLInputElement>('input[name=park]').checked = this.choice.park; this.places();
    const form = $<HTMLFormElement>('#start'), read = () => {
      const f = new FormData(form), c = this.choice, area = AIRPORTS.find((a) => a.id === f.get('ap')) ?? AIRPORTS[0], ap = startsIn(area).find((a) => a.id === f.get('from')) ?? area, moved = ap !== c.airport, own = $<HTMLInputElement>('#own'), kind = Number(f.get('kind') ?? 0); if (own) $<HTMLElement>('.own').style.setProperty('--own', own.value);
      // The swatches on show belong to the aircraft that was picked before this change.
      this.worn[TYPES[c.kind].combat ? 'service' : 'civil'] = f.get('paint') === 'own' ? 16 + parseInt(own.value.slice(1), 16) : Number(f.get('paint') ?? 0);
      Object.assign(c, { kind, airport: ap, livery: this.wearing(kind), assist: f.get('mode') !== 'full', name: String(f.get('pilot') ?? '').trim(), room: roomOf(f.get('room')), atc: f.get('atc') as AtcMode, voice: f.has('voice'), park: f.has('park') });
      c.plan = String(f.get('goal') ?? 'free'); if (moved) c.plan = fits(c.plan, ap); this.places(); this.paints(); this.save(); this.label();
    };
    $('#paint').addEventListener('input', (e) => { if ((e.target as HTMLElement).id !== 'own') return; $<HTMLInputElement>('input[name=paint][value=own]').checked = true; read(); this.onChange(this.choice); });
    form.addEventListener('change', () => { read(); this.onChange(this.choice); });
    form.addEventListener('submit', (e) => { e.preventDefault(); read(); (document.activeElement as HTMLElement)?.blur(); this.onFly(this.choice); });
    $('#continue').addEventListener('click', () => this.onContinue()); $('#resume').addEventListener('click', () => this.onResume()); $('#again').addEventListener('click', () => this.onRestart()); $('#leave').addEventListener('click', () => this.onMenu());
    for (const b of document.querySelectorAll<HTMLButtonElement>('.cell,#open-log')) b.addEventListener('click', (e) => { const on = b.getAttribute('aria-expanded') !== 'true', id = b.getAttribute('aria-controls')!; this.pane(on ? id : ''); if (on && !e.detail) document.querySelector<HTMLElement>(`#${id} :is(input:checked, input, button)`)?.focus(); });
    for (const b of document.querySelectorAll('[data-done]')) b.addEventListener('click', () => this.pane('')); $('#view').addEventListener('pointerdown', () => { if (document.body.dataset.screen === 'start') this.pane(''); });
    window.addEventListener('keydown', (e) => { if (e.code !== 'Escape' || document.body.dataset.screen !== 'start') return; const b = document.querySelector<HTMLElement>(':is(.cell,#open-log)[aria-expanded=true]'); this.pane(''); b?.focus(); });
    // Clearing asks once more on the button itself.
    $('#log-clear').addEventListener('click', () => { if (!this.sure) { this.sure = true; $('#log-clear').textContent = 'Press again to delete every flight'; return; } clearLog(); this.logbook(); $<HTMLElement>('#p-log [data-done]').focus(); });
    const src = $<HTMLAnchorElement>('#sources'); src.href = TERRAIN.attributionUrl; src.textContent = TERRAIN.attributionText;
    this.label();
  }
  private sure = false;
  /** Fills the logbook, newest flight first. */
  private logbook(): void {
    const log = loadLog(), sum = totals(log), year = new Date().getFullYear(), place = (id: string) => (id === 'air' ? 'Started in the air' : id === 'ground' ? 'Open ground' : FIELDS.find((a) => a.id === id)?.name ?? id);
    this.sure = false; $('#log-clear').textContent = 'Clear logbook'; for (const [s, on] of [['#log-none', !log.length], ['#log-sum', !!log.length], ['#log', !!log.length], ['#log-clear', !!log.length]] as const) $<HTMLElement>(s).hidden = !on;
    const el = (tag: string, text: string, cls = '') => { const e = document.createElement(tag); e.textContent = text; if (cls) e.className = cls; return e; };
    $('#log-sum').replaceChildren(...[['Flights', `${sum.flights}`], ['In the air', duration(sum.secs)], ['Best score', `${sum.best}`]].map(([k, v]) => { const d = document.createElement('div'); d.append(el('dt', k), el('dd', v)); return d; }));
    $('#log').replaceChildren(...log.reverse().map((e) => {
      const li = document.createElement('li'), day = new Date(e.at), points = el('span', `${e.score}`, 'points'); points.setAttribute('aria-label', `${e.score} out of 100`);
      li.append(el('b', e.from === 'air' ? `${place(e.from)}, landed at ${place(e.to)}` : `${place(e.from)} to ${place(e.to)}`), el('span', [day.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', ...(day.getFullYear() === year ? {} : { year: 'numeric' }) }), TYPES.find((T) => T.id === e.type)?.name.replace(/^\S+ /, '') ?? e.type, duration(e.secs).replace('Under', 'under'), e.sky, ...(e.skipped ? ['skipped ahead'] : [])].join(', ')), points); return li;
    }));
  }
  /** Opens one panel of the start screen and closes the others. An empty name closes them all. */
  pane(id: string): void {
    if (id === 'p-log') this.logbook(); for (const b of document.querySelectorAll('.cell,#open-log')) b.setAttribute('aria-expanded', `${b.getAttribute('aria-controls') === id}`); for (const p of document.querySelectorAll<HTMLElement>('.pane')) p.hidden = p.id !== id;
    this.onSky(id === 'sky'); document.body.classList.toggle('picking', !!id); if (id) $(`#${id}`).scrollTop = 0; this.onLayout();
  }
  private wearing(kind: number): number { return TYPES[kind].combat ? this.worn.service : this.worn.civil; }
  /** Swatches for the picked aircraft. The military jet has its own quiet set, and no colour of your own. */
  private paints(): void {
    const T = TYPES[this.choice.kind], { list, names, own } = paintsOf(T), n = this.choice.livery; if (this.swatches === T.id) return; const same = this.swatches && !!TYPES.find((t) => t.id === this.swatches)!.combat === !!T.combat; this.swatches = T.id; if (same) return;
    const mine = !T.combat && n >= list.length ? hex(liveryOf(n).base) : '#7fb3d5', face = (l: (typeof list)[number]) => (l.camo ? `linear-gradient(125deg,${hex(l.base)} 34%,${hex(l.camo[0])} 34% 62%,${hex(l.camo[1])} 62%)` : `linear-gradient(135deg,${hex(l.base)} 50%,${hex(l.accent)} 50%)`);
    $('#paint').innerHTML = list.map((l, i) => `<label title="${names[i]}"><input type="radio" name="paint" value="${i}" aria-label="${names[i]}"${i === n ? ' checked' : ''}><i style="background:${face(l)}"></i></label>`).join('') + (own ? `<label title="Your own colour"><input type="radio" name="paint" value="own" aria-label="Your own colour"${n >= list.length ? ' checked' : ''}><i class="own" style="--own:${mine}"></i><input type="color" id="own" value="${mine}" aria-label="Choose your own colour"></label>` : '');
  }
  /** Everything you can fly from here. The lists are built again only when the airfield or the aircraft changes, so the arrow keys keep their place. */
  private places(): void {
    const { airport: a, plan, kind } = this.choice, T = TYPES[kind], r = a.runways[0].a, km = (p: { lat: number; lon: number }) => Math.hypot((p.lat - r.lat) * EARTH_A, (p.lon - r.lon) * EARTH_A * Math.cos(r.lat)) / 1000, key = `${a.id} ${kind}`;
    if (key !== this.listed) {
      this.listed = key; const high = (h: number) => (h + 300 > T.ceiling ? `Too high for the ${T.name.replace(/^\S+ /, '')}` : ''), time = (k: number) => `${Math.round(k)} km, ${duration(Math.max(5, (k / (T.cruise * 1.67)) * 60 + 5) * 60)}`;
      const row = (name: string, v: string, b: string, side = '', no = '') => `<label class="pick"><input type="radio" name="${name}" value="${v}"><span><b>${b}</b>${no ? `<span class="no">${no}</span>` : ''}</span><span>${side}</span></label>`, go = (v: string, b: string, side = '', no = '') => row('goal', v, b, side, no), group = (h: string, rows: string[]) => (rows.length ? `<h3>${h}</h3>${rows.join('')}` : '');
      const round = (l: Sight[]) => l.reduce((s, p, i) => s + (i ? Math.hypot((p.lat - l[i - 1].lat) * EARTH_A, (p.lon - l[i - 1].lon) * EARTH_A * Math.cos(p.lat)) / 1000 : 0), km(l[0]) + km(l[l.length - 1]));
      $('#from').innerHTML = startsIn(areaOf(a)).map((f) => row('from', f.id, f.name, `${metres(longest(f))} runway`)).join('');
      $('#to').innerHTML = group('See a sight, then land back here', sightsNear(a).map((p) => go(`see:${p.name}`, p.name, time(km(p) * 2), high(p.h)))) + group('Tours', toursNear(a).map((t) => go(`tour:${t.name}`, t.name, `${t.stops.length} sights, ${time(round(t.stops))}`, high(Math.max(...t.stops.map((s) => s.h)))))) + group('Land at another airfield', reach(a).map((f) => go(`land:${f.id}`, f.name, time(km(f.runways[0].a)), longest(f) < T.run * 1.3 ? 'Short runway' : ''))) + group('Fly freely', [go('free', 'Anywhere, from the runway'), go('air', 'Anywhere, starting in the air'), go('practice', 'Landing practice', '3 min')]);
    }
    for (const [name, v] of [['from', a.id], ['goal', plan]]) { const e = [...document.querySelectorAll<HTMLInputElement>(`input[name=${name}]`)].find((x) => x.value === v); if (e) e.checked = true; }
  }
  /** A room comes from an invite link and lasts for this visit only, so nobody stays cut off from the public sky by accident. */
  private invited(): string {
    const url = new URL(location.href), asked = url.searchParams.get('room'); let kept = ''; try { kept = sessionStorage.getItem('openflight-room') ?? ''; } catch { /* Private windows may refuse storage. */ }
    if (asked !== null) { try { sessionStorage.setItem('openflight-room', roomOf(asked)); } catch { /* As above. */ } url.searchParams.delete('room'); history.replaceState(null, '', url); } return roomOf(asked ?? kept);
  }
  private save(): void { const c = this.choice; try { localStorage.setItem('openflight', JSON.stringify({ name: c.name, livery: this.worn.civil, service: this.worn.service, assist: c.assist, ap: c.airport.id, kind: c.kind, plan: c.plan, atc: c.atc, voice: c.voice, park: c.park } satisfies Saved)); sessionStorage.setItem('openflight-room', c.room); } catch { /* Private windows may refuse storage. */ } }
  speak(on: boolean): void { this.choice.voice = on; $<HTMLInputElement>('input[name=voice]').checked = on; this.save(); }
  joinRoom(room: string): void { this.choice.room = room; $<HTMLInputElement>('#room').value = room; this.save(); }
  /** What the aerobatic aircraft are scored on, with your best so far. */
  private figures(): void {
    const T = TYPES[this.choice.kind], ids = figuresOf(T); $<HTMLElement>('#figures').hidden = !ids.length; if (!ids.length) return;
    $('#figures p').textContent = 'Fly level, do one, and fly level again. Assisted mode helps with a roll. The others need Full control.';
    $('#figures dl').innerHTML = ids.map((id) => { const best = bestOf(T, id); return `<div><dt>${FIGURES[id].name}<span>${FIGURES[id].how}</span></dt><dd>${best === null ? 'Not flown' : `Best ${best}`}</dd></div>`; }).join('');
  }
  private label(): void {
    this.figures();
    const { kind, airport: a, assist, livery } = this.choice, T: AircraftType = TYPES[kind], short = T.run > a.runways[0].length * 0.85, { sight, field, practice, air, tour } = routeOf(this.choice), name = T.name.replace(/^\S+ /, '');
    $('#card p').textContent = `${T.role}.${short ? ` Tight on ${metres(a.runways[0].length)} here.` : ''}`; $('#card dl').innerHTML = [['Cruise', `${T.cruise} kt`], ['Stall', `${T.limits[0]} kt`], ['Take-off', `${T.run} m`]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    $('#mode-help').textContent = assist ? 'Holds your bank and climb, and helps you round out to land.' : 'Raw stick, rudder and trim. Nothing helps you.'; $('#atc-help').textContent = ATC_HELP[this.choice.atc]; $<HTMLElement>('#spoken').hidden = this.choice.atc === 'off'; $('#paint-name').textContent = paintsOf(T).names[livery] ?? 'Your own colour';
    $('#v-craft').textContent = name; $('#v-place').textContent = a.name; $('#v-to').textContent = practice ? 'Landing practice' : tour ? `${tour} tour` : sight ? `${sight.name} and back` : field ? `Land at ${field.name}` : air ? 'Free, from the air' : 'Free flight'; $('#v-to').classList.toggle('long', $('#v-to').textContent!.length > 26); $('#v-pilot').textContent = `${assist ? 'Assisted' : 'Full control'}, ${{ tower: 'tower', full: 'full radio', radio: 'radio only', off: 'no radio' }[this.choice.atc]}`;
    $('#fly').setAttribute('aria-label', practice ? `Practise landing at ${a.name}` : tour ? `Fly the ${tour} tour` : sight ? `Fly to ${sight.name} and back` : field ? `Fly to ${field.name}` : air ? `Start above ${a.name}` : `Take off from ${a.name}`);
    $('#hero h2').textContent = a.name; $('#hero p').textContent = `${a.place}. ${a.note}.`;
  }

  /** A card beside the flight. It never stops the game, and any button or key can ignore it. */
  card(r: { title: string; text: string; points?: number; rows: [string, string, string?][]; acts: [string, () => void][] } | null): void {
    const c = $<HTMLElement>('#landed'); c.classList.toggle('on', !!r); if (!r) return;
    document.body.classList.remove('keys'); $('#landed h2').textContent = r.title; $('#landed p').textContent = r.text; const score = $<HTMLElement>('#landed .score'); score.hidden = r.points === undefined; score.style.setProperty('--points', `${r.points ?? 0}`); $('#points').textContent = `${r.points ?? ''}`; const three = r.rows.some((x) => x[2]); $('#landed dl').classList.toggle('three', three); $('#landed dl').innerHTML = r.rows.map(([a, b, v]) => `<dt>${a}</dt><dd>${b}</dd>${three ? `<dd${v ? ` class="${v === 'Poor' ? 'poor' : v === 'Fair' ? 'fair' : 'good'}"` : ''}>${v ?? ''}</dd>` : ''}`).join('');
    const close = (f: () => void) => () => { c.classList.remove('on'); (document.activeElement as HTMLElement | null)?.blur(); f(); }, box = $<HTMLElement>('#landed .acts'); box.replaceChildren(...r.acts.map(([t, f], i) => { const b = document.createElement('button'); b.type = 'button'; b.className = i ? 'btn' : 'btn main'; b.textContent = t; b.onclick = close(f); return b; })); $<HTMLButtonElement>('#dismiss').onclick = close(() => {});
  }
  /** The part of the window the card covers, in shares: from the right, or from below on an upright phone. */
  covered(): { side: number; below: number } { const c = $<HTMLElement>('#landed'); if (!c.classList.contains('on') || document.body.classList.contains('map')) return { side: 0, below: 0 }; const r = c.getBoundingClientRect(); return r.width > innerWidth * 0.65 ? { side: 0, below: clamp(1 - r.top / innerHeight, 0, 0.6) } : { side: clamp(1 - r.left / innerWidth, 0, 0.6), below: 0 }; }
  landed(r: { name: string; score: Score; best: number; /** Fuel used, in words. */ fuel: string } | null, again: () => void = () => {}, next: () => void = () => {}): void {
    if (!r) { this.card(null); return; } const { score: k } = r;
    this.card({ title: k.title, text: `${r.name}. ${k.points > r.best ? (r.best ? `New best, up from ${r.best}.` : 'Your first score here.') : `Your best here is ${r.best}.`}`, points: k.points, rows: [...k.rows.map((x): [string, string, string] => [x.label, x.value, x.verdict]), ...(r.fuel ? [['Fuel used', r.fuel, ''] as [string, string, string]] : [])], acts: [['Try it again', again], ['Next flight', next]] });
  }

  show(s: 'start' | 'flying' | 'paused', title = '', detail = ''): void {
    document.body.dataset.screen = s; if (s === 'flying') this.fit(); else if (s === 'start') this.pane('');
    if (s === 'paused') { $('#stop-title').textContent = title; $('#stop-detail').textContent = detail; $<HTMLElement>('#resume').focus(); }
  }
  /** Offers the unfinished flight on the start screen, or hides the offer when there is none. */
  offer(what: string): void { this.figures(); $<HTMLElement>('#continue').hidden = !what; $('#continue small').textContent = what; this.onLayout(); }
  loading(on: boolean, text = ''): void { document.body.classList.toggle('loading', on); if (text) $('#load').textContent = text; }
  online(n: number | null, room = ''): void { $('#online').textContent = n === null ? 'Flying solo' : n === 0 ? 'You are first in the sky' : `${n} ${n === 1 ? 'pilot' : 'pilots'} ${room ? `in ${room}` : 'flying now'}`; }

  /** How far the aircraft should sit above the middle of the window, as a share of it, to be in the open part between the messages, the instruments and the stick. */
  lift(): number {
    const d = this.display.getBoundingClientRect(), H = innerHeight, high = d.top < H * 0.3, top = high ? Math.max(d.bottom, 0) + (this.lay === 'short' ? 0 : 60) : 64, end = high ? (this.lay === 'short' ? H : H - 190) : d.top; return d.height ? Math.max(-0.13, Math.min(0.11, (H / 2 - (top + end) / 2) / H)) : 0;
  }
  /** Picks the instruments and buttons that fit this screen. Runs again when the phone is turned or the window changes size. */
  private fit(): void {
    const touch = document.body.classList.contains('touch'), upright = innerHeight >= innerWidth, small = innerWidth <= 620 && upright, k = Math.min(devicePixelRatio, 2);
    this.lay = small ? 'tall' : touch && !upright && innerHeight <= 560 ? 'short' : 'wide'; document.body.classList.toggle('compact', touch || innerWidth <= 700); this.display.dataset.lay = this.lay;
    // Phones get a short autopilot strip that opens on a tap. Tablets have room for it between the stick and the lever, clear of the horizon.
    const auto = $<HTMLElement>('#auto'), low = touch && this.lay === 'wide' && innerWidth >= 700, home = $<HTMLElement>(low ? '#hud' : '#tell'); auto.classList.toggle('brief', this.lay !== 'wide'); if (auto.parentElement !== home) home.prepend(auto);
    const [w, h] = SIZE[this.lay], grow = Math.max(1, innerWidth >= 2200 ? 1.33 : 1); this.display.width = w * k * grow; this.display.height = h * k * grow; this.dctx.setTransform(k * grow, 0, 0, k * grow, 0, 0); this.headroom = this.lay === 'short' ? 40 : $<HTMLElement>('#tell').offsetTop || 72; this.markText = ''; this.measure();
  }
  /** Finds what the amber marker has to stay clear of. It runs when one of them changes size, never every frame. */
  private measure(): void {
    const at = (s: string) => $<HTMLElement>(s).getBoundingClientRect(), acts = at('#touch .acts'), stick = at('#touch .stick'); this.over = [at('#tell'), at('#radio')].filter((r) => r.height > 0);
    // Messages that sit at the bottom push the marker up above them.
    this.low = Math.min(innerHeight * (this.lay === 'short' ? 0.8 : 0.68), ...this.over.filter((r) => r.top > innerHeight / 2).map((r) => r.top - 6)); this.stick = stick.height ? stick : null; this.edge = acts.height && acts.top < innerHeight * 0.68 ? acts.left - 8 : innerWidth - 16;
  }
  readings(d: Readings, visible: boolean): void { this.display.classList.toggle('off', !visible); this.mini(d); if (!visible) return; if (this.shows) drawDisplay(this.dctx, d, this.lay); }
  /** Whether the full instruments are on screen: a phone shows its slim line instead until you tap it. */ private shows = true;
  /** Phones show this slim line in place of the instruments: speed, height, heading and the most pressing warning. */
  private miniText = '';
  private mini(d: Readings): void {
    const hdg = Math.round((d.hdg + 360) % 360), w = d.warn[0], text = [Math.round(d.ias), Math.round(d.alt / 10) * 10, hdg, w?.text ?? '', w?.red ?? '', d.fuel?.text ?? '', Math.round((d.fuel?.share ?? 0) * 20)].join('|'); if (text === this.miniText) return; this.miniText = text;
    const set = (k: string, v: string) => { $(`#mini [data-v=${k}]`).textContent = v; }; set('kt', `${Math.round(d.ias)}`); set('ft', `${Math.round(d.alt / 10) * 10}`); set('hdg', `${hdg}\u00b0`); set('way', ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(hdg / 45) % 8]);
    const tank = $<HTMLElement>('#mini .tank'), F = d.fuel; tank.hidden = !F; if (F) { set('fuel', F.text); tank.style.setProperty('--full', `${Math.round(F.share * 100)}%`); tank.dataset.level = `${F.level}`; }
    const lamp = $<HTMLElement>('#mini em'); lamp.hidden = !w; lamp.textContent = w?.text ?? ''; lamp.classList.toggle('red', !!w?.red);
  }
  say(text: string, ms = 6000): void { this.note.textContent = text; this.note.classList.add('on'); clearTimeout(this.noteTimer);
    // On touch screens a message covers more of the view, so it leaves sooner.
    if (document.body.classList.contains('touch')) ms = Math.max(2500, ms * 0.65); this.noteTimer = window.setTimeout(() => { this.note.classList.remove('on'); this.noteTimer = window.setTimeout(() => { this.note.textContent = ''; }, 300); }, ms); }
  /** One instruction at a time. Text between brackets is shown as a key. */
  teach(text: string): void { if (text === this.coachText) return; this.coachText = text; this.coach.classList.toggle('on', !!text); clearTimeout(this.coachTimer); if (text) this.coach.innerHTML = text.replace(/\[(.+?)\]/g, '<kbd>$1</kbd>'); else this.coachTimer = window.setTimeout(() => { this.coach.textContent = ''; }, 300); }
  stats(text: string): void { const s = $<HTMLElement>('#stats'); s.hidden = !text; s.textContent = text; }

  /** What your aircraft covers, in pixels. */ plane: { l: number; r: number; t: number; b: number } | null = null;
  /** Lifts a label above your aircraft when it would cover it. `y` is its lower edge, `half` half its width. */
  clear(x: number, y: number, half: number, tall: number): number { const p = this.plane; return p && p.b - p.t < innerHeight * 0.5 && x + half > p.l && x - half < p.r && y > p.t - 6 && y - tall < p.b ? p.t - 6 : y; }
  /** The amber marker on the place you are flying to. It waits at the edge of the view when you face away. */
  beside = 0; // Share of the window the map covers on the right.
  private brief = false; private span = new WeakMap<HTMLElement, number>();
  private taken: { l: number; r: number; t: number; b: number } | null = null; // Where the amber marker is: airfield signs behind it step aside.
  goal(g: { x: number; /** Both in pixels. The label moves away from panels by itself. */ y: number; side: -1 | 0 | 1; name: string; km: number; /** Minutes left, when that says something. */ min?: number } | null): void {
    this.mark.hidden = !g; if (!g) { this.taken = null; return; }
    // In a low window there is no room above your aircraft. Then only the distance is shown, beside it.
    const p = this.plane; this.brief = !!p && p.t < this.headroom + (this.brief ? 70 : 56) && p.b > this.headroom + 48;
    const s = `${this.brief ? '' : `${g.name}  `}${g.km < 0.95 ? `${Math.round(g.km * 100) * 10} m` : `${g.km < 10 ? g.km.toFixed(1) : Math.round(g.km)} km`}${!this.brief && (g.min ?? 0) >= 1 ? `  ${duration(g.min! * 60)}` : ''}`; if (s !== this.markText) { this.mark.firstElementChild!.textContent = this.markText = s; this.markHalf = this.mark.offsetWidth / 2; }
    // Near the edge the label stays whole and only its arrow leans over.
    const h = this.markHalf, edge = Math.min(this.edge, innerWidth * (1 - this.beside) - 8), x = g.side ? (g.side > 0 ? edge : 16) : Math.min(edge - h + 10, Math.max(h + 6, g.x)), l = g.side < 0 ? x : g.side ? x - h * 2 : x - h, low = this.stick && l < this.stick.right ? Math.min(this.low, this.stick.top - 6) : this.low; let y = Math.max(this.headroom + 48, Math.min(low, g.y));
    for (const r of this.over) if (l < r.right && l + h * 2 > r.left && y > r.top && y - 40 < r.bottom && r.bottom + 44 < low) y = r.bottom + 44;
    y = Math.max(this.headroom + 48, this.clear(l + h, y, h, 40));
    (this.mark.lastElementChild as HTMLElement).style.translate = g.side ? '' : `${Math.min(h - 12, Math.max(12 - h, g.x - x)).toFixed(1)}px`;
    const left = g.side < 0 ? 16 : g.side > 0 ? x - h * 2 : x - h; this.taken = { l: left - 4, r: left + h * 2 + 12, t: y - 44, b: y + 4 };
    this.mark.dataset.side = `${g.side}`; this.mark.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(${g.side < 0 ? 0 : g.side > 0 ? -100 : -50}%,-100%)`;
  }
  /** Airfields around you: code, runway length and distance. Click one to fly there. */
  fields(list: { a: Airport; x: number; y: number; km: number; short: boolean }[], go: (a: Airport) => void): void {
    const seen = new Set<string>(); this.posts = list;
    for (const f of list) {
      seen.add(f.a.id); let e = this.signs.get(f.a.id);
      if (!e) { const n = document.createElement('button'); n.type = 'button'; n.tabIndex = -1; e = n; e.innerHTML = '<b></b><span></span><i></i>'; e.firstElementChild!.textContent = `${f.a.id}  ${f.a.name}`; e.addEventListener('click', () => { e!.blur(); go(f.a); }); $('#near').append(e); this.signs.set(f.a.id, e); }
      const s = `${metres(longest(f.a))}${f.short ? ', short' : ''}   ${f.km < 10 ? f.km.toFixed(1) : Math.round(f.km)} km`; if (e.children[1].textContent !== s) { e.children[1].textContent = s; this.span.set(e, e.offsetWidth / 2); } const k = this.taken, half = this.span.get(e) ?? 80; e.style.visibility = k && f.x + half > k.l && f.x - half < k.r && f.y > k.t && f.y - 58 < k.b ? 'hidden' : ''; e.style.transform = `translate(${f.x.toFixed(1)}px,${f.y.toFixed(1)}px) translate(-50%,-100%)`;
    }
    for (const [id, e] of this.signs) if (!seen.has(id)) { e.remove(); this.signs.delete(id); }
  }
  /** Where the signs of airfields stand now, so that a name does not end up underneath one. */ private posts: { x: number; y: number }[] = [];
  /** Name tags for other pilots. Text is set as text, never as markup. */
  tag(list: { id: number; name: string; x: number; y: number; km: number }[]): void {
    const seen = new Set<number>();
    for (const t of list) { seen.add(t.id); let e = this.tags.get(t.id); if (!e) { e = document.createElement('div'); e.className = 'tag'; $('#tags').append(e); this.tags.set(t.id, e); } const s = `${t.name}  ${t.km < 10 ? t.km.toFixed(1) : Math.round(t.km)} km`; if (e.textContent !== s) e.textContent = s; const post = this.posts.find((q) => Math.abs(q.x - t.x) < 150 && t.y > q.y - 60 && t.y - 26 < q.y), y = post ? post.y + 28 : t.y; e.style.transform = `translate(${t.x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`; }
    for (const [id, e] of this.tags) if (!seen.has(id)) { e.remove(); this.tags.delete(id); }
  }
}
