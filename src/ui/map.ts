import { TERRAIN } from '../config.ts';
import { DEG, EARTH_A, clamp, wrapPi } from '../sim/geo.ts';
import { AIRPORTS, FIELDS, SIGHTS, type Airport, type Sight } from '../world/airports.ts';
import { NAVAIDS, dialOf } from '../world/navaids.ts';
import { STATIONS } from '../world/radio.ts';
import { mhz } from '../game/atc.ts';
import { WONDERS, loadHeritage, type Pin } from '../world/wonders.ts';
import { latOf, lonOf, mercX, mercY } from '../world/tiles.ts';
import { Chart, type ChartTile } from './chart.ts';
import { MINOR, shows, weight, type ChartName } from './chartData.ts';
import { Search } from './search.ts';
import { place, type Place } from './places.ts';

export interface MapState { /** One line about the fuel, and how many kilometres it lasts when that is wanted as a ring. */ fuel: { text: string; short: boolean; ring: number | null } | null; lat: number; lon: number; hdg: number; goal: Sight | null; /** Corners of the route still to fly, ending at the runway. */ route: { lat: number; lon: number }[]; /** Thunderstorms to go around. `r` is in metres. */ storms: { lat: number; lon: number; r: number; k: number }[]; others: { name: string; lat: number; lon: number; hdg: number }[] }
const TILE = 256, AMBER = '#f0a733', DARK = '#0c1113', GOLD = '#ffd75e', GREEN = '#8fe0b0', MAX_ZOOM = 16, KEEP = 'openflight-map';
/** Words and lines over photos are light with a dark edge, and the other way round on the pale chart. `path` is where you have flown, `way` where you are going. */
interface Ink { ink: string; edge: string; casing: string; path: string; way: string; beacon: string; wonder: string; heritage: string; other: string; empty: string }
const PHOTO: Ink = { ink: '#f3f1e6', edge: 'rgba(12,17,19,.85)', casing: 'rgba(12,17,19,.55)', path: '#f3f1e6', way: AMBER, beacon: '#b9cdf5', wonder: GOLD, heritage: GREEN, other: '#c4e8e4', empty: DARK };
const PAPER: Ink = { ink: '#15202a', edge: 'rgba(255,255,255,.88)', casing: 'rgba(255,255,255,.75)', path: '#2b3f55', way: '#b8330a', beacon: '#2b3f9e', wonder: '#6b4300', heritage: '#17603a', other: '#07564f', empty: '#e6e6d8' };
const NAMES = { country: '#5b3a6b', sea: '#2c6386', lake: '#2c6386', city: '#15202a', town: '#2a3640', village: '#46525c', suburb: '#5a6067', island: '#3c4a3a', peak: '#6b4a2c' } as const;
/** The airfield this place stands for. A town elsewhere may share its name. */
export const fieldOf = (s: { name: string; lat: number; lon: number } | null | undefined): Airport | undefined => s ? FIELDS.find((a) => (a.name === s.name || s.name.startsWith(`${a.name} `)) && Math.hypot(a.runways[0].a.lat - s.lat, wrapPi(a.runways[0].a.lon - s.lon) * Math.cos(s.lat)) < 0.008) : undefined;
/** Where a name of width `w` starts so that it stands right beside its place at `x`: on the right, else on the left. Nothing when it fits nowhere. */
export const besides = (x: number, w: number, free: (from: number) => boolean): number | undefined => [x + 12, x - 12 - w, x + 21, x - 21 - w, x + 30].find(free);
const $ = <T extends Element>(s: string) => document.querySelector<T>(s)!;

