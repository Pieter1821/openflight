import { CONDITION, filmFor, wetness } from '../sim/surface.ts';
import { EXTRAS, FAIR, PICKS, SWITCHES, clock, daylight, saveSettings, sky, type Settings } from '../game/settings.ts';
const $ = <T extends Element>(s: string) => document.querySelector<T>(s)!;
const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
type Slider = { id: keyof Settings; label: string; min: number; max: number; step: number; show: (v: number) => string };
const SLIDERS: Slider[] = [
  { id: 'hour', label: 'Time of day', min: 0, max: 23.75, step: 0.25, show: clock }, { id: 'cloud', label: 'Clouds', min: 0, max: 1, step: 0.02, show: (v) => (v < 0.02 ? 'None' : `${Math.round(v * 100)}%`) },
  { id: 'base', label: 'Cloud height', min: 300, max: 5000, step: 100, show: (v) => `${v} m` }, { id: 'haze', label: 'Haze', min: 0, max: 1, step: 0.02, show: (v) => (v < 0.1 ? 'Crisp' : v < 0.35 ? 'Light' : v < 0.65 ? 'Hazy' : 'Thick') },
  { id: 'rain', label: 'Rain', min: 0, max: 1, step: 0.05, show: (v) => (v < 0.02 ? 'None' : `${v < 0.35 ? 'Light' : v < 0.7 ? 'Steady' : 'Heavy'}, braking ${CONDITION[wetness(filmFor(v))].braking}`) },
  { id: 'storm', label: 'Thunderstorms', min: 0, max: 1, step: 0.05, show: (v) => (v < 0.05 ? 'None' : v < 0.4 ? 'A few' : v < 0.75 ? 'Many' : 'All around') }, { id: 'fog', label: 'Fog', min: 0, max: 1, step: 0.05, show: (v) => { const m = 12000 * Math.exp(-4.6 * v); return v < 0.02 ? 'None' : `see ${m > 950 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 50) * 50} m`}`; } },
  { id: 'temp', label: 'Temperature', min: -20, max: 45, step: 1, show: (v) => `${v} °C` },
  { id: 'wind', label: 'Wind', min: 0, max: 40, step: 1, show: (v) => (v ? `${v} kt` : 'Calm') }, { id: 'from', label: 'Wind from', min: 0, max: 355, step: 5, show: (v) => `${POINTS[Math.round(v / 45) % 8]}, ${v}°` },
  { id: 'bumps', label: 'Turbulence', min: 0, max: 1, step: 0.05, show: (v) => (v < 0.05 ? 'Smooth' : v < 0.4 ? 'Light' : v < 0.75 ? 'Moderate' : 'Rough') },
];

const keen = (v: number) => (v < 0.18 ? 'Very calm' : v < 0.5 ? 'Calm' : v < 0.78 ? 'Quick' : 'Very quick');
const some = (v: number) => (v < 0.03 ? 'None' : v < 0.3 ? 'Few' : v < 0.65 ? 'Some' : 'Many');
/** Fingers on the screen, crashes, birds and town lights have nothing to do with the weather, so fair weather leaves them alone. */
const TOUCH: Slider[] = [{ id: 'steer', label: 'Steering', min: 0, max: 1, step: 0.05, show: keen }, { id: 'view', label: 'Turning the view', min: 0, max: 1, step: 0.05, show: keen }];
const MORE: Slider[] = [{ id: 'blast', label: 'Size of fire and splash', min: 0, max: 1, step: 0.05, show: (v) => (v < 0.2 ? 'Small' : v < 0.65 ? 'Normal' : v < 0.9 ? 'Big' : 'Film') }, { id: 'smoke', label: 'Smoke and foam stay', min: 5, max: 120, step: 5, show: (v) => `${v} seconds` }, { id: 'shake', label: 'Shaking of the view', min: 0, max: 1, step: 0.05, show: (v) => (v < 0.03 ? 'None' : v < 0.35 ? 'A little' : v < 0.7 ? 'Normal' : 'Strong') }, { id: 'flocks', label: 'Number of birds', min: 0, max: 1, step: 0.05, show: some }];
const TOWN: Slider[] = [{ id: 'bright', label: 'Brightness', min: 0, max: 1, step: 0.05, show: (v) => (v < 0.2 ? 'Dim' : v < 0.4 ? 'Soft' : v < 0.65 ? 'Normal' : v < 0.85 ? 'Bright' : 'Very bright') }], TOWNS: Slider[] = [{ id: 'many', label: 'Number of lights', min: 0.1, max: 1, step: 0.05, show: (v) => (v < 0.35 ? 'Few' : v < 0.6 ? 'Some' : v < 0.9 ? 'Many' : 'All') }, { id: 'afar', label: 'How far you see them', min: 0.2, max: 1, step: 0.05, show: (v) => (v < 0.4 ? 'Close by' : v < 0.6 ? 'Not so far' : v < 0.85 ? 'Far' : 'Very far') }], OWN = [...TOUCH, ...MORE, ...TOWN, ...TOWNS];
const row = (s: Slider) => `<label for="o-${s.id}">${s.label}<output id="v-${s.id}"></output></label><input class="slide" type="range" id="o-${s.id}" min="${s.min}" max="${s.max}" step="${s.step}">`;

/** Time, weather and flying aids. The world changes while you drag, on the start screen and in flight. */
export class Options {
  onClose = () => {}; /** The field weather was switched on or off. */ onLive = () => {}; /** The weather you really fly in: your sliders, or what the airfield reported. */ seen: () => Settings = () => this.set;
  open = false; private inputs = new Map<string, HTMLInputElement>(); private el = $<HTMLElement>('#sky'); private set: Settings; private now: () => { hour: number; base: number; from: number; lat: number; temp: number }; private change: (s: Settings, done: boolean) => void;
  constructor(set: Settings, now: () => { hour: number; base: number; from: number; lat: number; temp: number }, change: (s: Settings, done: boolean) => void) {
    this.set = set; this.now = now; this.change = change;
    $<HTMLSelectElement>('#o-picture').value = set.picture; $('#o-picture').addEventListener('change', (e) => { this.set.picture = (e.target as HTMLSelectElement).value as Settings['picture']; this.send(true); });
    $<HTMLSelectElement>('#o-faults').value = set.faults; $('#o-faults').addEventListener('change', (e) => { this.set.faults = (e.target as HTMLSelectElement).value as Settings['faults']; this.send(true); });
    for (const id of Object.keys(PICKS) as (keyof typeof PICKS)[]) { const e = $<HTMLSelectElement>(`#o-${id}`); e.value = set[id]; e.addEventListener('change', () => { (this.set as unknown as Record<string, string>)[id] = e.value; this.send(true); }); }
    $('#sliders').innerHTML = SLIDERS.map(row).join(''); $('#fingers').innerHTML = TOUCH.map(row).join(''); $('#finer').innerHTML = MORE.map(row).join(''); $('#townlight').innerHTML = TOWN.map(row).join(''); $('#townfine').innerHTML = TOWNS.map(row).join('');
    for (const s of SLIDERS) { const e = $<HTMLInputElement>(`#o-${s.id}`); this.inputs.set(s.id, e); const move = (done: boolean) => { const v = Number(e.value); if (this.set.live && s.id !== 'hour') { const { seen } = this; Object.assign(this.set, seen(), { live: false }); this.onLive(); } (this.set as unknown as Record<string, number>)[s.id] = v; this.draw(); this.send(done); }; e.addEventListener('input', () => move(false)); e.addEventListener('change', () => { move(true); }); }
    for (const s of OWN) { const e = $<HTMLInputElement>(`#o-${s.id}`); this.inputs.set(s.id, e); for (const n of ['input', 'change'] as const) e.addEventListener(n, () => { (this.set as unknown as Record<string, number>)[s.id] = Number(e.value); this.send(n === 'change'); }); }
    const live = $<HTMLInputElement>('#o-live'); live.addEventListener('change', () => { this.set.live = live.checked; this.onLive(); this.send(true); });
    for (const id of SWITCHES) { const e = $<HTMLInputElement>(`#o-${id}`); e.checked = set[id]; e.addEventListener('change', () => { this.set[id] = e.checked; this.send(true); }); }
    for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-hour]')) b.addEventListener('click', () => { this.set.hour = this.preset(b); this.draw(); this.send(true); });
    $('#fair').addEventListener('click', () => { Object.assign(this.set, FAIR, { faults: this.set.faults, picture: this.set.picture, steer: this.set.steer, view: this.set.view }, Object.fromEntries([...EXTRAS, ...(Object.keys(PICKS) as (keyof typeof PICKS)[])].map((id) => [id, this.set[id]])), Object.fromEntries(SWITCHES.map((id) => [id, this.set[id]]))); this.onLive(); this.draw(); this.send(true); }); $('#sky-close').addEventListener('click', () => { this.toggle(false); this.onClose(); }); this.draw();
  }
  private preset(b: HTMLElement): number { return daylight(this.now().lat)[b.dataset.hour as 'dawn']; }
  private send(done: boolean): void { if (done) saveSettings(this.set); this.change(this.set, done); this.draw(); }
  toggle(on = !this.open): void { this.open = on; document.body.classList.toggle('sky', on); if (on) this.draw(); else (document.activeElement as HTMLElement | null)?.blur(); }
  /** A line under the switch: where the weather comes from. */
  note(text: string): void { const e = $<HTMLElement>('#live-note'); e.textContent = text; e.hidden = !text; }
  sync(): void { saveSettings(this.set); for (const id of SWITCHES) $<HTMLInputElement>(`#o-${id}`).checked = this.set[id]; for (const id of Object.keys(PICKS) as (keyof typeof PICKS)[]) $<HTMLSelectElement>(`#o-${id}`).value = this.set[id]; }
  /** Values the player has not touched follow the airfield. */
  draw(): void {
    const auto = this.now() as unknown as Record<string, number>, seen = this.seen(), S = seen as unknown as Record<string, number | null>; $<HTMLInputElement>('#o-live').checked = this.set.live;
    for (const s of [...SLIDERS, ...OWN]) { const v = (OWN.includes(s) ? (this.set as unknown as Record<string, number>)[s.id] : S[s.id]) ?? auto[s.id], e = this.inputs.get(s.id)!; if (Number(e.value) !== v) e.value = `${v}`; e.style.setProperty('--at', `${((v - s.min) / (s.max - s.min)) * 100}%`); $(`#v-${s.id}`).textContent = s.show(v); }
    const h = this.set.hour ?? auto.hour; for (const b of this.el.querySelectorAll<HTMLButtonElement>('[data-hour]')) b.setAttribute('aria-pressed', `${Math.abs(this.preset(b) - h) < 0.13}`); $('#sky-now').textContent = `${clock(h)}, ${sky(seen)}`;
  }
}