/** A chart beside the flight, or photos when you prefer them. The game keeps running while it is open; clicking it sets where to fly. */
export class FlightMap {
  /** Wonders are always here. World Heritage joins them when the map first opens. */ private pins: Pin[] = WONDERS; private asked = false; /** Pins drawn in the last picture: only those can be picked. */ private shown: Pin[] = [];
  open = false; onGoal: (s: Sight | null, field?: Airport) => void = () => {};
  /** Starts again in the air over the chosen place, or over the middle of the map. */ onJump: (s: Sight) => void = () => {};
  private c = $<HTMLCanvasElement>('#map canvas'); private g = this.c.getContext('2d')!;
  private x = 0.5; private y = 0.5; private z = 11; private follow = true; private tiles = new Map<string, HTMLImageElement>(); private path: [number, number][] = []; private last = 0; private now: MapState | null = null; private w = 0; private h = 0;
  private chart = new Chart(); private photo = ((): boolean => { try { return localStorage.getItem(KEEP) === 'photo'; } catch { return false; } })(); private t: Ink = PHOTO; /** Names on the chart in view, and those really drawn, which can be picked. */ private words: ChartName[] = []; private wordsOf = ''; private said: { n: ChartName; x: number; y: number }[] = []; private wide = new Map<string, number>(); private mine: Place[] | null = null;

  constructor() {
    const c = this.c, pts = new Map<number, [number, number]>(); let moved = 0, gap = 0;
    const local = (e: PointerEvent | WheelEvent): [number, number] => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); pts.set(e.pointerId, local(e)); if (pts.size === 1) moved = 0; gap = 0; });
    c.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId); if (!p) return; const q = local(e), k = this.scale;
      if (pts.size === 1) { moved += Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]); if (moved > 5) { this.follow = false; this.x -= (q[0] - p[0]) / k; this.y = clamp(this.y - (q[1] - p[1]) / k, 0.02, 0.98); } }
      pts.set(e.pointerId, q); if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) this.zoom(Math.log2(d / gap), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); gap = d; moved = 99; }
    });
    const up = (e: PointerEvent) => { if (!pts.delete(e.pointerId) || moved > 5 || e.type !== 'pointerup') return; this.pick(...local(e)); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(-e.deltaY * 0.0022, ...local(e)); }, { passive: false });
    $('#map-in').addEventListener('click', () => this.zoom(1)); $('#map-out').addEventListener('click', () => this.zoom(-1)); $('#map-me').addEventListener('click', () => { this.follow = true; this.z = Math.max(this.z, 11); }); $('#map-world').addEventListener('click', () => { this.follow = false; this.z = clamp(Math.log2(this.w / TILE), 1, 3); this.x = 0.5; this.y = 0.42; }); $('#map-free').addEventListener('click', () => this.onGoal(null)); $('#map-jump').addEventListener('click', () => this.onJump(this.now?.goal ?? { name: 'your point', lat: latOf(this.y), lon: wrapPi(lonOf(this.x)), h: 0 })); $('#map-close').addEventListener('click', () => this.toggle(false));
    $('#map-look').addEventListener('click', () => { this.photo = !this.photo; try { localStorage.setItem(KEEP, this.photo ? 'photo' : 'chart'); } catch { /* Private windows may refuse storage. */ } if (!this.photo) this.chart.retry(); this.dress(); }); this.dress();
    new Search(() => this.known(), (p) => this.away(p.sight), (p) => { this.follow = false; this.x = mercX(p.sight.lon); this.y = mercY(p.sight.lat); this.z = Math.max(this.z, p.field ? 11.5 : 10.5); this.onGoal(p.sight, p.field); });
  }
  /** The button offers the other look, and the credits belong to the one you see. */
  private dress(): void { const bare = this.photo || this.chart.broken; this.t = bare ? PHOTO : PAPER; const look = $<HTMLElement>('#map-look'); look.title = this.photo ? 'Show the chart' : 'Show photos'; look.setAttribute('aria-label', look.title); $('#map').classList.toggle('photo', bare); }
  /** Places the game knows by heart, for the search box. */
  private known(): Place[] { return this.mine ??= [...FIELDS.map((a) => { const r = a.runways[0]; return place({ name: a.name, lat: (r.a.lat + r.b.lat) / 2, lon: (r.a.lon + r.b.lon) / 2, h: r.a.elev }, `Airfield, ${a.place}`, 0, a, a.id); }), ...this.pins.filter((p) => p.kind === 'wonder').map((p) => place(p, p.list, 1)), ...Object.values(SIGHTS).flat().filter((s) => !this.pins.some((p) => p.kind === 'wonder' && p.name === s.name)).map((s) => place(s, 'Sight', 1.5)), ...this.pins.filter((p) => p.kind !== 'wonder').map((p) => place(p, p.list, 4))]; }
  private away(p: { lat: number; lon: number }): string { const s = this.now; if (!s) return ''; const a = Math.sin((p.lat - s.lat) / 2) ** 2 + Math.cos(p.lat) * Math.cos(s.lat) * Math.sin(wrapPi(p.lon - s.lon) / 2) ** 2; return `${Math.round((2 * EARTH_A * Math.asin(Math.min(1, Math.sqrt(a)))) / 1000).toLocaleString('en').replaceAll(',', ' ')} km`; }
  private get scale(): number { return TILE * 2 ** this.z; }
  /** Share of the window it covers on the right. On a small screen it covers nearly everything, and then there is nothing to make room for. */
  get cover(): number { const w = this.open ? this.c.clientWidth : 0; return w && w < innerWidth * 0.6 ? (w + 20) / innerWidth : 0; }

  toggle(on = !this.open): void { this.open = on; document.body.classList.toggle('map', on); if (on) { document.body.classList.remove('keys'); this.follow = true; this.padded = -1e9; this.chart.retry(); this.dress(); this.fit(); if (!this.asked) { this.asked = true; void loadHeritage().then((l) => { this.pins = [...l, ...WONDERS]; this.mine = null; }); } } else (document.activeElement as HTMLElement | null)?.blur(); }
  /** Zooms so you and the place you are flying to are both in view. */
  private fit(): void { const s = this.now, w = this.c.clientWidth, h = this.c.clientHeight; if (!s?.goal || !w) return; const bar = Math.max(74, h - $<HTMLElement>('#map .deck').offsetTop) + 12, dx = Math.abs(wrapPi(s.goal.lon - s.lon)) / (2 * Math.PI), dy = Math.abs(mercY(s.goal.lat) - mercY(s.lat)); this.z = clamp(Math.log2(0.4 * Math.min(w / Math.max(dx, 1e-6), (h - 2 * bar) / Math.max(dy, 1e-6)) / TILE), 1, 14); }
  forget(): void { this.path = []; }
  private zoom(by: number, px = this.w / 2, py = this.h / 2): void { const a = this.scale; this.z = clamp(this.z + by, 1, MAX_ZOOM); const b = this.scale; if (this.follow) return; this.x += (px - this.w / 2) * (1 / a - 1 / b); this.y += (py - this.h / 2) * (1 / a - 1 / b); }
  private at(lat: number, lon: number): [number, number] { let d = mercX(lon) - this.x; d -= Math.round(d); return [this.w / 2 + d * this.scale, this.h / 2 + (mercY(lat) - this.y) * this.scale]; }

  /** A click on a named place picks it; anywhere else becomes a point on the map. */
  private pick(px: number, py: number): void {
    let best: Sight | null = null, gap = 26; const field = fieldOf;
    for (const s of this.names()) { const [x, y] = this.at(s.lat, s.lon), d = Math.hypot(x - px, y - py); if ((this.z >= 7.5 || field(s)) && d < gap) { gap = d; best = s; } }
    for (const s of this.shown) { const [x, y] = this.at(s.lat, s.lon), d = Math.hypot(x - px, y - py) + (s.kind === 'wonder' ? 0 : 5); if (d < gap) { gap = d; best = s; } }
    for (const { n, x, y } of this.said) { const d = Math.hypot(Math.max(0, Math.abs(x - px) - (this.wide.get(`${this.font(n.kind)}${n.name}`) ?? 0) / 2), y - py) + 4; if (d < Math.min(gap, 16)) { gap = d; best = { name: n.name, lat: latOf(n.y), lon: lonOf(n.x), h: n.h }; } }
    this.onGoal(best ?? { name: 'Your point', lat: latOf(this.y + (py - this.h / 2) / this.scale), lon: wrapPi(lonOf(this.x + (px - this.w / 2) / this.scale)), h: 0 }, field(best));
  }
  private names(): Sight[] { return [...FIELDS.map((a) => { const r = a.runways[0]; return { name: a.name, lat: (r.a.lat + r.b.lat) / 2, lon: (r.a.lon + r.b.lon) / 2, h: r.a.elev }; }), ...Object.values(SIGHTS).flat()]; }

  private tile(z: number, x: number, y: number): HTMLImageElement | null {
    const n = 2 ** z, k = `${z}/${((x % n) + n) % n}/${y}`; let t = this.tiles.get(k);
    if (t) { this.tiles.delete(k); this.tiles.set(k, t); } else { t = new Image(); t.crossOrigin = 'anonymous'; t.decoding = 'async'; t.src = TERRAIN.imageryUrl.replace('{z}/{x}/{y}', k); this.tiles.set(k, t); if (this.tiles.size > 500) this.tiles.delete(this.tiles.keys().next().value!); }
    return t.complete && t.naturalWidth ? t : null;
  }

  /** Call every frame; it records the path flown and redraws about 30 times a second while open. */
  update(now: number, s: MapState): void {
    this.now = s; const tail = this.path[this.path.length - 1]; if (!tail || Math.hypot((s.lat - tail[0]) * EARTH_A, wrapPi(s.lon - tail[1]) * EARTH_A * Math.cos(s.lat)) > 120) { this.path.push([s.lat, s.lon]); if (this.path.length > 4000) this.path.splice(0, 1000); }
    if (!this.open || now - this.last < 32) return; this.last = now;
    const dpr = Math.min(devicePixelRatio, 2), w = this.c.clientWidth, h = this.c.clientHeight; if (!w) return; if (this.c.width !== Math.round(w * dpr) || this.c.height !== Math.round(h * dpr)) { this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr); } this.w = w; this.h = h;
    if (this.follow) { this.x = mercX(s.lon); this.y = mercY(s.lat); }
    const g = this.g; g.setTransform(dpr, 0, 0, dpr, 0, 0); if (this.chart.broken && this.t === PAPER) this.dress(); g.fillStyle = this.t.empty; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; if (this.t === PAPER) this.paper(g, dpr, now); else { this.words = []; this.wordsOf = ''; this.ground(g, dpr); } this.under(now); this.marks(g, s); this.radio(s); this.tanks(s);
  }
  /** The chart: pieces twice as large as photo tiles, so half as many. A coarser one stands in until the right one is painted. */
  private paper(g: CanvasRenderingContext2D, dpr: number, now: number): void {
    const z = clamp(Math.round(this.z - 1), 0, MAX_ZOOM - 1), n = 2 ** z, size = this.scale / n, left = this.x - this.w / 2 / this.scale, top = this.y - this.h / 2 / this.scale, px = dpr > 1.25 ? 1024 : 512, used = new Map<string, ChartTile>(); let seen = 0;
    for (let ty = Math.max(0, Math.floor(top * n)); ty <= Math.min(n - 1, Math.floor((top + this.h / this.scale) * n)); ty++) for (let tx = Math.floor(left * n); tx <= Math.floor((left + this.w / this.scale) * n); tx++) {
      const x = (tx / n - left) * this.scale, y = (ty / n - top) * this.scale, near = Math.hypot(x + size / 2 - this.w / 2, y + size / 2 - this.h / 2); seen++; let t = this.chart.get(z, tx, ty, px, near); if (t) { used.set(`${z}/${tx}/${ty}`, t); g.drawImage(t.bmp, x, y, size + 0.6, size + 0.6); continue; }
      for (let up = 1; up <= z; up++) { const f = 2 ** up, a = Math.floor(tx / f), b = Math.floor(ty / f); t = up === 3 ? this.chart.get(z - up, a, b, px, 1e4) : this.chart.held(z - up, a, b); if (t) { const part = t.bmp.width / f; used.set(`${z - up}/${a}/${b}`, t); g.drawImage(t.bmp, (tx - a * f) * part, (ty - b * f) * part, part, part, x, y, size + 0.6, size + 0.6); break; } }
    }
    this.chart.work(now, seen * 2 + 10); const of = `${Math.round(this.z * 4)} ${[...used.keys()].join()}`; if (of === this.wordsOf) return; this.wordsOf = of; const had = new Set<string>();
    this.words = [...used.values()].flatMap((t) => t.names).filter((w) => shows(w, this.z)).sort((a, b) => weight(a) - weight(b)).filter((w) => { const k = `${w.kind}${w.name}${Math.round(w.x * n)}`; return !had.has(k) && had.add(k); }).slice(0, 220);
  }
  private font(kind: ChartName['kind'] | null, bold = false): string { return kind === 'country' ? '700 15px B612, sans-serif' : kind === 'city' ? '700 14px B612, sans-serif' : kind === 'sea' || kind === 'lake' ? 'italic 400 13px B612, sans-serif' : kind ? '400 13px B612, sans-serif' : `${bold ? 700 : 400} 14px B612, sans-serif`; }
  private ground(g: CanvasRenderingContext2D, dpr: number): void {
    // Tiles one level sharper than the screen needs, so the picture stays crisp on dense displays.
    const z = clamp(Math.ceil(this.z + Math.log2(dpr) - 0.35), 0, TERRAIN.imageryMaxZoom), n = 2 ** z, size = this.scale / n, x0 = Math.floor((this.x - this.w / 2 / this.scale) * n), x1 = Math.floor((this.x + this.w / 2 / this.scale) * n), y0 = Math.max(0, Math.floor((this.y - this.h / 2 / this.scale) * n)), y1 = Math.min(n - 1, Math.floor((this.y + this.h / 2 / this.scale) * n));
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      const px = this.w / 2 + (tx / n - this.x) * this.scale, py = this.h / 2 + (ty / n - this.y) * this.scale; let t = this.tile(z, tx, ty);
      if (t) { g.drawImage(t, px, py, size + 0.6, size + 0.6); continue; }
      // Until it arrives, stretch the closest parent tile that is already here.
      for (let up = 1; up <= Math.min(z, 6); up++) { const f = 2 ** up; t = up < 3 ? this.tile(z - up, Math.floor(tx / f), Math.floor(ty / f)) : this.held(z - up, Math.floor(tx / f), Math.floor(ty / f)); if (t) { const part = t.naturalWidth / f; g.drawImage(t, (((tx % f) + f) % f) * part, (((ty % f) + f) % f) * part, part, part, px, py, size + 0.6, size + 0.6); break; } }
    }
  }
  private held(z: number, x: number, y: number): HTMLImageElement | null { const n = 2 ** z, t = this.tiles.get(`${z}/${((x % n) + n) % n}/${y}`); return t?.complete && t.naturalWidth ? t : null; }

  /** What the card says about a wonder or a World Heritage site you picked. */
  private about(p: Pin): void {
    const title = document.createElement('b'); title.textContent = p.name; const more = document.createElement('a'); more.href = `https://whc.unesco.org/en/list/${p.unesco}`; more.target = '_blank'; more.rel = 'noopener'; more.textContent = 'Read more at UNESCO'; $('#map-radio').replaceChildren(title, p.list, ...(p.unesco ? [document.createElement('br'), more] : []));
  }
  /** Zoomed out, the card explains the colours. */
  private key(): void { const row = (cls: string, text: string) => { const e = document.createElement('span'); e.className = cls; e.textContent = text; return e; }; $('#map-radio').replaceChildren(row('gold', 'Wonders of the world'), row('green', 'World Heritage sites')); }
  /** The radio frequencies of the airfield you are going to, or else the nearest one. */
  private fueled = ''; private tanks(s: MapState): void { const t = s.fuel?.text ?? ''; if (t === this.fueled) return; this.fueled = t; const e = $<HTMLElement>('#map-fuel'); e.hidden = !t; e.textContent = t; e.classList.toggle('short', !!s.fuel?.short); }
  private card = ''; private radio(s: MapState): void {
    const pin = this.pins.find((p) => p === s.goal), far = this.z < 7.5; if (pin || far) { const k = pin ? `pin ${pin.name}` : 'key'; if (k !== this.card) { this.card = k; if (pin) this.about(pin); else this.key(); } return; }
    const near = (a: Airport) => Math.hypot(a.runways[0].a.lat - s.lat, wrapPi(a.runways[0].a.lon - s.lon) * Math.cos(s.lat)), a = fieldOf(s.goal) ?? FIELDS.reduce((p, q) => (near(q) < near(p) ? q : p)); if (a.id === this.card) return; this.card = a.id;
    const { main, ground, atis } = STATIONS[a.id], title = document.createElement('b'), says = { ground: 'Ground', tower: 'Tower', info: 'Information', traffic: 'Traffic', approach: 'Approach', departure: 'Departure' }[main.kind]; title.textContent = a.name;
    const list = [`${says} ${mhz(main.mhz)}`, ground && `Ground ${mhz(ground.mhz)}`, atis && `ATIS ${mhz(atis)}`, ...NAVAIDS.filter((n) => n.field === a.id).map((n) => `${n.kind} ${n.ident} ${dialOf(n)}`)].filter(Boolean); $('#map-radio').replaceChildren(title, list.join(', '));
  }
  /** What lies over the map: no name is written below it. Measured now and then, since that takes the browser some work. */
  private pads: [number, number, number, number][] = []; private padded = -1e9;
  private under(now: number): void { if (now - this.padded < 600) return; this.padded = now; const o = this.c.getBoundingClientRect(); this.pads = ['.bar', '.tools', '.deck', '#map-credit'].map((q) => { const r = $(`#map ${q}`).getBoundingClientRect(); return [r.left - o.left - 4, r.top - o.top - 4, r.right - o.left + 4, r.bottom - o.top + 4]; }); }
  private marks(g: CanvasRenderingContext2D, s: MapState): void {
    const { t: T } = this, INK = T.ink, slim = this.w < 520;
    const line = (pts: [number, number][], col: string, w: number, dash: number[] = []) => { g.setLineDash(dash); g.lineJoin = 'round'; for (const [c, k] of [[T.casing, w + 2.5], [col, w]] as const) { g.strokeStyle = c; g.lineWidth = k; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(...p) : g.moveTo(...p))); g.stroke(); } g.setLineDash([]); };
    const used: [number, number, number, number][] = [...this.pads], whole = (l: number, y: number, w: number) => l >= 5 && l + w <= this.w - 5 && y > 12 && y < this.h - 12 && !used.some(([a, b, c, d]) => l - 3 < c && l + w + 3 > a && y - 9 < d && y + 9 > b), width = (font: string, t: string) => { g.font = font; const k = `${font}${t}`; let w = this.wide.get(k); if (w === undefined) { if (this.wide.size > 4000) this.wide.clear(); this.wide.set(k, (w = g.measureText(t).width)); } return w; }, label = (t: string, x: number, y: number, col: string = INK, bold = false) => {
      // Beside its place: right, left, or a little further out when something stands there. Without room for all of it, it is left out.
      const w = width(this.font(null, bold), t); let l: number | undefined; if (bold) { y = clamp(y, 74, this.h - 14); l = x + 12 + w > this.w - 6 && x - 12 - w > 6 ? x - 12 - w : clamp(x + 12, 6, this.w - w - 6); } else if (x < 0 || y < 0 || x > this.w || y > this.h) return; else l = besides(x, w, (k) => whole(k, y, w)); if (l === undefined) return;
      used.push([l - 2, y - 9, l + w + 2, y + 9]); g.textBaseline = 'middle'; g.textAlign = 'left'; g.lineWidth = 4; g.lineJoin = 'round'; g.strokeStyle = T.edge; g.strokeText(t, l, y); g.fillStyle = col; g.fillText(t, l, y);
    };
    // Names on the chart itself stand in the middle of what they name.
    this.said = []; const word = (n: ChartName) => {
      const [x, y] = this.at(latOf(n.y), lonOf(n.x)); if (x < 0 || y < 0 || x > this.w || y > this.h) return; const peak = n.kind === 'peak', t = peak ? `▲ ${n.name}` : n.name, w = Math.max(width(this.font(n.kind), n.name), width(this.font(n.kind), t)), l = Math.abs(clamp(x - w / 2, 6, Math.max(6, this.w - w - 6)) - (x - w / 2)) < 22 ? clamp(x - w / 2, 6, Math.max(6, this.w - w - 6)) : x - w / 2, r = l + w; if (!whole(l, y, w)) return; used.push([l, y - 9, r, y + 9]);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = 3.5; g.lineJoin = 'round'; g.strokeStyle = 'rgba(255,255,255,.8)'; g.strokeText(t, l + w / 2, y); g.fillStyle = NAMES[n.kind]; g.fillText(t, l + w / 2, y); this.said.push({ n, x: l + w / 2, y });
    };
    const dot = (x: number, y: number, r: number, col: string) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = r < 4 ? 1.25 : 2; g.strokeStyle = DARK; g.stroke(); };
    const plane = (x: number, y: number, hdg: number, col: string, k: number) => { g.save(); g.translate(x, y); g.rotate(hdg); g.scale(k, k); g.beginPath(); for (const [i, p] of [[0, -11], [1.6, -4], [11, 0], [11, 2.6], [1.6, 2], [1.2, 7], [4.4, 9], [4.4, 10.6], [-4.4, 10.6], [-4.4, 9], [-1.2, 7], [-1.6, 2], [-11, 2.6], [-11, 0], [-1.6, -4]].entries()) if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); g.closePath(); g.lineWidth = 3 / k; g.strokeStyle = DARK; g.stroke(); g.fillStyle = col; g.fill(); g.restore(); };
    // Storms look the way weather radar shows them: worst in the middle.
    for (const c of s.storms) { const p = this.at(c.lat, c.lon), px = (c.r / (2 * Math.PI * EARTH_A * Math.cos(c.lat))) * this.scale; for (const [k, col] of [[1.1, 'rgba(88,179,104,.42)'], [0.72, 'rgba(240,167,51,.5)'], [0.4, 'rgba(226,69,47,.62)']] as const) { g.beginPath(); g.arc(p[0], p[1], px * k, 0, 7); g.fillStyle = col; g.fill(); } if (px > 9) label('Storm', p[0] - 12, p[1]); }
    const me = this.at(s.lat, s.lon); used.push([me[0] - 15, me[1] - 15, me[0] + 15, me[1] + 15]); if (this.path.length > 1) line([...this.path.map(([a, b]) => this.at(a, b)), me], T.path, 2);
    for (const a of FIELDS) for (const r of a.runways) { const p = this.at(r.a.lat, r.a.lon), q = this.at(r.b.lat, r.b.lon); if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 5) line([p, q], INK, 3); }
    // How far the fuel lasts. Drawn point by point, since a circle on the globe is no circle on this map.
    if (s.fuel?.ring) { const r = Math.min(s.fuel.ring * 1000, 9e6) / EARTH_A, pts: [number, number][] = []; let last: number | null = null; for (let i = 0; i <= 96; i++) { const b = (i * Math.PI) / 48, la = Math.asin(Math.sin(s.lat) * Math.cos(r) + Math.cos(s.lat) * Math.sin(r) * Math.cos(b)), lo = s.lon + Math.atan2(Math.sin(b) * Math.sin(r) * Math.cos(s.lat), Math.cos(r) - Math.sin(s.lat) * Math.sin(la)), p = this.at(la, lo); if (last !== null && Math.abs(p[0] - last) > this.scale / 2) break; last = p[0]; pts.push(p); } line(pts, T.way, 2, [3, 7]); const top = pts[0]; if (top[1] > 80 && me[1] - top[1] > 70) label('Fuel range', ...top, T.way); }
    if (s.goal) { const p = this.at(s.goal.lat, s.goal.lon); line([me, ...s.route.map((r) => this.at(r.lat, r.lon))], T.way, 2.5, [8, 7]); dot(...p, 7, AMBER); used.push([p[0] - 8, p[1] - 8, p[0] + 8, p[1] + 8]); label(s.goal.name, ...p, T.way, true); }
    // Famous places. Zoomed out, World Heritage dots thin out so they never form a solid mass, and only wonders carry their names.
    this.shown = []; // Names wait until every dot is drawn, so no dot covers one.
    const first: [string, number, number, string][] = [], later: [string, number, number, string][] = [], cells = new Set<number>(), gap = this.z < 7 ? 15 : 0, near = (p: Pin) => this.z >= 7.5 && this.names().some((n) => Math.abs(n.lat - p.lat) + Math.abs(n.lon - p.lon) < 4e-4);
    for (const p of this.pins) {
      const [x, y] = this.at(p.lat, p.lon); if (x < -10 || y < -10 || x > this.w + 10 || y > this.h + 10 || p.name === s.goal?.name) continue; if (gap) { const c = Math.floor(x / gap) * 5000 + Math.floor(y / gap); if (cells.has(c) && p.kind !== 'wonder') continue; cells.add(c); } if (near(p)) continue; this.shown.push(p);
      switch (p.kind) {
        case 'wonder': g.beginPath(); for (const [dx, dy] of [[0, -7], [6, 0], [0, 7], [-6, 0]]) g.lineTo(x + dx, y + dy); g.closePath(); g.fillStyle = GOLD; g.fill(); g.lineWidth = 2; g.strokeStyle = DARK; g.stroke(); first.push([p.name, x, y, T.wonder]); break;
        case 'heritage': dot(x, y, this.z < 4 ? 2.5 : 3.5, GREEN); if (this.z >= 7) later.push([p.name.length > 38 ? `${p.name.slice(0, 36).trimEnd()}…` : p.name, x, y, T.heritage]); break;
        default: { const none: never = p.kind; void none; }
      }
    }
    // Airfields come first and carry their code, then the big names on the chart, wonders and sights, and the small names last.
    const fields: typeof first = [], inside = ([x, y]: [number, number]) => x > -10 && y > -10 && x < this.w + 10 && y < this.h + 10;
    this.names().forEach((n, i) => { const a = FIELDS[i], p = this.at(n.lat, n.lon); if (n.name === s.goal?.name || (!a && this.z < 7.5) || !inside(p)) return; dot(...p, a ? 4.5 : 3.5, T === PAPER && a ? '#fff' : INK); (a ? fields : first).push([a ? (this.z < 4 && !AIRPORTS.includes(a) ? '' : `${n.name} ${a.id}`) : n.name, ...p, INK]); });
    for (const n of fields) if (n[0]) label(...n); for (const w of this.words) if (weight(w) < MINOR) word(w); for (const n of first) label(...n); for (const w of this.words) if (weight(w) >= MINOR) word(w); for (const n of later) label(...n);
    // Beacons the way charts draw them: a hexagon for a VOR, a dotted ring for an NDB.
    if (this.z >= (slim ? 11 : 9)) for (const n of NAVAIDS) { const [x, y] = this.at(n.lat, n.lon); if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue; g.beginPath(); if (n.kind === 'VOR') for (let i = 0; i <= 6; i++) g.lineTo(x + 7 * Math.cos((i * Math.PI) / 3), y + 7 * Math.sin((i * Math.PI) / 3)); else { g.setLineDash([2, 2]); g.arc(x, y, 7, 0, 7); } g.lineWidth = 4; g.strokeStyle = T.casing; g.stroke(); g.lineWidth = 1.75; g.strokeStyle = T.beacon; g.stroke(); g.setLineDash([]); label(`${n.ident} ${dialOf(n)}`, x, y, T.beacon); }
    for (const o of s.others) { const p = this.at(o.lat, o.lon); plane(...p, o.hdg, '#9fd6d2', 0.8); label(o.name, ...p, T.other); }
    plane(...me, s.hdg, AMBER, 1.25);
    // Scale bar.
    const per = (2 * Math.PI * EARTH_A * Math.cos(latOf(this.y))) / this.scale, raw = per * 110, p10 = 10 ** Math.floor(Math.log10(raw)), len = [5, 2, 1].map((k) => k * p10).find((v) => v <= raw)!, px = len / per; line([[16, this.h - 20], [16 + px, this.h - 20]], INK, 3); label(len >= 1000 ? `${len / 1000} km` : `${len} m`, 8 + px, this.h - 20, INK, true);
  }
}
void DEG;
